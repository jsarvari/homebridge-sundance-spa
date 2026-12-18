"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_net_1 = __importDefault(require("node:net"));
const node_test_1 = __importDefault(require("node:test"));
const protocol_1 = require("../protocol");
const sundanceClient_1 = require("../sundanceClient");
(0, node_test_1.default)('computeBackoffDelayMs grows exponentially, caps at maxDelayMs, and never stops', () => {
    const policy = { initialDelayMs: 5_000, maxDelayMs: 60_000, multiplier: 2 };
    strict_1.default.equal((0, sundanceClient_1.computeBackoffDelayMs)(1, policy, 0), 5_000);
    strict_1.default.equal((0, sundanceClient_1.computeBackoffDelayMs)(2, policy, 0), 10_000);
    strict_1.default.equal((0, sundanceClient_1.computeBackoffDelayMs)(3, policy, 0), 20_000);
    strict_1.default.equal((0, sundanceClient_1.computeBackoffDelayMs)(4, policy, 0), 40_000);
    strict_1.default.equal((0, sundanceClient_1.computeBackoffDelayMs)(5, policy, 0), 60_000);
    // Still keeps retrying cleanly well beyond 5 failures
    strict_1.default.equal((0, sundanceClient_1.computeBackoffDelayMs)(50, policy, 0), 60_000);
    strict_1.default.equal((0, sundanceClient_1.computeBackoffDelayMs)(500, policy, 0), 60_000);
    // Jitter stays within +/-15%
    const low = (0, sundanceClient_1.computeBackoffDelayMs)(2, policy, -1);
    const high = (0, sundanceClient_1.computeBackoffDelayMs)(2, policy, 1);
    strict_1.default.equal(low, 8_500);
    strict_1.default.equal(high, 11_500);
});
(0, node_test_1.default)('sendLightColor preserves dimmer level if spa resets brightness to 100%', async () => {
    const receivedFrames = [];
    const statusFrame = Buffer.from('7e25ffaf160f34700c1a420062fa6102160102000064011e013b0082008200280000000000bc7e', 'hex');
    // Simulated light frame where spa reports 100% red after color command
    const redAt100Frame = Buffer.from('7e21ffaf23060064ff000000000000000000000000000000000000000000000000667e', 'hex');
    // Simulated light frame after dimmer restored to 60%
    const redAt60Frame = (0, protocol_1.buildFrame)([
        0xff, 0xaf, 0x23, 0x06, 0x00, 0x3c, 0xff, 0x00, 0x00,
        ...new Array(22).fill(0),
    ]);
    const server = node_net_1.default.createServer((sock) => {
        sock.write(statusFrame);
        sock.on('data', (chunk) => {
            const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            const { frames } = (0, protocol_1.extractFrames)(data);
            for (const f of frames) {
                receivedFrames.push(f);
                if (f[4] === 0x21 && f[5] === 0x1f) {
                    // Color command received -> simulate spa jumping brightness to 100%
                    sock.write(redAt100Frame);
                }
                else if (f[4] === 0x21 && f[5] === 0x2f) {
                    // Brightness restore received -> report 60%
                    sock.write(redAt60Frame);
                }
            }
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const client = new sundanceClient_1.SundanceClient({
        host: '127.0.0.1',
        port: addr.port,
        pollIntervalSeconds: 30,
        persistentConnection: false,
        connectTimeoutMs: 3_000,
        retryPolicy: { commandMaxRetries: 0 },
    });
    try {
        await client.sendLightColor(protocol_1.LIGHT_COLOR.RED, 60);
        strict_1.default.equal(receivedFrames.length, 2, 'Should send color command then restore 60% brightness');
        strict_1.default.equal(receivedFrames[0][5], 0x1f); // color command
        strict_1.default.equal(receivedFrames[0][6], protocol_1.LIGHT_COLOR.RED);
        strict_1.default.equal(receivedFrames[1][5], 0x2f); // brightness command
        strict_1.default.equal(receivedFrames[1][11], 60); // restored to 60%
        strict_1.default.equal(client.getState().lights?.brightness, 60);
    }
    finally {
        client.stop();
        await new Promise((resolve) => server.close(() => resolve()));
    }
});
(0, node_test_1.default)('stale persistent socket is recycled before sending command and runtime toggle works', async () => {
    let connectionCount = 0;
    let commandReceivedOnConn = 0;
    const statusFrame = Buffer.from('7e25ffaf160f34700c1a420062fa6102160102000064011e013b0082008200280000000000bc7e', 'hex');
    const lightFrame = Buffer.from('7e21ffaf23000000000000000000000000000000000000000000000000000000006e7e', 'hex');
    const server = node_net_1.default.createServer((sock) => {
        connectionCount += 1;
        const myConn = connectionCount;
        // Conn 1 sends nothing (simulates stale/silent persistent socket);
        // Conn 2+ sends normal status + light frames.
        if (myConn >= 2) {
            sock.write(statusFrame);
            sock.write(lightFrame);
        }
        sock.on('data', (chunk) => {
            const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            const { frames } = (0, protocol_1.extractFrames)(data);
            if (frames.length > 0) {
                commandReceivedOnConn = myConn;
            }
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const client = new sundanceClient_1.SundanceClient({
        host: '127.0.0.1',
        port: addr.port,
        pollIntervalSeconds: 60,
        persistentConnection: true,
        freshnessWindowMs: 200,
        connectTimeoutMs: 3_000,
        retryPolicy: { commandMaxRetries: 0, initialDelayMs: 5_000 },
    });
    try {
        client.start();
        await new Promise((r) => setTimeout(r, 150));
        strict_1.default.equal(client.isPersistentConnection(), true);
        // Conn 1 has sent 0 frames, so it is considered stale -> sendToggle must recycle & send on Conn 2
        await client.sendToggle(protocol_1.PUMP_CODE.JET_1);
        strict_1.default.ok(commandReceivedOnConn >= 2, `Expected command on fresh connection (>=2), got ${commandReceivedOnConn}`);
        // Runtime toggle off releases persistent mode cleanly
        client.setPersistentConnection(false);
        strict_1.default.equal(client.isPersistentConnection(), false);
    }
    finally {
        client.stop();
        await new Promise((resolve) => server.close(() => resolve()));
    }
});
//# sourceMappingURL=resilience.test.js.map