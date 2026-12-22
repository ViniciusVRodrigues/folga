import fs from 'node:fs';
import path from 'node:path';
import trashDefault from 'trash';
import { checkPath, locationsFor } from '../clean/guard.js';
import { removeTree } from '../clean/remove.js';
import { runCommand } from '../clean/commands.js';
import { run } from '../clean/exec.js';
import { measure } from '../catalog/util.js';

const DAY = 86400000;
const HOUR = 3600000;
/** Caches de ferramentas de teste e build que moram no Temp e se refazem sozinhos. */
export const TEMP_CACHES = ['jest', 'metro-cache', 'node-compile-cache', 'hyperframes-extract-cache-u'];

const readdir = (p) => fs.promises.readdir(p, { withFileTypes: true }).catch(() => []);
const lstat = (p) => fs.promises.lstat(p).catch(() => null);

/** Data mais recente dentro de `p` (até `depth` níveis e `budget` entradas; sem seguir links). */
export async function newestDeep(p, { depth = 4, budget = 3000 } = {}) {
  const st = await lstat(p);
  if (!st) return 0;
  let newest = st.mtimeMs;
  if (!st.isDirectory()) return newest;
  const left = { n: budget };
  async function go(dir, d) {
    for (const e of await readdir(dir)) {
      if (left.n-- <= 0) { newest = Infinity; return; } // grande demais para saber: trata como recente
      const c = path.join(dir, e.name);
      const s = await lstat(c);
      if (s) newest = Math.max(newest, s.mtimeMs);
      if (e.isDirectory() && !e.isSymbolicLink() && d < depth) await go(c, d + 1);
    }
  }
  await go(p, 1);
  return newest;
}

/** Filhos de `dir` sem nada mexido desde `before` (olhando dentro das pastas). */
async function staleChildren(dir, before, filter = () => true) {
  const out = [];
  for (const e of await readdir(dir)) {
    if (!filter(e)) continue;
    const p = path.join(dir, e.name);
    if ((await newestDeep(p)) < before) out.push(p);
  }
  return out;
}

/** Pasta em uso? Renomear falha no Windows quando há arquivo aberto ou diretório atual dentro dela. */
async function busy(p) {
  const tmp = `${p}~folga`;
  try { await fs.promises.rename(p, tmp); } catch (e) { return e.code !== 'ENOENT'; }
  for (let i = 0; i < 20; i++) {
    try { await fs.promises.rename(tmp, p); return false; } catch { await new Promise((r) => setTimeout(r, 250)); }
  }
  return true;
}

/** Remove (ou simula) cada caminho depois do checkPath sob `root`. */
async function removeAll(kind, paths, root, { remover, env, record }) {
  for (const p of paths) {
    const chk = await checkPath(p, { allowedRoot: root, env });
    if (!chk.ok) { record({ tipo: kind, caminho: p, resultado: `pulado:${chk.reason}` }); continue; }
    const bytes = (await measure([p])).size;
    if (!remover) { record({ tipo: kind, caminho: p, bytes, resultado: 'simulado' }); continue; }
    const { failed } = await removeTree(p);
    record({ tipo: kind, caminho: p, bytes, resultado: failed.length ? `parcial:${failed[0].reason}` : 'removido' });
  }
}

async function dockerUp() {
  try { await run('docker', ['info', '--format', '{{.ServerVersion}}'], { timeout: 30000 }); return true; } catch { return false; }
}

