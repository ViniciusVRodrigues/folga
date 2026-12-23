// Um projeto está em uso? Sinais: sessão do Claude Code aberta nele, programa rodando com um caminho dele, outra pasta
// ligada a ele por link, ou arquivos, git e transcrições mexidos há pouco. Só leitura.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isInside } from './clean/guard.js';
import { run } from './clean/exec.js';
import { ARTIFACTS, lastTouched } from './catalog/dev.js';
import { claudeProjectDir, newestIn, scanLinks } from './auto/worktrees.js';
import { POWERSHELL } from './scan/fast.js';
import { createGitState, gitTop } from './git-state.js';

const DAY = 86400000;
/** Projeto mexido há menos que isto conta como em uso. */
export const RECENT_DAYS = 3;
const low = (p) => path.resolve(p).toLowerCase();
const mtime = async (p) => (await fs.promises.lstat(p).catch(() => null))?.mtimeMs || 0;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** Pastas das sessões do Claude Code abertas agora (o processo dono ainda roda). */
export function openSessions(dir = path.join(os.homedir(), '.claude', 'sessions')) {
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => /^\d+\.json$/.test(n)); } catch { return []; }
  const out = new Set();
  for (const n of names) {
    try {
      const s = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
      if (typeof s.cwd === 'string' && path.isAbsolute(s.cwd) && alive(s.pid)) {
        out.add(path.resolve(s.cwd));
        try { out.add(fs.realpathSync.native(s.cwd)); } catch { /* a pasta sumiu */ } // aberta por um link ou nome curto
      }
    } catch { /* arquivo sendo gravado */ }
  }
  return [...out];
}

/**
 * Alguma dessas sessões usa `p`? Sessão num worktree usa tudo dentro dele, inclusive worktrees aninhados. No repositório
 * principal, ou numa pasta sem git, usa só o que é dela: os repositórios e worktrees guardados ali dentro têm as próprias
 * sessões. Sessão na raiz da unidade ou no perfil da pessoa não prende tudo o que há embaixo.
 */
export function sessionUses(p, cwds) {
  const mine = gitTop(p);
  return cwds.some((cwd) => {
    if (isInside(cwd, p)) return true;
    const t = gitTop(cwd);
    if (!t) return isInside(p, cwd) && !(mine && isInside(mine.top, cwd)) && path.dirname(cwd) !== cwd && low(cwd) !== low(os.homedir());
    return (isInside(t.top, p) || (isInside(p, t.top) && (t.linked || (!!mine && low(mine.top) === low(t.top)))));
  });
}

async function commandLines() {
  const script = "[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false; Get-CimInstance Win32_Process -Property CommandLine | ForEach-Object { $_.CommandLine }";
  const { stdout } = await run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 20000, maxBuffer: 32 * 1024 * 1024 });
  return stdout;
}

/** Repositórios e worktrees dentro de `dir`, com limite de pastas lidas. */
async function topsUnder(dir, depth = 4) {
  const out = [];
  let budget = 400;
  async function go(d, left) {
    if (budget-- <= 0) return;
    const ents = await fs.promises.readdir(d, { withFileTypes: true }).catch(() => []);
    if (ents.some((e) => e.name === '.git')) out.push(d);
    if (left) for (const e of ents) if (e.isDirectory() && !e.isSymbolicLink() && e.name !== '.git' && !ARTIFACTS[e.name]) await go(path.join(d, e.name), left - 1);
  }
  await go(dir, depth);
  return out;
}

/** Pasta de administração do git de `top`, e a comum a todos os worktrees do repositório. */
function gitDirs(top) {
  const dot = path.join(top, '.git');
  try {
    if (fs.lstatSync(dot).isDirectory()) return { own: dot, common: dot };
    const own = path.resolve(top, /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dot, 'utf8'))[1].trim());
    // só worktree tem `commondir`; registro quebrado ou submódulo não aponta para outro repositório
    return { own, common: path.resolve(own, fs.readFileSync(path.join(own, 'commondir'), 'utf8').trim()) };
  } catch { return null; }
}

