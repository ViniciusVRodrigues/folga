import crypto from 'node:crypto';
import path from 'node:path';
import { protectedReason, locationsFor, WINDIR_ALLOWED } from './guard.js';
import { run } from './exec.js';

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

/** Pastas que um item de admin pode esvaziar: subpastas permitidas do Windows e o WER do ProgramData. */
function adminAllowed(p, env) {
  const L = locationsFor(env);
  const roots = [...WINDIR_ALLOWED.map((s) => path.join(L.windir, s)), path.join(L.programData, 'Microsoft', 'Windows', 'WER')];
  return roots.some((r) => path.resolve(p).toLowerCase() === path.resolve(r).toLowerCase())
    && !protectedReason(p, { env, contents: true });
}

/**
 * Tarefas de admin com texto fixo, escolhidas pelo catálogo (nunca pelo cliente). Fonte: documentação da Microsoft
 * (https://learn.microsoft.com/en-us/windows/deployment/do/waas-delivery-optimization-monitor e
 * https://learn.microsoft.com/en-us/troubleshoot/windows-client/installing-updates-features-roles/additional-resources-for-windows-update).
 * - `services`: serviços parados antes de limpar as pastas do item e religados depois (mesmo se a limpeza falhar).
 * - `command`: o item não tem pasta lida pelo app; a limpeza é o cmdlet oficial.
 */
export const ADMIN_TASKS = {
  'windows-update': { services: ['wuauserv', 'bits'] },
  'delivery-optimization': { command: 'Delete-DeliveryOptimizationCache -Force -ErrorAction Continue' },
};

const SIZE_SCRIPT = '(Get-DeliveryOptimizationPerfSnap -WarningAction SilentlyContinue).CacheSizeBytes';

/** Tamanho que o Windows informa para o cache de uma tarefa de admin (sem elevar). null se não der para saber. */
export async function adminTaskSize(task, exec = run) {
  if (task !== 'delivery-optimization') return null;
  try {
    const out = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SIZE_SCRIPT], { timeout: 30000 });
    const n = Number.parseInt(String(out.stdout).trim(), 10);
    return Number.isFinite(n) && n >= 0 ? n : null;
  } catch { return null; }
}

/**
 * Monta o script PowerShell só com caminhos fixos do catálogo. `entries` = [{ id, paths, task? }].
 * Lança se algum caminho não for uma das pastas de admin permitidas ou se a tarefa não existir.
 */
export function buildAdminScript(entries, { env } = {}) {
  const lines = ["$ErrorActionPreference = 'Continue'", ''];
  for (const e of [...entries].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const task = e.task == null ? null : ADMIN_TASKS[e.task];
    if (e.task != null && !Object.hasOwn(ADMIN_TASKS, e.task)) throw new Error(`Tarefa não permitida para admin: ${e.task}`);
    lines.push(`# ${e.id}`);
    const svc = task?.services;
    if (svc) {
      lines.push(
        `$running = @(@(${svc.map(q).join(', ')}) | Where-Object { (Get-Service -Name $_ -ErrorAction SilentlyContinue).Status -eq 'Running' })`,
        'try {',
        '  foreach ($s in $running) { Stop-Service -Name $s -Force -ErrorAction Continue }',
      );
    }
    if (task?.command) lines.push(task.command);
    for (const p of e.paths) {
      if (!adminAllowed(p, env)) throw new Error(`Caminho não permitido para admin: ${p}`);
      lines.push(
        `$p = ${q(p)}`,
        'if (Test-Path -LiteralPath $p) {',
        '  Get-ChildItem -LiteralPath $p -Force -ErrorAction Continue | ForEach-Object {',
        '    if ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) { $_.Delete() }',
        '    else {',
        '      Get-ChildItem -LiteralPath $_.FullName -Recurse -Force -Attributes ReparsePoint -ErrorAction SilentlyContinue | ForEach-Object { $_.Delete() }',
        '      Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction Continue',
        '    }',
        '  }',
        '}',
      );
    }
    if (svc) {
      lines.push(
        '} finally {',
        `  foreach ($s in @(${[...svc].reverse().map(q).join(', ')})) { if ($running -contains $s) { Start-Service -Name $s -ErrorAction Continue } }`,
        '}',
      );
    }
    lines.push('');
  }
  const script = lines.join('\r\n');
  return { script, sha256: sha(script) };
}

export const encodeScript = (script) => Buffer.from(script, 'utf16le').toString('base64');

/** Hash do texto que o PowerShell vai decodificar (para provar que é o script exibido). */
export const hashOfEncoded = (b64) => sha(Buffer.from(b64, 'base64').toString('utf16le'));

/**
 * Executa o script com elevação por UAC. `exec` injetável. Devolve { ok, declined, encoded, sha256 }.
 * O processo do servidor nunca roda elevado: só o filho do Start-Process -Verb RunAs.
 */
export async function runElevated(script, { exec = run, timeout = 15 * 60 * 1000 } = {}) {
  const encoded = encodeScript(script);
  const sha256 = sha(script);
  const wrapper = [
    "$ErrorActionPreference = 'Stop'",
    'try {',
    `  $p = Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${encoded}'`,
    '  exit $p.ExitCode',
    '} catch { [Console]::Error.WriteLine($_.Exception.Message); if ($_.Exception.NativeErrorCode -eq 1223) { exit 1223 } else { exit 1 } }',
  ].join('\n');
  try {
    await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodeScript(wrapper)], { timeout });
    return { ok: true, declined: false, encoded, sha256 };
  } catch (e) {
    const msg = `${e.stderr || ''}${e.stdout || ''}${e.message || ''}`;
    const declined = e.code === 1223 || /canceled by the user|cancelled by the user|cancelada pelo usu/i.test(msg);
    return { ok: false, declined, encoded, sha256, error: msg.slice(-500) };
  }
}
