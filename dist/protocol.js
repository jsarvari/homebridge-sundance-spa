"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAINTENANCE_MAX_DAYS = exports.LIGHT_COLOR = exports.HEAT_MODE = exports.PUMP_CODE = exports.FRAME_DELIMITER = void 0;
exports.calcCrc8 = calcCrc8;
exports.buildFrame = buildFrame;
exports.buildToggleCommand = buildToggleCommand;
exports.buildSetHeatModeCommand = buildSetHeatModeCommand;
exports.buildSetTempCommand = buildSetTempCommand;
exports.quantizeBrightness = quantizeBrightness;
exports.buildLightBrightnessCommand = buildLightBrightnessCommand;
exports.buildLightColorCommand = buildLightColorCommand;
exports.hueToLightColorCode = hueToLightColorCode;
exports.lightColorCodeToHueSat = lightColorCodeToHueSat;
exports.fToC = fToC;
exports.cToF = cToF;
exports.isFaultErrorCode = isFaultErrorCode;
exports.describeErrorCode = describeErrorCode;
exports.daysToLifePercent = daysToLifePercent;
exports.extractFrames = extractFrames;
exports.parseStatusFrame = parseStatusFrame;
exports.parseLightFrame = parseLightFrame;
exports.FRAME_DELIMITER = 0x7e;
exports.PUMP_CODE = {
    JET_1: 0x04,
    JET_2: 0x05,
    JET_3: 0x06,
    BLOWER: 0x0c,
    FILTER_BOOST: 0x0d,
};
exports.HEAT_MODE = {
    AUTO: 0x00,
    ECO: 0x01,
    DAY: 0x02,
};
exports.LIGHT_COLOR = {
    OFF: 0x00,
    WHITE: 0x01,
    BLUE: 0x02,
    GREEN: 0x03,
    ORANGE: 0x05,
    RED: 0x06,
    VIOLET: 0x07,
    AQUA: 0x09,
    SLOW_BLEND: 0x7f,
    BLEND: 0x80,
};
exports.MAINTENANCE_MAX_DAYS = {
    CLEARRAY: 365,
    WATER: 180,
    OUTER_FILTER: 180,
    INNER_FILTER: 90,
};
/**
 * Balboa/Sundance CRC-8 (poly=0x07, init=0x02, xorOut=0x02).
 */
function calcCrc8(data) {
    let crc = 0x02;
    for (let i = 0; i < data.length; i++) {
        crc ^= data[i];
        for (let bit = 0; bit < 8; bit++) {
            crc = (crc & 0x80) ? (((crc << 1) ^ 0x07) & 0xff) : ((crc << 1) & 0xff);
        }
    }
    return (crc ^ 0x02) & 0xff;
}
/**
 * Wrap a payload (starting at address byte, e.g. [0x0a, 0xbf, 0x17, 0x04])
 * into a 0x7e-delimited frame with length and CRC-8.
 */
function buildFrame(payload) {
    const length = payload.length + 2; // includes length byte + crc byte
    const body = Buffer.from([length, ...payload]);
    const crc = calcCrc8(body);
    return Buffer.concat([Buffer.from([exports.FRAME_DELIMITER]), body, Buffer.from([crc, exports.FRAME_DELIMITER])]);
}
function buildToggleCommand(code) {
    return buildFrame([0x0a, 0xbf, 0x17, code & 0xff]);
}
function buildSetHeatModeCommand(mode) {
    return buildFrame([0x0a, 0xbf, 0x1a, mode & 0xff]);
}
function buildSetTempCommand(tempF) {
    const clamped = Math.max(60, Math.min(104, Math.round(tempF)));
    return buildFrame([0x0a, 0xbf, 0x20, clamped]);
}
function quantizeBrightness(percent) {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    if (clamped === 0)
        return 0;
    // Sundance/ProLink supports 20, 40, 60, 80, 100
    const steps = [20, 40, 60, 80, 100];
    let best = steps[0];
    for (const s of steps) {
        if (Math.abs(clamped - s) < Math.abs(clamped - best)) {
            best = s;
        }
    }
    return best;
}
function buildLightBrightnessCommand(percent) {
    const level = quantizeBrightness(percent);
    return buildFrame([0x0a, 0xbf, 0x21, 0x2f, 0x01, 0x00, 0x00, 0x00, 0x00, level, 0x00]);
}
function buildLightColorCommand(colorCode) {
    return buildFrame([0x0a, 0xbf, 0x21, 0x1f, colorCode & 0xff, 0x00, 0x00, 0x00, 0x00, 0xff, 0x00]);
}
/**
 * Map HomeKit Hue (0..360) and Saturation (0..100) to the nearest Sundance color preset.
 */
