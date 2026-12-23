// Sobe o leitor da tabela do NTFS (win/FolgaMft.cs) pelo UAC. Só ele é elevado, só lê, e sai ao terminar.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { encodeScript } from '../clean/admin.js';
import { POWERSHELL, buildElevatedWrapper } from '../scan/fast.js';

const SOURCE = fileURLToPath(new URL('./win/FolgaMft.cs', import.meta.url));
const DECLINED = 1223;

/** Confere o sha256 do código do pacote e roda esses mesmos bytes. Unidade e pipe são validados aqui. */
export function buildMftScript(drive, pipe, { source = SOURCE } = {}) {
  if (!/^[A-Za-z]:$/.test(drive) || !/^folga-[0-9A-F]{32}$/.test(pipe)) throw new Error('pedido inválido');
  const sha = crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex');
  return [
    "$ErrorActionPreference = 'Stop'",
    `$b = [IO.File]::ReadAllBytes('${source.replace(/'/g, "''")}')`,
    "$h = -join ([Security.Cryptography.SHA256]::Create().ComputeHash($b) | ForEach-Object { $_.ToString('x2') })",
    `if ($h -ne '${sha}') { exit 3 }`,
    'Add-Type -TypeDefinition ([Text.Encoding]::UTF8.GetString($b)) -ReferencedAssemblies System.Core',
    `exit [FolgaMft]::Run('${drive}', '${pipe}')`,
  ].join('\n');
}

/** Devolve { ok, declined }. */
export function readElevated(drive, pipe, { signal } = {}) {
  return new Promise((resolve) => {
    const child = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodeScript(buildElevatedWrapper(buildMftScript(drive, pipe)))], {
      windowsHide: true, stdio: 'ignore', signal,
    });
    child.on('error', () => resolve({ ok: false, declined: !!signal?.aborted }));
    child.on('exit', (code) => resolve({ ok: code === 0, declined: code === DECLINED }));
  });
}
