# Processos com caminho e memória própria (a mesma coluna do Gerenciador de Tarefas).
$mem = @{}
try { foreach ($x in Get-CimInstance Win32_PerfRawData_PerfProc_Process -Property IDProcess, WorkingSetPrivate) { $mem[[int]$x.IDProcess] = [long]$x.WorkingSetPrivate } } catch { }
$rows = foreach ($x in Get-CimInstance Win32_Process -Property ProcessId, Name, ExecutablePath, WorkingSetSize) {
  $id = [int]$x.ProcessId
  @{ pid = $id; name = $x.Name; path = $x.ExecutablePath; memory = $(if ($mem.ContainsKey($id)) { $mem[$id] } else { [long]$x.WorkingSetSize }) }
}
Out-Rows $rows
