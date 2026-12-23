// Conversa com o leitor nativo (win/FolgaMem.cs), compilado pelo PowerShell do Windows sem elevação.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { run } from '../clean/exec.js';
import { encodeScript } from '../clean/admin.js';
import { POWERSHELL } from '../scan/fast.js';
import { RUNTIMES } from './servers.js';

const SOURCE = fileURLToPath(new URL('./win/FolgaMem.cs', import.meta.url));
const psQuote = (s) => "'" + String(s).replace(/'/g, "''") + "'";

async function helper(args, host, timeout = 60000) {
  if (host) {
    // no ajudante residente a leitura custa milissegundos; se ele falhar, segue pelo caminho direto
    let rows = null;
    try {
      await host.load('FolgaMem', SOURCE);
      rows = (await host.call('mem', args, { timeout })).filter(Boolean).map((l) => l.split('\t'));
    } catch { /* cada encerramento confere o início do processo: repetir é seguro */ }
    if (rows?.at(-1)?.[0] === 'E') return rows;
  }
  const src = await fs.promises.readFile(SOURCE);
  const sha = crypto.createHash('sha256').update(src).digest('hex');
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$b = [IO.File]::ReadAllBytes(${psQuote(SOURCE)})`,
    "$h = -join ([Security.Cryptography.SHA256]::Create().ComputeHash($b) | ForEach-Object { $_.ToString('x2') })",
    `if ($h -ne '${sha}') { exit 3 }`,
    'Add-Type -TypeDefinition ([Text.Encoding]::UTF8.GetString($b))',
    `exit [FolgaMem]::Run(@(${args.map(psQuote).join(', ')}))`,
  ].join('\n');
  const { stdout } = await run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodeScript(script)], { timeout, maxBuffer: 32 * 1024 * 1024 });
  const rows = stdout.split('\n').filter(Boolean).map((l) => l.split('\t'));
  if (rows.at(-1)?.[0] !== 'E') throw new Error('leitura de memória incompleta');
  return rows;
}

/** O início (FILETIME) fica como texto: não cabe em Number sem perder precisão. */
export function parseSnapshot(rows) {
  const s = { physical: null, commit: null, pagefiles: [], pagefileConfig: [], processes: new Map(), listeners: [], descriptions: new Map() };
  const details = [];
  for (const f of rows) {
    const n = (i) => Number(f[i]);
    if (f[0] === 'M') {
      s.physical = { total: n(1), available: n(2), used: n(1) - n(2) };
      s.commit = { used: n(3), limit: n(4), peak: n(5) };
    } else if (f[0] === 'G') s.pagefiles.push({ path: f[4], size: n(1), used: n(2), peak: n(3) });
    else if (f[0] === 'R') s.pagefileConfig.push(f[1]);
    else if (f[0] === 'P') s.processes.set(n(1), { pid: n(1), parent: n(2), start: f[3], session: n(4), commit: n(5), workingSet: n(6), name: f[7], exe: '', cwd: '', cmd: '' });
    else if (f[0] === 'L') s.listeners.push({ pid: n(1), port: n(2), connections: n(3) });
    else if (f[0] === 'D') s.descriptions.set(f[1].toLowerCase(), f[2]);
    else if (f[0] === 'C') details.push(f);
  }
  for (const f of details) {
    const p = s.processes.get(Number(f[1]));
    if (p) { p.exe = f[2]; p.cwd = f[3]; p.fromClaude = f[4] === '1'; p.cmd = f[5]; }
  }
  return s;
}

export const readSnapshot = async (host) => parseSnapshot(await helper(['read', RUNTIMES.join(',')], host));

/**
 * Encerra cada { pid, start }. O leitor confere o início no mesmo handle que encerra, então um PID
 * reaproveitado nunca é atingido. Devolve Map pid -> done | gone | changed | denied | failed.
 */
export async function stopProcesses(list, host) {
  const rows = await helper(['stop', ...list.map((p) => `${Number(p.pid)}:${BigInt(p.start)}`)], host);
  return new Map(rows.filter((f) => f[0] === 'S').map((f) => [Number(f[1]), f[2]]));
}
