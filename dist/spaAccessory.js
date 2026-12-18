"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SundanceSpaAccessory = void 0;
const protocol_1 = require("./protocol");
class SundanceSpaAccessory {
    platform;
    accessory;
    client;
    config;
    thermostatService;
    jet1Service;
    jet2Service;
    jet3Service;
    blowerService;
    lightService;
    persistentConnService;
    pendingHue = 0;
    pendingSat = 0;
    lastNonZeroBrightness = 100;
    colorDebounceTimer;
    constructor(platform, accessory, client, config) {
        this.platform = platform;
        this.accessory = accessory;
        this.client = client;
        this.config = config;
        const { Service, Characteristic } = this.platform;
        this.accessory
            .getService(Service.AccessoryInformation)
            .setCharacteristic(Characteristic.Manufacturer, 'Sundance Spas')
            .setCharacteristic(Characteristic.Model, 'SunSmart 2.0')
            .setCharacteristic(Characteristic.SerialNumber, this.config.host);
        // 1. Thermostat (Current Temp, Target Temp, Heating State)
        this.thermostatService =
            this.accessory.getService(Service.Thermostat) ||
                this.accessory.addService(Service.Thermostat, 'Spa Temperature');
        this.thermostatService
            .getCharacteristic(Characteristic.TargetTemperature)
            .setProps({ minValue: (0, protocol_1.fToC)(60), maxValue: (0, protocol_1.fToC)(104), minStep: 0.5 })
            .onGet(() => {
            const s = this.client.getState().status;
            return (0, protocol_1.fToC)(s ? s.targetTempF : 98);
        })
            .onSet(async (value) => {
            const tempF = (0, protocol_1.cToF)(value);
            this.platform.log.info(`Setting spa target temperature to ${tempF}°F`);
            await this.client.sendSetTempF(tempF);
        });
        this.thermostatService
            .getCharacteristic(Characteristic.CurrentTemperature)
            .onGet(() => {
            const s = this.client.getState().status;
            return (0, protocol_1.fToC)(s ? s.currentTempF : 98);
        });
        this.thermostatService
            .getCharacteristic(Characteristic.TargetHeatingCoolingState)
            .setProps({ validValues: [Characteristic.TargetHeatingCoolingState.HEAT] })
            .onGet(() => Characteristic.TargetHeatingCoolingState.HEAT)
            .onSet(() => {
            // Spa heater is always in HEAT mode
        });
        this.thermostatService
            .getCharacteristic(Characteristic.CurrentHeatingCoolingState)
            .onGet(() => {
            const s = this.client.getState().status;
            return s?.heating
                ? Characteristic.CurrentHeatingCoolingState.HEAT
                : Characteristic.CurrentHeatingCoolingState.OFF;
        });
        // 2. Jet 1, Jet 2, Jet 3, Blower switches
        if (this.config.hasJet1 !== false) {
            this.jet1Service = this.setupToggleSwitch('Jet 1', 'jet1', protocol_1.PUMP_CODE.JET_1, () => !!this.client.getState().status?.jet1On);
        }
        if (this.config.hasJet2 !== false) {
            this.jet2Service = this.setupToggleSwitch('Jet 2', 'jet2', protocol_1.PUMP_CODE.JET_2, () => !!this.client.getState().status?.jet2On);
        }
        if (this.config.hasJet3 === true) {
            this.jet3Service = this.setupToggleSwitch('Jet 3', 'jet3', protocol_1.PUMP_CODE.JET_3, () => !!this.client.getState().status?.jet3On);
        }
        if (this.config.hasBlower !== false) {
            this.blowerService = this.setupToggleSwitch('Blower', 'blower', protocol_1.PUMP_CODE.BLOWER, () => !!this.client.getState().status?.blowerOn);
        }
        // 3. RGB Lights (preserves current dimmer level across On & Color changes)
        if (this.config.hasLights !== false) {
            this.lightService =
                this.accessory.getServiceById(Service.Lightbulb, 'lights') ||
                    this.accessory.addService(Service.Lightbulb, 'Spa Lights', 'lights');
            this.lightService
                .getCharacteristic(Characteristic.On)
                .onGet(() => !!this.client.getState().lights?.on)
                .onSet(async (value) => {
                const on = Boolean(value);
                const currentLights = this.client.getState().lights;
                if (on) {
                    // If already on (e.g. HomeKit sends On=true alongside a color tap),
                    // do NOT overwrite the current dimmer level!
                    if (currentLights?.on) {
                        return;
                    }
                    const restoreLevel = this.getCurrentDimmerLevel();
                    this.platform.log.info(`Turning spa lights ON at ${restoreLevel}%`);
                    await this.client.sendLightBrightness(restoreLevel);
                }
                else {
                    this.platform.log.info('Turning spa lights OFF');
                    await this.client.sendLightBrightness(0);
                }
            });
            this.lightService
                .getCharacteristic(Characteristic.Brightness)
                .onGet(() => this.client.getState().lights?.brightness ?? 0)
                .onSet(async (value) => {
                const pct = value;
                if (pct > 0) {
                    this.lastNonZeroBrightness = pct;
                }
                this.platform.log.info(`Setting spa light brightness to ${pct}%`);
                await this.client.sendLightBrightness(pct);
            });
            this.lightService
                .getCharacteristic(Characteristic.Hue)
                .onGet(() => {
                const code = this.client.getState().lights?.colorCode ?? 0;
                return (0, protocol_1.lightColorCodeToHueSat)(code).hue;
            })
                .onSet((value) => {
                this.pendingHue = value;
                this.scheduleColorUpdate();
            });
            this.lightService
                .getCharacteristic(Characteristic.Saturation)
                .onGet(() => {
                const code = this.client.getState().lights?.colorCode ?? 0;
                return (0, protocol_1.lightColorCodeToHueSat)(code).saturation;
            })
                .onSet((value) => {
                this.pendingSat = value;
                this.scheduleColorUpdate();
            });
        }
        // 4. Optional Persistent Connection Switch (grouped inside the Spa / Thermostat tile)
        const existingPersistentSvc = this.accessory.getServiceById(Service.Switch, 'persistent-connection');
        if (this.config.showPersistentConnectionSwitch === true) {
            this.persistentConnService =
                existingPersistentSvc ||
                    this.accessory.addService(Service.Switch, 'Persistent Connection', 'persistent-connection');
            // Link to Thermostat service so HomeKit treats them as a cohesive accessory group
            this.thermostatService.addLinkedService(this.persistentConnService);
            this.persistentConnService
                .getCharacteristic(Characteristic.On)
                .onGet(() => this.client.isPersistentConnection())
                .onSet((value) => {
                const enabled = Boolean(value);
                this.client.setPersistentConnection(enabled);
            });
        }
        else if (existingPersistentSvc) {
            this.accessory.removeService(existingPersistentSvc);
        }
        // Push live updates from the spa into HomeKit
        this.client.on('update', (state) => {
            this.pushStateUpdate(state);
        });
    }
    getCurrentDimmerLevel() {
        const live = this.client.getState().lights?.brightness;
        if (live !== undefined && live > 0) {
            return live;
        }
        return this.lastNonZeroBrightness > 0 ? this.lastNonZeroBrightness : 100;
    }
    /**
     * HomeKit sends Hue and Saturation as two separate characteristic writes milliseconds apart.
     * Debounce them into one color command while preserving the current dimmer level.
     */
    scheduleColorUpdate() {
        if (this.colorDebounceTimer) {
            clearTimeout(this.colorDebounceTimer);
        }
        this.colorDebounceTimer = setTimeout(() => {
            this.colorDebounceTimer = undefined;
            const code = (0, protocol_1.hueToLightColorCode)(this.pendingHue, this.pendingSat);
            const currentDimmer = this.getCurrentDimmerLevel();
            this.platform.log.info(`Setting spa light color code to ${code} (hue=${this.pendingHue}, sat=${this.pendingSat}, keeping brightness=${currentDimmer}%)`);
            this.client.sendLightColor(code, currentDimmer).catch((err) => {
                this.platform.log.warn(`Failed to set spa light color: ${err instanceof Error ? err.message : String(err)}`);
            });
        }, 100);
    }
    setupToggleSwitch(displayName, subtype, code, getState) {
        const { Service, Characteristic } = this.platform;
        const svc = this.accessory.getServiceById(Service.Switch, subtype) ||
            this.accessory.addService(Service.Switch, displayName, subtype);
        svc
            .getCharacteristic(Characteristic.On)
            .onGet(() => getState())
            .onSet(async (value) => {
            const desired = Boolean(value);
            if (desired !== getState()) {
                this.platform.log.info(`Toggling ${displayName} -> ${desired ? 'ON' : 'OFF'}`);
                await this.client.sendToggle(code);
            }
        });
        return svc;
    }
    pushStateUpdate(state) {
        const { Characteristic } = this.platform;
        if (state.status) {
            this.thermostatService.updateCharacteristic(Characteristic.CurrentTemperature, (0, protocol_1.fToC)(state.status.currentTempF));
            this.thermostatService.updateCharacteristic(Characteristic.TargetTemperature, (0, protocol_1.fToC)(state.status.targetTempF));
            this.thermostatService.updateCharacteristic(Characteristic.CurrentHeatingCoolingState, state.status.heating
                ? Characteristic.CurrentHeatingCoolingState.HEAT
                : Characteristic.CurrentHeatingCoolingState.OFF);
            this.jet1Service?.updateCharacteristic(Characteristic.On, state.status.jet1On);
            this.jet2Service?.updateCharacteristic(Characteristic.On, state.status.jet2On);
            this.jet3Service?.updateCharacteristic(Characteristic.On, state.status.jet3On);
            this.blowerService?.updateCharacteristic(Characteristic.On, state.status.blowerOn);
        }
        if (state.lights && this.lightService) {
            if (state.lights.brightness > 0) {
                this.lastNonZeroBrightness = state.lights.brightness;
            }
            this.lightService.updateCharacteristic(Characteristic.On, state.lights.on);
            this.lightService.updateCharacteristic(Characteristic.Brightness, state.lights.brightness);
            const { hue, saturation } = (0, protocol_1.lightColorCodeToHueSat)(state.lights.colorCode);
            this.pendingHue = hue;
            this.pendingSat = saturation;
            this.lightService.updateCharacteristic(Characteristic.Hue, hue);
            this.lightService.updateCharacteristic(Characteristic.Saturation, saturation);
        }
    }
}
exports.SundanceSpaAccessory = SundanceSpaAccessory;
//# sourceMappingURL=spaAccessory.js.map