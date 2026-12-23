// Projeto em uso: o catálogo e o mapa avisam, o servidor recusa sem o sim à parte, e fica escrito o que saiu.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../src/server.js';
import { createUsage } from '../src/usage.js';
import { createGitState } from '../src/git-state.js';
import { createCleanLog } from '../src/clean/log.js';
import { execFileSync } from 'node:child_process';
import { claudeProjectDir } from '../src/auto/worktrees.js';
import { request, waitFor } from './helpers.js';

const OLD = new Date(Date.now() - 60 * 86400000);
const write = (p, s = 'x') => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };
function age(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) age(p);
    fs.utimesSync(p, OLD, OLD);
  }
}

const g = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, stdio: 'pipe' });

/** Um repositório principal e worktrees dele, todos parados há 60 dias. */
function fixture(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'folga-uso-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  const main = path.join(base, 'repos', 'main');
  fs.mkdirSync(home);
  write(path.join(main, 'package.json'), '{}');
  write(path.join(main, '.gitignore'), 'node_modules\n.claude/\n');
  g(main, 'init', '-q'); g(main, 'add', '-A'); g(main, 'commit', '-q', '-m', 'base');
  const wt = (name) => {
    const p = path.join(main, '.claude', 'worktrees', name);
    g(main, 'worktree', 'add', '-q', p, '-b', name);
    write(path.join(p, 'node_modules', 'pkg', 'i.js'), 'x'.repeat(5000));
    return p;
  };
  const p = Object.fromEntries(['sessao', 'programa', 'alvo', 'mexido', 'conversa', 'parado'].map((n) => [n, wt(n)]));
  write(path.join(p.sessao, 'ui', 'package.json'), '{}');
  write(path.join(p.sessao, 'ui', 'node_modules', 'pkg', 'i.js'), 'x'.repeat(5000));
  const agent = wt('agente');
  fs.rmSync(path.join(agent, 'node_modules'), { recursive: true });
  age(base);
  fs.symlinkSync(path.join(p.alvo, 'node_modules'), path.join(agent, 'node_modules'), 'junction');
  fs.utimesSync(path.join(main, '.git', 'worktrees', 'mexido', 'index'), new Date(), new Date());
  write(path.join(home, '.claude', 'projects', claudeProjectDir(p.conversa), 's.jsonl'));
  write(path.join(home, '.claude', 'sessions', '1.json'), JSON.stringify({ pid: process.pid, cwd: p.sessao }));
  write(path.join(home, '.claude', 'sessions', '2.json'), JSON.stringify({ pid: process.pid, cwd: main }));
  write(path.join(home, '.claude', 'sessions', '3.json'), JSON.stringify({ pid: 2 ** 30, cwd: p.parado })); // já fechou
  return { base, home, main, p, processes: async () => `node.exe "${p.programa.replaceAll('\\', '/')}/node_modules/vite/bin/vite.js"\n` };
}

test('cada sinal de uso é visto, e o worktree parado segue livre mesmo com sessão no repositório principal', async (t) => {
  const { home, main, p, processes } = fixture(t);
  const u = createUsage({ home, processes });
  const nm = (d) => u.of(path.join(d, 'node_modules'));
  assert.deepEqual(
    [await nm(p.sessao), await nm(path.join(p.sessao, 'ui')), await nm(p.programa), await nm(p.alvo), await nm(p.mexido), await nm(p.conversa), await nm(p.parado)],
    ['session', 'session', 'process', 'linked', 'recent', 'recent', null],
  );
  assert.equal(await u.of(path.join(main, '.claude')), 'session', 'pasta que contém um worktree em uso');
});

test('sessão em pasta sem git, sessão que abre depois e falha ao ler os processos também seguram', async (t) => {
  const { base, home, p } = fixture(t);
  const solto = path.join(base, 'solto');
  write(path.join(solto, 'ui', 'package.json'), '{}');
  write(path.join(solto, 'ui', 'node_modules', 'pkg', 'i.js'));
  fs.renameSync(path.join(base, 'repos'), path.join(solto, 'repos')); // repositório guardado dentro da pasta sem git
  age(solto);
  const parado = path.join(solto, path.relative(base, p.parado));
  fs.rmSync(path.join(parado, '.git')); // o git o deixa oculto, e o Windows não reescreve arquivo oculto
  fs.writeFileSync(path.join(parado, '.git'), `gitdir: ${path.join(solto, 'repos', 'main', '.git', 'worktrees', 'parado').replaceAll('\\', '/')}\n`);
  fs.utimesSync(path.join(parado, '.git'), OLD, OLD); fs.utimesSync(parado, OLD, OLD);
  const nm = path.join(solto, 'ui', 'node_modules');
  assert.equal(await createUsage({ home, processes: null }).of(nm), null);
  const u = createUsage({ home, processes: null });
  write(path.join(home, '.claude', 'sessions', '4.json'), JSON.stringify({ pid: process.pid, cwd: solto }));
  assert.equal(await u.of(nm), 'session');
  fs.mkdirSync(path.join(base, 'outro', 'src'), { recursive: true });
  write(path.join(base, 'outro', 'node_modules', 'x', 'i.js'));
  age(path.join(base, 'outro'));
  write(path.join(home, '.claude', 'sessions', '6.json'), JSON.stringify({ pid: process.pid, cwd: path.join(base, 'outro', 'src') }));
  assert.equal(await createUsage({ home, processes: null }).of(path.join(base, 'outro', 'node_modules')), 'session', 'sessão numa pasta do projeto');
  assert.equal(await u.of(path.join(parado, 'node_modules')), null, 'o repositório de dentro tem as próprias sessões');
  fs.symlinkSync(parado, path.join(base, 'atalho'), 'junction');
  write(path.join(home, '.claude', 'sessions', '5.json'), JSON.stringify({ pid: process.pid, cwd: path.join(base, 'atalho') }));
  assert.equal(await createUsage({ home, processes: null }).of(path.join(parado, 'node_modules')), 'session', 'sessão aberta por um link');
  const outro = path.join(solto, 'repos', 'main', '.claude', 'worktrees', 'alvo', 'node_modules');
  assert.equal(await createUsage({ home, processes: async () => { throw new Error('sem resposta'); } }).of(outro), 'unknown');
});

