# ltesignal

Drives the front-panel **mobile-signal LEDs** of the Gemtek WLTFSM-136ACN from
the live LTE signal level.

Builds two packages:

- **`ltesignal`** - a small daemon that polls the modem over the standard 3GPP
  AT interface and sets the LEDs.
- **`luci-app-ltesignal`** - a configuration page under *System > LTE signal
  LEDs*.

## What it does

The daemon reads registration and signal level with standard AT commands
(`AT+CEREG?`, `AT+CESQ`) through the modem's AT port and turns the seven
front-panel signal LEDs on or off to show bars / state. On this board those LEDs
are plain on/off GPIO LEDs (GPIO 27-33); the two-colour antenna and digit "1"
convey a good/weak state through colour.

Everything is configurable through UCI (`/etc/config/ltesignal`): enable/disable,
which LED maps to what, RSRP thresholds, poll interval, and the AT command set.
LEDs you do not assign to `ltesignal` stay free for the normal OpenWrt LED
triggers (`/etc/config/system`).

## Usage

```sh
/etc/init.d/ltesignal enable
/etc/init.d/ltesignal start
```

Then tune it under *System > LTE signal LEDs* in LuCI, or edit
`/etc/config/ltesignal`.

## Dependencies

`sequans-lte` (for the modem and its AT port), `luci-base` (for the LuCI page).

## License

GPL-2.0.