function hueToLightColorCode(hue, saturation) {
    if (saturation < 20)
        return exports.LIGHT_COLOR.WHITE;
    const h = ((hue % 360) + 360) % 360;
    if (h < 20 || h >= 330)
        return exports.LIGHT_COLOR.RED;
    if (h < 60)
        return exports.LIGHT_COLOR.ORANGE;
    if (h < 155)
        return exports.LIGHT_COLOR.GREEN;
    if (h < 205)
        return exports.LIGHT_COLOR.AQUA;
    if (h < 260)
        return exports.LIGHT_COLOR.BLUE;
    return exports.LIGHT_COLOR.VIOLET;
}
function lightColorCodeToHueSat(code) {
    switch (code) {
        case exports.LIGHT_COLOR.RED:
            return { hue: 0, saturation: 100 };
        case exports.LIGHT_COLOR.ORANGE:
            return { hue: 30, saturation: 100 };
        case exports.LIGHT_COLOR.GREEN:
            return { hue: 120, saturation: 100 };
        case exports.LIGHT_COLOR.AQUA:
            return { hue: 180, saturation: 100 };
        case exports.LIGHT_COLOR.BLUE:
            return { hue: 240, saturation: 100 };
        case exports.LIGHT_COLOR.VIOLET:
            return { hue: 285, saturation: 100 };
        case exports.LIGHT_COLOR.WHITE:
        default:
            return { hue: 0, saturation: 0 };
    }
}
function fToC(f) {
    return Math.round((((f - 32) * 5) / 9) * 10) / 10;
}
function cToF(c) {
    return Math.round((c * 9) / 5 + 32);
}
/**
 * Returns true if the error code represents an operational/hardware fault
 * (as opposed to 0 = OK or 1/2/3/21 = routine maintenance reminders).
 */
function isFaultErrorCode(code) {
    if (code === 0 || code === 1 || code === 2 || code === 3 || code === 21) {
        return false;
    }
    // Codes 4..10 and 14 are treated as invalid/ignored by the ProLink app
    if ((code >= 4 && code <= 10) || code === 14) {
        return false;
    }
    return code >= 11 && code <= 32;
}
function describeErrorCode(code) {
    switch (code) {
        case 0:
            return 'OK';
        case 1:
            return 'Clean or replace ProClarity / ProClear filters';
        case 2:
            return 'Drain and refill spa water';
        case 3:
            return 'Replace ClearRay UV bulb';
        case 11:
            return 'Flow switch malfunctioning open (heater disabled)';
        case 12:
            return 'Flow switch malfunctioning closed (heater disabled)';
        case 13:
        case 15:
        case 16:
        case 17:
        case 18:
            return 'Temperature sensor fault (heater disabled)';
        case 19:
        case 20:
            return 'Controller temperature exceeded limits';
        case 21:
            return 'Replace ProClarity Depth filter';
        case 22:
        case 23:
        case 28:
        case 29:
            return 'Water temperature above safe limits (spa deactivated)';
        case 24:
            return 'Shorted flow switch on start-up';
        case 25:
            return 'Shorted flow switch and freeze condition detected';
        case 26:
            return 'Spa water >20°F below setpoint (heating)';
        case 27:
            return 'Potential freeze condition detected';
        case 30:
        case 31:
            return 'Light sensor fault';
        case 32:
            return 'Stereo communication fault';
        default:
            return `Unknown error code (${code})`;
    }
}
function daysToLifePercent(daysRemaining, maxDays) {
    if (maxDays <= 0)
        return 0;
    return Math.max(0, Math.min(100, Math.round((daysRemaining / maxDays) * 100)));
}
/**
 * Extract valid 0x7e-delimited frames from a rolling buffer.
 */
