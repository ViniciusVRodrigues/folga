// Apagar pelo mapa e por "Arquivos grandes": o cliente só manda IDs que o servidor mostrou.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../src/server.js';
import { pickReason } from '../src/clean/picks.js';
import { request, waitFor } from './helpers.js';

const win = process.platform === 'win32';

test('apaga pelo mapa: vai para a Lixeira, e o mapa e a lista já vêm sem o que saiu', async (t) => {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'folga-pick-')));
  const root = path.join(base, 'dados');
  const write = (p, n) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.alloc(n)); };
  write(path.join(root, 'velho', 'fundo', 'a.bin'), 9000);
  write(path.join(root, 'velho', 'b.bin'), 1000);
  write(path.join(root, 'solto.iso'), 5000);
  write(path.join(root, 'fica.txt'), 100);
  const trashed = [];
  const srv = await startServer({
    port: 0, largeFileMin: 500,
    clean: { binInfo: async () => ({ nuke: false, maxBytes: null }), trash: async (l) => { for (const p of l) { trashed.push(p); fs.rmSync(p, { recursive: true }); } } },
  });
  t.after(async () => { await srv.close(); fs.rmSync(base, { recursive: true, force: true }); });
  const api = (p, o = {}) => request(srv.port, { ...o, path: p, headers: { 'X-Token': srv.token, 'Content-Type': 'application/json' } });
  const tree = async () => (await api('/api/tree?path=' + encodeURIComponent(root))).json;
  const clean = async (ids, mode) => {
    const r = await api('/api/clean', { method: 'POST', body: { items: ids.map((id) => ({ id, mode })) } });
    if (r.status !== 202) return r;
    return waitFor(async () => { const j = (await api('/api/clean/' + r.json.jobId)).json; return j.status === 'done' ? j : null; });
  };
  await api('/api/scan', { method: 'POST', body: { path: root } });
  await waitFor(async () => (await api('/api/scan/status')).json.state === 'done');

  const before = await tree();
  const id = (name) => before.children.find((c) => c.name === name).id;
  assert.equal((await clean(['p:' + '0'.repeat(24)])).status, 409, 'ID que o servidor não mostrou');
  assert.equal((await clean([path.join(root, 'fica.txt')])).status, 409, 'caminho no lugar do ID');
  assert.equal((await clean([id('velho')], 'delete')).status, 400, 'arquivo da pessoa nunca é apagado de vez');

  const job = await clean([id('velho'), id('solto.iso')]);
  assert.deepEqual(job.items.map((i) => i.status), ['done', 'done']);
  assert.equal(job.movedToBin, job.freed);
  assert.deepEqual(trashed.map((p) => path.basename(p)).sort(), ['solto.iso', 'velho']);
  const after = await tree();
  assert.deepEqual([after.size, after.files, after.children.map((c) => c.name)], [100, 1, ['fica.txt']]);
  assert.deepEqual((await api('/api/large-files?min=500')).json.files, []);
});

test('não oferece o que quebraria o Windows, um programa ou outra conta', { skip: !win }, () => {
  const env = { USERPROFILE: 'C:\\Users\\ana', SystemDrive: 'C:', WINDIR: 'C:\\Windows' };
  const no = ['C:\\', 'C:\\Windows', 'C:\\Windows\\Temp\\..\\System32', 'C:\\Program Files\\App', 'C:\\ProgramData\\App', 'C:\\pagefile.sys', 'C:\\bootmgr',
    'C:\\Users', 'C:\\Users\\ana', 'C:\\Users\\beto\\Downloads\\x.zip', 'C:\\Users\\ana\\Documents', 'C:\\Users\\ana\\AppData', 'C:\\Users\\ana\\AppData\\Local\\Microsoft\\Edge',
    'C:\\Users\\ana\\.ssh\\id', 'C:\\Users\\ana\\.claude', 'C:\\Recovery', path.resolve('.'), path.dirname(path.resolve('.'))];
  for (const p of no) assert.ok(pickReason(p, env), p);
  const yes = ['C:\\Users\\ana\\Downloads\\filme.mp4', 'C:\\Users\\ana\\Documents\\velho', 'C:\\Users\\ana\\AppData\\Local\\Jogo', 'C:\\Backups', 'D:\\Filmes\\a.mkv'];
  for (const p of yes) assert.equal(pickReason(p, env), null, p);
});
