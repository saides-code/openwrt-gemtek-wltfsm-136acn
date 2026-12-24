# OpenWrt for the Gemtek WLTFSM-136ACN

[![Build packages](https://github.com/saides-code/openwrt-gemtek-wltfsm-136acn/actions/workflows/packages.yml/badge.svg?branch=main)](https://github.com/saides-code/openwrt-gemtek-wltfsm-136acn/actions/workflows/packages.yml)
[![Release](https://img.shields.io/github/v/release/saides-code/openwrt-gemtek-wltfsm-136acn)](https://github.com/saides-code/openwrt-gemtek-wltfsm-136acn/releases/latest)
[![License: GPL-2.0](https://img.shields.io/badge/license-GPL--2.0-blue)](LICENSE)
![OpenWrt 24.10.8](https://img.shields.io/badge/OpenWrt-24.10.8-00B5E2?logo=openwrt&logoColor=white)
![Target: ramips/mt7621](https://img.shields.io/badge/target-ramips%2Fmt7621-lightgrey)

OpenWrt device support and optional LTE/RF packages for the Gemtek
**WLTFSM-136ACN**, an LTE CPE sold in Italy by Linkem. Under the plastic it is a
standard MediaTek **MT7621AT** router (128 MB RAM, 128 MB NAND, dual-band `mt76`
Wi-Fi) built on the same base board as the already-supported Gemtek
WVRTM-127ACN / WVRTM-130ACN, with a **Sequans SQN3220** 3.5 GHz LTE modem on an
internal USB bus.

Once the LTE service was retired these units became ordinary MT7621 routers.
This port makes them run mainline OpenWrt as a dual-band router, and adds
optional packages that use the LTE modem as an RF diagnostic instrument.

## Contents

```
files/                      device support (candidate for the OpenWrt tree)
  mt7621_gemtek_wltfsm-136acn.dts   device tree
  mt7621.mk.snippet                 Device block for target/.../image/mt7621.mk
build.sh                    build helper (applies the above to an OpenWrt checkout)

kthp/                       GPL re-impl. of the Sequans THP host driver (kmod-kthp)
sequans-lte/                LTE control + netifd proto (sequans-lte, luci-proto-sequans)
ltesignal/                  LTE signal -> front-panel LEDs (ltesignal, luci-app-ltesignal)
luci-app-rfanalyzer/        RF Analysis page (LTE spectrum/PHY/cells + Wi-Fi survey)
tools/                      optional flashing helpers (TFTP server, UART boot)
docs/                       guides (install, UART, hardware)
LICENSE                     GPL-2.0
```

Documentation is in [`docs/`](docs/):
[INSTALL](docs/INSTALL.md) (build + flash), [UART](docs/UART.md) (serial
console) and [HARDWARE](docs/HARDWARE.md) (chips, reverse-engineering, LTE
bands). Optional flashing helpers are in [`tools/`](tools/).

## Build

You need an OpenWrt source checkout (24.10 or later) with its feeds installed:

```sh
git clone https://git.openwrt.org/openwrt/openwrt.git
cd openwrt && git checkout v24.10.8
./scripts/feeds update -a && ./scripts/feeds install -a
```

Then build the full image (device support + optional LTE/RF packages):

```sh
OPENWRT=/path/to/openwrt ./build.sh
```

`build.sh` applies the device tree, the `mt7621.mk` Device block, the
`board.d` / sysupgrade / `uboot-envtools` entries, enables the device profile
and the required kernel options, selects the packages, and runs `make`. Output
images are in `$OPENWRT/bin/targets/ramips/mt7621/`:

- `...-initramfs-kernel.bin` - boots in RAM (safe first try).
- `...-squashfs-sysupgrade.bin` - writes to NAND.

For a plain, upstream-style image (no LTE/RF applications) apply only the device
files (`build.sh` steps 1-2 and 4) and skip the package steps. See
[INSTALL.md](docs/INSTALL.md) for a full build-and-flash walkthrough and
[UART.md](docs/UART.md) for the serial console that every install needs.

## Use as an OpenWrt feed

To build the optional LTE/RF packages into your own OpenWrt image, add this
repository as a package feed. In your OpenWrt checkout, append to `feeds.conf`
(copy `feeds.conf.default` first if you have no `feeds.conf`):

```
src-git linkem https://github.com/saides-code/openwrt-gemtek-wltfsm-136acn.git
```

Then:

```sh
./scripts/feeds update linkem
./scripts/feeds install -a -p linkem
make menuconfig    # select the packages under LuCI / Network / Kernel modules
```

These packages are only useful on this device: they drive the internal Sequans
module, whose proprietary firmware stays on the stock NAND bank and is never
redistributed. `kmod-kthp` is a kernel module, built against your target kernel.

The feed contains sources, not a binary repository: the packages have to be
compiled into an image. The LTE daemon also needs a kernel built with
`CONFIG_MIPS_FP_SUPPORT=y`, which `build.sh` sets and official OpenWrt kernels
do not have.

### Which image should I use?

- **Just a router:** plain OpenWrt with the device support in `files/`.
- **Router plus LTE/RF tools:** the images from the
  [releases](https://github.com/saides-code/openwrt-gemtek-wltfsm-136acn/releases),
  which include LuCI and all the packages.

> **Kernel modules on the release images:** `opkg` cannot install `kmod-*`
> packages from the official OpenWrt servers, because these images use a
> slightly different kernel configuration. Other packages install normally. If
> you need another kernel module, build your own image with `build.sh`.

## Publication scope

- **Upstream (OpenWrt tree):** the device support in `files/` only - vanilla, no
  custom applications and no LTE (the Sequans modem depends on proprietary
  firmware and cannot be upstreamed).
- **Community feed:** the four optional GPL packages above.

The proprietary Sequans firmware (`default.fw`) and daemon (`sequansd`) are
**never redistributed**; `sequans-lte` reads them read-only at runtime from the
device's own stock `Kernel2` NAND bank. See [HARDWARE.md](docs/HARDWARE.md) section 6.

## License

GPL-2.0, matching OpenWrt and LuCI. Each package carries its own license header.
