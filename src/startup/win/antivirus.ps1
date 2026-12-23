# Antivírus registrados na Central de Segurança do Windows.
Out-Rows @(Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct | ForEach-Object { @{ name = $_.displayName; exe = $_.pathToSignedProductExe } })
