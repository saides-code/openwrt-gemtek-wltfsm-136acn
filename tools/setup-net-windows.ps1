# Prepare a Windows PC to serve TFTP to the device's U-Boot (run elevated).
#
# U-Boot uses fixed addresses: device ipaddr 10.10.10.123, serverip 10.10.10.3.
# This ADDS 10.10.10.3/24 to an Ethernet adapter (as a secondary address, your
# DHCP address is kept) and allows inbound UDP/69 from that subnet only, so the
# TFTP read requests get through the Windows firewall.
#
# Usage (elevated PowerShell):
#   .\setup-net-windows.ps1                  # auto-pick a connected Ethernet adapter
#   .\setup-net-windows.ps1 -Adapter "Ethernet"
#   .\setup-net-windows.ps1 -Remove          # undo (remove the IP and the rule)
param([string]$Adapter = '', [switch]$Remove)

$RuleName = 'OpenWrt TFTP (UDP 69)'
$ip = '10.10.10.3'

if ($Adapter) {
  $nic = Get-NetAdapter -Name $Adapter -ErrorAction SilentlyContinue
} else {
  $nic = Get-NetAdapter -Physical | Where-Object {
    $_.Status -eq 'Up' -and $_.Name -notmatch 'vEthernet|WSL|Wi-Fi|Wireless'
  } | Select-Object -First 1
}
if (-not $nic) { Write-Error "No suitable Ethernet adapter found. Pass -Adapter '<name>'."; return }

if ($Remove) {
  Get-NetIPAddress -InterfaceIndex $nic.ifIndex -IPAddress $ip -ErrorAction SilentlyContinue |
    Remove-NetIPAddress -Confirm:$false -ErrorAction SilentlyContinue
  Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue |
    Remove-NetFirewallRule -ErrorAction SilentlyContinue
  "Removed $ip and firewall rule from '$($nic.Name)'."
  return
}

if (-not (Get-NetIPAddress -InterfaceIndex $nic.ifIndex -IPAddress $ip -ErrorAction SilentlyContinue)) {
  New-NetIPAddress -InterfaceIndex $nic.ifIndex -IPAddress $ip -PrefixLength 24 | Out-Null
}
if (-not (Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName $RuleName -Direction Inbound -Action Allow `
    -Protocol UDP -LocalPort 69 -LocalAddress $ip -RemoteAddress 10.10.10.0/24 -Profile Any | Out-Null
}
"OK: '$($nic.Name)' now has $ip/24 and inbound UDP/69 is allowed."
"Put the device on this adapter, start the TFTP server, then boot (see tools/README.md)."