/** Lixo que se refaz sozinho. `apertado` encurta os prazos e inclui caches de pacote. */
export async function runCommons({ apertado, remover, now = Date.now(), env = process.env, record, docker = dockerUp, command = runCommand }) {
  const L = locationsFor(env);
  const ctx = { remover, env, record };
  const tempCut = now - (apertado ? 1 : 3) * DAY;
  const tempItems = await staleChildren(L.temp, tempCut, (e) => e.name.toLowerCase() !== 'claude' && !TEMP_CACHES.includes(e.name));
  await removeAll('temp', tempItems, L.temp, ctx);
  const caches = [];
  for (const n of TEMP_CACHES) {
    const p = path.join(L.temp, n);
    const st = await lstat(p);
    if (st && st.mtimeMs < now - 12 * HOUR) caches.push(p);
  }
  await removeAll('cache-temp', caches, L.temp, ctx);

  // Rascunhos de sessões do Claude Code no Temp: o checkPath protege a pasta (a tela nunca a oferece);
  // aqui só saem subpastas sem nada mexido há dias e que não estão em uso.
  const ct = path.join(L.temp, 'claude');
  for (const parent of [ct, path.join(ct, 's')]) {
    for (const p of await staleChildren(parent, tempCut, (e) => e.isDirectory() && !e.isSymbolicLink() && !(parent === ct && e.name === 's'))) {
      if (await busy(p)) { record({ tipo: 'claude-temp', caminho: p, resultado: 'pulado:in-use' }); continue; }
      const bytes = (await measure([p])).size;
      if (!remover) { record({ tipo: 'claude-temp', caminho: p, bytes, resultado: 'simulado' }); continue; }
      const { failed } = await removeTree(p);
      record({ tipo: 'claude-temp', caminho: p, bytes, resultado: failed.length ? `parcial:${failed[0].reason}` : 'removido' });
    }
  }

  if (await docker()) {
    for (const args of [['image', 'prune', '-f'], ['builder', 'prune', '-f', '--filter', 'until=72h'], ['volume', 'prune', '-f']]) {
      if (!remover) { record({ tipo: 'docker', caminho: `docker ${args.join(' ')}`, resultado: 'simulado' }); continue; }
      try {
        const { stdout } = await run('docker', args, { timeout: 10 * 60000 });
        record({ tipo: 'docker', caminho: `docker ${args.join(' ')}`, resultado: 'ok', saida: stdout.split(/\r?\n/).filter(Boolean).pop() || '' });
      } catch (e) { record({ tipo: 'docker', caminho: `docker ${args.join(' ')}`, resultado: 'falhou' }); }
    }
  }
  if (!apertado) return;

  if (remover) {
    const r = await command({ file: 'npm', args: ['cache', 'clean', '--force'] });
    record({ tipo: 'npm-cache', caminho: 'npm cache clean --force', resultado: r.ok ? 'ok' : `falhou:${r.reason}` });
  } else record({ tipo: 'npm-cache', caminho: 'npm cache clean --force', resultado: 'simulado' });
  const gradle = path.join(L.home, '.gradle');
  for (const sub of ['caches', 'daemon', path.join('wrapper', 'dists')]) {
    await removeAll('gradle', await staleChildren(path.join(gradle, sub), now - 30 * DAY, (e) => e.isDirectory()), gradle, ctx);
  }
  const dumps = path.join(L.localAppData, 'CrashDumps');
  await removeAll('crashdumps', await staleChildren(dumps, now - DAY, (e) => e.isFile()), dumps, ctx);
}

/**
 * Artefatos de build configurados (`{ pasta, extensao, manter, dias, acao }`): mantém os `manter` mais novos;
 * dos outros, os com mais de `dias` dias vão para a Lixeira (`acao: "lixeira"`) ou só entram no aviso.
 * Devolve [{ pasta, arquivos, bytes, acao }] do que ficou para a pessoa decidir.
 */
export async function runArtifacts(rules, { remover, now = Date.now(), env = process.env, record, trash = trashDefault }) {
  const pending = [];
  for (const r of rules) {
    const ext = r.extensao.toLowerCase().replace(/^\*?\.?/, '.');
    const files = [];
    for (const e of await readdir(r.pasta)) {
      if (!e.isFile() || !e.name.toLowerCase().endsWith(ext)) continue;
      const p = path.join(r.pasta, e.name);
      const st = await lstat(p);
      if (st) files.push({ p, mtime: st.mtimeMs, size: st.size });
    }
    files.sort((a, b) => b.mtime - a.mtime);
    const old = files.slice(r.manter ?? 3).filter((f) => f.mtime < now - (r.dias ?? 14) * DAY);
    if (!old.length) continue;
    if ((r.acao || 'avisar') === 'avisar') {
      pending.push({ pasta: r.pasta, arquivos: old.length, bytes: old.reduce((s, f) => s + f.size, 0) });
      continue;
    }
    for (const f of old) {
      const chk = await checkPath(f.p, { allowedRoot: r.pasta, env });
      if (!chk.ok) { record({ tipo: 'artefato', caminho: f.p, resultado: `pulado:${chk.reason}` }); continue; }
      if (!remover) { record({ tipo: 'artefato', caminho: f.p, bytes: f.size, resultado: 'simulado' }); continue; }
      try { await trash([f.p]); record({ tipo: 'artefato', caminho: f.p, bytes: f.size, resultado: 'lixeira' }); } catch { record({ tipo: 'artefato', caminho: f.p, resultado: 'falhou' }); }
    }
  }
  return pending;
}
