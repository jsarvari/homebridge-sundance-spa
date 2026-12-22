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
    filterBoostService;
    heatModeAutoService;
    heatModeEcoService;
    heatModeDayService;
    lightService;
    lightBlendService;
    errorSensorService;
    outerFilterService;
    innerFilterService;
    clearRayService;
    waterChangeService;
    persistentConnService;
    pendingHue = 0;
    pendingSat = 0;
    lastNonZeroBrightness = 100;
    lastLoggedErrorCode = 0;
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
        this.jet1Service = this.syncToggleSwitch(this.config.hasJet1 !== false, 'Jet 1', 'jet1', protocol_1.PUMP_CODE.JET_1, () => !!this.client.getState().status?.jet1On);
        this.jet2Service = this.syncToggleSwitch(this.config.hasJet2 !== false, 'Jet 2', 'jet2', protocol_1.PUMP_CODE.JET_2, () => !!this.client.getState().status?.jet2On);
        this.jet3Service = this.syncToggleSwitch(this.config.hasJet3 === true, 'Jet 3', 'jet3', protocol_1.PUMP_CODE.JET_3, () => !!this.client.getState().status?.jet3On);
        this.blowerService = this.syncToggleSwitch(this.config.hasBlower !== false, 'Blower', 'blower', protocol_1.PUMP_CODE.BLOWER, () => !!this.client.getState().status?.blowerOn);
        // 3. Optional Filter Boost Switch
        this.filterBoostService = this.syncToggleSwitch(this.config.hasFilterBoost === true, 'Filter Boost', 'filter-boost', protocol_1.PUMP_CODE.FILTER_BOOST, () => !!this.client.getState().status?.filterBoostOn);
        // 4. Optional Heat Mode Selector (3 mutually-exclusive HomeKit switches: Auto / Eco / Day)
        if (this.config.hasHeatMode === true) {
            this.heatModeAutoService = this.setupHeatModeSwitch('Heat Mode Auto', 'heat-mode-auto', protocol_1.HEAT_MODE.AUTO);
            this.heatModeEcoService = this.setupHeatModeSwitch('Heat Mode Eco', 'heat-mode-eco', protocol_1.HEAT_MODE.ECO);
            this.heatModeDayService = this.setupHeatModeSwitch('Heat Mode Day', 'heat-mode-day', protocol_1.HEAT_MODE.DAY);
        }
        else {
            this.removeServiceIfPresent(Service.Switch, 'heat-mode-auto');
            this.removeServiceIfPresent(Service.Switch, 'heat-mode-eco');
            this.removeServiceIfPresent(Service.Switch, 'heat-mode-day');
        }
        // 5. RGB Lights (preserves current dimmer level across On & Color changes)
        const existingLightSvc = this.accessory.getServiceById(Service.Lightbulb, 'lights');
        if (this.config.hasLights !== false) {
            this.lightService =
                existingLightSvc ||
                    this.accessory.addService(Service.Lightbulb, 'Spa Lights', 'lights');
            this.lightService
                .getCharacteristic(Characteristic.On)
                .onGet(() => !!this.client.getState().lights?.on)
                .onSet(async (value) => {
                const on = Boolean(value);
                const currentLights = this.client.getState().lights;
                if (on) {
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
        else if (existingLightSvc) {
            this.accessory.removeService(existingLightSvc);
        }
        // 6. Optional Light Blend Mode Switch (multicolor cycling)
        const existingBlendSvc = this.accessory.getServiceById(Service.Switch, 'light-blend');
        if (this.config.hasLightBlend === true) {
            this.lightBlendService =
                existingBlendSvc ||
                    this.accessory.addService(Service.Switch, 'Light Blend Mode', 'light-blend');
            this.lightBlendService
                .getCharacteristic(Characteristic.On)
                .onGet(() => !!this.client.getState().lights?.blendOn)
                .onSet(async (value) => {
                const on = Boolean(value);
                if (on) {
                    const currentDimmer = this.getCurrentDimmerLevel();
                    this.platform.log.info(`Enabling spa Light Blend Mode at ${currentDimmer}%`);
                    await this.client.sendLightColor(protocol_1.LIGHT_COLOR.BLEND, currentDimmer);
                }
                else {
                    this.platform.log.info('Turning off spa Light Blend Mode');
                    await this.client.sendLightBrightness(0);
                }
            });
        }
        else if (existingBlendSvc) {
            this.accessory.removeService(existingBlendSvc);
        }
        // 7. Optional Spa Error / Fault Alert Sensor (ContactSensor: Open = Active Fault)
        const existingErrorSvc = this.accessory.getServiceById(Service.ContactSensor, 'spa-error');
        if (this.config.hasErrorSensor === true) {
            this.errorSensorService =
                existingErrorSvc ||
                    this.accessory.addService(Service.ContactSensor, 'Spa Error Alert', 'spa-error');
            this.errorSensorService
                .getCharacteristic(Characteristic.ContactSensorState)
                .onGet(() => {
                const code = this.client.getState().status?.errorCode ?? 0;
                return (0, protocol_1.isFaultErrorCode)(code)
                    ? Characteristic.ContactSensorState.CONTACT_NOT_DETECTED
                    : Characteristic.ContactSensorState.CONTACT_DETECTED;
            });
        }
        else if (existingErrorSvc) {
            this.accessory.removeService(existingErrorSvc);
        }
        // 8. Optional Filter & ClearRay Maintenance Services
        if (this.config.hasFilterMaintenance === true) {
            this.outerFilterService = this.setupFilterService('Outer Filter', 'filter-outer', () => this.client.getState().status?.maintenance.outerFilterDays, protocol_1.MAINTENANCE_MAX_DAYS.OUTER_FILTER, 1);
            this.innerFilterService = this.setupFilterService('Inner Filter', 'filter-inner', () => this.client.getState().status?.maintenance.innerFilterDays, protocol_1.MAINTENANCE_MAX_DAYS.INNER_FILTER, 21);
            this.clearRayService = this.setupFilterService('ClearRay UV Bulb', 'filter-clearray', () => this.client.getState().status?.maintenance.clearRayDays, protocol_1.MAINTENANCE_MAX_DAYS.CLEARRAY, 3);
            this.waterChangeService = this.setupFilterService('Water Change', 'filter-water', () => this.client.getState().status?.maintenance.waterDays, protocol_1.MAINTENANCE_MAX_DAYS.WATER, 2);
        }
        else {
            this.removeServiceIfPresent(Service.FilterMaintenance, 'filter-outer');
            this.removeServiceIfPresent(Service.FilterMaintenance, 'filter-inner');
            this.removeServiceIfPresent(Service.FilterMaintenance, 'filter-clearray');
            this.removeServiceIfPresent(Service.FilterMaintenance, 'filter-water');
        }
        // 9. Optional Persistent Connection Switch (grouped inside the Spa / Thermostat tile)
        const existingPersistentSvc = this.accessory.getServiceById(Service.Switch, 'persistent-connection');
        if (this.config.showPersistentConnectionSwitch === true) {
            this.persistentConnService =
                existingPersistentSvc ||
                    this.accessory.addService(Service.Switch, 'Persistent Connection', 'persistent-connection');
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
    removeServiceIfPresent(serviceType, subtype) {
        const existing = this.accessory.getServiceById(serviceType, subtype);
        if (existing) {
            this.accessory.removeService(existing);
        }
    }
    syncToggleSwitch(enabled, displayName, subtype, code, getState) {
        const { Service, Characteristic } = this.platform;
        const existing = this.accessory.getServiceById(Service.Switch, subtype);
        if (!enabled) {
            if (existing)
                this.accessory.removeService(existing);
            return undefined;
        }
        const svc = existing || this.accessory.addService(Service.Switch, displayName, subtype);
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
    setupHeatModeSwitch(displayName, subtype, mode) {
        const { Service, Characteristic } = this.platform;
        const svc = this.accessory.getServiceById(Service.Switch, subtype) ||
            this.accessory.addService(Service.Switch, displayName, subtype);
        this.thermostatService.addLinkedService(svc);
        svc
            .getCharacteristic(Characteristic.On)
            .onGet(() => (this.client.getState().status?.heatMode ?? protocol_1.HEAT_MODE.AUTO) === mode)
            .onSet(async (value) => {
            const on = Boolean(value);
            if (on) {
                this.platform.log.info(`Setting spa heat mode to ${displayName}`);
                await this.client.sendSetHeatMode(mode);
                // Immediately reflect mutual exclusivity in HomeKit
                this.updateHeatModeSwitches(mode);
            }
            else {
                // Turning off the currently active mode reverts to Auto
                const current = this.client.getState().status?.heatMode ?? protocol_1.HEAT_MODE.AUTO;
                if (current === mode && mode !== protocol_1.HEAT_MODE.AUTO) {
                    this.platform.log.info('Reverting spa heat mode to Auto');
                    await this.client.sendSetHeatMode(protocol_1.HEAT_MODE.AUTO);
                    this.updateHeatModeSwitches(protocol_1.HEAT_MODE.AUTO);
                }
                else {
                    // Keep Auto active so one mode is always selected
                    setTimeout(() => this.updateHeatModeSwitches(current), 50);
                }
            }
        });
        return svc;
    }
    updateHeatModeSwitches(activeMode) {
        const { Characteristic } = this.platform;
        this.heatModeAutoService?.updateCharacteristic(Characteristic.On, activeMode === protocol_1.HEAT_MODE.AUTO);
        this.heatModeEcoService?.updateCharacteristic(Characteristic.On, activeMode === protocol_1.HEAT_MODE.ECO);
        this.heatModeDayService?.updateCharacteristic(Characteristic.On, activeMode === protocol_1.HEAT_MODE.DAY);
    }
    setupFilterService(displayName, subtype, getDays, maxDays, maintenanceErrorCode) {
        const { Service, Characteristic } = this.platform;
        const svc = this.accessory.getServiceById(Service.FilterMaintenance, subtype) ||
            this.accessory.addService(Service.FilterMaintenance, displayName, subtype);
        svc
            .getCharacteristic(Characteristic.FilterChangeIndication)
            .onGet(() => {
            const days = getDays();
            const err = this.client.getState().status?.errorCode ?? 0;
            const needsChange = (days !== undefined && days === 0) || err === maintenanceErrorCode;
            return needsChange
                ? Characteristic.FilterChangeIndication.CHANGE_FILTER
                : Characteristic.FilterChangeIndication.FILTER_OK;
        });
        svc
            .getCharacteristic(Characteristic.FilterLifeLevel)
            .onGet(() => {
            const days = getDays();
            return days !== undefined ? (0, protocol_1.daysToLifePercent)(days, maxDays) : 100;
        });
        return svc;
    }
    updateFilterService(svc, days, maxDays, errorCode, maintenanceErrorCode) {
        if (!svc)
            return;
        const { Characteristic } = this.platform;
        const needsChange = days === 0 || errorCode === maintenanceErrorCode;
        svc.updateCharacteristic(Characteristic.FilterChangeIndication, needsChange
            ? Characteristic.FilterChangeIndication.CHANGE_FILTER
            : Characteristic.FilterChangeIndication.FILTER_OK);
        svc.updateCharacteristic(Characteristic.FilterLifeLevel, (0, protocol_1.daysToLifePercent)(days, maxDays));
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
            this.filterBoostService?.updateCharacteristic(Characteristic.On, state.status.filterBoostOn);
            this.updateHeatModeSwitches(state.status.heatMode);
            // Fault sensor & logging
            const faultActive = (0, protocol_1.isFaultErrorCode)(state.status.errorCode);
            if (state.status.errorCode !== this.lastLoggedErrorCode) {
                if (faultActive) {
                    this.platform.log.warn(`Spa fault reported (code ${state.status.errorCode}): ${(0, protocol_1.describeErrorCode)(state.status.errorCode)}`);
                }
                else if (this.lastLoggedErrorCode !== 0 && state.status.errorCode === 0) {
                    this.platform.log.info('Spa fault cleared (status OK).');
                }
                this.lastLoggedErrorCode = state.status.errorCode;
            }
            this.errorSensorService?.updateCharacteristic(Characteristic.ContactSensorState, faultActive
                ? Characteristic.ContactSensorState.CONTACT_NOT_DETECTED
                : Characteristic.ContactSensorState.CONTACT_DETECTED);
            // Filter & ClearRay maintenance timers
            const m = state.status.maintenance;
            this.updateFilterService(this.outerFilterService, m.outerFilterDays, protocol_1.MAINTENANCE_MAX_DAYS.OUTER_FILTER, state.status.errorCode, 1);
            this.updateFilterService(this.innerFilterService, m.innerFilterDays, protocol_1.MAINTENANCE_MAX_DAYS.INNER_FILTER, state.status.errorCode, 21);
            this.updateFilterService(this.clearRayService, m.clearRayDays, protocol_1.MAINTENANCE_MAX_DAYS.CLEARRAY, state.status.errorCode, 3);
            this.updateFilterService(this.waterChangeService, m.waterDays, protocol_1.MAINTENANCE_MAX_DAYS.WATER, state.status.errorCode, 2);
        }
        if (state.lights) {
            if (state.lights.brightness > 0) {
                this.lastNonZeroBrightness = state.lights.brightness;
            }
            if (this.lightService) {
                this.lightService.updateCharacteristic(Characteristic.On, state.lights.on);
                this.lightService.updateCharacteristic(Characteristic.Brightness, state.lights.brightness);
                const { hue, saturation } = (0, protocol_1.lightColorCodeToHueSat)(state.lights.colorCode);
                this.pendingHue = hue;
                this.pendingSat = saturation;
                this.lightService.updateCharacteristic(Characteristic.Hue, hue);
                this.lightService.updateCharacteristic(Characteristic.Saturation, saturation);
            }
            this.lightBlendService?.updateCharacteristic(Characteristic.On, state.lights.blendOn);
        }
    }
}
exports.SundanceSpaAccessory = SundanceSpaAccessory;
//# sourceMappingURL=spaAccessory.js.map