# Serial (UART) console - Linkem / Gemtek WLTFSM-136ACN

The serial console is the only reliable way in and out of this device: there
is no OTA/web install (the stock panel only accepts RSA-signed images) and the
U-Boot bootloader can only be interrupted over UART. Every install and every
recovery on this board goes through this console.

> **3.3 V logic only.** This is a 3.3 V TTL UART. Never connect a 5 V adapter
> or the RS-232 voltages from a real serial port; either will damage the SoC.

## 1. Adapter and wiring

You need a **3.3 V USB-to-serial (USB-TTL) adapter** - an FTDI FT232R, CP2102,
CH340 or similar. Set it to 3.3 V if it has a jumper. A common FTDI FT232R
clone enumerates as a single COM port on Windows (for example COM3, with the
in-box FTDI driver); on Linux/macOS it is `/dev/ttyUSB0` or
`/dev/tty.usbserial-*`.

Serial parameters: **115200 baud, 8 data bits, no parity, 1 stop bit (8N1),
no flow control.**

## 2. Where the header is

The board already has a **pre-soldered 4-pin header** - no soldering needed.

- Turn the board **component-side up** (the metal CPU heatsink faces you).
- The header sits on the **right-hand side of the CPU heatsink**, toward the
  **lower part of the board**.
- It is a single inline 4-pin header. **Do not** use the `J3` connector
  elsewhere on the board: `J3` returns nothing in either wire orientation and
  is not the console.

### Pinout

Counting from pin 1 (the end nearest the board mark):

| Pin | Signal | Direction | Connect to adapter |
|-----|--------|-----------|--------------------|
| 1 | GND | ground | GND |
| 2 | RX | device input | adapter **TX** |
| 3 | TX | device output | adapter **RX** |
| 4 | VCC 3.3 V | board power | **leave unconnected** |

Only three wires: GND-GND, device RX to adapter TX, device TX to adapter RX.
Leave pin 4 (VCC) unconnected - the board is powered from its own supply, and
back-feeding 3.3 V through this pin is unnecessary and risky. If you see only
garbage, swap RX/TX (pins 2 and 3); if you see nothing at all, re-check GND and
that the adapter really is at 3.3 V.

## 3. Opening the console

1. Wire the three lines as above with the device powered **off**.
2. Open the serial port at **115200 8N1** (PuTTY, `picocom -b 115200
   /dev/ttyUSB0`, `screen /dev/ttyUSB0 115200`, or any terminal).
3. Power the device on and watch the boot log scroll.

You should see a Ralink **U-Boot 1.1.3** banner, RAM sizing (128 MB DDR2), and
then a boot menu.

## 4. Interrupting U-Boot

This U-Boot shows a numbered menu instead of stopping on Ctrl-C, and its
countdown is almost instant, so you must press the key the moment the menu
appears:

```
Please choose the operation:
   1: Load system code to SDRAM via TFTP.
   2: Load system code then write to Flash via TFTP.
   3: Boot system code via Flash (default).
   4: Entr boot command line interface.
   9: Load Boot Loader code then write to Flash via TFTP.
```

Press **`4`** (no Enter) immediately. Pressing Enter, or being late, accepts the
default (option 3) and boots the installed system. The command-line prompt is:

```
MT7621 #
```

From here you can run `tftpboot`/`bootm` to boot an image in RAM, and
`setenv`/`saveenv` to pick the boot bank. See [INSTALL.md](INSTALL.md) for the
full flashing and bank-selection steps.

Tip: to catch the menu reliably, start sending `4` repeatedly right after you
power on, or power-cycle and try again - the window is short.

## 5. What the stock firmware shows

If you let it boot stock, the log ends at a BusyBox/Linux 2.6.36 login:

```
buildroot login:
```

The stock credentials are not public; you do not need them to install OpenWrt -
everything is done from U-Boot and from the OpenWrt initramfs you boot in RAM.

## 6. Safety

- **3.3 V only**, VCC pin left unconnected (section 1-2).
- Before writing anything to flash, take a full NAND backup from the OpenWrt
  initramfs and **never overwrite** the `Bootloader` (0x0) or `Config`/factory
  (0x200000, Wi-Fi radio calibration) partitions. See INSTALL.md section 3.
- The serial console remains your recovery path: even a bad flash falls back to
  the other bank, and from `MT7621 #` you can always TFTP-boot a known-good
  image in RAM.
