// Regras de remoção automática de worktree, com repositórios git de verdade em pasta temporária.
import { test as baseTest, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { runWorktrees } from '../src/auto/worktrees.js';
import { openSessions } from '../src/usage.js';

const DAY = 86400000;
const later = () => Date.now() + 10 * DAY; // tudo parece parado há 10 dias

let tmp;
function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function write(p, text = 'x') {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
}

/** Repositório com remote bare, clone principal e um worktree por nome. */
function makeRepo(name) {
  const base = path.join(tmp, name);
  const origin = path.join(base, 'origin.git');
  const main = path.join(base, 'main');
  fs.mkdirSync(base, { recursive: true });
  git(base, 'init', '-q', '--bare', '-b', 'main', origin);
  git(base, 'clone', '-q', origin, main);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git(main, 'config', k, v);
  write(path.join(main, '.gitignore'), 'node_modules/\ndist/\n.env\n*.log\n');
  write(path.join(main, 'README.md'), 'ok\n');
  git(main, 'add', '.');
  git(main, 'commit', '-q', '-m', 'base');
  git(main, 'push', '-q', '-u', 'origin', 'main');
  git(main, 'remote', 'set-head', 'origin', 'main');
  const add = (wt, branch = `feat/${wt}`) => {
    const p = path.join(base, 'wts', wt);
    git(main, 'worktree', 'add', '-q', p, '-b', branch);
    return p;
  };
  const commit = (cwd, file, text) => { write(path.join(cwd, file), text); git(cwd, 'add', '.'); git(cwd, 'commit', '-q', '-m', file); };
  const squashIntoMain = (branch) => {
    git(main, 'merge', '-q', '--squash', branch);
    git(main, 'commit', '-q', '-m', `squash ${branch}`);
    git(main, 'push', '-q', 'origin', 'main');
  };
  return { base, main, add, commit, squashIntoMain };
}

const opts = (extra = {}) => ({
  roots: [tmp], now: later(), diasParado: 3, claudeProjects: path.join(tmp, '_claude-projects'), remover: true, ...extra,
});
const find = (res, p) => res.worktrees.find((w) => path.resolve(w.path).toLowerCase() === path.resolve(p).toLowerCase());

before(() => { tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'folga-auto-'))); });
after(() => { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); });

