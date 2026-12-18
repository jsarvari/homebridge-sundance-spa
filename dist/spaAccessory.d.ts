import { PlatformAccessory } from 'homebridge';
import { SundanceSpaConfig, SundanceSpaPlatform } from './platform';
import { SundanceClient } from './sundanceClient';
export declare class SundanceSpaAccessory {
    private readonly platform;
    private readonly accessory;
    private readonly client;
    private readonly config;
    private readonly thermostatService;
    private readonly jet1Service?;
    private readonly jet2Service?;
    private readonly jet3Service?;
    private readonly blowerService?;
    private readonly lightService?;
    private readonly persistentConnService?;
    private pendingHue;
    private pendingSat;
    private lastNonZeroBrightness;
    private colorDebounceTimer?;
    constructor(platform: SundanceSpaPlatform, accessory: PlatformAccessory, client: SundanceClient, config: SundanceSpaConfig);
    private getCurrentDimmerLevel;
    /**
     * HomeKit sends Hue and Saturation as two separate characteristic writes milliseconds apart.
     * Debounce them into one color command while preserving the current dimmer level.
     */
    private scheduleColorUpdate;
    private setupToggleSwitch;
    private pushStateUpdate;
}
