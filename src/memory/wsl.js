// Teto e uso do WSL 2 e do Docker Desktop. Só leitura: nunca liga, desliga ou altera a VM.
import fs from 'node:fs';
import path from 'node:path';
import { run } from '../clean/exec.js';
import { knownLocations } from '../platform/index.js';
import { adviseWsl, GB } from './advice.js';

const SIZE = { '': 1, B: 1, KB: 1024, MB: 1024 ** 2, GB, TB: 1024 ** 4 };

export function parseWslConfig(text) {
  const out = {};
  let section = '';
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.replace(/\s*#.*$/, '').trim();
    const s = /^\[(.+)\]$/.exec(line);
    if (s) { section = s[1].trim().toLowerCase(); continue; }
    const kv = /^([^=]+?)\s*=\s*(.*)$/.exec(line);
    if (kv) out[`${section}.${kv[1].toLowerCase()}`] = kv[2].trim();
  }
  const m = /^(\d+)\s*([KMGT]?B?)$/i.exec(out['wsl2.memory'] || '');
  const unit = m?.[2].toUpperCase() || '';
  return {
    memory: m ? Number(m[1]) * (SIZE[unit] ?? SIZE[unit + 'B']) : null,
    reclaimOff: /^disabled$/i.test(out['experimental.automemoryreclaim'] || out['wsl2.automemoryreclaim'] || ''),
  };
}

/** Memória em uso dentro da VM, por uma distribuição que já está rodando (nunca liga uma parada). */
export async function usedInside(exec) {
  const opts = { timeout: 8000, env: { ...process.env, WSL_UTF8: '1' } };
  const list = (await exec('wsl.exe', ['--list', '--running', '--quiet'], opts)).stdout.replace(/\0/g, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!list.length) return null;
  const distro = list.includes('docker-desktop') ? 'docker-desktop' : list[0];
  const { stdout } = await exec('wsl.exe', ['--distribution', distro, '--exec', 'cat', '/proc/meminfo'], opts);
  const kb = (k) => Number(new RegExp(`^${k}:\\s+(\\d+) kB`, 'm').exec(stdout)?.[1] || NaN);
  const used = (kb('MemTotal') - kb('MemAvailable')) * 1024;
  return used > 0 ? used : null;
}

const readText = (f) => fs.promises.readFile(f, 'utf8').catch(() => null);

export async function readWsl(snapshot, { env = process.env, exec = run, wslUsed = usedInside } = {}) {
  const L = knownLocations(env);
  const [cfgText, ...dockerTexts] = await Promise.all([
    readText(path.join(L.home, '.wslconfig')),
    ...['settings-store.json', 'settings.json'].map((f) => readText(path.join(L.appData, 'Docker', f))),
  ]);
  const cfg = parseWslConfig(cfgText || '');
  let docker = null;
  for (const text of dockerTexts) if (!docker && text) try { docker = JSON.parse(text); } catch { /* arquivo ilegível */ }
  const hyperV = docker && (docker.WslEngineEnabled ?? docker.wslEngineEnabled) === false;
  const vms = [...snapshot.processes.values()].filter((p) => /^vmmem/i.test(p.name));
  const running = vms.length > 0;
  const ram = snapshot.physical.total;

  let source = 'default', ceiling = Math.floor(ram / 2);
  if (hyperV) {
    const mib = Number(docker.MemoryMiB ?? docker.memoryMiB);
    if (mib > 0) { source = 'docker'; ceiling = mib * 1024 ** 2; }
  } else if (cfg.memory) { source = 'wslconfig'; ceiling = cfg.memory; }

  const used = running && !hyperV ? await wslUsed(exec).catch(() => null) : null;
  return {
    installed: running || !!docker || cfgText !== null, running, usesDocker: !!docker, engine: hyperV ? 'hyper-v' : 'wsl',
    ceiling, ceilingSource: source, used, held: vms.reduce((s, p) => s + p.commit, 0),
    hasConfig: cfgText !== null, reclaimOff: cfg.reclaimOff,
    recommendation: running ? adviseWsl({ ram, ceiling, source, used }) : { level: 'off', suggested: null },
  };
}
