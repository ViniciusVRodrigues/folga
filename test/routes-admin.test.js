import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../src/server.js';
import { scanTree as realScan } from '../src/scan/walk.js';
import { request, waitFor } from './helpers.js';

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'folga-radm-'));
let srv;
const calls = [];
let mode = 'js';
// leitor falso: o normal varre em JS; o admin recusa (UAC) ou falha conforme o modo
async function fakeScan(root, opts) {
  calls.push({ root, admin: opts.admin });
  if (!opts.admin) return realScan(root, { ...opts, backend: 'js' });
  if (mode === 'decline') return { declined: true, admin: true, backend: 'fast', partial: true, elapsedMs: 1 };
  if (mode === 'fail') throw new Error('falhou');
  const r = await realScan(root, { ...opts, admin: false, backend: 'js' });
  return { ...r, admin: true, backend: 'fast' };
}
const api = (p, o = {}) => request(srv.port, { ...o, path: p, headers: { 'X-Token': srv.token, 'Content-Type': 'application/json' } });
const done = [];
const nextDone = async (n) => { await waitFor(() => done.length >= n); return done[n - 1]; };

before(async () => {
  fs.mkdirSync(path.join(base, 'a'));
  fs.writeFileSync(path.join(base, 'a', 'f'), Buffer.alloc(4000, 1));
  srv = await startServer({ port: 0, largeFileMin: 10000, scanTree: fakeScan });
  const orig = srv.events.broadcast.bind(srv.events);
  srv.events.broadcast = (e, d) => { if (e === 'scan-done') done.push(d); orig(e, d); };
});
after(async () => {
  await srv.close();
  fs.rmSync(base, { recursive: true, force: true });
});

test('admin precisa ser booleano', async () => {
  const r = await api('/api/scan', { method: 'POST', body: { path: base, admin: 'sim' } });
  assert.equal(r.status, 400);
});

test('status diz se dá para elevar', async () => {
  const s = await api('/api/scan/status');
  assert.equal(s.json.canElevate, process.platform === 'win32');
  assert.equal(s.json.admin, false);
});

test('UAC recusado mantém a varredura anterior', { skip: process.platform !== 'win32' }, async () => {
  await api('/api/scan', { method: 'POST', body: { path: base } });
  const first = await nextDone(1);
  assert.equal(first.files, 1);
  assert.equal(first.admin, false);

  mode = 'decline';
  const r = await api('/api/scan', { method: 'POST', body: { path: base, admin: true } });
  assert.equal(r.status, 202);
  const d = await nextDone(2);
  assert.equal(d.declined, true);
  assert.equal(d.files, 1, 'resumo da varredura anterior');
  assert.equal(calls.at(-1).admin, true);
  const t = await api('/api/tree?path=' + encodeURIComponent(base));
  assert.equal(t.status, 200, 'a árvore anterior continua navegável');
  const s = await api('/api/scan/status');
  assert.equal(s.json.state, 'done');
  assert.equal(s.json.admin, false);

  mode = 'fail';
  await api('/api/scan', { method: 'POST', body: { path: base, admin: true } });
  const f = await nextDone(3);
  assert.equal(f.failed, true);
  assert.equal(f.files, 1);
  assert.equal((await api('/api/tree?path=' + encodeURIComponent(base))).status, 200);

  mode = 'ok';
  await api('/api/scan', { method: 'POST', body: { path: base, admin: true } });
  const ok = await nextDone(4);
  assert.equal(ok.admin, true);
  assert.equal(ok.declined, undefined);
  assert.equal((await api('/api/scan/status')).json.admin, true);
});

test('unidade inteira: a leitura rápida assume a que já andava; recusada, a comum segue', { skip: process.platform !== 'win32' }, async (t) => {
  const root = path.parse(process.cwd()).root;
  let finish;
  let answer = 'declined';
  const ready = new Promise((r) => { finish = r; });
  let has = false;
  const node = { path: root, name: root, size: 7, alloc: 7, files: 1, dirs: 0, children: [], topFiles: [], otherFiles: { count: 0, size: 0 } };
  const index = {
    system: root, has: () => has, rootOf: () => (has ? root : null), status: async () => null,
    refresh: async (r, { wait } = {}) => { if (wait === false) return { state: 'building' }; await ready; return { state: 'ready' }; },
    refreshElevated: async () => { if (answer === 'ready') { has = true; finish(); } return { state: answer }; },
    tree: async () => node, size: async () => ({ unreadable: 0 }), run: undefined, close: async () => {},
  };
  const s = await startServer({ port: 0, index, scanTree: () => assert.fail('não varre pasta a pasta') });
  t.after(() => s.close());
  const events = [];
  const orig = s.events.broadcast.bind(s.events);
  s.events.broadcast = (e, d) => { events.push([e, d]); orig(e, d); };
  const call = (p, o = {}) => request(s.port, { ...o, path: p, headers: { 'X-Token': s.token, 'Content-Type': 'application/json' } });
  const scan = (admin) => call('/api/scan', { method: 'POST', body: { path: root, admin } });

  await scan(false);
  const first = await scan(true);
  assert.deepEqual([first.status, first.json.boost], [202, true]);
  await waitFor(() => events.some(([e, d]) => e === 'scan-boost' && d.declined));
  assert.equal((await call('/api/scan/status')).json.state, 'running', 'a comum continua');
  answer = 'ready';
  await scan(true);
  await waitFor(async () => (await call('/api/scan/status')).json.state === 'done');
  assert.equal((await call('/api/tree?path=' + encodeURIComponent(root))).json.size, 7);
});
