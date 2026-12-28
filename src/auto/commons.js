import { createGitState } from '../git-state.js';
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

/**
 * Algo em `p` foi mexido de `since` para cá? Olha a árvore inteira, sem seguir links, e para no primeiro arquivo recente:
 * um limite de entradas deixaria de fora justamente as pastas maiores.
 */
export async function touchedSince(p, since) {
  const st = await lstat(p);
  if (!st || st.mtimeMs >= since) return !!st;
  if (!st.isDirectory()) return false;
  const dirs = [p];
  while (dirs.length) {
    const dir = dirs.pop();
    const ents = await readdir(dir);
    for (let i = 0; i < ents.length; i += 64) {
      const part = ents.slice(i, i + 64);
      const stats = await Promise.all(part.map((e) => lstat(path.join(dir, e.name))));
      if (stats.some((s) => s && s.mtimeMs >= since)) return true;
      for (const e of part) if (e.isDirectory() && !e.isSymbolicLink()) dirs.push(path.join(dir, e.name));
    }
  }
  return false;
}

/** Filhos de `dir` sem nada mexido desde `before` (olhando dentro das pastas). */
async function staleChildren(dir, before, filter = () => true, pausar = async () => null) {
  const out = [];
  for (const e of await readdir(dir)) {
    if (!filter(e)) continue;
    if (await pausar()) break;
    const p = path.join(dir, e.name);
    if (!(await touchedSince(p, before))) out.push(p);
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
async function removeAll(kind, paths, root, { remover, env, record, pausar }) {
  for (const p of paths) {
    if (await pausar()) return;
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

const dockerDefault = async (args) => (await run('docker', args, { timeout: 10 * 60000 })).stdout;

/** `*` de nome de volume ou contêiner para regex (sem diferenciar maiúsculas). */
const globRe = (g) => new RegExp(`^${g.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i');

/**
 * Lixo do Docker. `cfg.imagens`: "soltas" (padrão, só as sem nome) ou "sem-uso" (toda imagem sem contêiner, há 24 h).
 * `cfg.volumes`: [{ padrao, dias }] de volumes nomeados que podem sair quando ninguém os usa há `dias` dias
 * (os contêineres parados que os prendem saem junto). `cfg.proteger`: nomes que nunca saem.
 * Volume ou contêiner em uso nunca sai.
 */
export async function runDocker(cfg = {}, { remover, now = Date.now(), record, docker = dockerDefault }) {
  const todas = cfg.imagens === 'sem-uso';
  const cmds = [
    todas ? ['image', 'prune', '-a', '-f', '--filter', 'until=24h'] : ['image', 'prune', '-f'],
    todas ? ['builder', 'prune', '-a', '-f', '--filter', 'until=24h'] : ['builder', 'prune', '-f', '--filter', 'until=72h'],
  ];
  // antes do Engine 23, `volume prune` apagava também volumes nomeados: só roda em versão nova
  let major = 0;
  try { major = parseInt(await docker(['version', '--format', '{{.Server.Version}}']), 10) || 0; } catch { /* sem versão */ }
  if (major >= 23) cmds.push(['volume', 'prune', '-f']);
  else record({ tipo: 'docker', caminho: 'docker volume prune -f', resultado: major ? 'pulado:versao-antiga' : 'pulado:sem-versao' });
  for (const args of cmds) {
    if (!remover) { record({ tipo: 'docker', caminho: `docker ${args.join(' ')}`, resultado: 'simulado' }); continue; }
    try {
      const out = await docker(args);
      record({ tipo: 'docker', caminho: `docker ${args.join(' ')}`, resultado: 'ok', saida: out.split(/\r?\n/).filter(Boolean).pop() || '' });
    } catch { record({ tipo: 'docker', caminho: `docker ${args.join(' ')}`, resultado: 'falhou' }); }
  }
  const regras = cfg.volumes || [];
  if (!regras.length) return;
  const proteger = (cfg.proteger || []).map(globRe);
  const protegido = (n) => proteger.some((re) => re.test(n));
  let nomes;
  try { nomes = (await docker(['volume', 'ls', '-q'])).split(/\r?\n/).map((s) => s.trim()).filter(Boolean); } catch { return; }
  for (const nome of nomes) {
    const regra = regras.find((r) => globRe(r.padrao).test(nome));
    if (!regra || protegido(nome)) continue;
    const corte = now - (regra.dias ?? 7) * DAY;
    const caminho = `volume ${nome}`;
    try {
      const criado = Date.parse((await docker(['volume', 'inspect', '--format', '{{.CreatedAt}}', nome])).trim());
      if (!(criado < corte)) continue;
      const ids = (await docker(['ps', '-a', '-q', '--filter', `volume=${nome}`])).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const conts = [];
      for (const id of ids) {
        const [n, estado, fim] = (await docker(['inspect', '--format', '{{.Name}}|{{.State.Status}}|{{.State.FinishedAt}}', id])).trim().split('|');
        conts.push({ id, nome: n.replace(/^\//, ''), estado, fim: Date.parse(fim) });
      }
      const preso = conts.find((x) => !['exited', 'created', 'dead'].includes(x.estado) || protegido(x.nome) || !(x.fim < corte || x.estado === 'created'));
      if (preso) { record({ tipo: 'docker-volume', caminho: caminho, resultado: `pulado:em-uso:${preso.nome}` }); continue; }
      if (!remover) { record({ tipo: 'docker-volume', caminho, resultado: 'simulado', conteineres: conts.map((x) => x.nome) }); continue; }
      for (const x of conts) await docker(['rm', x.id]);
      await docker(['volume', 'rm', nome]);
      record({ tipo: 'docker-volume', caminho, resultado: 'removido', conteineres: conts.map((x) => x.nome) });
    } catch { record({ tipo: 'docker-volume', caminho, resultado: 'falhou' }); }
  }
}

/** Lixo que se refaz sozinho. `apertado` encurta os prazos e inclui caches de pacote. `pausar` devolve um motivo quando é hora de parar. */
export async function runCommons({ apertado, remover, now = Date.now(), env = process.env, record, docker = dockerUp, dockerCmd = dockerDefault, dockerCfg = {}, command = runCommand, pausar = async () => null }) {
  const L = locationsFor(env);
  const ctx = { remover, env, record, pausar };
  const tempCut = now - (apertado ? 1 : 3) * DAY;
  const tempItems = await staleChildren(L.temp, tempCut, (e) => e.name.toLowerCase() !== 'claude' && !TEMP_CACHES.includes(e.name), pausar);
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
    for (const p of await staleChildren(parent, tempCut, (e) => e.isDirectory() && !e.isSymbolicLink() && !(parent === ct && e.name === 's'), pausar)) {
      if (await pausar()) return;
      if (await busy(p)) { record({ tipo: 'claude-temp', caminho: p, resultado: 'pulado:in-use' }); continue; }
      const bytes = (await measure([p])).size;
      if (!remover) { record({ tipo: 'claude-temp', caminho: p, bytes, resultado: 'simulado' }); continue; }
      const { failed } = await removeTree(p);
      record({ tipo: 'claude-temp', caminho: p, bytes, resultado: failed.length ? `parcial:${failed[0].reason}` : 'removido' });
    }
  }

  if (await pausar()) return;
  if (await docker()) await runDocker(dockerCfg, { remover, now, record, docker: dockerCmd });
  if (!apertado || await pausar()) return;

  if (remover) {
    const r = await command({ file: 'npm', args: ['cache', 'clean', '--force'] });
    record({ tipo: 'npm-cache', caminho: 'npm cache clean --force', resultado: r.ok ? 'ok' : `falhou:${r.reason}` });
  } else record({ tipo: 'npm-cache', caminho: 'npm cache clean --force', resultado: 'simulado' });
  const gradle = path.join(L.home, '.gradle');
  for (const sub of ['caches', 'daemon', path.join('wrapper', 'dists')]) {
    await removeAll('gradle', await staleChildren(path.join(gradle, sub), now - 30 * DAY, (e) => e.isDirectory(), pausar), gradle, ctx);
  }
  const dumps = path.join(L.localAppData, 'CrashDumps');
  await removeAll('crashdumps', await staleChildren(dumps, now - DAY, (e) => e.isFile(), pausar), dumps, ctx);
}

/** Pastas de uma regra de artefatos: `pastas` (lista) ou `pasta`. */
export const artifactDirs = (r) => (Array.isArray(r.pastas) ? r.pastas : [r.pasta]);

/**
 * Artefatos de build configurados (`{ pastas | pasta, extensao, manter, dias, acao }`), somando as pastas da regra.
 * Arquivo mexido na última hora (ou em uso) é build em andamento: fica e não conta para `manter`.
 * Dos assentados, mantém os `manter` mais novos; dos outros, os com mais de `dias` dias vão para a Lixeira
 * (`acao: "lixeira"`) ou só entram no aviso. Devolve [{ pasta, arquivos, bytes }] do que ficou para a pessoa decidir.
 */
export async function runArtifacts(rules, { remover, now = Date.now(), env = process.env, record, trash = trashDefault }) {
  const pending = [];
  const gitState = createGitState();
  for (const r of rules) {
    const ext = r.extensao.toLowerCase().replace(/^\*?\.?/, '.');
    const dirs = artifactDirs(r);
    const files = [];
    for (const dir of dirs) {
      for (const e of await readdir(dir)) {
        if (!e.isFile() || !e.name.toLowerCase().endsWith(ext)) continue;
        const p = path.join(dir, e.name);
        const st = await lstat(p);
        if (st) files.push({ p, dir, mtime: st.mtimeMs, size: st.size });
      }
    }
    const settled = files.filter((f) => f.mtime < now - HOUR).sort((a, b) => b.mtime - a.mtime);
    const old = settled.slice(r.manter ?? 3).filter((f) => f.mtime < now - (r.dias ?? 14) * DAY);
    if (!old.length) continue;
    if ((r.acao || 'avisar') === 'avisar') {
      pending.push({ pasta: dirs.join(' + '), arquivos: old.length, bytes: old.reduce((s, f) => s + f.size, 0) });
      continue;
    }
    for (const f of old) {
      const chk = await checkPath(f.p, { allowedRoot: f.dir, env });
      const saved = await gitState(f.p);
      if (saved === 'tracked' || saved === 'error') { record({ tipo: 'artefato', caminho: f.p, resultado: 'pulado:versionado' }); continue; }
      if (!chk.ok) { record({ tipo: 'artefato', caminho: f.p, resultado: `pulado:${chk.reason}` }); continue; }
      if (!remover) { record({ tipo: 'artefato', caminho: f.p, bytes: f.size, resultado: 'simulado' }); continue; }
      if (await busy(f.p)) { record({ tipo: 'artefato', caminho: f.p, resultado: 'pulado:in-use' }); continue; }
      try { await trash([f.p]); record({ tipo: 'artefato', caminho: f.p, bytes: f.size, resultado: 'lixeira' }); } catch { record({ tipo: 'artefato', caminho: f.p, resultado: 'falhou' }); }
    }
  }
  return pending;
}
