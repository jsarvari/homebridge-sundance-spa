"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SundanceSpaPlatform = exports.PLATFORM_NAME = exports.PLUGIN_NAME = void 0;
const sundanceClient_1 = require("./sundanceClient");
const spaAccessory_1 = require("./spaAccessory");
exports.PLUGIN_NAME = 'homebridge-sundance-spa';
exports.PLATFORM_NAME = 'SundanceSpa';
class SundanceSpaPlatform {
    log;
    config;
    api;
    Service;
    Characteristic;
    accessories = [];
    client;
    constructor(log, config, api) {
        this.log = log;
        this.config = config;
        this.api = api;
        this.Service = this.api.hap.Service;
        this.Characteristic = this.api.hap.Characteristic;
        this.api.on('didFinishLaunching', () => {
            this.discoverDevices();
        });
        this.api.on('shutdown', () => {
            this.client?.stop();
        });
    }
    configureAccessory(accessory) {
        this.accessories.push(accessory);
    }
    discoverDevices() {
        const cfg = this.config;
        if (!cfg.host) {
            this.log.error('Missing required "host" IP address in SundanceSpa config.');
            return;
        }
        const name = cfg.name || 'Sundance Spa';
        const port = cfg.port ?? 4257;
        const pollIntervalSeconds = Math.max(5, cfg.pollIntervalSeconds ?? 30);
        const persistentConnection = cfg.persistentConnection ?? false;
        const connectTimeoutMs = Math.max(2, cfg.connectTimeoutSeconds ?? 8) * 1000;
        this.client = new sundanceClient_1.SundanceClient({
            host: cfg.host,
            port,
            pollIntervalSeconds,
            persistentConnection,
            connectTimeoutMs,
            quietReconnectLogs: cfg.quietReconnectLogs ?? true,
            retryPolicy: {
                initialDelayMs: Math.max(1, cfg.retryInitialDelaySeconds ?? 5) * 1000,
                maxDelayMs: Math.max(10, cfg.retryMaxDelaySeconds ?? 300) * 1000,
                multiplier: Math.max(1, Math.min(5, cfg.retryBackoffMultiplier ?? 2)),
                commandMaxRetries: Math.max(0, Math.min(10, cfg.commandMaxRetries ?? 3)),
            },
            log: this.log,
        });
        const uuid = this.api.hap.uuid.generate(`sundance-spa:${cfg.host}:${port}`);
        let accessory = this.accessories.find((acc) => acc.UUID === uuid);
        if (!accessory) {
            this.log.info(`Adding new Sundance Spa accessory: ${name} (${cfg.host}:${port})`);
            accessory = new this.api.platformAccessory(name, uuid);
            new spaAccessory_1.SundanceSpaAccessory(this, accessory, this.client, cfg);
            this.api.registerPlatformAccessories(exports.PLUGIN_NAME, exports.PLATFORM_NAME, [accessory]);
        }
        else {
            this.log.info(`Restoring Sundance Spa accessory from cache: ${accessory.displayName}`);
            new spaAccessory_1.SundanceSpaAccessory(this, accessory, this.client, cfg);
        }
        this.client.start();
    }
}
exports.SundanceSpaPlatform = SundanceSpaPlatform;
//# sourceMappingURL=platform.js.map