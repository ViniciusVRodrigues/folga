// Índice do disco com pastas e diário de verdade: o que ele responde tem que bater com a leitura pasta por pasta.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHost } from '../src/index/host.js';
import { createIndex } from '../src/index/volume.js';
import { walkJs } from '../src/scan/walk.js';
import { createShelf, lastAnswer } from '../src/index/index.js';
import { startServer } from '../src/server.js';

const win = process.platform === 'win32';

test('índice acompanha o disco pelo diário e bate com a leitura completa', { skip: !win, timeout: 120000 }, async (t) => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'folga-indice-')));
  const root = path.join(tmp, 'raiz');
  const at = (...p) => path.join(root, ...p);
  const write = (p, n) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.alloc(n, 1)); };
  write(at('a', 'um.bin'), 50000);
  write(at('a', 'b', 'dois.bin'), 9000);
  write(at('proj', 'package.json'), 10);
  write(at('proj', 'node_modules', 'x', 'i.js'), 20000);
  write(at('acentuação ç', 'três.dmp'), 7000);
  write(path.join(tmp, 'fora', 'grande.bin'), 90000);
  fs.symlinkSync(path.join(tmp, 'fora'), at('atalho'), 'junction');
  fs.linkSync(at('a', 'um.bin'), at('a', 'b', 'um-outro-nome.bin'));

  const dir = path.join(tmp, 'cache');
  let host = createHost({ dir });
  let ix = createIndex(host);
  t.after(async () => { await host.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

  const same = async (msg) => {
    await ix.tree(root);
    for (const p of [root, ...fs.readdirSync(root).map((n) => at(n)).filter((p) => fs.lstatSync(p).isDirectory())]) {
      const real = await walkJs(p);
      const got = await ix.size(p);
      assert.deepEqual([got?.logical, got?.files], [real.bytes, real.files], `${msg}: ${path.basename(p)}`);
    }
    const tree = await ix.tree(root);
    assert.equal(tree.size, (await walkJs(root)).bytes, msg);
  };

  assert.equal((await ix.refresh(root)).full, true);
  await same('primeira leitura');
  assert.equal(await ix.size(at('atalho')), null, 'não entra em junction');
  assert.equal(await ix.size(path.join(tmp, 'fora')), null, 'fora da raiz não é respondido');

  // cria, cresce, apaga, renomeia, move pasta cheia e cria outro nome para o mesmo arquivo
  write(at('novo', 'fundo', 'f.bin'), 33000);
  fs.appendFileSync(at('a', 'b', 'dois.bin'), Buffer.alloc(12000));
  fs.rmSync(at('acentuação ç'), { recursive: true });
  fs.renameSync(at('proj'), at('projeto'));
  fs.renameSync(at('a', 'b'), at('novo', 'b'));
  fs.linkSync(at('projeto', 'node_modules', 'x', 'i.js'), at('novo', 'i.js'));
  const r = await ix.refresh(root);
  assert.equal(r.full, false, 'atualiza sem reler tudo');
  await same('depois das mudanças');

  const dev = await ix.dev(root, { depth: 8, names: ['node_modules'] });
  assert.deepEqual(dev.artifacts, [{ project: at('projeto'), name: 'node_modules' }]);

  // fecha, muda o disco e abre de novo: parte do arquivo gravado
  await host.close();
  write(at('com o folga fechado.bin'), 4321);
  host = createHost({ dir });
  ix = createIndex(host);
  assert.equal((await ix.refresh(root, { mode: 'delta' })).state, 'ready');
  await same('depois de reabrir');

  // ao abrir, a tela recebe já o que estava gravado; a atualização troca os números por trás
  const old = await ix.tree(root);
  await host.close();
  write(at('mais um.bin'), 1234);
  host = createHost({ dir });
  ix = createIndex(host);
  assert.equal((await ix.refresh(root, { mode: 'show', wait: false })).state, 'building');
  assert.ok(ix.has(root));
  assert.ok([old.size, old.size + 1234].includes((await ix.tree(root)).size), 'responde sem esperar');
  assert.equal((await ix.refresh(root)).state, 'ready');
  await same('depois de atualizar por trás');

  // ajudante que cai no meio do uso: o próximo pedido abre outro, já com o índice
  const before = await ix.tree(root);
  host.kill();
  assert.equal(ix.has(root), false);
  assert.deepEqual(await ix.tree(root), before);
  await ix.refresh(root);
  await same('depois de o ajudante cair');

  // parado, o ajudante sai e devolve a memória; o próximo pedido o traz de volta
  await host.close();
  host = createHost({ dir, idleMs: 1000 });
  ix = createIndex(host);
  await ix.refresh(root, { mode: 'delta' });
  while (ix.has(root)) await new Promise((r) => { setTimeout(r, 50); });
  write(at('enquanto parado.bin'), 777);
  assert.ok(await ix.tree(root), 'o ajudante volta sozinho');
  await ix.refresh(root);
  await same('depois de parado');

  // arquivo de índice estragado não derruba nada: lê de novo
  await host.close();
  const saved = path.join(dir, fs.readdirSync(dir).find((n) => n.endsWith('.bin')));
  fs.truncateSync(saved, 200);
  host = createHost({ dir });
  ix = createIndex(host);
  assert.equal((await ix.refresh(root)).full, true);
  await same('índice estragado');
});

