# Serviços que iniciam sozinhos e não são da Microsoft.
$rows = @()
foreach ($s in Get-CimInstance Win32_Service -Filter "StartMode='Auto'" -Property Name, DisplayName, Description, State, ProcessId, PathName) {
  if (-not $s.PathName) { continue }
  $exe = Get-Exe $s.PathName; $i = Get-Info $exe
  if ($i.company -like 'Microsoft*') { continue }
  $rows += @{ kind = 'service'; scope = 'machine'; name = $s.Name; title = $s.DisplayName; about = $s.Description; command = $s.PathName; running = ($s.State -eq 'Running'); pid = [int]$s.ProcessId; exe = $exe; company = $i.company; description = $i.description; product = $i.product }
}
Out-Rows $rows
