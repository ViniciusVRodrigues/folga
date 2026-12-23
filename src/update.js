// Atualização pelo git: busca a main no GitHub e só avança (fast-forward) numa pasta sem mudanças.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './clean/exec.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
const LOCK_MS = 15 * 60000;
const NPM = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');

const refusedOf = (root) => path.join(root, '.git', 'folga-versao-recusada');
const isRefused = (root, to) => fs.existsSync(refusedOf(root)) && fs.readFileSync(refusedOf(root), 'utf8') === to;
const markOf = (root) => path.join(root, '.git', 'folga-versao-nova');
const gitAt = (root) => async (args, timeout = 60000) => (await run('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: root, env: ENV, timeout })).stdout.trim();
const FETCH = ['fetch', '--quiet', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main'];

/** Há uma versão já baixada esperando a próxima abertura? Só olha um arquivo: abrir não espera a rede. */
export const updateWaiting = ({ root = ROOT } = {}) => fs.existsSync(markOf(root));

/** Com o programa já aberto: busca a main e, se ela mudou, deixa marcado para a próxima abertura. */
export async function lookForUpdate({ root = ROOT, fetchTimeout = 20000 } = {}) {
  const git = gitAt(root);
  try {
    if (!fs.statSync(path.join(root, '.git')).isDirectory() || await git(['rev-parse', '--abbrev-ref', 'HEAD']) !== 'main') return false;
    if (await git(['status', '--porcelain', '--untracked-files=no'])) return false;
    await git(FETCH, fetchTimeout);
    const to = await git(['rev-parse', 'refs/remotes/origin/main']);
    if (await git(['rev-parse', 'HEAD']) === to || isRefused(root, to)) return false;
    await git(['merge-base', '--is-ancestor', 'HEAD', to]); // com commit local à frente, falha e não há o que avançar
    fs.writeFileSync(markOf(root), '');
    return true;
  } catch { return false; }
}

/**
 * Devolve { updated, from, to } ou { updated: false, reason }. Nunca lança: sem rede, sem git ou com a pasta
 * mexida, o folga segue com a versão que tem. A versão nova só fica se abrir; senão volta a anterior,
 * e aquela mesma versão não é tentada de novo. `fetch: false` usa o que `lookForUpdate` já baixou.
 */
export async function updateSelf({ root = ROOT, fetch = true, fetchTimeout = 20000 } = {}) {
  const no = (reason) => ({ updated: false, reason });
  // Num worktree, .git é um arquivo: é cópia de trabalho de alguém, não a instalada.
  try { if (!fs.statSync(path.join(root, '.git')).isDirectory()) return no('cópia de trabalho'); } catch { return no('instalado sem git'); }
  const git = gitAt(root);
  fs.rmSync(markOf(root), { force: true });

  try {
    if (await git(['rev-parse', '--abbrev-ref', 'HEAD']) !== 'main') return no('fora da branch main');
    if (await git(['status', '--porcelain', '--untracked-files=no'])) return no('há mudanças locais');
  } catch { return no('o git não respondeu'); }
  if (fetch) try { await git(FETCH, fetchTimeout); } catch { return no('sem acesso ao GitHub'); }

  // uma atualização por vez: a tarefa agendada pode coincidir com a pessoa abrindo o app
  const lock = path.join(root, '.git', 'folga-atualizando');
  try {
    if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_MS) fs.rmSync(lock);
  } catch { /* sem trava */ }
  try { fs.closeSync(fs.openSync(lock, 'wx')); } catch { return no('outra atualização em andamento'); }
  try { return await advance({ root, git, no }); } finally { fs.rmSync(lock, { force: true }); }
}

async function advance({ root, git, no }) {
  const node = (args, timeout) => run(process.execPath, args, { cwd: root, timeout });
  const install = () => node([NPM, 'install', '--ignore-scripts', '--no-audit', '--no-fund'], 300000);
  let from;
  let to;
  let deps = false;
  try {
    from = await git(['rev-parse', 'HEAD']);
    to = await git(['rev-parse', 'refs/remotes/origin/main']);
    if (from === to) return no('já está na última versão');
    if (await git(['merge-base', from, to]) === to) return no('há commits que ainda não estão no GitHub');
    if (isRefused(root, to)) return no('a versão nova não abriu neste PC');
    deps = !!(await git(['diff', '--name-only', from, to, '--', 'package-lock.json']));
    await git(['merge', '--quiet', '--ff-only', to]);
  } catch { return no('a pasta e o GitHub seguiram caminhos diferentes; atualize com o git'); }

  try {
    if (deps) await install();
    await node([path.join(root, 'bin', 'folga.js'), '--conferir'], 60000);
    return { updated: true, from: from.slice(0, 7), to: to.slice(0, 7) };
  } catch (e) {
    try {
      await git(['reset', '--quiet', '--keep', from]);
      // só a versão com defeito é recusada; npm sem rede ou PC lento (tempo esgotado) tentam de novo
      if (!e.killed && e.cmd?.includes('--conferir')) fs.writeFileSync(refusedOf(root), to);
      if (deps) await install();
    } catch { return no('a versão nova não abriu e não deu para voltar à anterior'); }
    return no('a versão nova não abriu; voltou a anterior');
  }
}