/** Repositório de verdade com build versionado, `build` ignorado, `dist` fora do git e um git que não responde. */
function gitFixture(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'folga-git-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'repos');
  const at = (...p) => path.join(root, ...p);
  const big = 'x'.repeat(5000);
  for (const p of ['codigo', 'novo', 'gerado']) write(at('app', p, 'package.json'), '{}');
  write(at('app', '.gitignore'), 'gerado/build/\nnode_modules/\n*.log\n');
  write(at('app', 'codigo', 'build', 'icone.mjs'), big);
  g(at('app'), 'init', '-q'); g(at('app'), 'add', '-A');
  g(at('app'), 'commit', '-q', '-m', 'base');
  write(at('app', 'codigo', 'build', 'saida.log'), big);
  write(at('app', 'novo', 'build', 'rascunho.mjs'), big);
  write(at('app', 'gerado', 'build', 'saida.js'), big);
  write(at('app', 'gerado', 'node_modules', 'x', 'i.js'), big);
  write(at('quebrado', '.git'), 'gitdir: C:/nao/existe\n');
  write(at('quebrado', 'package.json'), '{}');
  write(at('quebrado', 'build', 'a.js'), big);
  write(at('sem-git', 'package.json'), '{}');
  write(at('sem-git', 'dist', 'a.js'), big);
  return { base, root, at };
}

test('pasta com arquivo versionado não é oferecida, e a que o git não conhece não se marca sozinha', async (t) => {
  const { base, root, at } = gitFixture(t);
  age(root);
  const home = path.join(base, 'home');
  fs.mkdirSync(home);
  const srv = await startServer({
    port: 0, usage: () => createUsage({ home, processes: null }),
    catalog: { env: { USERPROFILE: home, LOCALAPPDATA: path.join(home, 'l'), APPDATA: path.join(home, 'r'), TEMP: path.join(home, 't'), WINDIR: path.join(base, 'W'), SystemDrive: 'C:' }, devRoots: [root], modelDirs: [] },
    clean: { binInfo: async () => ({ nuke: false, maxBytes: null }), trash: async (l) => { for (const x of l) fs.rmSync(x, { recursive: true }); } },
  });
  t.after(() => srv.close());
  const api = (url, body) => request(srv.port, { path: url, method: body ? 'POST' : 'GET', body, headers: { 'X-Token': srv.token, 'Content-Type': 'application/json' } });
  await api('/api/cleanup/refresh', {});
  const items = (await waitFor(async () => { const r = await api('/api/cleanup'); return r.status === 200 ? r : null; })).json.categories.find((c) => c.id === 'dev').items;
  const of = (...p) => items.find((i) => i.paths[0] === at(...p));
  assert.deepEqual(items.map((i) => path.relative(root, i.paths[0]).replaceAll('\\', '/')).sort(), ['app/gerado/build', 'app/gerado/node_modules', 'app/novo/build', 'sem-git/dist'], 'versionada ou sem resposta do git não aparece');
  assert.equal(of('app', 'gerado', 'build').regenerable, true);
  for (const i of [of('app', 'novo', 'build'), of('sem-git', 'dist')]) assert.deepEqual([i.regenerable, i.preselect, i.risk !== 'low', !!i.inUse], [false, false, true, true]);

  // versionada depois da medição: o servidor não apaga, nem com a confirmação
  const id = of('app', 'gerado', 'build').id;
  execFileSync('git', ['add', '-f', 'gerado/build/saida.js'], { cwd: at('app'), stdio: 'pipe' });
  const clean = async (list) => { const r = await api('/api/clean', { items: list }); return waitFor(async () => { const j = (await api('/api/clean/' + r.json.jobId)).json; return j.status === 'done' ? j : null; }); };
  assert.equal((await clean([{ id, confirmInUse: true }])).items[0].reason, 'versioned');
  assert.equal((await clean([{ id: of('app', 'novo', 'build').id }])).items[0].reason, 'project-in-use');
  assert.ok(fs.existsSync(at('app', 'gerado', 'build', 'saida.js')) && fs.existsSync(at('app', 'novo', 'build', 'rascunho.mjs')));
});

