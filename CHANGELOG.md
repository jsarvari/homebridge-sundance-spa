# Deployment & Release Notes

## v0.3.1 — Remove Separate Heat Mode Switches

### Summary
Removes the separate HomeKit Heat Mode switches (`Auto` / `Eco` / `Day`) since Apple HomeKit's Thermostat service does not support custom multi-mode labels inside the Thermostat control, and automatically cleans up any cached Heat Mode switches from `v0.3.0`.

### Details
- Removed `hasHeatMode` from `config.schema.json`, `platform.ts`, and `README.md`.
- Removed the `Heat Mode Auto`, `Heat Mode Eco`, and `Heat Mode Day` switch services from `spaAccessory.ts` and added automatic cleanup of cached services on startup.
- Added automated GitHub Release creation from `CHANGELOG.md` on `v*` tag pushes and `.github/pull_request_template.md`.

---

## v0.3.0 — Filter Boost, Heat Mode Selector, Fault Alerts, Maintenance Timers & Light Blend Mode

### Summary
Adds five new configurable HomeKit features—Filter Boost, Heat Mode selector (`Auto` / `Eco` / `Day`), Spa Error/Fault Alert sensor, native Filter/ClearRay Maintenance indicators, and Light Blend Mode—plus the project background section in the README.

### Details
- **Filter Boost (`hasFilterBoost`)**: Optional HomeKit switch (`0a bf 17 0d`) synced with secondary filtration status.
- **Heat Mode Selector (`hasHeatMode`)**: Optional mutually-exclusive HomeKit switches (`Heat Mode Auto`, `Heat Mode Eco`, `Heat Mode Day`) linked to the Thermostat (`0a bf 1a 00/01/02`).
- **Spa Error / Fault Alert (`hasErrorSensor`)**: Optional HomeKit Contact Sensor that opens on operational/hardware fault codes (flow switch, temperature sensor, overheat, freeze) and logs human-readable fault descriptions.
- **Filter & ClearRay Maintenance (`hasFilterMaintenance`)**: Optional native HomeKit `FilterMaintenance` services for Outer Filter, Inner Filter, ClearRay UV Bulb, and Water Change decoded from `ff af 16` countdown timers.
- **Light Blend Mode (`hasLightBlend`)**: Optional HomeKit switch to trigger multicolor Light Blend cycling (`0x80`) while preserving current dimmer level.
- **README**: Added a **Background** section explaining the motivation behind building this subscription-free local Homebridge adapter after losing blower control in the SunSmart 2.0 app.

---

## v0.2.2 — Configurable Quiet Reconnect Logging

### Summary
Reduces routine Homebridge log noise caused by the SunSmart 2.0 Wi-Fi adapter's built-in ~15-minute TCP session reset, with a configuration toggle to re-enable verbose connection logs for debugging.

### Details
- Added `quietReconnectLogs` option (default: `true`) to `config.schema.json`, `platform.ts`, `sundanceClient.ts`, and `README.md`.
- When enabled (`true`), brief routine recycles and retries (<5 consecutive failures) are logged at `debug` level; warnings and recovery notices are logged only when an outage persists for 5+ consecutive attempts.
- When disabled (`false`), every stale-socket recycle, disconnect, retry, and recovery logs at `warn`/`info` level for troubleshooting Wi-Fi issues.

---

## v0.2.1 — Direct GitHub Install Fix, Apple Home / Siri Tips & Automated npm Publishing

### Summary
Fixes direct GitHub installation on standard Homebridge hosts, adds Apple Home grouping and Siri voice-control tips to the README, and adds a GitHub Actions workflow to automatically build, test, and publish future releases to npm.

### Details
- **Direct GitHub Install Fix**
  - Switched `"prepare"` to `"prepublishOnly": "npm run build"` and committed compiled `dist/` assets so `npm install github:jsarvari/homebridge-sundance-spa` works cleanly on production Homebridge installations without needing `tsc` installed.
- **Documentation & Homebridge Setup**
  - Updated `README.md` to document installing inside `/var/lib/homebridge` (without `-g`) for standard `hb-service` / Linux / Raspberry Pi / Docker Homebridge setups.
  - Added Apple Home grouping/ungrouping guidance (Thermostat → **Show as Separate Tiles**), Siri accessory-naming tips, and Wi-Fi stability tips.
  - Updated author attribution to `JSarvari` in `package.json` and `LICENSE`.
- **Automated Releases**
  - Added `.github/workflows/publish.yml` to automatically install, build, run unit tests, and publish to npm whenever a GitHub Release is published.

---

## v0.2.0 — Resilient Wi-Fi Recovery, Dimmer-Preserving Light Colors & HomeKit Persistent Connection Switch

### Summary
Hardens local Wi-Fi reliability against intermittent SunSmart 2.0 disconnects, preserves the current light brightness when switching colors, adds an optional HomeKit switch to toggle persistent connection mode on demand, and prepares the plugin for direct installation through Homebridge UI.

### Details
- **Resilient Reconnection & Configurable Backoff Policy**
  - Removed any fixed retry cutoff so the plugin never shuts itself down after repeated Wi-Fi adapter failures; it retries indefinitely using capped exponential backoff with ±15% jitter and automatically recovers when the spa comes back online.
  - Added configurable Homebridge UI settings: `connectTimeoutSeconds`, `retryInitialDelaySeconds`, `retryMaxDelaySeconds`, `retryBackoffMultiplier`, and `commandMaxRetries`.
  - Added TCP keepalive, a 15-second data-inactivity watchdog, and a 3-second frame-freshness pre-check (`lastFrameAt`) with awaited TCP writes so the first HomeKit command after idle succeeds reliably.
- **Optional HomeKit "Persistent Connection" Switch**
  - Added `showPersistentConnectionSwitch` (default `false`) to expose a **Persistent Connection** switch linked inside the Spa Thermostat accessory in Apple Home, letting users toggle persistent mode on/off at runtime to free TCP port `4257` for the SunSmart 2.0 mobile app without restarting Homebridge.
- **Preserve Light Dimmer Level on Color Changes**
  - Prevented HomeKit's `On: true` writes (sent alongside color taps) from resetting brightness to `100%`, debounced simultaneous `Hue` + `Saturation` updates, and automatically re-applied the previous quantized dimmer level if the spa controller jumps to `100%` after a color change.
- **Configuration, Documentation & Dependencies**
  - Removed hardcoded default IP address from `config.schema.json` and `README.md`, replacing it with placeholder `IP Address of Hot Tub (Fixed)`.
  - Updated `README.md` with Homebridge UI installation instructions and full source project acknowledgments (`homebridge-plugin-bwaspa`, `pyjacuzzi`, `Jacuzzi-RS485`, `pybalboa`, `balboa_worldwide_app`).
  - Updated all dependencies to their latest revisions with zero `npm audit` vulnerabilities.

---

## v0.1.0 — Initial Release

### Summary
Initial local Wi-Fi Homebridge plugin for Sundance Spas using the SunSmart 2.0 / ProLink TCP port `4257` protocol.

### Details
- Implemented Balboa CRC-8 framing, `ff af 16` status parsing, `ff af 23` RGB lighting parsing, and `0a bf 17` / `0a bf 20` / `0a bf 21` control commands.
- Exposed HomeKit Thermostat, Jet 1/2/3 switches, Blower switch, and RGB Lightbulb with quantized brightness and color presets.
- Added app-friendly polling mode and unit tests validated against live Sundance spa frames.
