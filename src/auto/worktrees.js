import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { git, gitTry, listWorktrees } from './git.js';
import { isInside, protectedReason } from '../clean/guard.js';
import { removeTree } from '../clean/remove.js';
import { measure } from '../catalog/util.js';
import { run } from '../clean/exec.js';
import { openSessions, sessionUses } from '../usage.js';
import { createGitState } from '../git-state.js';

const DAY = 86400000;
const t0 = Date.now();
const dbg = (...a) => { if (process.env.FOLGA_DEBUG) console.error(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a); };

/**
 * Pastas (ou arquivos) ignorados pelo git que se refazem sozinhos (instalação ou build). Lista do que PODE sair.
 * Nomes genéricos demais para guardar só saída de build (`out`, `bin`) ficam de fora: quem quiser põe em `refaziveis`.
 */
export const REFAZIVEIS = [
  'node_modules', 'dist', 'build', 'target', '.next', '.nuxt', '.svelte-kit', '.turbo', '.parcel-cache',
  '.vite', '.cache', 'coverage', '.nyc_output', '.gradle', 'obj', '__pycache__', '.pytest_cache', '.mypy_cache',
  '.ruff_cache', '.venv', 'venv', '.expo', '.dart_tool', '.angular', 'storybook-static', '.eslintcache', 'tsconfig.tsbuildinfo',
  'test-results', 'playwright-report', 'blob-report', '.astro', 'expo-env.d.ts', 'next-env.d.ts',
];
const REFAZIVEL_RE = [/\.log$/i, /\.tsbuildinfo$/i];
const SKIP_DISCOVER = new Set(['node_modules', '.git', '$recycle.bin', 'system volume information']);

const key = (p) => path.resolve(p).toLowerCase();
const lstat = (p) => fs.promises.lstat(p).catch(() => null);
const readdir = (p) => fs.promises.readdir(p, { withFileTypes: true }).catch(() => null);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Repositórios principais (pasta com `.git` diretório) sob as raízes, até `maxDepth`. */
export async function discoverRepos(roots, { maxDepth = 4 } = {}) {
  const repos = new Map();
  async function visit(dir, depth) {
    const ents = await readdir(dir);
    if (!ents) return;
    const dotgit = ents.find((e) => e.name === '.git');
    if (dotgit && dotgit.isDirectory() && !dotgit.isSymbolicLink()) repos.set(key(dir), path.resolve(dir));
    if (dotgit && !dotgit.isDirectory()) return; // é um worktree: os dele vêm do repositório principal
    if (depth >= maxDepth) return;
    await Promise.all(ents
      .filter((e) => e.isDirectory() && !e.isSymbolicLink() && !SKIP_DISCOVER.has(e.name.toLowerCase()))
      .map((e) => visit(path.join(dir, e.name), depth + 1)));
  }
  for (const r of roots) await visit(path.resolve(r), 0);
  return [...repos.values()];
}

/** Junções e symlinks dentro de `root`: profundidade limitada; em node_modules só o primeiro nível (e @escopo). */
export async function scanLinks(root, { maxDepth = 4 } = {}) {
  const links = [];
  async function visit(dir, depth, inModules) {
    const ents = await readdir(dir);
    if (!ents) return;
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isSymbolicLink()) {
        let t = null;
        try { t = await fs.promises.readlink(p); } catch { /* ilegível */ }
        if (t) links.push({ from: p, target: path.resolve(dir, t.replace(/^\\\\\?\\/, '')) });
        continue;
      }
      if (!e.isDirectory() || e.name === '.git' || e.name === '.pnpm') continue;
      if (e.name === 'node_modules') { await visit(p, depth + 1, true); continue; }
      if (inModules) { if (e.name.startsWith('@')) await visit(p, depth + 1, true); continue; }
      if (depth < maxDepth) await visit(p, depth + 1, false);
    }
  }
  await visit(path.resolve(root), 0, false);
  return links;
}

/** Nome da pasta de transcrições do Claude Code para um caminho. */
export const claudeProjectDir = (p) => path.resolve(p).replace(/[^A-Za-z0-9]/g, '-');

