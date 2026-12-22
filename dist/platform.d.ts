import { API, Characteristic, DynamicPlatformPlugin, Logger, PlatformAccessory, PlatformConfig, Service } from 'homebridge';
export declare const PLUGIN_NAME = "homebridge-sundance-spa";
export declare const PLATFORM_NAME = "SundanceSpa";
export interface SundanceSpaConfig extends PlatformConfig {
    name: string;
    host: string;
    port?: number;
    pollIntervalSeconds?: number;
    persistentConnection?: boolean;
    showPersistentConnectionSwitch?: boolean;
    connectTimeoutSeconds?: number;
    retryInitialDelaySeconds?: number;
    retryMaxDelaySeconds?: number;
    retryBackoffMultiplier?: number;
    commandMaxRetries?: number;
    quietReconnectLogs?: boolean;
    hasJet1?: boolean;
    hasJet2?: boolean;
    hasJet3?: boolean;
    hasBlower?: boolean;
    hasLights?: boolean;
    hasFilterBoost?: boolean;
    hasHeatMode?: boolean;
    hasErrorSensor?: boolean;
    hasFilterMaintenance?: boolean;
    hasLightBlend?: boolean;
}
export declare class SundanceSpaPlatform implements DynamicPlatformPlugin {
    readonly log: Logger;
    readonly config: PlatformConfig;
    readonly api: API;
    readonly Service: typeof Service;
    readonly Characteristic: typeof Characteristic;
    readonly accessories: PlatformAccessory[];
    private client?;
    constructor(log: Logger, config: PlatformConfig, api: API);
    configureAccessory(accessory: PlatformAccessory): void;
    private discoverDevices;
}
