import {
  API,
  Characteristic,
  DynamicPlatformPlugin,
  Logger,
  PlatformAccessory,
  PlatformConfig,
  Service,
} from 'homebridge';
import { SundanceClient } from './sundanceClient';
import { SundanceSpaAccessory } from './spaAccessory';

export const PLUGIN_NAME = 'homebridge-sundance-spa';
export const PLATFORM_NAME = 'SundanceSpa';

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

export class SundanceSpaPlatform implements DynamicPlatformPlugin {
  public readonly Service: typeof Service;
  public readonly Characteristic: typeof Characteristic;
  public readonly accessories: PlatformAccessory[] = [];
  private client?: SundanceClient;

  constructor(
    public readonly log: Logger,
    public readonly config: PlatformConfig,
    public readonly api: API,
  ) {
    this.Service = this.api.hap.Service;
    this.Characteristic = this.api.hap.Characteristic;

    this.api.on('didFinishLaunching', () => {
      this.discoverDevices();
    });

    this.api.on('shutdown', () => {
      this.client?.stop();
    });
  }

  configureAccessory(accessory: PlatformAccessory): void {
    this.accessories.push(accessory);
  }

  private discoverDevices(): void {
    const cfg = this.config as SundanceSpaConfig;
    if (!cfg.host) {
      this.log.error('Missing required "host" IP address in SundanceSpa config.');
      return;
    }

    const name = cfg.name || 'Sundance Spa';
    const port = cfg.port ?? 4257;
    const pollIntervalSeconds = Math.max(5, cfg.pollIntervalSeconds ?? 30);
    const persistentConnection = cfg.persistentConnection ?? false;
    const connectTimeoutMs = Math.max(2, cfg.connectTimeoutSeconds ?? 8) * 1000;

    this.client = new SundanceClient({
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
      new SundanceSpaAccessory(this, accessory, this.client, cfg);
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
    } else {
      this.log.info(`Restoring Sundance Spa accessory from cache: ${accessory.displayName}`);
      new SundanceSpaAccessory(this, accessory, this.client, cfg);
    }

    this.client.start();
  }
}
