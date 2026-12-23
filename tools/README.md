# Flashing helper tools

Optional helpers for the trickiest part of installing OpenWrt on this board:
getting an image into the device through the Ralink U-Boot over TFTP. They are
not required - you can do everything by hand as in [../docs/INSTALL.md](../docs/INSTALL.md) -
but they automate the fiddly timing.

| Tool | Platform | What it does |
|------|----------|--------------|
| `tftp_server.py` | any (Python 3) | a small, **stall-aware** TFTP server |
| `boot-uart.ps1` | Windows | drives U-Boot over serial and TFTP-boots the initramfs |
| `setup-net-windows.ps1` | Windows | adds `10.10.10.3/24` + allows inbound UDP/69 |

> Everything here is generic: no device-specific data. Read
> [../docs/UART.md](../docs/UART.md) first for the serial wiring, and keep a
> full NAND backup before writing to flash.

## Why a custom TFTP server

This board's U-Boot resends a spurious read request about once a second even
while a transfer is going fine. Ordinary TFTP servers treat each one as a new
session and spawn parallel senders that fight over the link, so the transfer
never finishes. `tftp_server.py` ignores a new request from a client that
already has a healthy, progressing session. It is also locked to 512-byte
blocks, which is all this U-Boot accepts.

## Full flow (Windows)

1. **Wire the serial console** (UART.md) and note the COM port.
2. **Set up the network** (elevated PowerShell):
   ```powershell
   .\setup-net-windows.ps1
   ```
3. **Start the TFTP server** with the image available to it:
   ```powershell
   mkdir images
   copy ..\path\to\openwrt-ramips-mt7621-gemtek_wltfsm-136acn-initramfs-kernel.bin images\
   python tftp_server.py 10.10.10.3
   ```
4. **Boot the initramfs** (new PowerShell window), then power the device on when
   it prints `READY`:
   ```powershell
   .\boot-uart.ps1 -Port COM3 -Image openwrt-ramips-mt7621-gemtek_wltfsm-136acn-initramfs-kernel.bin
   ```
   It spams `4` to catch the U-Boot menu, clears the line, then `tftpboot` +
   `bootm`. On success OpenWrt comes up in RAM on `192.168.1.1`.
5. Continue with `sysupgrade` to write NAND and set the boot bank - see
   [../docs/INSTALL.md](../docs/INSTALL.md) sections 7-8.

When done, undo the network change with `.\setup-net-windows.ps1 -Remove`.

## Linux / macOS

`tftp_server.py` is cross-platform (`sudo python3 tftp_server.py 10.10.10.3`,
after giving your Ethernet NIC the address `10.10.10.3/24`). For the serial side
use `screen`/`picocom` and drive U-Boot by hand: spam `4` (no Enter) before
power-on to reach `MT7621 #`, then `tftpboot 0x81000000 <image>` and
`bootm 0x81000000` (INSTALL.md sections 5-6).
