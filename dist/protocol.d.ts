export declare const FRAME_DELIMITER = 126;
export declare const PUMP_CODE: {
    readonly JET_1: 4;
    readonly JET_2: 5;
    readonly JET_3: 6;
    readonly BLOWER: 12;
    readonly FILTER_BOOST: 13;
};
export declare const HEAT_MODE: {
    readonly AUTO: 0;
    readonly ECO: 1;
    readonly DAY: 2;
};
export type HeatModeValue = (typeof HEAT_MODE)[keyof typeof HEAT_MODE];
export declare const LIGHT_COLOR: {
    readonly OFF: 0;
    readonly WHITE: 1;
    readonly BLUE: 2;
    readonly GREEN: 3;
    readonly ORANGE: 5;
    readonly RED: 6;
    readonly VIOLET: 7;
    readonly AQUA: 9;
    readonly SLOW_BLEND: 127;
    readonly BLEND: 128;
};
export declare const MAINTENANCE_MAX_DAYS: {
    readonly CLEARRAY: 365;
    readonly WATER: 180;
    readonly OUTER_FILTER: 180;
    readonly INNER_FILTER: 90;
};
export interface MaintenanceTimers {
    clearRayDays: number;
    waterDays: number;
    outerFilterDays: number;
    innerFilterDays: number;
}
export interface SpaStatus {
    hour: number;
    minute: number;
    currentTempF: number;
    targetTempF: number;
    circPumpOn: boolean;
    jet1On: boolean;
    jet2On: boolean;
    jet3On: boolean;
    blowerOn: boolean;
    heating: boolean;
    filterBoostOn: boolean;
    primaryFilterOn: boolean;
    uvOn: boolean;
    heatMode: HeatModeValue;
    errorCode: number;
    maintenance: MaintenanceTimers;
    rawStatusHex: string;
}
export interface LightStatus {
    on: boolean;
    blendOn: boolean;
    colorCode: number;
    brightness: number;
    r: number;
    g: number;
    b: number;
    rawLightHex: string;
}
export interface CombinedSpaState {
    status?: SpaStatus;
    lights?: LightStatus;
}
/**
 * Balboa/Sundance CRC-8 (poly=0x07, init=0x02, xorOut=0x02).
 */
export declare function calcCrc8(data: Buffer): number;
/**
 * Wrap a payload (starting at address byte, e.g. [0x0a, 0xbf, 0x17, 0x04])
 * into a 0x7e-delimited frame with length and CRC-8.
 */
export declare function buildFrame(payload: number[]): Buffer;
export declare function buildToggleCommand(code: number): Buffer;
export declare function buildSetHeatModeCommand(mode: HeatModeValue): Buffer;
export declare function buildSetTempCommand(tempF: number): Buffer;
export declare function quantizeBrightness(percent: number): number;
export declare function buildLightBrightnessCommand(percent: number): Buffer;
export declare function buildLightColorCommand(colorCode: number): Buffer;
/**
 * Map HomeKit Hue (0..360) and Saturation (0..100) to the nearest Sundance color preset.
 */
export declare function hueToLightColorCode(hue: number, saturation: number): number;
export declare function lightColorCodeToHueSat(code: number): {
    hue: number;
    saturation: number;
};
export declare function fToC(f: number): number;
export declare function cToF(c: number): number;
/**
 * Returns true if the error code represents an operational/hardware fault
 * (as opposed to 0 = OK or 1/2/3/21 = routine maintenance reminders).
 */
export declare function isFaultErrorCode(code: number): boolean;
export declare function describeErrorCode(code: number): string;
export declare function daysToLifePercent(daysRemaining: number, maxDays: number): number;
/**
 * Extract valid 0x7e-delimited frames from a rolling buffer.
 */
export declare function extractFrames(buf: Buffer): {
    frames: Buffer[];
    remainder: Buffer;
};
/**
 * Parse Sundance/ProLink status frame: 7e 25 ff af 16 ... <crc> 7e
 */
export declare function parseStatusFrame(frame: Buffer): SpaStatus | null;
/**
 * Parse Sundance/ProLink lighting frame: 7e 21 ff af 23 ... <crc> 7e
 */
export declare function parseLightFrame(frame: Buffer): LightStatus | null;
