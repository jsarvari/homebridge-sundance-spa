"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_test_1 = __importDefault(require("node:test"));
const protocol_1 = require("../protocol");
(0, node_test_1.default)('parses live baseline status frame (97F/97F, ClearRay on, jets/blower off)', () => {
    const raw = Buffer.from('7e25ffaf160f04700c1a420061fa610217010200006b011e013b0082008200280000000000367e', 'hex');
    const { frames } = (0, protocol_1.extractFrames)(raw);
    strict_1.default.equal(frames.length, 1);
    const status = (0, protocol_1.parseStatusFrame)(frames[0]);
    strict_1.default.ok(status);
    strict_1.default.equal(status.hour, 15);
    strict_1.default.equal(status.minute, 4);
    strict_1.default.equal(status.currentTempF, 97);
    strict_1.default.equal(status.targetTempF, 97);
    strict_1.default.equal(status.circPumpOn, true);
    strict_1.default.equal(status.jet1On, false);
    strict_1.default.equal(status.jet2On, false);
    strict_1.default.equal(status.blowerOn, false);
    strict_1.default.equal(status.heatMode, protocol_1.HEAT_MODE.AUTO);
    strict_1.default.equal(status.errorCode, 0);
    strict_1.default.equal(status.maintenance.clearRayDays, 315);
    strict_1.default.equal(status.maintenance.waterDays, 130);
    strict_1.default.equal(status.maintenance.outerFilterDays, 130);
    strict_1.default.equal(status.maintenance.innerFilterDays, 40);
});
(0, node_test_1.default)('parses live Jet 1 on, Jet 2 on, and Blower on frames', () => {
    const jet1 = (0, protocol_1.parseStatusFrame)(Buffer.from('7e25ffaf160f09700c1a420062fa610a14010200006c011e013b0082008200280000000000437e', 'hex'));
    strict_1.default.equal(jet1?.jet1On, true);
    strict_1.default.equal(jet1?.jet2On, false);
    strict_1.default.equal(jet1?.blowerOn, false);
    const jet2 = (0, protocol_1.parseStatusFrame)(Buffer.from('7e25ffaf160f09700c1a420062fa6122140102000069011e013b0082008200280000000000a17e', 'hex'));
    strict_1.default.equal(jet2?.jet1On, false);
    strict_1.default.equal(jet2?.jet2On, true);
    const blower = (0, protocol_1.parseStatusFrame)(Buffer.from('7e25ffaf160f36700c1a420061fa61021c0102000064011e013b0082008200280000000000ca7e', 'hex'));
    strict_1.default.equal(blower?.blowerOn, true);
});
(0, node_test_1.default)('parses live RGB lighting frames (100% red and 60% green)', () => {
    const red = (0, protocol_1.parseLightFrame)(Buffer.from('7e21ffaf23060064ff000000000000000000000000000000000000000000000000667e', 'hex'));
    strict_1.default.ok(red);
    strict_1.default.equal(red.on, true);
    strict_1.default.equal(red.colorCode, protocol_1.LIGHT_COLOR.RED);
    strict_1.default.equal(red.brightness, 100);
    strict_1.default.deepEqual([red.r, red.g, red.b], [255, 0, 0]);
    const green = (0, protocol_1.parseLightFrame)(Buffer.from('7e21ffaf2303003c00ff0000000000000000000000000000000000000000000000a87e', 'hex'));
    strict_1.default.ok(green);
    strict_1.default.equal(green.on, true);
    strict_1.default.equal(green.colorCode, protocol_1.LIGHT_COLOR.GREEN);
    strict_1.default.equal(green.brightness, 60);
    strict_1.default.deepEqual([green.r, green.g, green.b], [0, 255, 0]);
});
(0, node_test_1.default)('builds valid CRC-8 Sundance command frames', () => {
    strict_1.default.equal((0, protocol_1.buildToggleCommand)(protocol_1.PUMP_CODE.JET_1).toString('hex'), '7e060abf17049c7e');
    strict_1.default.equal((0, protocol_1.buildToggleCommand)(protocol_1.PUMP_CODE.FILTER_BOOST).toString('hex'), '7e060abf170da37e');
    const ecoCmd = (0, protocol_1.buildSetHeatModeCommand)(protocol_1.HEAT_MODE.ECO);
    strict_1.default.equal((0, protocol_1.extractFrames)(ecoCmd).frames.length, 1);
    strict_1.default.deepEqual([...ecoCmd.subarray(2, 6)], [0x0a, 0xbf, 0x1a, protocol_1.HEAT_MODE.ECO]);
    strict_1.default.equal((0, protocol_1.buildSetTempCommand)(98).toString('hex'), '7e060abf20623b7e');
    strict_1.default.equal((0, protocol_1.buildLightBrightnessCommand)(60).length, 15);
    strict_1.default.equal((0, protocol_1.buildLightColorCommand)(protocol_1.LIGHT_COLOR.RED).length, 15);
    strict_1.default.equal((0, protocol_1.buildLightColorCommand)(protocol_1.LIGHT_COLOR.BLEND)[6], protocol_1.LIGHT_COLOR.BLEND);
});
(0, node_test_1.default)('classifies fault codes and computes maintenance life percentage', () => {
    strict_1.default.equal((0, protocol_1.isFaultErrorCode)(0), false);
    strict_1.default.equal((0, protocol_1.isFaultErrorCode)(1), false); // filter reminder, not hardware fault
    strict_1.default.equal((0, protocol_1.isFaultErrorCode)(3), false); // ClearRay reminder
    strict_1.default.equal((0, protocol_1.isFaultErrorCode)(11), true); // flow switch fault
    strict_1.default.equal((0, protocol_1.isFaultErrorCode)(22), true); // overheat
    strict_1.default.match((0, protocol_1.describeErrorCode)(11), /Flow switch/i);
    strict_1.default.equal((0, protocol_1.daysToLifePercent)(315, protocol_1.MAINTENANCE_MAX_DAYS.CLEARRAY), 86);
    strict_1.default.equal((0, protocol_1.daysToLifePercent)(0, protocol_1.MAINTENANCE_MAX_DAYS.OUTER_FILTER), 0);
});
//# sourceMappingURL=protocol.test.js.map