# Boot an OpenWrt initramfs over TFTP through the U-Boot serial console (Windows).
#
# Implements the method that works on this board's Ralink U-Boot, whose menu
# countdown is almost instant:
#   1. spam '4' (NO Enter) BEFORE you power the device on;
#   2. as soon as U-Boot appears, stop after ~2.5 s;
#   3. send Ctrl-C twice to clear the '4's left on the command line;
#   4. tftpboot the image, then bootm.
#
# Start the TFTP server first (tftp_server.py) with the image in its images dir,
# and set the PC NIC to 10.10.10.3/24 (see setup-net-windows.ps1). Then run this
# and power the device on when it says READY.
#
# Usage:
#   .\boot-uart.ps1 -Image openwrt-ramips-mt7621-gemtek_wltfsm-136acn-initramfs-kernel.bin
#   optional: -Port COM3  -Baud 115200  -Log .\boot.log
param(
  [Parameter(Mandatory=$true)][string]$Image,
  [string]$Port = 'COM3',
  [int]$Baud = 115200,
  [string]$Log = ''
)

$p = New-Object System.IO.Ports.SerialPort $Port,$Baud,'None',8,'One'
$p.Handshake = 'None'; $p.ReadBufferSize = 4MB; $p.Encoding = [Text.Encoding]::ASCII
$sb = New-Object System.Text.StringBuilder
function Snap(){ if($Log){ [IO.File]::WriteAllText($Log, $sb.ToString()) } }
function Read-Serial(){ try{ $p.ReadExisting() } catch { $null } }
function Pump($ms){ $e=(Get-Date).AddMilliseconds($ms); while((Get-Date)-lt $e){ $s=Read-Serial; if($s){ [void]$sb.Append($s); Snap }; Start-Sleep -Milliseconds 20 } }
function WaitFor($rx,$sec){ $e=(Get-Date).AddSeconds($sec); while((Get-Date)-lt $e){ $s=Read-Serial; if($s){ [void]$sb.Append($s); Snap }; if($sb.ToString()-match $rx){ return $true }; Start-Sleep -Milliseconds 30 }; return $false }

$opened=$false
for($i=1; $i -le 30; $i++){ try{ $p.Open(); $opened=$true; break } catch { Start-Sleep -Milliseconds 500 } }
if(-not $opened){ "COULD_NOT_OPEN $Port"; return }

"READY: spamming '4' (no Enter). Power the device ON now."
$deadline=(Get-Date).AddSeconds(600); $sawU=$false; $tSaw=$null
while((Get-Date)-lt $deadline){
  try{ $p.Write("4") } catch {}
  $s=Read-Serial; if($s){ [void]$sb.Append($s); Snap }
  if(-not $sawU -and $sb.ToString() -match 'U-Boot|choose the operation|command line interface'){ $sawU=$true; $tSaw=Get-Date }
  if($sawU -and ((Get-Date)-$tSaw).TotalSeconds -gt 2.5){ break }
  Start-Sleep -Milliseconds 50
}
"SAW_UBOOT=$sawU"
if(-not $sawU){ $p.Close(); "TIMEOUT (no U-Boot banner)"; return }

# clear the '4's left on the command line
$p.Write([string][char]3); Pump 700; $p.Write([string][char]3); Pump 500
if($sb.ToString() -match 'You choosed 3'){ "WENT_TO_STOCK (menu default 3 was taken - try again, start '4' earlier)"; $p.Close(); return }

$ok=$false
for($i=1; $i -le 5 -and -not $ok; $i++){
  $sb.Append("`n--TRY $i--`n") | Out-Null; Snap
  $p.Write("tftpboot 0x81000000 $Image`r")
  WaitFor 'Bytes transferred = |Abort|Retry count exceeded' 90 | Out-Null
  if($sb.ToString() -match 'Bytes transferred = '){ $ok=$true; break }
  Start-Sleep -Milliseconds 400; $p.Write([string][char]3); Pump 800
}
"TFTP_OK=$ok (tries=$i)"
if(-not $ok){ $p.Close(); "TFTP failed - check the server, the PC IP (10.10.10.3/24) and the firewall (UDP 69)"; return }

Pump 1500
$p.Write("bootm 0x81000000`r")
$up = WaitFor 'Please press Enter to activate this console|procd: - init|Gemtek WLTFSM|OpenWrt 2' 120
"BOOT_OK=$up"
Pump 20000
$p.Close()