describe('worktrees', { concurrency: 4 }, () => {
const test = baseTest;
test('mergeado por squash, limpo e parado: sai, a branch fica e o node_modules some junto', async () => {
  const r = makeRepo('squash');
  const wt = r.add('a');
  r.commit(wt, 'a.txt', 'a\n');
  r.squashIntoMain('feat/a');
  write(path.join(wt, 'node_modules', 'pkg', 'index.js'), 'module.exports=1');
  const res = await runWorktrees(opts({ roots: [r.base] }));
  const w = find(res, wt);
  assert.equal(w.decision, 'removido', JSON.stringify(w));
  assert.equal(fs.existsSync(wt), false);
  assert.ok(git(r.main, 'branch', '--list', 'feat/a').includes('feat/a'));
  assert.equal(find(res, r.main), undefined, 'o principal nunca entra na lista de candidatos');
});

test('simulação: lista como "removeria" e não toca em nada', async () => {
  const r = makeRepo('sim');
  const wt = r.add('a');
  const res = await runWorktrees(opts({ roots: [r.base], remover: false }));
  assert.equal(find(res, wt).decision, 'removeria');
  assert.ok(fs.existsSync(path.join(wt, 'README.md')));
});

test('sujo (modificado, não versionado ou escondido por assume-unchanged) fica', async () => {
  const r = makeRepo('sujo');
  const a = r.add('a');
  const b = r.add('b');
  const c = r.add('c');
  write(path.join(a, 'README.md'), 'mudou\n');
  write(path.join(b, 'novo.txt'), 'novo\n');
  git(c, 'update-index', '--assume-unchanged', 'README.md');
  write(path.join(c, 'README.md'), 'mudança escondida\n');
  const res = await runWorktrees(opts({ roots: [r.base] }));
  assert.equal(find(res, a).reason, 'sujo');
  assert.equal(find(res, b).reason, 'sujo');
  assert.equal(find(res, c).reason, 'sujo');
  assert.ok(fs.existsSync(path.join(a, 'README.md')) && fs.existsSync(path.join(b, 'novo.txt')));
});

test('só faltam arquivos versionados: sai, porque o git guarda todos; com outra mudança junto, fica', async () => {
  const r = makeRepo('faltando');
  const a = r.add('a');
  const b = r.add('b');
  for (const p of [a, b]) fs.rmSync(path.join(p, 'README.md'));
  write(path.join(b, 'meu.txt'), 'só existe aqui');
  const res = await runWorktrees(opts({ roots: [r.base] }));
  assert.equal(find(res, a).decision, 'removido', JSON.stringify(find(res, a)));
  assert.equal(fs.existsSync(a), false);
  assert.equal(find(res, b).reason, 'sujo');
  assert.ok(fs.existsSync(path.join(b, 'meu.txt')));
});

test('não mergeado, e commit feito depois do squash, ficam', async () => {
  const r = makeRepo('naomerge');
  const a = r.add('a');
  r.commit(a, 'a.txt', 'a\n');
  const b = r.add('b');
  r.commit(b, 'b.txt', 'b\n');
  r.squashIntoMain('feat/b');
  r.commit(b, 'b2.txt', 'depois do merge\n');
  const res = await runWorktrees(opts({ roots: [r.base] }));
  assert.equal(find(res, a).reason, 'nao-mergeado');
  assert.equal(find(res, b).reason, 'nao-mergeado');
});

test('recente fica; travado fica', async () => {
  const r = makeRepo('recente');
  const a = r.add('a');
  const b = r.add('b');
  git(r.main, 'worktree', 'lock', b);
  const res = await runWorktrees(opts({ roots: [r.base], now: Date.now() }));
  assert.equal(find(res, a).reason, 'recente');
  assert.equal(find(res, b).reason, 'travado');
});

test('transcrição recente do Claude Code na pasta conta como uso', async () => {
  const r = makeRepo('transcricao');
  const a = r.add('a');
  const enc = path.resolve(a).replace(/[^A-Za-z0-9]/g, '-');
  const dir = path.join(tmp, '_claude-projects-t', enc);
  write(path.join(dir, 'sessao.jsonl'), '{}');
  const t = new Date(later() - DAY);
  fs.utimesSync(path.join(dir, 'sessao.jsonl'), t, t);
  const res = await runWorktrees(opts({ roots: [r.base], claudeProjects: path.join(tmp, '_claude-projects-t') }));
  assert.equal(find(res, a).reason, 'recente');
});

test('sessão aberta num worktree pai protege o worktree aninhado nele', async () => {
  const pai = makeRepo('pai');
  const filho = makeRepo('filho');
  const wp = pai.add('sessao');
  const aninhado = path.join(wp, 'filho-wt');
  git(filho.main, 'worktree', 'add', '-q', aninhado, '-b', 'feat/aninhado');
  const projects = path.join(tmp, '_claude-projects-pai');
  const f = path.join(projects, path.resolve(wp).replace(/[^A-Za-z0-9]/g, '-'), 's.jsonl');
  write(f, '{}');
  const t = new Date(later() - DAY);
  fs.utimesSync(f, t, t);
  const res = await runWorktrees(opts({ roots: [pai.base, filho.base], claudeProjects: projects }));
  assert.equal(find(res, aninhado).reason, 'recente');
});

test('sessão aberta agora, mesmo sem transcrição recente: o worktree e o node_modules dele ficam', async () => {
  const r = makeRepo('sessao-viva');
  const [a, b, c] = ['a', 'b', 'c'].map((n) => r.add(n));
  for (const wt of [a, b, c]) write(path.join(wt, 'node_modules', 'pkg', 'index.js'));
  const dir = path.join(tmp, '_sessions');
  write(path.join(dir, '1.json'), JSON.stringify({ pid: process.pid, cwd: path.join(a, 'ui') }));
  write(path.join(dir, '2.json'), JSON.stringify({ pid: 2 ** 30, cwd: b })); // o processo já morreu
  let asked = 0;
  // em `c` a sessão abre depois da avaliação, antes da remoção
  const sessions = () => [...openSessions(dir), ...(++asked > 3 ? [c] : [])];
  const res = await runWorktrees(opts({ roots: [r.base], sessions }));
  assert.deepEqual([a, b, c].map((p) => find(res, p).reason || find(res, p).decision), ['sessao-aberta', 'removido', 'sessao-aberta']);
  assert.deepEqual([a, b, c].map((p) => fs.existsSync(path.join(p, 'node_modules', 'pkg', 'index.js'))), [true, false, true]);
});

test('pasta com nome de build, ignorada mas com arquivo versionado dentro, não é apagada', async () => {
  const r = makeRepo('build-versionado');
  const a = r.add('a');
  write(path.join(a, 'dist', 'icone.mjs'));
  git(a, 'add', '-f', 'dist/icone.mjs');
  git(a, 'commit', '-q', '-m', 'icone');
  r.squashIntoMain('feat/a');
  write(path.join(a, 'dist', 'saida.js'));
  const w = find(await runWorktrees(opts({ roots: [r.base] })), a);
  assert.ok(['versionado', 'ignorado-unico'].includes(w.reason), JSON.stringify(w));
  assert.ok(fs.existsSync(path.join(a, 'dist', 'icone.mjs')));
});

test('arquivo ignorado que não se refaz (.env) impede a remoção e é listado', async () => {
  const r = makeRepo('env');
  const a = r.add('a');
  write(path.join(a, '.env'), 'SEGREDO=1');
  write(path.join(a, 'dist', 'x.js'), '1');
  write(path.join(a, 'debug.log'), 'log');
  const res = await runWorktrees(opts({ roots: [r.base] }));
  const w = find(res, a);
  assert.equal(w.reason, 'ignorado-unico');
  assert.deepEqual(w.ignorados, ['.env']);
  assert.ok(fs.existsSync(path.join(a, '.env')));
});

test('gravação numa pasta out/ ignorada e keystore dentro de bin/ impedem a remoção', async () => {
  const r = makeRepo('gravacao');
  fs.appendFileSync(path.join(r.main, '.git', 'info', 'exclude'), 'out/\n*.keystore\n');
  const a = r.add('a');
  write(path.join(a, 'out', 'gravacao.mp4'), 'video');
  write(path.join(a, 'assets', 'bin', 'chave.keystore'), 'chave');
  write(path.join(a, 'node_modules', 'p', 'i.js'), '1');
  const res = await runWorktrees(opts({ roots: [r.base] }));
  const w = find(res, a);
  assert.equal(w.reason, 'ignorado-unico', JSON.stringify(w));
  assert.ok(w.ignorados.includes('out') && w.ignorados.includes('assets/bin/chave.keystore'), JSON.stringify(w.ignorados));
  assert.ok(fs.existsSync(path.join(a, 'out', 'gravacao.mp4')) && fs.existsSync(path.join(a, 'assets', 'bin', 'chave.keystore')));
});

test('pasta de worktree sumida com HEAD solto: guarda o commit antes de tirar o registro', async () => {
  const r = makeRepo('sumiu');
  const a = r.add('a');
  git(a, 'checkout', '-q', '--detach');
  git(r.main, 'branch', '-q', '-D', 'feat/a');
  r.commit(a, 'a.txt', 'trabalho que só existe aqui\n');
  const head = git(a, 'rev-parse', 'HEAD');
  fs.rmSync(a, { recursive: true, force: true });
  const res = await runWorktrees(opts({ roots: [r.base] }));
  assert.equal(find(res, a).decision, 'removido', JSON.stringify(find(res, a)));
  assert.equal(git(r.main, 'rev-parse', 'guarda/a'), head);
  assert.ok(!git(r.main, 'worktree', 'list').toLowerCase().includes(path.resolve(a).toLowerCase().replace(/\\/g, '/')));
});

test('HEAD solto com commit fora de qualquer ref: cria guarda/<nome> e só então remove', async () => {
  const r = makeRepo('solto');
  const a = r.add('a');
  git(a, 'checkout', '-q', '--detach');
  git(r.main, 'branch', '-q', '-D', 'feat/a');
  r.commit(a, 'a.txt', 'a\n');
  const head = git(a, 'rev-parse', 'HEAD');
  r.squashIntoMain(head);
  const res = await runWorktrees(opts({ roots: [r.base] }));
  const w = find(res, a);
  assert.equal(w.decision, 'removido', JSON.stringify(w));
  assert.equal(git(r.main, 'rev-parse', 'guarda/a'), head);
});

test('junção para outro worktree: o link é desfeito e o alvo continua intacto', async () => {
  const r = makeRepo('juncao');
  const alvo = r.add('alvo');
  const linker = r.add('linker');
  r.commit(alvo, 'mexendo.txt', 'alvo não está mergeado\n');
  write(path.join(alvo, 'node_modules', 'pkg', 'index.js'), 'module.exports=42');
  fs.symlinkSync(path.join(alvo, 'node_modules'), path.join(linker, 'node_modules'), 'junction');
  const res = await runWorktrees(opts({ roots: [r.base] }));
  assert.equal(find(res, linker).decision, 'removido', JSON.stringify(find(res, linker)));
  assert.equal(fs.existsSync(linker), false);
  assert.equal(fs.readFileSync(path.join(alvo, 'node_modules', 'pkg', 'index.js'), 'utf8'), 'module.exports=42');
});

test('alvo de junção de um worktree que fica não sai', async () => {
  const r = makeRepo('alvo');
  const alvo = r.add('alvo');
  const fica = r.add('fica');
  r.commit(fica, 'f.txt', 'não mergeado\n');
  write(path.join(alvo, 'node_modules', 'pkg', 'index.js'), '1');
  fs.symlinkSync(path.join(alvo, 'node_modules'), path.join(fica, 'node_modules'), 'junction');
  const res = await runWorktrees(opts({ roots: [r.base] }));
  assert.equal(find(res, alvo).reason, 'alvo-de-juncao');
  assert.ok(fs.existsSync(path.join(alvo, 'node_modules', 'pkg', 'index.js')));
});

test('alvo que só é usado por outro candidato sai depois dele', async () => {
  const r = makeRepo('cadeia');
  const alvo = r.add('alvo');
  const linker = r.add('linker');
  write(path.join(alvo, 'node_modules', 'pkg', 'index.js'), '1');
  fs.symlinkSync(path.join(alvo, 'node_modules'), path.join(linker, 'node_modules'), 'junction');
  const res = await runWorktrees(opts({ roots: [r.base] }));
  assert.equal(find(res, linker).decision, 'removido');
  assert.equal(find(res, alvo).decision, 'removido');
});

test('em uso (processo com diretório atual dentro) fica', { skip: process.platform !== 'win32' && 'só o Windows trava a renomeação' }, async () => {
  const r = makeRepo('uso');
  const a = r.add('a');
  fs.mkdirSync(path.join(a, 'sub'));
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { cwd: path.join(a, 'sub'), stdio: 'ignore' });
  try {
    await new Promise((res) => setTimeout(res, 300));
    const res = await runWorktrees(opts({ roots: [r.base] }));
    assert.equal(find(res, a).reason, 'em-uso');
    assert.ok(fs.existsSync(path.join(a, 'README.md')));
  } finally { child.kill(); }
});

test('pasta excluída na configuração nunca é tocada', async () => {
  const r = makeRepo('excluido');
  const a = r.add('a');
  const res = await runWorktrees(opts({ roots: [r.base], excluir: [path.join(r.base, 'wts')] }));
  assert.equal(find(res, a).reason, 'excluido');
  assert.ok(fs.existsSync(a));
});
});
