# Hardware and reverse-engineering notes - Gemtek WLTFSM-136ACN

The WLTFSM-136ACN is an LTE CPE that Linkem (Italy) shipped to subscribers of
its 3.5 GHz fixed-wireless service. Under the plastic it is a Gemtek router
built on the **same base platform as the already-supported Gemtek
WVRTM-127ACN / WVRTM-130ACN**, with a Sequans LTE modem added on an internal
USB bus. When the service was retired the units became ordinary (if unusual)
MT7621 routers, which is what this port turns them into.

This document describes the hardware, the parts that had to be reverse
engineered to port OpenWrt, the LTE subsystem and its bands, and the two
things this port adds on top of vanilla OpenWrt.

---

## 1. At a glance

| Block | Part | Notes |
|-------|------|-------|
| SoC | MediaTek **MT7621AT** | dual-core MIPS 1004Kc @ 880 MHz, 2 threads/core |
| RAM | 128 MB DDR2 | |
| Flash | 128 MB NAND, Macronix **MX30LF1G18AC** | page 2048 B, OOB 64 B, 128 KB erase |
| Wi-Fi 2.4 GHz | **MT7603E** (PCIe1) | 2x2, `mt76` |
| Wi-Fi 5 GHz | **MT7612E** (PCIe0) | 2x2 VHT80, `mt76` |
| Switch | MT7530 (in-SoC) | only 2 ports wired (see below) |
| LTE | **Sequans SQN3220** ("WLTMS-110") | on internal USB, 3.5 GHz B42/B43 |
| USB | 1x external, 1x internal (LTE) | xHCI |
| Bootloader | Ralink U-Boot 1.1.3 | menu-driven, dual-bank |

Externally: two unlabeled RJ45 jacks, one USB-A, two SMA connectors (LTE
antennas), an unpopulated FXS (telephone) footprint, and a free internal PCIe
slot.

---

## 2. SoC, RAM and storage

Standard MT7621 platform, closely related to the WVRTM models, so the MT7621 support
already in OpenWrt applies directly. The NAND is a 128 MB Macronix part with
the usual 2048/64 geometry; its partition layout (section 9) is byte-for-byte
the same as the WVRTM except for how the large `firmware` region is used.

---

## 3. Wi-Fi

Two `mt76` radios on the SoC's PCIe root complexes:

- **pcie0 - MT7612E (5 GHz):** 2x2, VHT MCS 0-9 on two spatial streams, 80 MHz,
  RX LDPC, TX STBC. The chip's vendor driver has SU/MU beamforming; `mt76x2`
  does not expose it, so there is no TxBF.
- **pcie1 - MT7603E (2.4 GHz):** 2x2, TX STBC, single-stream RX STBC.

### Calibration (nvmem)

RF calibration and the per-unit MAC addresses live in the read-only `factory`
partition (0x200000) and are read at runtime through **nvmem cells** - nothing
is hardcoded in the device tree, so the same image is correct on every unit:

| Cell | Offset | Use |
|------|--------|-----|
| `eeprom_factory_0` | 0x0, **0x400 B** | MT7603E (2.4 GHz) calibration |
| `macaddr_factory_4` | 0x4 | 2.4 GHz MAC |
| `eeprom_factory_8000` | 0x8000, 0x200 B | MT7612E (5 GHz) calibration |
| `macaddr_factory_e000` | 0xe000 | device/label MAC |

> **Reverse-engineering fix.** The MT7603E cell must be **1024 bytes**
> (`MT7603_EEPROM_SIZE`). The upstream WVRTM-127ACN declares it as 0x200; `mt76`
> rejects a short cell (`retlen < len`, `-EINVAL`) and silently runs the 2.4
> GHz radio **without calibration** - the EEPROM reads all `0xFF` in debugfs
> and the radio receives almost nothing. This port uses `0x400`, which fixes
> 2.4 GHz reception. The WVRTM-127ACN is probably affected too (reported, not
> tested on that device); the WVRTM-130ACN uses a different radio and is not.