test('no mapa, a pasta do git avisa mesmo com o projeto parado', async (t) => {
  const { base, at } = gitFixture(t);
  assert.equal(await createGitState()(at('app', 'gerado', 'build')), 'ignored');
  fs.mkdirSync(at('app', 'gerado', 'build', 'clone', '.git'), { recursive: true });
  assert.equal(await createGitState()(at('app', 'gerado', 'build')), 'unsaved', 'outro repositório dentro da pasta ignorada');
  fs.rmSync(at('app', 'gerado', 'build', 'clone'), { recursive: true });
  const u = createUsage({ home: path.join(base, 'home'), processes: null, now: Date.now() + 90 * 86400000 });
  assert.deepEqual(
    await Promise.all([at('app', 'codigo'), at('app', 'codigo', 'build'), at('app', 'CODIGO', 'Build'), at('app', 'novo', 'build'), at('app', 'gerado', 'build'), at('app'), at(), at('quebrado', 'build')].map((p) => u.of(p))),
    ['tracked', 'tracked', 'tracked', 'unsaved', null, 'tracked', 'tracked', 'unknown'],
  );
});

test('limpar pela tela: o que está em uso só sai com o sim à parte, e o registro diz o que saiu', async (t) => {
  const { base, home, p, processes } = fixture(t);
  const file = path.join(base, 'log', 'limpezas.jsonl');
  const srv = await startServer({
    port: 0, cleanLog: createCleanLog(file), usage: () => createUsage({ home, processes }),
    catalog: { env: { USERPROFILE: home, LOCALAPPDATA: path.join(home, 'l'), APPDATA: path.join(home, 'r'), TEMP: path.join(home, 't'), WINDIR: path.join(base, 'W'), SystemDrive: 'C:' }, devRoots: [path.join(base, 'repos')], modelDirs: [] },
    clean: { binInfo: async () => ({ nuke: false, maxBytes: null }), trash: async (l) => { for (const x of l) fs.rmSync(x, { recursive: true }); } },
  });
  t.after(() => srv.close());
  const api = (url, body) => request(srv.port, { path: url, method: body ? 'POST' : 'GET', body, headers: { 'X-Token': srv.token, 'Content-Type': 'application/json' } });
  const clean = async (items) => {
    const r = await api('/api/clean', { items });
    assert.equal(r.status, 202);
    return waitFor(async () => { const j = (await api('/api/clean/' + r.json.jobId)).json; return j.status === 'done' ? j : null; });
  };
  await api('/api/cleanup/refresh', {});
  const items = (await waitFor(async () => { const r = await api('/api/cleanup'); return r.status === 200 ? r : null; })).json.categories.find((c) => c.id === 'dev').items;
  const at = (d) => items.find((i) => i.paths[0] === path.join(d, 'node_modules'));
  assert.deepEqual([at(p.sessao).inUse, at(p.sessao).preselect, at(p.parado).inUse, at(p.parado).preselect], ['session', false, undefined, true]);

  let job = await clean([{ id: at(p.sessao).id }, { id: at(p.parado).id }]);
  assert.deepEqual(Object.fromEntries(job.items.map((i) => [i.itemId, i.reason])), { [at(p.sessao).id]: 'project-in-use', [at(p.parado).id]: null });
  assert.ok(fs.existsSync(path.join(p.sessao, 'node_modules', 'pkg', 'i.js')));

  // pelo mapa vale o mesmo, para a pasta e para o que a contém
  await api('/api/scan', { path: path.dirname(p.sessao) });
  await waitFor(async () => (await api('/api/scan/status')).json.state === 'done');
  const kids = (await api('/api/tree?path=' + encodeURIComponent(path.dirname(p.sessao)))).json.children;
  const pick = kids.find((c) => c.name === 'sessao').id;
  assert.deepEqual((await api('/api/in-use', { ids: [pick, 'inventado'] })).json.items, { [pick]: 'session' });
  assert.equal((await clean([{ id: pick }])).items[0].reason, 'project-in-use');
  assert.ok(fs.existsSync(p.sessao));

  job = await clean([{ id: at(p.sessao).id, confirmInUse: true }]);
  assert.equal(job.items[0].status, 'done');
  const log = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const line = log.findLast((l) => l.etapa === 'feito');
  assert.deepEqual([line.caminhos, line.resultado, line.destino, line.emUso], [[path.join(p.sessao, 'node_modules')], 'done', 'Lixeira', 'session']);
  assert.ok(Date.now() - Date.parse(line.quando) < 60000);
  assert.ok(log.some((l) => l.etapa === 'vai apagar' && l.caminhos[0] === path.join(p.parado, 'node_modules')), 'o plano fica escrito antes');
});
