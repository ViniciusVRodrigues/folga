import { run } from '../clean/exec.js';

// Toast nativo do Windows pelo PowerShell 5.1, sem módulo extra. O texto vai por variável de
// ambiente (nunca interpolado no script) e é escapado como XML lá dentro.
const SCRIPT = `
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$t = [System.Security.SecurityElement]::Escape($env:FOLGA_TITULO)
$c = [System.Security.SecurityElement]::Escape($env:FOLGA_TEXTO)
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml("<toast duration='long'><visual><binding template='ToastGeneric'><text>$t</text><text>$c</text></binding></visual></toast>")
$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
`;

export async function notify(titulo, texto, exec = run) {
  if (process.platform !== 'win32') return false;
  const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
  try {
    await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
      timeout: 30000, env: { ...process.env, FOLGA_TITULO: titulo, FOLGA_TEXTO: texto.slice(0, 700) },
    });
    return true;
  } catch { return false; }
}
