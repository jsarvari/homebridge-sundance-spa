# homebridge-sundance-spa

A [Homebridge](https://homebridge.io) plugin for **Sundance Spas** equipped with the **SunSmart 2.0** (Jacuzzi ProLink-compatible) local Wi-Fi module over TCP port `4257`.

## Background

Following the forced migration to the Sunsmart 2.0 app, my hot tub lost blower control functionality. After several unsuccessful attempts to get substantive support—receiving only boilerplate troubleshooting to reinstall the app—I decided to cancel the annual subscription and take matters into my own hands. This adapter builds on the foundational work of others in the community to restore reliable, local and remote control without ongoing fees.

## Features

- **Thermostat** — Current water temperature, target temperature (`60°F–104°F`), and heating state
- **Jets & Blower** — Individual HomeKit switches for Jet 1, Jet 2, optional Jet 3, and Blower
- **RGB Spa Lights & Blend Mode** — On/Off, Brightness (quantized to Sundance's native `0 / 20 / 40 / 60 / 80 / 100%` steps), Color presets (White, Red, Orange, Green, Aqua, Blue, Violet) — **preserving the current dimmer level when changing colors** — plus an optional **Light Blend Mode** switch for multicolor cycling
- **Filter Boost & Heat Mode Selector** — Optional **Filter Boost** switch and **Heat Mode** selector switches (`Auto` / `Eco` / `Day`) linked to the Thermostat
- **Fault Alerts & Maintenance Reminders** — Optional **Spa Error Alert** contact sensor (pushes Apple Home alerts on flow switch, sensor, or overheat faults) and native HomeKit **Filter Maintenance** indicators for Outer Filter, Inner Filter, ClearRay UV Bulb, and Water Change
- **Resilient Wi-Fi Recovery & Configurable Backoff** — Spa Wi-Fi modules are notoriously intermittent; this plugin **never stops retrying** after a fixed number of failures. Instead, it uses a configurable capped exponential backoff with jitter and automatically recovers as soon as the spa comes back online (including a stale-socket watchdog in persistent mode)
- **App-Friendly Polling & Optional HomeKit Toggle** — Because the SunSmart 2.0 Wi-Fi module only permits a single TCP connection at a time, polling mode connects briefly to refresh state and immediately disconnects so the official SunSmart 2.0 mobile app remains usable. You can also enable `showPersistentConnectionSwitch` to expose a **Persistent Connection** switch linked inside the Spa Thermostat accessory in Apple Home to turn persistent mode on or off on demand!

## Installation

### Via Homebridge UI (Recommended)
1. Open the **Homebridge UI** in your browser and go to the **Plugins** tab.
2. Search for **`homebridge-sundance-spa`**.
3. Click **Install**, then enter your spa's fixed local IP address in the plugin settings form and restart Homebridge.

### Via Command Line (npm / GitHub)
On standard Homebridge installations (`hb-service` / Linux / Raspberry Pi / Docker), install into `/var/lib/homebridge` (**without** `-g`) and restart Homebridge:

```bash
# Open the Homebridge UI Terminal (already in /var/lib/homebridge), or via SSH:
cd /var/lib/homebridge

# From npm (once published)
npm install homebridge-sundance-spa

# Or directly from GitHub
npm install github:jsarvari/homebridge-sundance-spa
```
*(If running via SSH outside the Homebridge UI Terminal, prefix with `sudo -u homebridge`, e.g. `sudo -u homebridge npm install github:jsarvari/homebridge-sundance-spa`. Only use `-g` if your Homebridge setup loads plugins from the global Node prefix.)*

### Local Development / Build
```bash
git clone https://github.com/jsarvari/homebridge-sundance-spa.git
cd homebridge-sundance-spa
npm install
npm run build
npm test
npm link
```

## Configuration

Add the `SundanceSpa` platform to your Homebridge `config.json` (or configure it via the Homebridge Config UI X settings form):

```json
{
  "platforms": [
    {
      "platform": "SundanceSpa",
      "name": "Sundance Spa",
      "host": "IP Address of Hot Tub (Fixed)",
      "port": 4257,
      "pollIntervalSeconds": 30,
      "persistentConnection": false,
      "showPersistentConnectionSwitch": false,
      "connectTimeoutSeconds": 8,
      "retryInitialDelaySeconds": 5,
      "retryMaxDelaySeconds": 300,
      "retryBackoffMultiplier": 2,
      "commandMaxRetries": 3,
      "quietReconnectLogs": true,
      "hasJet1": true,
      "hasJet2": true,
      "hasJet3": false,
      "hasBlower": true,
      "hasLights": true,
      "hasLightBlend": false,
      "hasFilterBoost": false,
      "hasHeatMode": false,
      "hasErrorSensor": false,
      "hasFilterMaintenance": false
    }
  ]
}
```

### Configuration Options

| Option | Default | Description |
| --- | --- | --- |
| `name` | `"Sundance Spa"` | Display name in HomeKit |
| `host` | *(required)* | Local IP address of the SunSmart 2.0 Wi-Fi module |
| `port` | `4257` | Local TCP port of the Wi-Fi module |
| `pollIntervalSeconds` | `30` | Interval (in seconds) between brief status polls when `persistentConnection` is `false` |
| `persistentConnection` | `false` | Keep a continuous TCP connection open for instant updates (locks out the SunSmart 2.0 mobile app while connected) |
| `showPersistentConnectionSwitch` | `false` | Expose a **Persistent Connection** switch linked to the Spa Thermostat in HomeKit to toggle persistent mode on/off at runtime without restarting Homebridge |
| `connectTimeoutSeconds` | `8` | Per-attempt TCP connection / frame timeout |
| `retryInitialDelaySeconds` | `5` | Initial wait before retrying after a connection failure |
| `retryMaxDelaySeconds` | `300` | Maximum backoff wait (seconds) during extended Wi-Fi outages; the plugin continues retrying indefinitely |
| `retryBackoffMultiplier` | `2` | Exponential multiplier applied on consecutive failures (`initial * multiplier^(n-1)`, capped at `retryMaxDelaySeconds`) |
| `commandMaxRetries` | `3` | Retry attempts for an interactive HomeKit control command when the Wi-Fi adapter is momentarily busy |
| `quietReconnectLogs` | `true` | Suppresses routine ~15-minute Wi-Fi adapter reconnect chatter to `debug` level (warns only after 5+ consecutive failures); set to `false` for verbose connection debugging |
| `hasJet1` / `hasJet2` / `hasJet3` / `hasBlower` / `hasLights` | `true` (`hasJet3`: `false`) | Enable or hide core spa accessories in HomeKit |
| `hasFilterBoost` | `false` | Expose a **Filter Boost** switch to toggle secondary boost filtration |
| `hasHeatMode` | `false` | Expose mutually-exclusive **Heat Mode Auto / Eco / Day** selector switches linked to the Thermostat |
| `hasErrorSensor` | `false` | Expose a **Spa Error Alert** contact sensor that opens on active hardware/operational faults (flow switch, sensor, overheat) |
| `hasFilterMaintenance` | `false` | Expose native HomeKit **Filter Maintenance** indicators (Outer Filter, Inner Filter, ClearRay UV Bulb, Water Change) |
| `hasLightBlend` | `false` | Expose a **Light Blend Mode** switch to trigger multicolor light cycling |

## Protocol Summary

Sundance SunSmart 2.0 uses `0x7e`-delimited frames with Balboa CRC-8 (`poly=0x07, init=0x02, xorOut=0x02`):
- **Status broadcast (`ff af 16`)**: clock, current/target temperature, ClearRay/circulation pump, Jet 1/2/3, blower, heating state
- **Lighting broadcast (`ff af 23`)**: color preset code, brightness (`0–100`), RGB levels
- **Pump/Blower toggle (`0a bf 17 <code>`)**: `0x04` Jet 1, `0x05` Jet 2, `0x06` Jet 3, `0x0c` Blower
- **Set target temperature (`0a bf 20 <tempF>`)**
- **Light color & brightness (`0a bf 21 ...`)**: color preset (`0x1f`) and quantized brightness (`0x2f`)

## Apple Home, Siri Voice Control & Reliability Tips

### Grouping & Ungrouping Controls in Apple Home
By default, all hot tub controls (jets, blower, lights, and the optional Persistent Connection switch) are **grouped together inside the Thermostat / Temperature control tile** in Apple Home. If you prefer individual tiles for each control, open the Thermostat accessory's **Settings** in the Home app and choose **Show as Separate Tiles** to ungroup them.

### Naming Accessories for Siri
For the most reliable voice control through Siri:
* **Create a dedicated room:** Group all your hot tub accessories in a single HomeKit room named **"Hot Tub"**.
* **Avoid numbered names:** Siri struggles to distinguish numbered accessories (e.g., *"Jets 1"* and *"Jets 2"*). Use descriptive, distinct names instead—such as **"Floor Jets"**, **"Seat Jets"**, and **"Blower"**.
* *Why this matters:* Siri's unpredictable parsing of numbered names can trigger completely unrelated HomeKit devices—in testing, asking to turn on *"Jet 2"* actually opened the garage door.

### Handling Wi-Fi Dropouts & Connection Stability
Because the hot tub's Wi-Fi units are prone to intermittent dropouts, this plugin includes improved error handling and a configurable **backoff retry policy**.

For near-flawless reliability, you can enable the **Permanent Connection** option:
* **Trade-off:** Keeping the connection open permanently prevents the **Sunsmart 2** app from connecting to the hot tub.
* **How to toggle:** You can enable or disable this setting anytime in the **Homebridge UI**, or directly using the toggle switch exposed under the **Thermostat** accessory in the Home app.

## Acknowledgments & Reference Projects

This plugin would not have been possible without the reverse-engineering and open-source work of the following projects:

- **[vincedarley/homebridge-plugin-bwaspa](https://github.com/vincedarley/homebridge-plugin-bwaspa)** — Inspiration and Homebridge plugin architecture for controlling Wi-Fi-enabled spas in HomeKit.
- **[dhmsjs/pyjacuzzi](https://github.com/dhmsjs/pyjacuzzi)** — Reverse-engineered Jacuzzi ProLink / Sundance SunSmart 2.0 wire protocol documentation (`ProlinkMessageTypes.txt`), including `ff af 16` status frames, `ff af 23` lighting frames, and `0a bf 17` / `0a bf 20` / `0a bf 21` command formats.
- **[jackbrown1993/Jacuzzi-RS485](https://github.com/jackbrown1993/Jacuzzi-RS485)** — Community reference for Jacuzzi/Sundance RS-485 and TCP port `4257` local integration.
- **[garbled1/pybalboa](https://github.com/garbled1/pybalboa)** and **[ccutrer/balboa_worldwide_app](https://github.com/ccutrer/balboa_worldwide_app)** — Foundational Balboa framing and CRC-8 checksum specifications.

## License

MIT — see [LICENSE](LICENSE).
