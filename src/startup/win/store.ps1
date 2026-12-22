# Aplicativos da Store: a lista vem do manifesto de cada pacote; o estado, do registro do usuário.
# "ms-resource:Nome" aponta para o texto traduzido dentro do pacote.
function Read-Res([string]$s, [string]$full) {
  if ($s -notlike 'ms-resource:*') { return $s }
  $r = $s.Substring(12)
  if ($r -notlike '//*') { $r = '//' + ($full -split '_')[0] + $(if ($r -like '/*') { $r } else { "/Resources/$r" }) }
  if (-not ('Folga.Res' -as [type])) {
    Add-Type -Namespace Folga -Name Res -MemberDefinition '[DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] public static extern int SHLoadIndirectString(string s, System.Text.StringBuilder o, int n, IntPtr r);'
  }
  $b = New-Object Text.StringBuilder 512
  if ([Folga.Res]::SHLoadIndirectString("@{$full`?ms-resource:$r}", $b, 512, [IntPtr]::Zero) -eq 0) { return $b.ToString() }
  return $null
}
$rows = @()
$data = Open-Reg "$($P.appModel)\SystemAppData"
$repo = Open-Reg "$($P.appModel)\Repository\Packages"
if ($data -and $repo) {
  $wanted = @{}
  foreach ($fam in $data.GetSubKeyNames()) {
    $fk = $data.OpenSubKey($fam)
    foreach ($t in $fk.GetSubKeyNames()) { $tk = $fk.OpenSubKey($t); if ($tk -and $null -ne $tk.GetValue('State')) { $wanted[$fam] = $fk } }
  }
  $seen = @{}
  foreach ($full in $repo.GetSubKeyNames()) {
    $x = $full -split '_'
    $fam = $x[0] + '_' + $x[-1]
    if (-not $wanted.ContainsKey($fam)) { continue }
    $pk = $repo.OpenSubKey($full); $dir = [string]$pk.GetValue('PackageRootFolder')
    if (-not $dir) { continue }
    # Pacote com o programa fora dele (o Copilot, por exemplo) guarda o manifesto em WindowsApps.
    $mf = @("$dir\AppxManifest.xml", "$env:ProgramFiles\WindowsApps\$full\AppxManifest.xml") | Where-Object { [IO.File]::Exists($_) } | Select-Object -First 1
    if (-not $mf) { continue }
    try { $xml = New-Object Xml.XmlDocument; $xml.XmlResolver = $null; $xml.Load($mf) } catch { continue }
    $pub = $xml.SelectSingleNode("//*[local-name()='Properties']/*[local-name()='PublisherDisplayName']")
    foreach ($node in $xml.SelectNodes("//*[local-name()='StartupTask']")) {
      $task = $node.GetAttribute('TaskId')
      if (-not $task -or $seen["$fam|$task"]) { continue }
      $tk = $wanted[$fam].OpenSubKey($task)
      if (-not $tk) { continue }
      $seen["$fam|$task"] = $true
      $name = Read-Res $node.GetAttribute('DisplayName') $full
      if (-not $name) { $name = Read-Res ([string]$pk.GetValue('DisplayName')) $full }
      $publisher = if ($pub) { Read-Res $pub.InnerText $full } else { $null }
      $rows += @{ kind = 'store'; scope = 'user'; family = $fam; task = $task; name = $name; company = $publisher; state = [int]$tk.GetValue('State'); dir = $dir }
    }
  }
}
Out-Rows $rows
