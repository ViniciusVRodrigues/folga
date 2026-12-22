# Tarefas agendadas que disparam no logon (9) ou ao ligar o PC (8), fora as do próprio Windows.
$svc = New-Object -ComObject Schedule.Service
$svc.Connect()
$rows = New-Object Collections.ArrayList
function Read-Folder($folder) {
  foreach ($t in $folder.GetTasks(1)) {
    try {
      $d = $t.Definition
      if (-not @($d.Triggers | Where-Object { $_.Type -eq 9 -or $_.Type -eq 8 }).Count) { continue }
      $a = @($d.Actions | Where-Object { $_.Type -eq 0 })
      if (-not $a.Count) { continue }
      $cmd = ('"{0}" {1}' -f $a[0].Path.Trim('"'), $a[0].Arguments).Trim()
      $exe = Get-Exe $cmd; $i = Get-Info $exe
      [void]$rows.Add(@{ kind = 'task'; scope = 'machine'; path = $t.Path; name = $t.Name; command = $cmd; enabled = [bool]$t.Enabled; elevated = ($d.Principal.RunLevel -eq 1); about = $d.RegistrationInfo.Description; exe = $exe; company = $i.company; description = $i.description; product = $i.product })
    } catch { }
  }
  foreach ($c in $folder.GetFolders(0)) { if ($c.Path -ne '\Microsoft') { Read-Folder $c } }
}
Read-Folder $svc.GetFolder('\')
Out-Rows $rows
