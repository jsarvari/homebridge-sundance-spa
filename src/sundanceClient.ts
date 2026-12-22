import { EventEmitter } from 'events';
import net from 'net';
import {
  CombinedSpaState,
  HeatModeValue,
  buildLightBrightnessCommand,
  buildLightColorCommand,
  buildSetHeatModeCommand,
  buildSetTempCommand,
  buildToggleCommand,
  extractFrames,
  parseLightFrame,
  parseStatusFrame,
  quantizeBrightness,
} from './protocol';

export interface RetryBackoffPolicy {
  initialDelayMs: number;
  maxDelayMs: number;
  multiplier: number;
  commandMaxRetries: number;
}

export const DEFAULT_RETRY_POLICY: RetryBackoffPolicy = {
  initialDelayMs: 5_000,
  maxDelayMs: 300_000,
  multiplier: 2,
  commandMaxRetries: 3,
};

/**
 * Compute capped exponential backoff delay with optional +/-15% jitter.
 * Never returns Infinity or stops retrying — always caps at maxDelayMs.
 */
export function computeBackoffDelayMs(
  consecutiveFailures: number,
  policy: Pick<RetryBackoffPolicy, 'initialDelayMs' | 'maxDelayMs' | 'multiplier'>,
  jitterFactor = 0,
): number {
  const attempt = Math.max(1, consecutiveFailures);
  const mult = Math.max(1, policy.multiplier);
  const raw = policy.initialDelayMs * Math.pow(mult, attempt - 1);
  const capped = Math.min(policy.maxDelayMs, raw);
  const jitter = capped * 0.15 * jitterFactor; // jitterFactor in [-1, 1]
  return Math.max(500, Math.round(capped + jitter));
}

export interface SundanceClientOptions {
  host: string;
  port: number;
  pollIntervalSeconds: number;
  persistentConnection: boolean;
  connectTimeoutMs?: number;
  inactivityTimeoutMs?: number;
  freshnessWindowMs?: number;
  quietReconnectLogs?: boolean;
  retryPolicy?: Partial<RetryBackoffPolicy>;
  log?: {
    info: (msg: string) => void;
    warn: (msg: string) => void;
    error: (msg: string) => void;
    debug: (msg: string) => void;
  };
}

export class SundanceClient extends EventEmitter {
  private state: CombinedSpaState = {};
  private pollTimer?: NodeJS.Timeout;
  private reconnectTimer?: NodeJS.Timeout;
  private socket?: net.Socket;
  private rxBuf: Buffer = Buffer.alloc(0);
  private opQueue: Promise<void> = Promise.resolve();
  private stopped = false;
  private persistentMode: boolean;
  private lastFrameAt = 0;
  private consecutiveFailures = 0;
  private hasConnectedOnce = false;
  private readonly retryPolicy: RetryBackoffPolicy;
  private readonly freshnessWindowMs: number;
  private readonly quietReconnectLogs: boolean;

  constructor(private readonly options: SundanceClientOptions) {
    super();
    this.persistentMode = options.persistentConnection;
    this.freshnessWindowMs = options.freshnessWindowMs ?? 3_000;
    this.quietReconnectLogs = options.quietReconnectLogs ?? true;
    this.retryPolicy = {
      ...DEFAULT_RETRY_POLICY,
      ...options.retryPolicy,
    };
  }

  public getState(): CombinedSpaState {
    return this.state;
  }

  public getConsecutiveFailures(): number {
    return this.consecutiveFailures;
  }

  public isPersistentConnection(): boolean {
    return this.persistentMode;
  }

