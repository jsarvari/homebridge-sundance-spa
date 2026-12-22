"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SundanceClient = exports.DEFAULT_RETRY_POLICY = void 0;
exports.computeBackoffDelayMs = computeBackoffDelayMs;
const events_1 = require("events");
const net_1 = __importDefault(require("net"));
const protocol_1 = require("./protocol");
exports.DEFAULT_RETRY_POLICY = {
    initialDelayMs: 5_000,
    maxDelayMs: 300_000,
    multiplier: 2,
    commandMaxRetries: 3,
};
/**
 * Compute capped exponential backoff delay with optional +/-15% jitter.
 * Never returns Infinity or stops retrying — always caps at maxDelayMs.
 */
function computeBackoffDelayMs(consecutiveFailures, policy, jitterFactor = 0) {
    const attempt = Math.max(1, consecutiveFailures);
    const mult = Math.max(1, policy.multiplier);
    const raw = policy.initialDelayMs * Math.pow(mult, attempt - 1);
    const capped = Math.min(policy.maxDelayMs, raw);
    const jitter = capped * 0.15 * jitterFactor; // jitterFactor in [-1, 1]
    return Math.max(500, Math.round(capped + jitter));
}
class SundanceClient extends events_1.EventEmitter {
    options;
    state = {};
    pollTimer;
    reconnectTimer;
    socket;
    rxBuf = Buffer.alloc(0);
    opQueue = Promise.resolve();
    stopped = false;
    persistentMode;
    lastFrameAt = 0;
    consecutiveFailures = 0;
    hasConnectedOnce = false;
    retryPolicy;
    freshnessWindowMs;
    quietReconnectLogs;
    constructor(options) {
        super();
        this.options = options;
        this.persistentMode = options.persistentConnection;
        this.freshnessWindowMs = options.freshnessWindowMs ?? 3_000;
        this.quietReconnectLogs = options.quietReconnectLogs ?? true;
        this.retryPolicy = {
            ...exports.DEFAULT_RETRY_POLICY,
            ...options.retryPolicy,
        };
    }
    getState() {
        return this.state;
    }
    getConsecutiveFailures() {
        return this.consecutiveFailures;
    }
    isPersistentConnection() {
        return this.persistentMode;
    }
    /**
     * Dynamically enable or disable persistent TCP connection at runtime
     * (e.g. from the optional HomeKit switch) so users can release port 4257
     * for the SunSmart 2.0 mobile app without restarting Homebridge.
     */
    setPersistentConnection(enabled) {
        if (this.persistentMode === enabled) {
            return;
        }
        this.persistentMode = enabled;
        this.consecutiveFailures = 0;
        if (this.pollTimer) {
            clearTimeout(this.pollTimer);
            this.pollTimer = undefined;
        }
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = undefined;
        }
        if (enabled) {
            this.options.log?.info('Switching Sundance Spa client to persistent connection mode.');
            if (!this.stopped) {
                this.connectPersistent();
            }
        }
        else {
            this.options.log?.info('Switching Sundance Spa client to polling mode (releasing TCP port 4257 for SunSmart 2.0 app).');
            if (this.socket) {
                this.socket.destroy();
                this.socket = undefined;
            }
            this.lastFrameAt = 0;
            if (!this.stopped) {
                this.scheduleNextPoll(this.options.pollIntervalSeconds * 1000);
            }
        }
    }
    start() {
        this.stopped = false;
        this.consecutiveFailures = 0;
        if (this.persistentMode) {
            this.connectPersistent();
        }
        else {
            this.scheduleNextPoll(0);
        }
    }
    stop() {
        this.stopped = true;
        if (this.pollTimer) {
            clearTimeout(this.pollTimer);
            this.pollTimer = undefined;
        }
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = undefined;
        }
        if (this.socket) {
            this.socket.destroy();
            this.socket = undefined;
        }
        this.lastFrameAt = 0;
    }
    async pollOnce() {
        return this.enqueue(async () => {
            await this.withTransientSocket(async () => {
                // Wait for status & light frames inside withTransientSocket
            });
            this.recordSuccess();
            return this.state;
        });
    }
    async sendToggle(code) {
        await this.sendCommandWithRetry((0, protocol_1.buildToggleCommand)(code));
    }
    async sendSetHeatMode(mode) {
        await this.sendCommandWithRetry((0, protocol_1.buildSetHeatModeCommand)(mode));
    }
    async sendSetTempF(tempF) {
        await this.sendCommandWithRetry((0, protocol_1.buildSetTempCommand)(tempF));
    }
    async sendLightBrightness(percent) {
        await this.sendCommandWithRetry((0, protocol_1.buildLightBrightnessCommand)(percent));
    }
    /**
     * Send a light color preset command while preserving the current dimmer level
     * (if the spa firmware resets brightness to 100% on color change, immediately
     * re-apply the previous quantized brightness in the same session).
     */
    async sendLightColor(colorCode, preserveBrightness) {
        const colorFrame = (0, protocol_1.buildLightColorCommand)(colorCode);
        const targetDimmer = preserveBrightness !== undefined && preserveBrightness > 0 && preserveBrightness < 100
            ? (0, protocol_1.quantizeBrightness)(preserveBrightness)
            : undefined;
        await this.executeWithCommandRetry(async () => {
            const freshSock = this.getFreshPersistentSocket();
            if (freshSock) {
                await this.writeFrame(freshSock, colorFrame);
                if (targetDimmer !== undefined) {
                    await this.sleep(350);
                    const reported = this.state.lights?.brightness;
                    if (reported === undefined || reported !== targetDimmer) {
                        if (!freshSock.destroyed && freshSock.writable) {
                            await this.writeFrame(freshSock, (0, protocol_1.buildLightBrightnessCommand)(targetDimmer));
                        }
                    }
                }
                return;
            }
            // If persistent mode was active with a stale/half-open socket, tear it down first
            this.recycleStalePersistentSocket();
            await this.withTransientSocket(async (sock) => {
                await this.writeFrame(sock, colorFrame);
                await this.sleep(450);
                if (targetDimmer !== undefined) {
                    const reported = this.state.lights?.brightness;
                    if (reported === undefined || reported !== targetDimmer) {
                        await this.writeFrame(sock, (0, protocol_1.buildLightBrightnessCommand)(targetDimmer));
                        await this.sleep(800);
                    }
                }
                else {
                    await this.sleep(750);
                }
            });
        });
    }
    async sendCommandWithRetry(frame) {
        await this.executeWithCommandRetry(async () => {
            const freshSock = this.getFreshPersistentSocket();
            if (freshSock) {
                await this.writeFrame(freshSock, frame);
                return;
            }
            // If persistent mode had a stale/dead socket, close it before opening a fresh connection
            this.recycleStalePersistentSocket();
            await this.withTransientSocket(async (sock) => {
                await this.writeFrame(sock, frame);
                // Give the spa ~1.2s to apply and broadcast updated state
                await this.sleep(1200);
            });
        });
    }
    /**
     * Returns the persistent socket only if it is open, writable, and has received
     * a valid status/light frame within freshnessWindowMs (default 3s).
     */
    getFreshPersistentSocket() {
        if (!this.persistentMode || !this.socket || this.socket.destroyed || !this.socket.writable) {
            return undefined;
        }
        if (this.lastFrameAt === 0 || Date.now() - this.lastFrameAt > this.freshnessWindowMs) {
            return undefined;
        }
        return this.socket;
    }
    recycleStalePersistentSocket() {
        if (this.persistentMode && this.socket && !this.socket.destroyed) {
            this.options.log?.debug('Persistent spa socket appears stale (no recent frames); recycling before sending command.');
            this.socket.destroy();
            this.socket = undefined;
            this.lastFrameAt = 0;
        }
    }
    writeFrame(sock, frame) {
        return new Promise((resolve, reject) => {
            sock.write(frame, (err) => {
                if (err)
                    reject(err);
                else
                    resolve();
            });
        });
    }
    /**
     * Retry a user-initiated HomeKit command up to commandMaxRetries times with short backoff.
     * Failing a single command NEVER disables background polling or reconnection.
     */
    async executeWithCommandRetry(op) {
        const maxAttempts = 1 + Math.max(0, this.retryPolicy.commandMaxRetries);
        let lastErr;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                await this.enqueue(op);
                this.recordSuccess();
                return;
            }
            catch (err) {
                lastErr = err instanceof Error ? err : new Error(String(err));
                if (attempt < maxAttempts && !this.stopped) {
                    const delayMs = Math.min(5_000, computeBackoffDelayMs(attempt, {
                        initialDelayMs: Math.min(1_500, this.retryPolicy.initialDelayMs),
                        maxDelayMs: 5_000,
                        multiplier: this.retryPolicy.multiplier,
                    }));
                    this.options.log?.debug(`Spa command attempt ${attempt}/${maxAttempts} failed (${lastErr.message}); retrying in ${delayMs}ms`);
                    await this.sleep(delayMs);
                }
            }
        }
        this.options.log?.warn(`Spa command failed after ${maxAttempts} attempt(s): ${lastErr?.message ?? 'unknown error'}`);
        throw lastErr;
    }
    scheduleNextPoll(delayMs) {
        if (this.stopped || this.persistentMode)
            return;
        if (this.pollTimer)
            clearTimeout(this.pollTimer);
        this.pollTimer = setTimeout(async () => {
            this.pollTimer = undefined;
            if (this.stopped || this.persistentMode)
                return;
            try {
                await this.pollOnce();
                this.scheduleNextPoll(this.options.pollIntervalSeconds * 1000);
            }
            catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                const nextDelayMs = this.recordFailure(msg);
                this.scheduleNextPoll(nextDelayMs);
            }
        }, delayMs);
    }
    recordSuccess() {
        const hadFailures = this.consecutiveFailures;
        this.consecutiveFailures = 0;
        this.hasConnectedOnce = true;
        if (hadFailures > 0) {
            const msg = `Recovered connection to Sundance Spa at ${this.options.host}:${this.options.port} after ${hadFailures} failed attempt(s).`;
            if (!this.quietReconnectLogs || hadFailures >= 5) {
                this.options.log?.info(msg);
            }
            else {
                this.options.log?.debug(msg);
            }
        }
    }
    recordFailure(reason) {
        this.consecutiveFailures += 1;
        const jitter = Math.random() * 2 - 1; // [-1, 1]
        const nextDelayMs = computeBackoffDelayMs(this.consecutiveFailures, this.retryPolicy, jitter);
        const delaySec = Math.round(nextDelayMs / 1000);
        const shouldWarn = this.quietReconnectLogs
            ? this.consecutiveFailures === 5 || (this.consecutiveFailures > 5 && (this.consecutiveFailures - 5) % 10 === 0)
            : this.consecutiveFailures === 1 || this.consecutiveFailures % 10 === 0;
        if (shouldWarn) {
            this.options.log?.warn(`Unable to reach Sundance Spa (${reason}) [attempt #${this.consecutiveFailures}]. Will keep retrying (next attempt in ${delaySec}s).`);
        }
        else {
            this.options.log?.debug(`Spa connection attempt #${this.consecutiveFailures} failed (${reason}); next retry in ${delaySec}s.`);
        }
        return nextDelayMs;
    }
    enqueue(fn) {
        const run = this.opQueue.then(fn, fn);
        this.opQueue = run.then(() => undefined, () => undefined);
        return run;
    }
    connectPersistent() {
        if (this.stopped || !this.persistentMode)
            return;
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = undefined;
        }
        const inactivityMs = this.options.inactivityTimeoutMs ?? 15_000;
        let receivedFrame = false;
        const sock = net_1.default.createConnection({ host: this.options.host, port: this.options.port });
        this.socket = sock;
        this.rxBuf = Buffer.alloc(0);
        this.lastFrameAt = 0;
        sock.setKeepAlive(true, 10_000);
        sock.setTimeout(inactivityMs);
        sock.on('connect', () => {
            const msg = `Connected persistently to Sundance Spa at ${this.options.host}:${this.options.port}`;
            if (!this.quietReconnectLogs || !this.hasConnectedOnce || this.consecutiveFailures >= 5) {
                this.options.log?.info(msg);
            }
            else {
                this.options.log?.debug(msg);
            }
        });
        sock.on('data', (chunk) => {
            const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            const hadFrame = this.handleData(data);
            if (hadFrame) {
                this.lastFrameAt = Date.now();
                if (!receivedFrame) {
                    receivedFrame = true;
                    this.recordSuccess();
                }
            }
        });
        sock.on('timeout', () => {
            const msg = `No data from Sundance Spa for ${Math.round(inactivityMs / 1000)}s; recycling stale TCP connection.`;
            if (this.quietReconnectLogs) {
                this.options.log?.debug(msg);
            }
            else {
                this.options.log?.warn(msg);
            }
            sock.destroy();
        });
        sock.on('error', (err) => {
            this.options.log?.debug(`Persistent spa socket error: ${err.message}`);
        });
        sock.on('close', () => {
            if (this.socket === sock) {
                this.socket = undefined;
                this.lastFrameAt = 0;
            }
            if (!this.stopped && this.persistentMode) {
                const nextDelayMs = this.recordFailure('persistent connection closed');
                this.reconnectTimer = setTimeout(() => {
                    this.reconnectTimer = undefined;
                    this.connectPersistent();
                }, nextDelayMs);
            }
        });
    }
    withTransientSocket(action) {
        const connectTimeoutMs = this.options.connectTimeoutMs ?? 8_000;
        return new Promise((resolve, reject) => {
            let settled = false;
            let gotStatus = false;
            let gotLights = false;
            let actionDone = false;
            let connected = false;
            let buf = Buffer.alloc(0);
            const finish = (err) => {
                if (settled)
                    return;
                settled = true;
                clearTimeout(timer);
                sock.destroy();
                if (err)
                    reject(err);
                else
                    resolve();
            };
            const sock = net_1.default.createConnection({ host: this.options.host, port: this.options.port });
            const timer = setTimeout(() => {
                if (connected && actionDone && gotStatus) {
                    finish();
                    return;
                }
                finish(new Error(`Timeout talking to spa at ${this.options.host}:${this.options.port}`));
            }, connectTimeoutMs + 3_000);
            sock.on('connect', () => {
                connected = true;
                action(sock)
                    .then(() => {
                    actionDone = true;
                    if (gotStatus && gotLights)
                        finish();
                })
                    .catch((err) => finish(err instanceof Error ? err : new Error(String(err))));
            });
            sock.on('data', (chunk) => {
                const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                buf = Buffer.concat([buf, data]);
                const { frames, remainder } = (0, protocol_1.extractFrames)(buf);
                buf = remainder;
                for (const f of frames) {
                    const updated = this.processFrame(f);
                    if (updated === 'status')
                        gotStatus = true;
                    if (updated === 'lights')
                        gotLights = true;
                }
                if (actionDone && gotStatus && gotLights) {
                    finish();
                }
            });
            sock.on('error', (err) => {
                finish(err);
            });
            sock.on('close', () => {
                if (!settled) {
                    if (connected && actionDone && gotStatus) {
                        finish();
                    }
                    else {
                        finish(new Error('Spa closed TCP connection unexpectedly'));
                    }
                }
            });
        });
    }
    handleData(chunk) {
        this.rxBuf = Buffer.concat([this.rxBuf, chunk]);
        const { frames, remainder } = (0, protocol_1.extractFrames)(this.rxBuf);
        this.rxBuf = remainder;
        let parsedAny = false;
        for (const f of frames) {
            if (this.processFrame(f)) {
                parsedAny = true;
            }
        }
        return parsedAny;
    }
    processFrame(frame) {
        const status = (0, protocol_1.parseStatusFrame)(frame);
        if (status) {
            this.state = { ...this.state, status };
            this.emit('update', this.state);
            return 'status';
        }
        const lights = (0, protocol_1.parseLightFrame)(frame);
        if (lights) {
            this.state = { ...this.state, lights };
            this.emit('update', this.state);
            return 'lights';
        }
        return null;
    }
    sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }
}
exports.SundanceClient = SundanceClient;
//# sourceMappingURL=sundanceClient.js.map