test('mapa e limpeza respondem o mesmo com e sem o índice', { skip: !win, timeout: 120000 }, async (t) => {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'folga-telas-')));
  const pc = path.join(tmp, 'pc');
  const at = (...p) => path.join(pc, ...p);
  const write = (p, n) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.alloc(n, 1)); };
  write(at('dev', 'app', 'package.json'), 5000);
  write(at('dev', 'app', 'node_modules', 'x', 'i.js'), 70000);
  write(at('dev', 'solto', 'dist', 'sem-marcador.js'), 70000);
  write(at('dev', 'trava.hprof'), 9000);
  write(at('modelos', 'fundo', 'outra.dmp'), 9000);
  write(at('Temp', 'lixo.tmp'), 30000);
  const env = { LOCALAPPDATA: pc, APPDATA: at('roaming'), USERPROFILE: at('home'), TEMP: at('Temp'), SystemRoot: at('win'), SystemDrive: 'C:', ProgramData: at('pd') };
  const catalog = { env, devRoots: [at('dev')], modelDirs: [at('modelos')], steamRoots: [] };
  const host = createHost({ dir: path.join(tmp, 'cache') });
  const shelf = createShelf(path.join(tmp, 'cache'));
  const open = (extra) => startServer({ catalog, ...extra });
  const api = async (srv, p, body) => (await fetch(`http://127.0.0.1:${srv.port}${p}`, { method: body ? 'POST' : 'GET', headers: { 'X-Token': srv.token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })).json();
  const until = async (fn) => { for (;;) { const r = await fn(); if (r) return r; await new Promise((s) => { setTimeout(s, 20); }); } };
  const measured = async (srv) => {
    await api(srv, '/api/cleanup/refresh', {});
    await until(async () => !(await api(srv, '/api/cleanup/status')).running);
    return (await api(srv, '/api/cleanup')).categories.flatMap((c) => c.items).map((i) => [i.id, i.size, i.lastUsed]).sort();
  };
  const scanned = async (srv, p) => {
    await api(srv, '/api/scan', { path: p });
    await until(async () => (await api(srv, '/api/scan/status')).state === 'done');
    const r = await api(srv, '/api/tree?path=' + encodeURIComponent(p));
    return { ...r, children: r.children.map(({ name, size, items, type }) => ({ name, size, items, type })) };
  };
  const plain = await open();
  const index = createIndex(host, { system: pc });
  const fast = await open({ index, shelf });
  t.after(async () => { await plain.close(); await fast.close(); await host.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

  const a = await measured(plain);
  assert.ok(a.length >= 4, 'temporários, node_modules e os dois dumps');
  assert.deepEqual(await measured(fast), a);
  assert.ok(index.has(pc));
  for (const p of [pc, at('dev')]) {
    const [x, y] = [await scanned(plain, p), await scanned(fast, p)];
    for (const r of [x, y]) { delete r.alloc; r.children.sort((m, n) => m.name.localeCompare(n.name)); }
    assert.deepEqual(y, x);
  }
  assert.equal((await api(fast, '/api/tree?path=' + encodeURIComponent(pc))).error.code, 'NOT_FOUND', 'acima da pasta pedida');

  // a próxima abertura mostra a última medição, mas não aceita limpar com ela
  const again = await until(async () => { const s = await open({ index, shelf }); const r = await api(s, '/api/cleanup'); if (r.categories) return [s, r]; await s.close(); return null; });
  t.after(() => again[0].close());
  assert.equal((await api(again[0], '/api/clean', { items: [{ id: a[0][0], mode: 'trash' }] })).error.code, 'STALE_ITEM');
});

test('resposta lenta: entrega a última e pergunta de novo por trás', async () => {
  let clock = 0; let n = 0; let kept = null;
  const get = lastAnswer(async () => ++n, { maxAge: 100, now: () => clock, load: () => null, save: (v) => { kept = v; } });
  const settle = () => new Promise((r) => { setImmediate(r); });
  assert.equal(await get(), 1);
  assert.equal(await get(), 1);
  await settle();
  assert.equal(await get(), 2, 'a pergunta de trás atualizou');
  await settle();
  clock = 1000;
  assert.equal(await get(), 4, 'velha demais: espera a nova');
  get.forget();
  assert.equal(kept, null);
  assert.equal(await get(), 5, 'depois de limpar não repete o tamanho antigo');
});
