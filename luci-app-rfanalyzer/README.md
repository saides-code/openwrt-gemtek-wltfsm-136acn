# luci-app-rfanalyzer

A passive **RF Analysis** page for LuCI (under *Status > RF Analysis*) that turns
the router's own radios into RF instruments: the Sequans LTE modem and the two
`mt76` Wi-Fi chips.

## What it shows

**LTE** (via the modem's internal CLI, read-only):

- serving-cell status and registration;
- per-antenna PHY metrics - RSRP, RSRQ, CINR, WB SINR, noise floor, AGC gain,
  RX PSD (`showPhyStats`);
- a narrow-band **spectrum** - waveform plus waterfall, built by polling the
  modem's `zspFftMeas` histogram (only the ~20 MHz carrier it is tuned to);
- a **cell scan** on B42/B43.

**Wi-Fi** (from driver counters, no disruption):

- signal-by-channel of neighbouring APs, with a marker for the channel this
  router operates on;
- per-channel busy load from `iw survey`;
- two live **operating-channel** monitors (utilisation and false-CCA), one per
  radio.

## Passive by design

All readouts use counters the drivers already keep, so viewing them does **not**
disturb the links. Only two buttons briefly interrupt: a Wi-Fi *Scan & analyze*
(the radio hops channels for a second or two) and an LTE *Scan cells* / *Freeze*.
An idle timer stops any running poll after a few minutes.

> `mt76` has no spectral (FFT) scan on these chips, so the Wi-Fi view is
> survey/counter based, not a true airView-style spectrum.

## Structure

- `htdocs/.../view/rfanalyzer/rf.js` - the client view (safe DOM, no raw HTML).
- `root/usr/libexec/rpcd/luci.rfanalyzer` - the rpcd backend (ubus object
  `luci.rfanalyzer`), input-validated and JSON-escaped.
- ACL (`root/usr/share/rpcd/acl.d/...`) splits read methods (status/PHY/FFT/Wi-Fi)
  from the few write methods (cell scan/freeze/unlock).

## Dependencies

`luci-base`; the LTE methods need the `sequans-lte` package and a powered modem,
the Wi-Fi methods need `iwinfo` / `iw`. All methods degrade gracefully when a
source is absent.

## License

GPL-2.0 (same terms as LuCI).
