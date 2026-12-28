import os from 'node:os';
import { run } from '../clean/exec.js';

const GB = 1024 ** 3;

// Segundos desde a última tecla ou movimento do mouse (GetLastInputInfo), na sessão da pessoa.
const SCRIPT = `
Add-Type -Namespace F -Name I -MemberDefinition '[StructLayout(LayoutKind.Sequential)] public struct L { public uint s; public uint t; } [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref L l); [DllImport("kernel32.dll")] public static extern uint GetTickCount();'
$l = New-Object F.I+L; $l.s = 8
if (-not [F.I]::GetLastInputInfo([ref]$l)) { exit 1 }
[int64]$d = [int64][F.I]::GetTickCount() - [int64]$l.t
if ($d -lt 0) { $d += 4294967296 }
[int64]($d / 1000)
`;

async function idleSeconds() {
  const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { timeout: 30000 });
  const out = String(r?.stdout ?? r).trim();
  if (!/^\d+$/.test(out)) throw new Error('ociosidade ilegível');
  return Number(out);
}

async function cpuPct(ms = 3000) {
  const snap = () => os.cpus().reduce((a, { times: t }) => ({ idle: a.idle + t.idle, all: a.all + t.user + t.nice + t.sys + t.irq + t.idle }), { idle: 0, all: 0 });
  const a = snap();
  await new Promise((r) => { setTimeout(r, ms); });
  const b = snap();
  return b.all === a.all ? 0 : 100 * (1 - (b.idle - a.idle) / (b.all - a.all));
}

const SENSORS = { idleSeconds, cpuPct, freeRam: () => os.freemem() };

/**
 * Por que a rotina deve esperar agora, ou null. `durante`: a rotina já está rodando, então a CPU
 * (que inclui a dela) não conta. `critico`: disco quase cheio, então a CPU também não conta, senão um PC
 * que compila o dia todo nunca seria limpo. `emergencia`: disco quase zerado, em que os programas da pessoa já falham;
 * nada adia. Sem conseguir ler a ociosidade, considera que a pessoa está usando.
 */
export async function busyReason({ ociosoMin, cpuMax, ramLivreGB }, { durante = false, critico = false, emergencia = false, sensors = SENSORS } = {}) {
  if (emergencia) return null;
  if (sensors.freeRam() < ramLivreGB * GB) return 'pouca RAM livre';
  if (ociosoMin > 0) {
    let s = 0;
    try { s = await sensors.idleSeconds(); } catch { /* na dúvida, a pessoa está usando */ }
    if (s < ociosoMin * 60) return 'PC em uso';
  }
  if (!durante && !critico && (await sensors.cpuPct()) > cpuMax) return 'CPU ocupada';
  return null;
}

/** Versão para consultar em laço: lê os sensores no máximo a cada `everyMs`, e o primeiro motivo vale até o fim. */
export function pauseCheck(check, everyMs = 30000) {
  let last = Date.now();
  let reason = null;
  return async () => {
    if (!reason && Date.now() - last >= everyMs) {
      reason = await check();
      last = Date.now();
    }
    return reason;
  };
}