export async function newestIn(dir, depth = 1) {
  let newest = 0;
  const ents = await readdir(dir);
  if (!ents) return 0;
  for (const e of ents) {
    const p = path.join(dir, e.name);
    const st = await lstat(p);
    if (st) newest = Math.max(newest, st.mtimeMs);
    if (e.isDirectory() && depth > 0) newest = Math.max(newest, await newestIn(p, depth - 1));
  }
  return newest;
}

/** Atividade mais recente: metadados git do worktree, arquivos fora dos ignorados e transcrições do Claude. */
async function lastActivity(wtPath, gitdir, claudeProjects, sessionDirs = [wtPath]) {
  let newest = 0;
  for (const f of ['HEAD', 'index', 'logs/HEAD']) {
    const st = gitdir && await lstat(path.join(gitdir, f));
    if (st) newest = Math.max(newest, st.mtimeMs);
  }
  let budget = 600;
  async function go(dir, depth) {
    const ents = await readdir(dir);
    if (!ents) return;
    const subs = [];
    for (const e of ents) {
      if (budget-- <= 0) return;
      if (e.isSymbolicLink() || e.name === '.git' || REFAZIVEIS.includes(e.name)) continue;
      const st = await lstat(path.join(dir, e.name));
      if (st) newest = Math.max(newest, st.mtimeMs);
      if (e.isDirectory() && depth < 3) subs.push(path.join(dir, e.name));
    }
    for (const s of subs) await go(s, depth + 1);
  }
  await go(wtPath, 1);
  if (claudeProjects) {
    for (const d of sessionDirs) newest = Math.max(newest, await newestIn(path.join(claudeProjects, claudeProjectDir(d))));
  }
  return newest;
}

/**
 * Entrada ignorada que se refaz: a própria entrada (pasta inteira ou arquivo) tem nome da lista.
 * Arquivo solto dentro de uma pasta da lista (o git o mostra sozinho quando a pasta não é toda ignorada) não conta.
 */
function isRefazivel(rel, extra) {
  const name = rel.replace(/\/+$/, '').split('/').pop();
  return REFAZIVEIS.includes(name) || extra.includes(name) || REFAZIVEL_RE.some((re) => re.test(name));
}

/** Arquivos com marca do git que esconde mudança local (assume-unchanged ou skip-worktree). */
async function hiddenChanges(wtPath) {
  const out = await git(wtPath, ['ls-files', '-v', '-z']);
  return out.split('\0').filter((e) => e && (/^[a-z]/.test(e) || e[0] === 'S')).map((e) => e.slice(2));
}

/** Pasta de administração do worktree em `<git-common-dir>/worktrees/*` (vale também quando a pasta sumiu). */
async function adminDirOf(repo, wtPath) {
  const common = path.resolve(repo, await git(repo, ['rev-parse', '--git-common-dir']));
  const base = path.join(common, 'worktrees');
  for (const e of (await readdir(base)) || []) {
    try {
      const g = (await fs.promises.readFile(path.join(base, e.name, 'gitdir'), 'utf8')).trim();
      if (key(path.dirname(path.resolve(g))) === key(wtPath)) return path.join(base, e.name);
    } catch { /* sem gitdir */ }
  }
  return null;
}

/** `git status` com ignorados (-z). Devolve { dirty, ignored, missing } (missing: versionado que só falta na pasta) em caminhos relativos com '/'. */
async function statusOf(wtPath) {
  const out = await git(wtPath, ['status', '--porcelain=v1', '-z', '--ignored=matching', '--untracked-files=all']);
  const dirty = [];
  const ignored = [];
  const missing = [];
  const parts = out.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (!e) continue;
    const code = e.slice(0, 2);
    const rel = e.slice(3);
    if (code === '!!') ignored.push(rel);
    else if (code === ' D') missing.push(rel);
    else dirty.push(rel);
    if (code[0] === 'R' || code[0] === 'C') i++; // -z: o nome de origem vem no campo seguinte
  }
  return { dirty, ignored, missing };
}

/** Ref da branch principal do remoto: origin/HEAD ou a primeira que existir. */
async function principalOf(repo) {
  const sym = await gitTry(repo, ['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD']);
  if (sym) return sym;
  for (const b of ['origin/main', 'origin/master', 'origin/develop']) {
    if (await gitTry(repo, ['rev-parse', '-q', '--verify', `${b}^{commit}`])) return b;
  }
  return null;
}

