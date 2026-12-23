# Chaves Run (usuário e máquina) e pastas Inicializar, com o estado em StartupApproved.
$rows = @()
$keys = @(
  @{ scope = 'user'; base = $P.user; view = 'Run'; approved = $P.user },
  @{ scope = 'machine'; base = $P.machine; view = 'Run'; approved = $P.machine },
  @{ scope = 'machine'; base = $P.machine32; view = 'Run32'; approved = $P.machine }
)
foreach ($k in $keys) {
  $run = Open-Reg "$($k.base)\Run"
  if (-not $run) { continue }
  $ap = Open-Reg "$($k.approved)\Explorer\StartupApproved\$($k.view)"
  foreach ($n in $run.GetValueNames()) {
    $cmd = [string]$run.GetValue($n)
    if (-not $n -or -not $cmd) { continue }
    $exe = Get-Exe $cmd; $i = Get-Info $exe
    $rows += @{ kind = 'run'; scope = $k.scope; view = $k.view; name = $n; command = $cmd; approved = (Get-Hex $ap $n); exe = $exe; company = $i.company; description = $i.description; product = $i.product }
  }
}
$shell = $null
$folders = @(
  @{ scope = 'user'; dir = $(if ($P.userFolder) { $P.userFolder } else { [Environment]::GetFolderPath('Startup') }); approved = $P.user },
  @{ scope = 'machine'; dir = $(if ($P.machineFolder) { $P.machineFolder } else { [Environment]::GetFolderPath('CommonStartup') }); approved = $P.machine }
)
foreach ($f in $folders) {
  if (-not $f.dir -or -not [IO.Directory]::Exists($f.dir)) { continue }
  $ap = Open-Reg "$($f.approved)\Explorer\StartupApproved\StartupFolder"
  foreach ($file in [IO.Directory]::GetFiles($f.dir)) {
    $n = [IO.Path]::GetFileName($file)
    if ($n -eq 'desktop.ini') { continue }
    $exe = $file; $cmd = $file
    if ($n -like '*.lnk') {
      try {
        if (-not $shell) { $shell = New-Object -ComObject WScript.Shell }
        $l = $shell.CreateShortcut($file)
        if ($l.TargetPath) { $exe = $l.TargetPath; $cmd = ('"{0}" {1}' -f $l.TargetPath, $l.Arguments).Trim() }
      } catch { }
    }
    $i = Get-Info $exe
    $rows += @{ kind = 'folder'; scope = $f.scope; view = 'StartupFolder'; name = $n; command = $cmd; approved = (Get-Hex $ap $n); exe = $exe; company = $i.company; description = $i.description; product = $i.product }
  }
}
Out-Rows $rows
