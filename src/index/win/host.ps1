# Ajudante residente do folga: um PowerShell só, sem elevação, que carrega o C# do pacote uma vez e responde pedidos.
# Entrada: "id<TAB>comando<TAB>argumentos em base64, separados por vírgula". Argumento nunca vira código.
# Saída: "=id<TAB>ok|erro<TAB>quantidade de linhas" e as linhas. Entrada fechada = grava o índice e sai.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$stdin = New-Object IO.StreamReader ([Console]::OpenStandardInput()), (New-Object Text.UTF8Encoding $false)
$stdout = New-Object IO.StreamWriter ([Console]::OpenStandardOutput()), (New-Object Text.UTF8Encoding $false), 65536
$loaded = @{}

# Confere o sha256 e carrega. O compilado fica guardado para a próxima abertura, com nome pelo sha do código;
# o sha do próprio compilado fica com ele, e arquivo que não bate é refeito.
function Import-Source([string]$type, [string]$path, [string]$sha, [string]$cache) {
  if ($loaded[$type]) { return }
  $bytes = [IO.File]::ReadAllBytes($path)
  $hash = [Security.Cryptography.SHA256]::Create()
  if ([BitConverter]::ToString($hash.ComputeHash($bytes)).Replace('-', '') -ne $sha) { throw 'codigo do leitor alterado' }
  $dll = Join-Path $cache "$type-$($sha.Substring(0, 16)).dll"
  $mark = "$dll.sha256"
  $image = $null
  if ([IO.File]::Exists($dll) -and [IO.File]::Exists($mark)) {
    $image = [IO.File]::ReadAllBytes($dll)
    if ([BitConverter]::ToString($hash.ComputeHash($image)) -ne [IO.File]::ReadAllText($mark)) { $image = $null }
  }
  if (-not $image) {
    [void][IO.Directory]::CreateDirectory($cache)
    Get-ChildItem -LiteralPath $cache -Filter "$type-*.dll*" -ErrorAction SilentlyContinue | Where-Object Name -NotLike '*.tmp.dll' | Remove-Item -Force -ErrorAction SilentlyContinue
    $tmp = Join-Path $cache "$type-$PID.tmp.dll"
    Add-Type -TypeDefinition ([Text.Encoding]::UTF8.GetString($bytes)) -OutputAssembly $tmp
    $image = [IO.File]::ReadAllBytes($tmp)
    try {
      [IO.File]::Delete($dll); [IO.File]::Move($tmp, $dll)
      [IO.File]::WriteAllText($mark, [BitConverter]::ToString($hash.ComputeHash($image)))
    } catch { }
  }
  [void][Reflection.Assembly]::Load($image)
  $loaded[$type] = $true
}

while ($null -ne ($line = $stdin.ReadLine())) {
  $id, $cmd, $rest = $line -split "`t", 3
  $status = 'ok'
  try {
    # argumento vazio continua sendo argumento: descartar mudaria a posição dos outros
    [string[]]$a = @(if ($rest) { $rest -split ',' }) | ForEach-Object { [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($_)) }
    $out = switch ($cmd) {
      'load' { Import-Source $a[0] $a[1] $a[2] $a[3]; '' }
      'refresh' { [FolgaIndex]::Refresh($a[0], $a[1], [int]$a[2], $a[3]) }
      'status' { [FolgaIndex]::Status($a[0]) }
      'elevated' { [FolgaIndex]::Elevated($a[0], $a[1], [int]$a[2]) }
      'drop' { [FolgaIndex]::DropElevated($a[0]) }
      'cancel' { [FolgaIndex]::Cancel($a[0]) }
      'save' { [FolgaIndex]::SaveAll() }
      'query' { [FolgaIndex]::Query($a[0], [string[]]$a[1..($a.Length - 1)]) }
      'mem' { [FolgaMem]::Capture($a) }
      default { throw 'comando desconhecido' }
    }
  } catch { $status = 'erro'; $out = ($_.Exception.Message -replace '[\r\n\t]+', ' ') }
  $text = ([string]$out).TrimEnd("`n")
  $count = if ($text) { $text.Split("`n").Length } else { 0 }
  $stdout.Write("=$id`t$status`t$count`n")
  if ($count) { $stdout.Write($text); $stdout.Write("`n") }
  $stdout.Flush()
}
if ($loaded['FolgaIndex']) { [void][FolgaIndex]::SaveAll() }
