# sequans-lte

LTE control for the **Sequans SQN3220** modem on the Gemtek WLTFSM-136ACN (and
likely other Gemtek CPEs that carry a Sequans module on an internal USB bus).

It builds two packages:

- **`sequans-lte`** - the control layer (power, firmware load, netdev plumbing).
- **`luci-proto-sequans`** - a netifd protocol so the modem can be configured as
  a normal `lte` interface from LuCI / `/etc/config/network`.

## What it does

The modem needs a large **proprietary** firmware (`default.fw`) and the stock
control daemon (`sequansd`), **neither of which is shipped here**. Instead,
`sequans-lte`:

1. powers the module on through the `lte-power` GPIO;
2. waits for its USB interface (identified by USB ID `258d:2000`, not by MAC);
3. loads the `kthp` host driver;
4. loop-mounts the **stock** root squashfs **read-only** from the untouched
   `Kernel2` NAND bank (no copy) and runs `sequansd` from a chroot;
5. waits for the AT port to answer.

`stop` reverses all of it, down to powering the module off.

> **The proprietary modem firmware is never redistributed.** It stays in the
> device's own stock `Kernel2` bank and is read read-only at runtime, which is
> why that bank must be preserved. This package is only the GPL glue that loads
> it.

## Diagnostic only

On this hardware the modem is **3.5 GHz (LTE B42/B43) only** and is useful as a
diagnostic / RF instrument, not as WAN. B42/B43 was the operator's licensed
spectrum (in Italy, Linkem); a SIM deactivated after that service ended is
refused by the network, so there is no data bearer. See `luci-app-rfanalyzer`
for the analysis UI and the project `HARDWARE.md` for the full explanation.

## Usage

```sh
# enable the modem interface (powers the module on)
uci set network.lte.disabled='0'
uci commit network
ifup lte

# disable (powers it off)
uci set network.lte.disabled='1'; uci commit network; ifdown lte
```

`/etc/config/network` uses the `sequans` proto (APN, PDP type, PIN). The
interface is created, disabled, in the `wan` firewall zone by the package
defaults.

```
config interface 'lte'
	option proto 'sequans'
	option apn 'your.apn'
	option disabled '1'
```

Status: `sequans-lte status`.

## Dependencies

`kmod-kthp`, `kmod-usb-net-cdc-ether`, `kmod-usb-acm`, `kmod-loop`, `losetup`,
`coreutils-stty` (all pulled automatically). Requires an untouched stock
`Kernel2` bank on the device.

## License

GPL-2.0. Contains no proprietary code.