/** Tudo o que `head` tem já está em `principal`? (cobre merge, squash, branch sem commit e HEAD solto) */
async function contained(repo, principal, head) {
  const tree = await gitTry(repo, ['rev-parse', `${principal}^{tree}`]);
  if (!tree) return false;
  const merged = await gitTry(repo, ['merge-tree', '--write-tree', principal, head]);
  return !!merged && merged.split(/\r?\n/)[0].trim() === tree;
}

/** PR mergeado no GitHub com exatamente este HEAD (sinal extra, para squash que depois conflitou). */
export async function ghMergedPr(repo, branch, head) {
  const url = await gitTry(repo, ['remote', 'get-url', 'origin']);
  if (!url || !/github\.com/i.test(url) || !branch) return false;
  try {
    const { stdout } = await run('gh', ['pr', 'list', '--head', branch, '--state', 'merged', '--json', 'headRefOid', '--limit', '20'], { cwd: repo, timeout: 30000 });
    return JSON.parse(stdout).some((p) => p.headRefOid === head);
  } catch { return false; }
}

/** Em uso? Renomear a pasta falha no Windows quando há arquivo aberto ou diretório atual dentro dela. */
async function inUse(p) {
  const tmp = `${p}~folga`;
  try { await fs.promises.rename(p, tmp); } catch (e) { return e.code === 'ENOENT' ? false : true; }
  for (let i = 0; i < 20; i++) {
    try { await fs.promises.rename(tmp, p); return false; } catch { await sleep(250); }
  }
  throw Object.assign(new Error(`não consegui devolver o nome de ${p}`), { code: 'RENAME_BACK' });
}

async function gitdirOf(wtPath) {
  try {
    const txt = await fs.promises.readFile(path.join(wtPath, '.git'), 'utf8');
    const m = /^gitdir:\s*(.+)$/m.exec(txt);
    return m ? path.resolve(wtPath, m[1].trim()) : null;
  } catch { return null; }
}

/** Avalia um worktree (sem efeitos). Devolve o objeto do relatório com `reason` quando fica. */
async function evaluate(wt, repo, ctx) {
  const o = { path: path.resolve(wt.path), repo, branch: wt.branch || null, head: wt.head, detached: wt.detached };
  const stay = (reason, extra) => Object.assign(o, { decision: 'fica', reason }, extra);
  if (ctx.excluir.some((x) => isInside(o.path, x)) || !ctx.roots.some((r) => isInside(o.path, r)) || protectedReason(o.path)) return stay('excluido');
  if (wt.locked) return stay('travado');
  if (!fs.existsSync(o.path)) {
    // só o git marcar como podável conta (um disco fora do ar por um instante não basta)
    return wt.prunable ? Object.assign(o, { decision: 'candidato', reason: 'sumiu', bytes: 0 }) : stay('inacessivel');
  }
  try { if (key(fs.realpathSync.native(o.path)) !== key(o.path)) return stay('link-no-caminho'); } catch { return stay('erro-caminho'); }
  if (sessionUses(o.path, ctx.sessions())) return stay('sessao-aberta');
  let st;
  try { st = await statusOf(o.path); } catch { return stay('erro-git'); }
  if (st.dirty.length) return stay('sujo', { arquivos: st.dirty.slice(0, 10) });
  try {
    const hidden = await hiddenChanges(o.path);
    if (hidden.length) return stay('sujo', { arquivos: hidden.slice(0, 10) });
  } catch { return stay('erro-git'); }
  o.faltando = st.missing.length;
  const principal = await ctx.principal(repo);
  if (!principal) return stay('sem-principal');
  o.principal = principal;
  if (!(await contained(repo, principal, o.head)) && !(await ctx.prLookup(repo, o.branch, o.head))) return stay('nao-mergeado');
  const unicos = st.ignored.filter((rel) => !isRefazivel(rel, ctx.refaziveis));
  o.refaziveis = st.ignored.filter((rel) => isRefazivel(rel, ctx.refaziveis));
  // uma sessão aberta num worktree pai (não principal) também usa os worktrees aninhados nele
  const sessionDirs = [o.path, ...ctx.worktreeDirs.filter((d) => key(d) !== key(o.path) && isInside(o.path, d))];
  const activity = await lastActivity(o.path, await gitdirOf(o.path), ctx.claudeProjects, sessionDirs);
  o.parado = Math.floor((ctx.now - activity) / DAY);
  if (ctx.now - activity < ctx.diasParado * DAY) return stay('recente');
  if (unicos.length) {
    o.bytes = (await measure([o.path])).size;
    return stay('ignorado-unico', { ignorados: unicos.map((s) => s.replace(/\/+$/, '')) });
  }
  // o nome diz que se refaz, mas quem decide é o git: com algo versionado dentro, fica
  const gitState = createGitState();
  const states = await Promise.all(o.refaziveis.map((rel) => gitState(path.join(o.path, rel))));
  if (states.some((s) => s !== 'ignored')) return stay(states.includes('error') ? 'erro-git' : 'versionado');
  return Object.assign(o, { decision: 'candidato' });
}