/**
 * O que está em uso. `of(p)` devolve 'session' | 'process' | 'linked' | 'recent' | 'unknown' (não deu para conferir) |
 * 'tracked' (tem arquivo versionado) | 'unsaved' (tem arquivo que o git não guarda nem ignora) | null.
 * `processes`: texto com as linhas de comando de tudo o que roda (null: não olha).
 */
export function createUsage({ home = os.homedir(), now = Date.now(), processes = commandLines } = {}) {
  const claude = path.join(home, '.claude');
  const running = Promise.resolve(processes?.()).then((s) => (s || '').toLowerCase().replaceAll('/', '\\').replace(/\\{2,}/g, '\\'), () => null);
  const memo = new Map();
  const gitState = createGitState();
  const once = (k, f) => { if (!memo.has(k)) memo.set(k, f()); return memo.get(k); };

  /** Links dos worktrees do mesmo repositório: um node_modules pode servir a vários. */
  const linksOf = (common) => once('l:' + low(common), async () => {
    const tops = [path.dirname(common)];
    for (const n of await fs.promises.readdir(path.join(common, 'worktrees')).catch(() => [])) {
      try { tops.push(path.dirname(fs.readFileSync(path.join(common, 'worktrees', n, 'gitdir'), 'utf8').trim())); } catch { /* registro quebrado */ }
    }
    return (await Promise.all(tops.map((t) => scanLinks(t, { maxDepth: 2 })))).flat();
  });

  const activity = (top) => once('a:' + low(top), async () => {
    const g = gitDirs(top);
    const times = await Promise.all([
      ...(g ? ['HEAD', 'index', 'logs/HEAD'].map((f) => mtime(path.join(g.own, f))) : []),
      newestIn(path.join(claude, 'projects', claudeProjectDir(top))),
      lastTouched(top),
    ]);
    return Math.max(...times);
  });

  async function find(p) {
    // lidas a cada pergunta: uma sessão pode abrir no meio de uma limpeza longa
    const cwds = openSessions(path.join(claude, 'sessions'));
    // o projeto dono da pasta que se refaz (node_modules, dist...), ou a própria pasta
    const project = ARTIFACTS[path.basename(p)] ? path.dirname(p) : null;
    // sem git não se sabe a raiz: sessão em qualquer pasta do projeto conta
    if (sessionUses(p, cwds) || (project && !gitTop(project) && cwds.some((c) => isInside(c, project)))) return 'session';
    const text = await running;
    if (text === null) return 'unknown';
    for (const d of new Set([low(p), low(project || p)])) if (text.includes(d.replace(/\\$/, '') + '\\')) return 'process';
    const top = gitTop(p);
    const g = top && gitDirs(top.top);
    // link de dentro da própria pasta não conta
    if (g && (await linksOf(g.common)).some((l) => (isInside(l.target, p) || isInside(p, l.target)) && !isInside(l.from, p))) return 'linked';
    const since = now - RECENT_DAYS * DAY;
    if (project && await once('t:' + low(project), () => lastTouched(project)) > since) return 'recent';
    const isDir = (await fs.promises.lstat(p).catch(() => null))?.isDirectory();
    const tops = new Set([...(top ? [top.top] : []), ...(isDir && !project ? await once('u:' + low(p), () => topsUnder(p)) : [])]);
    for (const t of tops) if (await activity(t) > since) return 'recent';
    if (!top && tops.size) return 'tracked'; // contém repositórios inteiros
    const g2 = await gitState(p);
    return g2 === 'tracked' || g2 === 'unsaved' ? g2 : g2 === 'error' ? 'unknown' : null;
  }
  return { gitState, of: (p) => once('p:' + low(p), () => find(p)) };
}
