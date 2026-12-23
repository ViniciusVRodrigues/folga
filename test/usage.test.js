// Projeto em uso: o catálogo e o mapa avisam, o servidor recusa sem o sim à parte, e fica escrito o que saiu.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../src/server.js';
import { createUsage } from '../src/usage.js';
import { createCleanLog } from '../src/clean/log.js';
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

/** Um repositório principal e worktrees dele (só os arquivos que o git deixa), todos parados há 60 dias. */
function fixture(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'folga-uso-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  const main = path.join(base, 'repos', 'main');
  fs.mkdirSync(home);
  const wt = (name) => {
    const p = path.join(main, '.claude', 'worktrees', name);
    const own = path.join(main, '.git', 'worktrees', name);
    write(path.join(p, '.git'), `gitdir: ${own}\n`);
    write(path.join(own, 'gitdir'), path.join(p, '.git') + '\n');
    write(path.join(own, 'HEAD')); write(path.join(own, 'index'));
    write(path.join(p, 'package.json'), '{}');
    write(path.join(p, 'node_modules', 'pkg', 'i.js'), 'x'.repeat(5000));
    return p;
  };
  write(path.join(main, '.git', 'HEAD'));
  write(path.join(main, 'package.json'), '{}');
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
  for (const wt of ['parado']) fs.writeFileSync(path.join(parado, '.git'), `gitdir: ${path.join(solto, 'repos', 'main', '.git', 'worktrees', wt)}\n`);
  fs.utimesSync(path.join(parado, '.git'), OLD, OLD); fs.utimesSync(parado, OLD, OLD);
  const nm = path.join(solto, 'ui', 'node_modules');
  assert.equal(await createUsage({ home, processes: null }).of(nm), null);
  const u = createUsage({ home, processes: null });
  write(path.join(home, '.claude', 'sessions', '4.json'), JSON.stringify({ pid: process.pid, cwd: solto }));
  assert.equal(await u.of(nm), 'session');
  assert.equal(await u.of(path.join(parado, 'node_modules')), null, 'o repositório de dentro tem as próprias sessões');
  fs.symlinkSync(parado, path.join(base, 'atalho'), 'junction');
  write(path.join(home, '.claude', 'sessions', '5.json'), JSON.stringify({ pid: process.pid, cwd: path.join(base, 'atalho') }));
  assert.equal(await createUsage({ home, processes: null }).of(path.join(parado, 'node_modules')), 'session', 'sessão aberta por um link');
  const outro = path.join(solto, 'repos', 'main', '.claude', 'worktrees', 'alvo', 'node_modules');
  assert.equal(await createUsage({ home, processes: async () => { throw new Error('sem resposta'); } }).of(outro), 'unknown');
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