---

## 4. Ethernet, switch and ports

The MT7530 switch is in the SoC. Although the board/SoC can drive five ports,
**only switch ports 3 and 4 are physically wired** to the two unlabeled RJ45
jacks; ports 0-2 are left disconnected and are disabled in the device tree.
They are exposed as `lan1` and `lan2`. In stock firmware both jacks were LAN
and the WAN was the LTE modem; under OpenWrt they are ordinary LAN ports and
you choose your own WAN.

---

## 5. LEDs and buttons

### Buttons (verified live)

- **Reset** - GPIO 22, active low.
- **WPS** - GPIO 25, active low.

### Front "mobile signal" indicator

The front lightpipe shows a two-color antenna icon and four large digits
(1..4). Seven of these segments are plain on/off LEDs on **SoC GPIOs 27-33**,
active low, mapped live (lighting each one while watching the panel and
cross-checking the factory `test_led` groups):

| GPIO | Segment | Color |
|------|---------|-------|
| 27 | antenna | blue |
| 28 | antenna | red |
| 29 | digit 1 | blue |
| 30 | digit 1 | red |
| 31 | digit 2 | blue |
| 32 | digit 3 | blue |
| 33 | digit 4 | blue |

The device tree gives them standard `mobile` / `signal` functions. By default
they are driven by the optional `ltesignal` daemon (section 8); any segment not
claimed by `ltesignal` is free for normal OpenWrt LED triggers. The two Wi-Fi
activity LEDs are `mt76-phy0` (2.4 GHz, MT7603E LED output 0) and `mt76-phy1`
(5 GHz, MT7612E LED output 2), both active low. They are driven by the Wi-Fi
driver and can be configured in LuCI under *System > LED Configuration*.

> **Not on SoC GPIOs:** the **Power** and **"4g"** indicators are driven by a
> 74HC164 shift register on the **Sequans module** side, written by the
> proprietary `apph` tool over the module's own GPIOs. They cannot be
> controlled from a clean OpenWrt build and are left as hardware status lights.

---

## 6. LTE module (Sequans SQN3220)

The headline difference from the WVRTM twins. The modem is a **Sequans
SQN3220** (Gemtek module "WLTMS-110") sitting on an **internal USB** bus (the
internal mini-PCIe/M.2 slot carries USB, not PCIe). It is powered off at boot
and must be switched on by the host.

### 6.1 Power and enumeration

- **Power:** GPIO **23**, active high. The device tree exports it as
  `lte-power` in `/sys/class/gpio`; raising it powers the radio, lowering it
  powers it down. At boot it is 0 (modem off, no USB, no `ttyACM`).
- **Enumeration:** once powered, the module appears on USB as
  **`258d:2000`** and brings up a CDC-ether network interface plus an AT
  control port (ACM). Identify it by the **USB ID**, not by MAC or interface
  name: the placeholder MAC (`00:16:08:00:00:00`) and the port name
  (`ttyACM*`) vary between units.

### 6.2 Firmware model (why the stock bank is kept)

The Sequans baseband needs a large proprietary firmware (`default.fw`, ~5 MB)
and a user-space control daemon (`sequansd`), both of which are **proprietary
and are not shipped** with this port. Instead they are read **at runtime** from
the untouched stock firmware in the `Kernel2` NAND bank: the stock root
squashfs is loop-mounted read-only (no copy), and `sequansd` is run from a
chroot. This is the reason the `Kernel2` bank is preserved and marked
read-only. Because none of this proprietary code is redistributed, LTE support
lives in a separate community package, not in the upstream port (section 10).

### 6.3 The `kthp` driver

The module speaks a vendor framing ("THP", Trivial Host Protocol) over raw
802.3 frames to exchange control messages with `sequansd`. The original vendor
kernel module targets Linux 2.6.36; this port ships a clean,
GPL-2.0 re-implementation (`kthp`) for modern kernels, written from the
observed behaviour: `write(/dev/thp)` sends the payload as an 802.3 frame to
the modem MAC, `read()` returns frames addressed to the host MAC. It follows
the modem interface across USB re-enumeration and allocates its character
device major dynamically (a fixed major collides with UBI when booting from
NAND).

