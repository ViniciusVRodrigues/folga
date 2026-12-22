# Liga ou desliga UM item do usuário. Relê a origem antes de gravar e o resultado depois.
function Exit-With([string]$status) { Write-Output (ConvertTo-Json -Compress @{ status = $status }); exit 0 }
if ($P.scope -ne 'user') { Exit-With 'failed' }
if ($P.kind -eq 'store') {
  $base = "$($P.appModel)\SystemAppData\$($P.family)\$($P.task)"
  $k = Open-Reg $base
  if (-not $k -or [int]$k.GetValue('State', -1) -ne $P.state) { Exit-With 'stale' }
  $k = Open-Reg $base $true
  $dw = [Microsoft.Win32.RegistryValueKind]::DWord
  if ($P.enabled) {
    $k.SetValue('State', 2, $dw); $k.SetValue('UserEnabledStartupOnce', 1, $dw)
  } else {
    $k.SetValue('State', 1, $dw); $k.SetValue('LastDisabledTime', [int][DateTimeOffset]::UtcNow.ToUnixTimeSeconds(), $dw)
  }
  $k.Close()
  $now = [int](Open-Reg $base).GetValue('State', -1)
  if (($now -eq 2) -ne [bool]$P.enabled) { Exit-With 'failed' }
  Exit-With 'ok'
}
if ($P.kind -eq 'run') {
  $src = Open-Reg "$($P.user)\Run"
  if (-not $src) { Exit-With 'stale' }
  $sha = [Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes([string]$src.GetValue($P.name)))
  if ([BitConverter]::ToString($sha).Replace('-', '') -ne $P.command) { Exit-With 'stale' }
} else {
  $dir = if ($P.userFolder) { $P.userFolder } else { [Environment]::GetFolderPath('Startup') }
  if (-not [IO.File]::Exists((Join-Path $dir $P.name))) { Exit-With 'stale' }
}
$base = "$($P.user)\Explorer\StartupApproved\$($P.view)"
$old = Get-Hex (Open-Reg $base) $P.name
if ("$old" -ne "$($P.approved)") { Exit-With 'stale' }
# Bit 0 do primeiro byte = desligado; os 8 últimos bytes = quando foi desligado (FILETIME).
$first = if ($old) { [Convert]::ToByte($old.Substring(0, 2), 16) } else { 2 }
$b = New-Object byte[] 12
if ($P.enabled) { $b[0] = $first -band 0xFE } else {
  $b[0] = $first -bor 1
  [BitConverter]::GetBytes([DateTime]::UtcNow.ToFileTimeUtc()).CopyTo($b, 4)
}
$k = Open-Reg $base $true
$k.SetValue($P.name, $b, [Microsoft.Win32.RegistryValueKind]::Binary)
$k.Close()
if ((Get-Hex (Open-Reg $base) $P.name) -ne [BitConverter]::ToString($b)) { Exit-With 'failed' }
Exit-With 'ok'