function extractFrames(buf) {
    const frames = [];
    let offset = 0;
    while (offset < buf.length) {
        const start = buf.indexOf(exports.FRAME_DELIMITER, offset);
        if (start === -1) {
            return { frames, remainder: Buffer.alloc(0) };
        }
        if (start + 2 > buf.length) {
            return { frames, remainder: buf.subarray(start) };
        }
        const len = buf[start + 1];
        if (len < 5 || len > 128) {
            offset = start + 1;
            continue;
        }
        const end = start + len + 1;
        if (end >= buf.length) {
            return { frames, remainder: buf.subarray(start) };
        }
        if (buf[end] === exports.FRAME_DELIMITER) {
            const frame = buf.subarray(start, end + 1);
            const expectedCrc = frame[frame.length - 2];
            const computedCrc = calcCrc8(frame.subarray(1, frame.length - 2));
            if (expectedCrc === computedCrc) {
                frames.push(Buffer.from(frame));
            }
            offset = end + 1;
        }
        else {
            offset = start + 1;
        }
    }
    return { frames, remainder: Buffer.alloc(0) };
}
/**
 * Parse Sundance/ProLink status frame: 7e 25 ff af 16 ... <crc> 7e
 */
function parseStatusFrame(frame) {
    if (frame.length < 39 || frame[2] !== 0xff || frame[3] !== 0xaf || frame[4] !== 0x16) {
        return null;
    }
    const modeByte = frame[10];
    const rawHeatMode = (modeByte >> 4) & 0x03;
    const heatMode = rawHeatMode === exports.HEAT_MODE.ECO
        ? exports.HEAT_MODE.ECO
        : rawHeatMode === exports.HEAT_MODE.DAY
            ? exports.HEAT_MODE.DAY
            : exports.HEAT_MODE.AUTO;
    const pumpsByte = frame[15];
    const flagsByte = frame[16];
    return {
        hour: frame[5],
        minute: frame[6],
        currentTempF: frame[12],
        targetTempF: frame[14],
        circPumpOn: (pumpsByte & 0x03) !== 0,
        jet1On: (pumpsByte & 0x0c) !== 0,
        jet2On: (pumpsByte & 0x30) !== 0,
        jet3On: (pumpsByte & 0xc0) !== 0,
        blowerOn: (flagsByte & 0x08) !== 0,
        heating: (flagsByte & 0x01) !== 0,
        uvOn: (flagsByte & 0x06) !== 0,
        primaryFilterOn: (flagsByte & 0x10) !== 0,
        filterBoostOn: (flagsByte & 0x60) !== 0,
        heatMode,
        errorCode: frame[11],
        maintenance: {
            clearRayDays: frame.readUInt16BE(24),
            waterDays: frame.readUInt16BE(26),
            outerFilterDays: frame.readUInt16BE(28),
            innerFilterDays: frame.readUInt16BE(30),
        },
        rawStatusHex: frame.toString('hex'),
    };
}
/**
 * Parse Sundance/ProLink lighting frame: 7e 21 ff af 23 ... <crc> 7e
 */
function parseLightFrame(frame) {
    if (frame.length < 35 || frame[2] !== 0xff || frame[3] !== 0xaf || frame[4] !== 0x23) {
        return null;
    }
    const colorCode = frame[5];
    const brightness = frame[7];
    const r = frame[8];
    const g = frame[9];
    const b = frame[10];
    return {
        on: brightness > 0 || colorCode !== 0,
        blendOn: (colorCode === exports.LIGHT_COLOR.BLEND || colorCode === exports.LIGHT_COLOR.SLOW_BLEND) && brightness > 0,
        colorCode,
        brightness,
        r,
        g,
        b,
        rawLightHex: frame.toString('hex'),
    };
}
//# sourceMappingURL=protocol.js.map