### 6.4 Bands and why they are fixed

The SQN3220 is a **3.5 GHz-only** TDD-LTE modem. Each unit's supported bands
are written in the factory U-Boot environment as a bitmask, for example
`LTE_SupportBand_Mask = 0x0000060000000000` - bits 41 and 42, i.e.
**Band 42 (3400-3600 MHz) and Band 43 (3600-3800 MHz)**. This is a factory
capability value, not personal data.

How band selection works on this modem:

- The RF front-end only covers B42/B43. The internal Sequans CLI reports
  `supported 43/42` and an empty admin band list ("no band restriction").
- Asking it to scan or lock a macro LTE band (B1/B3/B7/B20, the 800/1800/2100/
  2600 MHz bands) is **rejected** by the firmware (`ERROR`), or accepted but
  returns zero cells - the hardware physically cannot tune there.
- There is therefore no software path to "5G" or to other LTE bands; the modem
  is what it is: a 3.5 GHz UE.

### 6.5 Diagnostic only

B42/B43 (3.5 GHz) was **licensed spectrum of the operator** (in Italy, Linkem)
- the band is not "dead", it simply belongs to that network. The issue is the
**SIM**: once the service ended the SIM was **deactivated / deprovisioned**, so
the network refuses it.

Concretely, on a live 3.5 GHz network the modem still acquires a cell cleanly
(it sees B42 cells, receives MIB/SIB, reports healthy per-antenna SINR), but
the **deactivated SIM is refused at attach** - the modem reports *limited
service* / `CAMPED_ANY` and the EMM reject cause is "EPS services and non-EPS
services not allowed". That is a network-side authorization refusal, before the
APN stage, so no client-side configuration can register it; it would need a SIM
that is active on a B42/B43 network.

For that reason LTE here is **diagnostic, not WAN**: there is no IP bearer. It
is still useful as an RF instrument (cell scan, spectrum, PHY metrics - see
section 8). Note also that the modem is a **UE (client) only**: it cannot act
as a cell/eNodeB, and B42/B43 is licensed spectrum, so it cannot legally
transmit as a base station. The only broadcast this router can legally make is
Wi-Fi.

---

## 7. Boot and dual-bank layout

The board runs a **Ralink U-Boot 1.1.3** that, instead of stopping on Ctrl-C,
shows a numbered menu at power-on (press `4` immediately for the command line -
see [UART.md](UART.md)). It keeps **two kernel banks** so the stock web panel
could roll firmware back:

- **image1** - the `firmware` partition at **0x800000** (OpenWrt lives here).
- **image2** - the `Kernel2` partition at **0x2800000** (stock, kept intact).

The active bank is chosen by the U-Boot environment variable **`mtddevnum`**:
`5` = OpenWrt (image1), `6` = stock (image2). After flashing, a one-time
`setenv mtddevnum 5; saveenv` points the bootloader at OpenWrt; set it back to
`6` to return to stock.

The bootloader validates the selected kernel (uImage magic + header CRC + data
CRC). **If the selected bank is invalid it automatically boots the other one**,
updates `mtddevnum` and saves the environment. Consequently a broken OpenWrt
kernel in image1 falls back to stock in image2 on its own - which is another
reason `Kernel2` is kept read-only.

> **Writable environment.** The U-Boot env is standard redundant format (two
> copies, CRC32 + an incremental flag byte). The env partitions **must be
> writable** in the device tree: the dual-bank sysupgrade runs
> `fw_setenv mtddevnum 5`, and if the partitions are read-only `fw_setenv`
> fails with `EACCES` and the flash aborts (found the hard way on the first
> NAND install). Only the `factory`/calibration partition stays read-only.

---

## 8. Added features (on top of vanilla OpenWrt)

