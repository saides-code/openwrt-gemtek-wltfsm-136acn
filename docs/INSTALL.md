# Installing OpenWrt on the Gemtek WLTFSM-136ACN

OpenWrt port for the Gemtek **WLTFSM-136ACN** (an LTE CPE sold in Italy by
Linkem): MediaTek MT7621AT, 128 MB RAM, 128 MB NAND. Same base board as the
already-supported Gemtek WVRTM-127ACN/130ACN, plus a Sequans SQN3220 LTE module
on an internal USB bus.

> **Read this whole page before you start.** Flashing requires opening the case
> and a 3.3 V USB-to-serial adapter: there is **no web/OTA install** (the stock
> panel only accepts RSA-signed images). A wrong flash can brick the device,
> and the only recovery is the same serial console. See [UART.md](UART.md) for
> the serial console, and [HARDWARE.md](HARDWARE.md) for the hardware details.

## 1. What this port supports

Base router hardware, fully:

- Dual-band Wi-Fi: 2.4 GHz (MT7603E) and 5 GHz (MT7612E), full OpenWrt stack
  (WPA3, 802.11r/k/v/w).
- Two Ethernet LAN ports, USB 3.0.
- Dual-bank boot with automatic fallback to the stock firmware if an OpenWrt
  kernel ever fails to validate.

The **LTE modem is not part of this base image.** It needs proprietary Sequans
firmware and is supported only by separate, optional community packages, where
it is **diagnostic only** (cell scan, LTE spectrum, PHY metrics) and does not
provide WAN. See section 8.

## 2. Get an image

You need two files for this device:

- `...-initramfs-kernel.bin` - runs entirely in RAM (safe first boot).
- `...-squashfs-sysupgrade.bin` - writes to NAND.

### Option A - download a release

Use the images from the release page for this device, if available.

### Option B - build from source

The port is a standard MT7621 target. Until it is merged upstream, apply the
device files to an OpenWrt checkout. The included
[`build.sh`](../build.sh) does this for you:

```sh
# 1. OpenWrt checkout (24.10 or later)
git clone https://git.openwrt.org/openwrt/openwrt.git
cd openwrt
git checkout v24.10.2
./scripts/feeds update -a
./scripts/feeds install -a

# 2. Build the device image (point the script at this checkout)
cd /path/to/this/repo
OPENWRT=/path/to/openwrt ./build.sh
```

`build.sh` copies the device tree, adds the `Device/gemtek_wltfsm-136acn`
block to `mt7621.mk`, adds the `board.d` / sysupgrade / uboot-envtools entries,
enables the device profile and the needed kernel options, and runs `make`. The
images land in `$OPENWRT/bin/targets/ramips/mt7621/`.

To build by hand instead, copy
`files/mt7621_gemtek_wltfsm-136acn.dts` into
`target/linux/ramips/dts/`, add the block from
`files/mt7621.mk.snippet` to `target/linux/ramips/image/mt7621.mk`,
then:

```sh
make menuconfig    # Target System: MediaTek Ralink MIPS
                   # Subtarget: MT7621
                   # Target Profile: Gemtek WLTFSM-136ACN
make -j"$(nproc)"
```

## 3. What you need to flash

- A **3.3 V USB-to-serial (USB-TTL) adapter** - never a 5 V one. Wiring and
  pinout: [UART.md](UART.md).
- A computer running a serial terminal (115200 8N1) and a small **TFTP server**.
- An Ethernet cable between the PC and one of the two RJ45 jacks.

### TFTP network setup

The bootloader uses fixed addresses: device `ipaddr=10.10.10.123`,
`serverip=10.10.10.3`. On the PC:

- Give the Ethernet NIC the address **`10.10.10.3/24`**.
- Make sure the firewall allows **inbound UDP/69** (TFTP). On Windows the NIC
  must be in the *Private* profile, or add an explicit allow rule for UDP 69.
- Put the `...-initramfs-kernel.bin` file in the TFTP server's root directory.

> The [`tools/`](../tools/) directory has optional helpers that automate this:
> a stall-aware `tftp_server.py` (this U-Boot resends spurious requests that
> confuse ordinary servers), `setup-net-windows.ps1`, and `boot-uart.ps1` which
> drives the whole TFTP boot over serial. See [tools/README.md](../tools/README.md).

## 4. Back up the NAND first (mandatory)

Before writing anything, take a full NAND dump so you can always restore stock.
Boot the initramfs in RAM (section 6) and from the OpenWrt shell dump every MTD
partition with `nanddump` to a USB stick or over the network. Keep it safe.

