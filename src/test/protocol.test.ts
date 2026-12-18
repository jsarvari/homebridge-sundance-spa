import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LIGHT_COLOR,
  PUMP_CODE,
  buildLightBrightnessCommand,
  buildLightColorCommand,
  buildSetTempCommand,
  buildToggleCommand,
  extractFrames,
  parseLightFrame,
  parseStatusFrame,
} from '../protocol';

test('parses live baseline status frame (97F/97F, ClearRay on, jets/blower off)', () => {
  const raw = Buffer.from(
    '7e25ffaf160f04700c1a420061fa610217010200006b011e013b0082008200280000000000367e',
    'hex',
  );
  const { frames } = extractFrames(raw);
  assert.equal(frames.length, 1);
  const status = parseStatusFrame(frames[0]);
  assert.ok(status);
  assert.equal(status.hour, 15);
  assert.equal(status.minute, 4);
  assert.equal(status.currentTempF, 97);
  assert.equal(status.targetTempF, 97);
  assert.equal(status.circPumpOn, true);
  assert.equal(status.jet1On, false);
  assert.equal(status.jet2On, false);
  assert.equal(status.blowerOn, false);
});

test('parses live Jet 1 on, Jet 2 on, and Blower on frames', () => {
  const jet1 = parseStatusFrame(
    Buffer.from('7e25ffaf160f09700c1a420062fa610a14010200006c011e013b0082008200280000000000437e', 'hex'),
  );
  assert.equal(jet1?.jet1On, true);
  assert.equal(jet1?.jet2On, false);
  assert.equal(jet1?.blowerOn, false);

  const jet2 = parseStatusFrame(
    Buffer.from('7e25ffaf160f09700c1a420062fa6122140102000069011e013b0082008200280000000000a17e', 'hex'),
  );
  assert.equal(jet2?.jet1On, false);
  assert.equal(jet2?.jet2On, true);

  const blower = parseStatusFrame(
    Buffer.from('7e25ffaf160f36700c1a420061fa61021c0102000064011e013b0082008200280000000000ca7e', 'hex'),
  );
  assert.equal(blower?.blowerOn, true);
});

test('parses live RGB lighting frames (100% red and 60% green)', () => {
  const red = parseLightFrame(
    Buffer.from('7e21ffaf23060064ff000000000000000000000000000000000000000000000000667e', 'hex'),
  );
  assert.ok(red);
  assert.equal(red.on, true);
  assert.equal(red.colorCode, LIGHT_COLOR.RED);
  assert.equal(red.brightness, 100);
  assert.deepEqual([red.r, red.g, red.b], [255, 0, 0]);

  const green = parseLightFrame(
    Buffer.from('7e21ffaf2303003c00ff0000000000000000000000000000000000000000000000a87e', 'hex'),
  );
  assert.ok(green);
  assert.equal(green.on, true);
  assert.equal(green.colorCode, LIGHT_COLOR.GREEN);
  assert.equal(green.brightness, 60);
  assert.deepEqual([green.r, green.g, green.b], [0, 255, 0]);
});

test('builds valid CRC-8 Sundance command frames', () => {
  assert.equal(buildToggleCommand(PUMP_CODE.JET_1).toString('hex'), '7e060abf17049c7e');
  assert.equal(buildSetTempCommand(98).toString('hex'), '7e060abf20623b7e');
  assert.equal(buildLightBrightnessCommand(60).length, 15);
  assert.equal(buildLightColorCommand(LIGHT_COLOR.RED).length, 15);
});
