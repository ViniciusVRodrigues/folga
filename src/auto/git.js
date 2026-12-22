import { run } from '../clean/exec.js';

/** Ambiente que nunca abre prompt de credencial nem editor. */
const ENV = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '', GIT_EDITOR: 'true', LC_ALL: 'C',
};

/** Roda git em `cwd`. Devolve stdout sem o \n final; rejeita com o erro do execFile. */
export async function git(cwd, args, { timeout = 120000 } = {}) {
  const { stdout } = await run('git', ['-C', cwd, '-c', 'core.quotepath=off', ...args], { timeout, env: ENV, maxBuffer: 32 * 1024 * 1024 });
  return stdout.replace(/\r?\n$/, '');
}

/** Como `git`, mas devolve null em vez de rejeitar. */
export async function gitTry(cwd, args, o) {
  try { return await git(cwd, args, o); } catch { return null; }
}

/** `git worktree list --porcelain` em objetos. */
export async function listWorktrees(repo) {
  const out = await git(repo, ['worktree', 'list', '--porcelain']);
  const list = [];
  let cur = null;
  for (const line of out.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) { cur = { path: line.slice(9), detached: false, locked: false, prunable: false }; list.push(cur); continue; }
    if (!cur) continue;
    if (line.startsWith('HEAD ')) cur.head = line.slice(5);
    else if (line.startsWith('branch ')) cur.branch = line.slice(7).replace(/^refs\/heads\//, '');
    else if (line === 'detached') cur.detached = true;
    else if (line === 'bare') cur.bare = true;
    else if (line.startsWith('locked')) cur.locked = true;
    else if (line.startsWith('prunable')) cur.prunable = true;
  }
  return list;
}