Two optional, GPL packages ship as a separate community feed (section 10):

- **`ltesignal`** - a small daemon that reads the LTE signal level over the
  standard 3GPP AT interface (`AT+CEREG?`, `AT+CESQ`) and drives the seven
  front-panel signal LEDs (section 5) on/off, with everything configurable via
  UCI (which LED, RSRP thresholds, poll interval). It comes with a LuCI page
  under *System > LTE signal LEDs*.
- **`luci-app-rfanalyzer`** - a passive **RF Analysis** page under *Status*
  that turns the otherwise-idle hardware into an RF instrument:
  - **LTE:** serving-cell status, per-antenna PHY metrics (RSRP/RSRQ/CINR/SINR,
    noise floor, AGC gain) via the module's `showPhyStats`, a narrow-band
    **spectrum** (waveform + waterfall) built by polling the module's
    `zspFftMeas` histogram, and a B42/B43 **cell scan**.
  - **Wi-Fi:** signal-by-channel of neighbouring APs with a marker for the
    channel this router operates on, per-channel busy load from `iw survey`,
    and two live operating-channel monitors (utilisation and false-CCA, one per
    radio) read from the `mt76` survey/debugfs counters.

  The page is **passive**: all readouts use counters the drivers already keep,
  so they do not disturb the links. Only two buttons briefly interrupt -
  a Wi-Fi scan (the radio hops channels for a second or two) and an LTE cell
  scan.

> `mt76` has **no spectral (FFT) scan** on these chips, so the Wi-Fi view is
> survey/counter based, not a true airView-style spectrum. The LTE spectrum is
> narrow-band: only the ~20 MHz carrier the modem is tuned to, not a wide sweep.

---

## 9. NAND partition map

| Offset | Size | Label | Flag | Contents |
|--------|------|-------|------|----------|
| 0x000000 | 1 MB | `u-boot` | RO | bootloader |
| 0x100000 | 1 MB | `u-boot2` | RO | second bootloader copy |
| 0x200000 | 1 MB | `factory` | RO | RF calibration + MAC (nvmem) |
| 0x300000 | 2.5 MB | `u-boot-env` | RW | U-Boot env (copy 1) |
| 0x580000 | 2.5 MB | `u-boot-env2` | RW | U-Boot env (copy 2) |
| 0x800000 | 32 MB | `firmware` | RW | OpenWrt: `kernel` (4 MB) + `ubiconcat0` |
| 0x2800000 | 32 MB | `Kernel2` | RO | stock firmware (fallback + `default.fw`) |
| 0x4800000 | 28 MB | `Storage1` | RW | data (concatenated into UBI) |
| 0x6400000 | ~27.5 MB | `Storage2` | RW | data (concatenated into UBI) |

OpenWrt's UBI is a concatenation of `ubiconcat0` + `Storage1` + `Storage2`
(the `Kernel2` bank is deliberately **excluded** so it stays available as the
stock fallback and as the source of the proprietary LTE firmware).

> **Never overwrite** `u-boot`/`u-boot2` (recovery) or `factory` (0x200000, RF
> calibration): corrupting the latter permanently ruins Wi-Fi on that unit.
> Take a full NAND backup before any manual flash command.

---

## 10. Publication scope

The work is split to respect OpenWrt's rules on redistributable, device-generic
support:

1. **Upstream device support** (candidate for the OpenWrt tree): device tree,
   the `mt7621.mk` image recipe, and `board.d` network/upgrade/env entries -
   pure, vanilla, no custom applications and **no LTE** (the Sequans dependency
   is proprietary and cannot be upstreamed).
2. **Community feed** (separate repository): the optional GPL packages -
   `luci-app-rfanalyzer`, `ltesignal` / `luci-app-ltesignal`, `sequans-lte`,
   `luci-proto-sequans`, `kthp`.

The proprietary Sequans firmware (`default.fw`) and daemon (`sequansd`) are
**never redistributed**; they are read read-only at runtime from the unit's own
`Kernel2` bank.