**Never overwrite these partitions** (see the map in [HARDWARE.md](HARDWARE.md)
section 9):

- `u-boot` at 0x0 and `u-boot2` at 0x100000 - the bootloader you need for
  recovery.
- `factory` at 0x200000 - the Wi-Fi radio calibration (EEPROM). Overwriting it
  permanently ruins Wi-Fi on this unit.

The normal install below never touches them; this is a warning against manual
flash commands.

## 5. Enter the U-Boot command line

Wire the serial adapter (UART.md), open the port at **115200 8N1**, and power
the device. This board runs a Ralink **U-Boot 1.1.3** that shows a menu instead
of stopping on Ctrl-C, with a very short countdown:

```
Please choose the operation:
   1: Load system code to SDRAM via TFTP.
   2: Load system code then write to Flash via TFTP.
   3: Boot system code via Flash (default).
   4: Entr boot command line interface.
   9: Load Boot Loader code then write to Flash via TFTP.
```

Press **`4`** (no Enter), repeatedly, the moment the menu appears - do not wait
to see it fully. Pressing Enter, or being late, accepts the default (option 3)
and boots the installed system. The command-line prompt is:

```
MT7621 #
```

## 6. Boot the OpenWrt initramfs in RAM (safe first try)

From the `MT7621 #` prompt, fetch the initramfs over TFTP and boot it:

```
tftpboot 0x81000000 openwrt-ramips-mt7621-gemtek_wltfsm-136acn-initramfs-kernel.bin
bootm 0x81000000
```

(Use your file's exact name.) OpenWrt now runs **entirely in RAM**: nothing is
written to flash, and a cold reboot returns you to stock. Verify Wi-Fi and the
LAN here before committing. The device comes up on `192.168.1.1`
(`ssh root@192.168.1.1`, no password set).

## 7. Write to NAND and select the boot bank

### a. sysupgrade

Copy the `...-squashfs-sysupgrade.bin` to the running OpenWrt (scp to `/tmp`),
then:

```
sysupgrade -n /tmp/openwrt-ramips-mt7621-gemtek_wltfsm-136acn-squashfs-sysupgrade.bin
```

This writes OpenWrt into the first bank (`firmware` at 0x800000) and leaves the
stock second bank (`Kernel2`) intact.

### b. Point the bootloader at OpenWrt (once)

The active bank is chosen by the U-Boot variable `mtddevnum`. After a
successful sysupgrade, interrupt U-Boot again (section 5) and run once:

```
setenv mtddevnum 5
saveenv
```

`mtddevnum=5` boots the OpenWrt bank. From now on the device boots OpenWrt on
its own; the serial console stays only as a safety net.

> The dual-bank sysupgrade already runs `fw_setenv mtddevnum 5` from OpenWrt, so
> on many units step (b) is redundant - but setting it from U-Boot once is the
> reliable way to be sure.

## 8. Optional: LTE and RF-analysis packages

The LTE modem and the RF-analysis page are **not** in the base image. They are
provided as separate, optional community packages (a feed you add yourself):

- `sequans-lte` / `luci-proto-sequans` - powers the modem and loads its
  firmware **read-only from the stock `Kernel2` bank at runtime** (the
  proprietary firmware is never redistributed).
- `kthp` - GPL re-implementation of the modem's host driver.
- `ltesignal` - drives the front-panel signal LEDs from the LTE level.
- `luci-app-rfanalyzer` - the RF Analysis page (LTE spectrum/PHY/cells + Wi-Fi
  survey).

LTE here is **diagnostic only**: B42/B43 (3.5 GHz) was the operator's licensed
spectrum (Linkem, in Italy); a SIM that has been deactivated since the service
ended is refused by the network, so there is no data bearer. See
[HARDWARE.md](HARDWARE.md) section 6 and the feed's own README for how to build
and use these.

## 9. Reverting to stock

The stock firmware is still in the second bank. From U-Boot:

```
setenv mtddevnum 6
saveenv
```

`mtddevnum=6` boots the original firmware. The bootloader also falls back to the
other bank automatically if a kernel fails validation, so a bad flash does not
strand you.

## 10. If a step fails

- **No TFTP transfer:** re-check the PC IP (`10.10.10.3/24`), the firewall
  (allow inbound UDP/69), and the Ethernet link before retrying. U-Boot is
  stuck at 512-byte blocks and resends spurious read requests - a tolerant TFTP
  server helps.
- **Booted stock instead of the CLI:** you pressed Enter, or `4` arrived too
  late. Power-cycle and spam `4` (no Enter) right as the menu appears.
- **Serial garbage:** wrong baud (must be 115200) or RX/TX swapped (UART.md).
