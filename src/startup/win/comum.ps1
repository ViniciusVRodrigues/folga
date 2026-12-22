$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false

function Out-Rows($rows) { ConvertTo-Json -InputObject @($rows) -Depth 4 -Compress }

# Nomes de valor podem ter barra ou curinga: por isso .NET, e não o provedor de registro.
function Open-Reg([string]$path, [bool]$write = $false) {
  $hive, $sub = $path -split ':\\', 2
  $root = if ($hive -eq 'HKLM') { [Microsoft.Win32.Registry]::LocalMachine } else { [Microsoft.Win32.Registry]::CurrentUser }
  if ($write) { return $root.CreateSubKey($sub) }
  return $root.OpenSubKey($sub)
}

function Get-Hex($key, [string]$name) {
  if (-not $key) { return $null }
  $v = $key.GetValue($name)
  if ($v -is [byte[]]) { return [BitConverter]::ToString($v) }
  return $null
}

# Separa o executável do resto, com ou sem aspas ("C:\Program Files\X\x.exe -a" também vale).
function Get-Exe([string]$command) {
  $c = [Environment]::ExpandEnvironmentVariables($command).Trim()
  if ($c.StartsWith('"')) { $e = $c.Substring(1).Split('"')[0] }
  else {
    $m = [regex]::Match($c, '^(.+?\.(exe|com|bat|cmd|vbs|ps1|scr))(\s|,|$)', 'IgnoreCase')
    $e = if ($m.Success) { $m.Groups[1].Value } else { $c.Split(' ')[0] }
  }
  $e = $e -replace '^\\\?\?\\', '' -replace '^\\SystemRoot', $env:SystemRoot
  if ($e -and $e -notmatch '[\\/]') {
    $f = Get-Command -Name ([Management.Automation.WildcardPattern]::Escape($e)) -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($f) { $e = $f.Path }
  }
  try { return [IO.Path]::GetFullPath($e) } catch { return $e }
}

function Get-Info([string]$exe) {
  $i = @{ company = $null; description = $null; product = $null }
  try {
    $v = [Diagnostics.FileVersionInfo]::GetVersionInfo($exe)
    $i.company = $v.CompanyName; $i.description = $v.FileDescription; $i.product = $v.ProductName
  } catch { }
  return $i
}