  /**
   * Dynamically enable or disable persistent TCP connection at runtime
   * (e.g. from the optional HomeKit switch) so users can release port 4257
   * for the SunSmart 2.0 mobile app without restarting Homebridge.
   */
  public setPersistentConnection(enabled: boolean): void {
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
    } else {
      this.options.log?.info(
        'Switching Sundance Spa client to polling mode (releasing TCP port 4257 for SunSmart 2.0 app).',
      );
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

  public start(): void {
    this.stopped = false;
    this.consecutiveFailures = 0;
    if (this.persistentMode) {
      this.connectPersistent();
    } else {
      this.scheduleNextPoll(0);
    }
  }

  public stop(): void {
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

  public async pollOnce(): Promise<CombinedSpaState> {
    return this.enqueue(async () => {
      await this.withTransientSocket(async () => {
        // Wait for status & light frames inside withTransientSocket
      });
      this.recordSuccess();
      return this.state;
    });
  }

  public async sendToggle(code: number): Promise<void> {
    await this.sendCommandWithRetry(buildToggleCommand(code));
  }

  public async sendSetHeatMode(mode: HeatModeValue): Promise<void> {
    await this.sendCommandWithRetry(buildSetHeatModeCommand(mode));
  }

  public async sendSetTempF(tempF: number): Promise<void> {
    await this.sendCommandWithRetry(buildSetTempCommand(tempF));
  }

  public async sendLightBrightness(percent: number): Promise<void> {
    await this.sendCommandWithRetry(buildLightBrightnessCommand(percent));
  }

  /**
   * Send a light color preset command while preserving the current dimmer level
   * (if the spa firmware resets brightness to 100% on color change, immediately
   * re-apply the previous quantized brightness in the same session).
   */
  public async sendLightColor(colorCode: number, preserveBrightness?: number): Promise<void> {
    const colorFrame = buildLightColorCommand(colorCode);
    const targetDimmer =
      preserveBrightness !== undefined && preserveBrightness > 0 && preserveBrightness < 100
        ? quantizeBrightness(preserveBrightness)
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
              await this.writeFrame(freshSock, buildLightBrightnessCommand(targetDimmer));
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
            await this.writeFrame(sock, buildLightBrightnessCommand(targetDimmer));
            await this.sleep(800);
          }
        } else {
          await this.sleep(750);
        }
      });
    });
  }

  private async sendCommandWithRetry(frame: Buffer): Promise<void> {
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
  private getFreshPersistentSocket(): net.Socket | undefined {
    if (!this.persistentMode || !this.socket || this.socket.destroyed || !this.socket.writable) {
      return undefined;
    }
    if (this.lastFrameAt === 0 || Date.now() - this.lastFrameAt > this.freshnessWindowMs) {
      return undefined;
    }
    return this.socket;
  }

  private recycleStalePersistentSocket(): void {
    if (this.persistentMode && this.socket && !this.socket.destroyed) {
      this.options.log?.debug(
        'Persistent spa socket appears stale (no recent frames); recycling before sending command.',
      );
      this.socket.destroy();
      this.socket = undefined;
      this.lastFrameAt = 0;
    }
  }

  private writeFrame(sock: net.Socket, frame: Buffer): Promise<void> {
    return new Promise((resolve, reject) => {
      sock.write(frame, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  /**
   * Retry a user-initiated HomeKit command up to commandMaxRetries times with short backoff.
   * Failing a single command NEVER disables background polling or reconnection.
   */
  private async executeWithCommandRetry(op: () => Promise<void>): Promise<void> {
    const maxAttempts = 1 + Math.max(0, this.retryPolicy.commandMaxRetries);
    let lastErr: Error | undefined;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await this.enqueue(op);
        this.recordSuccess();
        return;
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        if (attempt < maxAttempts && !this.stopped) {
          const delayMs = Math.min(
            5_000,
            computeBackoffDelayMs(attempt, {
              initialDelayMs: Math.min(1_500, this.retryPolicy.initialDelayMs),
              maxDelayMs: 5_000,
              multiplier: this.retryPolicy.multiplier,
            }),
          );
          this.options.log?.debug(
            `Spa command attempt ${attempt}/${maxAttempts} failed (${lastErr.message}); retrying in ${delayMs}ms`,
          );
          await this.sleep(delayMs);
        }
      }
    }

    this.options.log?.warn(
      `Spa command failed after ${maxAttempts} attempt(s): ${lastErr?.message ?? 'unknown error'}`,
    );
    throw lastErr;
  }

  private scheduleNextPoll(delayMs: number): void {
    if (this.stopped || this.persistentMode) return;
    if (this.pollTimer) clearTimeout(this.pollTimer);

    this.pollTimer = setTimeout(async () => {
      this.pollTimer = undefined;
      if (this.stopped || this.persistentMode) return;

      try {
        await this.pollOnce();
        this.scheduleNextPoll(this.options.pollIntervalSeconds * 1000);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const nextDelayMs = this.recordFailure(msg);
        this.scheduleNextPoll(nextDelayMs);
      }
    }, delayMs);
  }

  private recordSuccess(): void {
    const hadFailures = this.consecutiveFailures;
    this.consecutiveFailures = 0;
    this.hasConnectedOnce = true;

    if (hadFailures > 0) {
      const msg = `Recovered connection to Sundance Spa at ${this.options.host}:${this.options.port} after ${hadFailures} failed attempt(s).`;
      if (!this.quietReconnectLogs || hadFailures >= 5) {
        this.options.log?.info(msg);
      } else {
        this.options.log?.debug(msg);
      }
    }
  }

  private recordFailure(reason: string): number {
    this.consecutiveFailures += 1;
    const jitter = Math.random() * 2 - 1; // [-1, 1]
    const nextDelayMs = computeBackoffDelayMs(this.consecutiveFailures, this.retryPolicy, jitter);
    const delaySec = Math.round(nextDelayMs / 1000);

    const shouldWarn = this.quietReconnectLogs
      ? this.consecutiveFailures === 5 || (this.consecutiveFailures > 5 && (this.consecutiveFailures - 5) % 10 === 0)
      : this.consecutiveFailures === 1 || this.consecutiveFailures % 10 === 0;

    if (shouldWarn) {
      this.options.log?.warn(
        `Unable to reach Sundance Spa (${reason}) [attempt #${this.consecutiveFailures}]. Will keep retrying (next attempt in ${delaySec}s).`,
      );
    } else {
      this.options.log?.debug(
        `Spa connection attempt #${this.consecutiveFailures} failed (${reason}); next retry in ${delaySec}s.`,
      );
    }
    return nextDelayMs;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.opQueue.then(fn, fn);
    this.opQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private connectPersistent(): void {
    if (this.stopped || !this.persistentMode) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }

    const inactivityMs = this.options.inactivityTimeoutMs ?? 15_000;
    let receivedFrame = false;

    const sock = net.createConnection({ host: this.options.host, port: this.options.port });
    this.socket = sock;
    this.rxBuf = Buffer.alloc(0);
    this.lastFrameAt = 0;

    sock.setKeepAlive(true, 10_000);
    sock.setTimeout(inactivityMs);

    sock.on('connect', () => {
      const msg = `Connected persistently to Sundance Spa at ${this.options.host}:${this.options.port}`;
      if (!this.quietReconnectLogs || !this.hasConnectedOnce || this.consecutiveFailures >= 5) {
        this.options.log?.info(msg);
      } else {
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
      } else {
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

  private withTransientSocket(action: (sock: net.Socket) => Promise<void>): Promise<void> {
    const connectTimeoutMs = this.options.connectTimeoutMs ?? 8_000;
    return new Promise((resolve, reject) => {
      let settled = false;
      let gotStatus = false;
      let gotLights = false;
      let actionDone = false;
      let connected = false;
      let buf: Buffer = Buffer.alloc(0);

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        sock.destroy();
        if (err) reject(err);
        else resolve();
      };

      const sock = net.createConnection({ host: this.options.host, port: this.options.port });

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
            if (gotStatus && gotLights) finish();
          })
          .catch((err) => finish(err instanceof Error ? err : new Error(String(err))));
      });

      sock.on('data', (chunk) => {
        const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        buf = Buffer.concat([buf, data]);
        const { frames, remainder } = extractFrames(buf);
        buf = remainder;
        for (const f of frames) {
          const updated = this.processFrame(f);
          if (updated === 'status') gotStatus = true;
          if (updated === 'lights') gotLights = true;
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
          } else {
            finish(new Error('Spa closed TCP connection unexpectedly'));
          }
        }
      });
    });
  }

  private handleData(chunk: Buffer): boolean {
    this.rxBuf = Buffer.concat([this.rxBuf, chunk]);
    const { frames, remainder } = extractFrames(this.rxBuf);
    this.rxBuf = remainder;
    let parsedAny = false;
    for (const f of frames) {
      if (this.processFrame(f)) {
        parsedAny = true;
      }
    }
    return parsedAny;
  }

  private processFrame(frame: Buffer): 'status' | 'lights' | null {
    const status = parseStatusFrame(frame);
    if (status) {
      this.state = { ...this.state, status };
      this.emit('update', this.state);
      return 'status';
    }
    const lights = parseLightFrame(frame);
    if (lights) {
      this.state = { ...this.state, lights };
      this.emit('update', this.state);
      return 'lights';
    }
    return null;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
