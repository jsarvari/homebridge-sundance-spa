import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { LIGHT_COLOR, PUMP_CODE, buildFrame, extractFrames } from '../protocol';
import { SundanceClient, computeBackoffDelayMs } from '../sundanceClient';

test('computeBackoffDelayMs grows exponentially, caps at maxDelayMs, and never stops', () => {
  const policy = { initialDelayMs: 5_000, maxDelayMs: 60_000, multiplier: 2 };
  assert.equal(computeBackoffDelayMs(1, policy, 0), 5_000);
  assert.equal(computeBackoffDelayMs(2, policy, 0), 10_000);
  assert.equal(computeBackoffDelayMs(3, policy, 0), 20_000);
  assert.equal(computeBackoffDelayMs(4, policy, 0), 40_000);
  assert.equal(computeBackoffDelayMs(5, policy, 0), 60_000);
  // Still keeps retrying cleanly well beyond 5 failures
  assert.equal(computeBackoffDelayMs(50, policy, 0), 60_000);
  assert.equal(computeBackoffDelayMs(500, policy, 0), 60_000);

  // Jitter stays within +/-15%
  const low = computeBackoffDelayMs(2, policy, -1);
  const high = computeBackoffDelayMs(2, policy, 1);
  assert.equal(low, 8_500);
  assert.equal(high, 11_500);
});

test('sendLightColor preserves dimmer level if spa resets brightness to 100%', async () => {
  const receivedFrames: Buffer[] = [];
  const statusFrame = Buffer.from(
    '7e25ffaf160f34700c1a420062fa6102160102000064011e013b0082008200280000000000bc7e',
    'hex',
  );
  // Simulated light frame where spa reports 100% red after color command
  const redAt100Frame = Buffer.from(
    '7e21ffaf23060064ff000000000000000000000000000000000000000000000000667e',
    'hex',
  );
  // Simulated light frame after dimmer restored to 60%
  const redAt60Frame = buildFrame([
    0xff, 0xaf, 0x23, 0x06, 0x00, 0x3c, 0xff, 0x00, 0x00,
    ...new Array(22).fill(0),
  ]);

  const server = net.createServer((sock) => {
    sock.write(statusFrame);
    sock.on('data', (chunk) => {
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const { frames } = extractFrames(data);
      for (const f of frames) {
        receivedFrames.push(f);
        if (f[4] === 0x21 && f[5] === 0x1f) {
          // Color command received -> simulate spa jumping brightness to 100%
          sock.write(redAt100Frame);
        } else if (f[4] === 0x21 && f[5] === 0x2f) {
          // Brightness restore received -> report 60%
          sock.write(redAt60Frame);
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as net.AddressInfo;

  const client = new SundanceClient({
    host: '127.0.0.1',
    port: addr.port,
    pollIntervalSeconds: 30,
    persistentConnection: false,
    connectTimeoutMs: 3_000,
    retryPolicy: { commandMaxRetries: 0 },
  });

  try {
    await client.sendLightColor(LIGHT_COLOR.RED, 60);
    assert.equal(receivedFrames.length, 2, 'Should send color command then restore 60% brightness');
    assert.equal(receivedFrames[0][5], 0x1f); // color command
    assert.equal(receivedFrames[0][6], LIGHT_COLOR.RED);
    assert.equal(receivedFrames[1][5], 0x2f); // brightness command
    assert.equal(receivedFrames[1][11], 60); // restored to 60%
    assert.equal(client.getState().lights?.brightness, 60);
  } finally {
    client.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('stale persistent socket is recycled before sending command and runtime toggle works', async () => {
  let connectionCount = 0;
  let commandReceivedOnConn = 0;
  const statusFrame = Buffer.from(
    '7e25ffaf160f34700c1a420062fa6102160102000064011e013b0082008200280000000000bc7e',
    'hex',
  );
  const lightFrame = Buffer.from(
    '7e21ffaf23000000000000000000000000000000000000000000000000000000006e7e',
    'hex',
  );

  const server = net.createServer((sock) => {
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
      const { frames } = extractFrames(data);
      if (frames.length > 0) {
        commandReceivedOnConn = myConn;
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as net.AddressInfo;

  const client = new SundanceClient({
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
    assert.equal(client.isPersistentConnection(), true);

    // Conn 1 has sent 0 frames, so it is considered stale -> sendToggle must recycle & send on Conn 2
    await client.sendToggle(PUMP_CODE.JET_1);
    assert.ok(commandReceivedOnConn >= 2, `Expected command on fresh connection (>=2), got ${commandReceivedOnConn}`);

    // Runtime toggle off releases persistent mode cleanly
    client.setPersistentConnection(false);
    assert.equal(client.isPersistentConnection(), false);
  } finally {
    client.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