async function guardBranch(repo, o) {
  if (!o.detached) return null;
  if (await gitTry(repo, ['for-each-ref', '--count=1', '--contains', o.head, '--format=%(refname)'])) return null;
  const base = `guarda/${path.basename(o.path).replace(/[^A-Za-z0-9._-]/g, '-')}`;
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base}-${i}`;
    if (!(await gitTry(repo, ['rev-parse', '-q', '--verify', `refs/heads/${name}`]))) {
      await git(repo, ['branch', name, o.head]);
      return name;
    }
  }
}

async function removeOne(o, links) {
  o.guarda = await guardBranch(o.repo, o);
  // links dentro do que é ignorado: desfaz antes (removeTree tira só o link, sem seguir); link versionado o git tira
  const ign = (o.refaziveis || []).map((rel) => path.join(o.path, rel));
  for (const l of links) if (ign.some((d) => isInside(l.from, d))) await removeTree(l.from);
  for (const rel of o.refaziveis || []) {
    const abs = path.join(o.path, rel);
    if (!isInside(abs, o.path) || key(abs) === key(o.path)) continue;
    const { failed } = await removeTree(abs);
    if (failed.length) throw Object.assign(new Error(`${failed[0].path}: ${failed[0].reason}`), { code: 'PARTIAL' });
  }
  // arquivo versionado que faltava volta do índice, sem sobrescrever nenhum que exista: o git só remove worktree limpo
  if (o.faltando) await gitTry(o.path, ['checkout-index', '-a', '-q']);
  await git(o.repo, ['worktree', 'remove', o.path]); // sem --force: o git recusa se sobrou algo sujo
}

/**
 * Avalia e (com `remover: true`) remove os worktrees seguros sob `roots`.
 * Devolve { worktrees: [...], repos: [...] }; `decision` ∈ removido | removeria | fica | falhou.
 * `pausar` devolve um motivo quando é hora de ceder o PC: o que ainda não foi decidido fica (`adiado`).
 */
export async function runWorktrees({
  roots, excluir = [], refaziveis = [], diasParado = 3, remover = false, now = Date.now(),
  claudeProjects = path.join(os.homedir(), '.claude', 'projects'), sessions = openSessions, prLookup = ghMergedPr, fetch = true, log = () => {}, pausar = async () => null,
} = {}) {
  const principals = new Map();
  const ctx = {
    roots: roots.map((r) => path.resolve(r)), excluir: excluir.map((x) => path.resolve(x)), refaziveis, diasParado, now, claudeProjects, prLookup, sessions,
    principal: async (repo) => {
      if (!principals.has(repo)) {
        if (fetch) await gitTry(repo, ['fetch', '--quiet', '--prune', 'origin'], { timeout: 90000 });
        principals.set(repo, await principalOf(repo));
      }
      return principals.get(repo);
    },
  };
  const repos = await discoverRepos(ctx.roots);
  dbg('repositórios', repos.length);
  const lists = [];
  for (const repo of repos) {
    try { lists.push([repo, await listWorktrees(repo)]); } catch { /* repositório ilegível */ }
  }
  ctx.worktreeDirs = lists.flatMap(([repo, list]) => list.map((w) => path.resolve(w.path)).filter((p) => key(p) !== key(repo)));
  const all = []; // todos os worktrees, principal incluso, para ver links
  const results = [];
  // avaliação pela metade não decide nada: sem ver todos os links, não dá para saber quem é alvo
  const adiar = () => {
    for (const o of results) if (o.decision === 'candidato') Object.assign(o, { decision: 'fica', reason: 'adiado' });
    return { worktrees: results, repos };
  };
  for (const [repo, list] of lists) {
    for (const wt of list) {
      if (await pausar()) return adiar();
      const p = path.resolve(wt.path);
      all.push(p);
      if (key(p) === key(repo) || wt.bare) continue;
      results.push(await evaluate(wt, repo, ctx));
      dbg('avaliado', p, results[results.length - 1].reason || results[results.length - 1].decision);
    }
  }
  // links de todos os worktrees que existem
  const linksOf = new Map();
  for (const p of all) {
    if (await pausar()) return adiar();
    if (fs.existsSync(p)) linksOf.set(key(p), await scanLinks(p));
  }
  dbg('links lidos');
  const ownerOf = (p) => all.filter((w) => isInside(p, w)).sort((a, b) => b.length - a.length)[0] || null;
  const cands = new Set(results.filter((o) => o.decision === 'candidato').map((o) => key(o.path)));
  const incoming = new Map(); // candidato -> worktrees que apontam para dentro dele
  for (const [from, links] of linksOf) {
    for (const l of links) {
      for (const c of cands) {
        if (c !== from && isInside(l.target, c)) {
          const owner = ownerOf(l.from);
          if (!incoming.has(c)) incoming.set(c, new Set());
          incoming.get(c).add(owner ? key(owner) : from);
        }
      }
    }
  }
  // quem é alvo de um worktree que fica, fica também (até estabilizar)
  for (let changed = true; changed;) {
    changed = false;
    for (const c of [...cands]) {
      if ([...(incoming.get(c) || [])].some((w) => !cands.has(w))) { cands.delete(c); changed = true; }
    }
  }
  for (const o of results) {
    if (o.decision === 'candidato' && !cands.has(key(o.path))) Object.assign(o, { decision: 'fica', reason: 'alvo-de-juncao' });
  }
  // ordem: quem aponta para outro candidato sai antes do alvo
  const order = results.filter((o) => o.decision === 'candidato');
  order.sort((a, b) => (incoming.get(key(a.path))?.has(key(b.path)) ? 1 : 0) - (incoming.get(key(b.path))?.has(key(a.path)) ? 1 : 0));
  for (const o of order) {
    if (await pausar()) return adiar();
    if (o.reason === 'sumiu') {
      // a pasta sumiu, mas o commit está no repositório: guarda o HEAD solto antes de tirar o registro
      if (!remover) { o.decision = 'removeria'; continue; }
      try {
        o.guarda = await guardBranch(o.repo, o);
        const admin = await adminDirOf(o.repo, o.path);
        if (!admin) throw new Error('registro do worktree não encontrado');
        const { failed } = await removeTree(admin);
        if (failed.length) throw new Error(`${failed[0].path}: ${failed[0].reason}`);
        o.decision = 'removido';
      } catch (e) { Object.assign(o, { decision: 'falhou', reason: e.message }); }
      continue;
    }
    // a avaliação pode ter levado minutos: alguém pode ter aberto uma sessão nele
    if (sessionUses(o.path, sessions())) { Object.assign(o, { decision: 'fica', reason: 'sessao-aberta' }); continue; }
    try {
      if (await inUse(o.path)) { Object.assign(o, { decision: 'fica', reason: 'em-uso' }); continue; }
    } catch (e) {
      Object.assign(o, { decision: 'falhou', reason: e.message });
      continue;
    }
    o.bytes = (await measure([o.path])).size;
    dbg('medido', o.path);
    if (!remover) { o.decision = 'removeria'; continue; }
    try {
      await removeOne(o, linksOf.get(key(o.path)) || []);
      o.decision = 'removido';
    } catch (e) {
      Object.assign(o, { decision: 'falhou', reason: e.message });
    }
    log(o);
  }
  return { worktrees: results, repos };
}
