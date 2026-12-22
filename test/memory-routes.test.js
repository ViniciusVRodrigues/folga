import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../src/server.js';
import { parseSnapshot, readSnapshot, stopProcesses } from '../src/memory/snapshot.js';
import { request, waitFor } from './helpers.js';

const GB = 1024 ** 3;
const NODE = 'C:\\Program Files\\nodejs\\node.exe';
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'folga-mem-'));
const env = { USERPROFILE: base, APPDATA: path.join(base, 'Roaming') };
let srv, rows, stops, stopResult, meminfo;

// p(pid, pai, início, nome, { cmd, exe, porta... })
const T0 = 134000000000000000n;
function p(pid, parent, start, name, { cmd = '', exe = NODE, cwd = 'C:\\code\\loja\\', port, open = 0, claude = 0, session = 1, commit = GB } = {}) {
  rows.push(['P', pid, parent, T0 + BigInt(start), session, commit, commit / 2, name].map(String));
  rows.push(['C', pid, exe, cwd, claude, cmd].map(String));
  if (port) rows.push(['L', pid, port, open].map(String));
}
const api = (s, method, url, body) => request(s.port, { method, path: url, body, headers: { 'X-Token': s.token, 'Content-Type': 'application/json' } });
const get = async (s = srv) => (await api(s, 'GET', '/api/memory')).json;
const stop = (body, s = srv) => api(s, 'POST', '/api/memory/servers/stop', body);

before(async () => {
  fs.mkdirSync(path.join(env.APPDATA, 'Docker'), { recursive: true });
  fs.writeFileSync(path.join(env.APPDATA, 'Docker', 'settings-store.json'), '{"AutoStart":false}');
  srv = await startServer({ memory: {
    supported: true, env,
    snapshot: async () => parseSnapshot(rows),
    stop: async (list) => { stops.push(list); return new Map(list.map((x) => [x.pid, stopResult])); },
    exec: async (_, args) => ({ stdout: args.includes('--list') ? 'docker-desktop\r\n' : meminfo }),
  } });
});
after(async () => { await srv.close(); fs.rmSync(base, { recursive: true, force: true }); });
beforeEach(() => {
  stops = []; stopResult = 'done';
  meminfo = `MemTotal: ${16 * 1024 ** 2} kB\nMemAvailable: ${14 * 1024 ** 2} kB\n`;
  fs.writeFileSync(path.join(base, '.wslconfig'), '[wsl2]\nmemory=16GB # teto\n');
  rows = [['M', 32 * GB, 8 * GB, 40 * GB, 48 * GB, 45 * GB], ['G', 16 * GB, 2 * GB, 3 * GB, 'C:\\pagefile.sys'], ['R', 'C:\\pagefile.sys 16384 16384']].map((r) => r.map(String));
});

test('a leitura traz memória, commit por programa, WSL e pagefile, sem PID nem linha de comando', async () => {
  p(10, 1, 1, 'chrome.exe', { commit: 3 * GB }); p(11, 10, 2, 'chrome.exe', { commit: 2 * GB });
  p(12, 1, 1, 'vmmemWSL', { commit: 9 * GB, session: 0 });
  p(13, 1, 1, 'node.exe', { port: 5173, open: 2, cmd: 'node vite.js --token segredo-123' });
  rows.push(['D', 'chrome.exe', 'Google Chrome']);
  const j = await get();
  assert.deepEqual(j.physical, { total: 32 * GB, available: 8 * GB, used: 24 * GB });
  assert.deepEqual(j.commit, { used: 40 * GB, limit: 48 * GB, peak: 45 * GB });
  assert.deepEqual(j.programs.map((g) => [g.commit / GB, g.processes]), [[9, 1], [5, 2], [1, 1]]);
  assert.equal(j.programs[1].name, 'Google Chrome');
  assert.equal(j.system, 25 * GB);
  assert.equal(j.wsl.ceiling, 16 * GB);
  assert.equal(j.wsl.ceilingSource, 'wslconfig');
  assert.equal(j.wsl.used, 2 * GB);
  assert.equal(j.wsl.held, 9 * GB);
  assert.deepEqual(j.wsl.recommendation, { level: 'lower', suggested: 4 * GB });
  assert.equal(j.pagefile.mode, 'fixed');
  assert.equal(j.pagefile.recommendation.level, 'raise');
  assert.equal(j.servers[0].kind, 'Vite');
  assert.equal(j.servers[0].folder, 'C:\\code\\loja');
  assert.deepEqual([j.servers[0].ports, j.servers[0].connections], [[5173], 2]);
  assert.doesNotMatch(JSON.stringify(j), /segredo|"pid"|targets/);
});

test('sem teto no .wslconfig vale o padrão do Windows; com a VM desligada nada é executado', async () => {
  fs.rmSync(path.join(base, '.wslconfig'));
  const j = await get();
  assert.equal(j.wsl.ceilingSource, 'default');
  assert.equal(j.wsl.ceiling, 16 * GB);
  assert.equal(j.wsl.running, false);
  assert.equal(j.wsl.used, null);
  assert.equal(j.wsl.recommendation.level, 'off');
});

test('só entram servidores de desenvolvimento; sistema, Docker, folga e runtimes de outros apps ficam de fora', async () => {
  p(20, 1, 1, 'node.exe', { port: 3000, cmd: 'node server.js' });
  p(21, 1, 1, 'svchost.exe', { port: 3001 });
  p(22, 1, 1, 'java.exe', { port: 3002, session: 0 });
  p(23, 1, 1, 'com.docker.backend.exe', { port: 3003 }); p(24, 23, 2, 'node.exe', { port: 3004 });
  p(25, 1, 1, 'node.exe', { port: 3005, cmd: '"node" bin/folga.js --port 3005' });
  p(process.pid, 1, 1, 'node.exe', { port: 3006, cmd: 'node outro.js' });
  p(26, 1, 1, 'node.exe', { port: 3007, exe: 'C:\\Program Files\\Outro App\\node.exe' });
  p(27, 1, 1, 'node.exe', { port: 3008, cmd: 'node C:\\x\\node_modules\\@anthropic-ai\\claude-code\\cli.js' });
  p(28, 1, 1, 'node.exe', { cmd: 'node sem-porta.js' });
  assert.deepEqual((await get()).servers.map((s) => s.ports), [[3000]]);
});

test('servidor ligado a um Claude vivo aparece travado e o encerramento é recusado', async () => {
  p(30, 1, 1, 'claude.exe'); p(31, 30, 2, 'bash.exe'); p(32, 31, 3, 'node.exe', { port: 5001 });
  p(33, 1, 1, 'node.exe', { port: 5002 }); p(34, 33, 2, 'cmd.exe'); p(35, 34, 3, 'claude.exe');
  // o pai de 37 nasceu depois dele: o PID foi reaproveitado por um Claude novo e não conta
  p(36, 1, 9, 'claude.exe'); p(37, 36, 5, 'node.exe', { port: 5003, claude: 1 });
  const by = Object.fromEntries((await get()).servers.map((s) => [s.ports[0], s]));
  assert.deepEqual([by[5001].canStop, by[5001].lockReason, by[5002].canStop, by[5003].canStop, by[5003].openedByClaude], [false, 'claude', false, true, true]);
  assert.equal((await stop({ id: by[5001].id, confirm: true })).json.error.code, 'SERVER_LOCKED');
  assert.equal(stops.length, 0);
});

test('encerrar leva o servidor e os ajudantes dele, e poupa o navegador que ele abriu', async () => {
  p(40, 1, 1, 'node.exe', { port: 5173 }); p(41, 40, 2, 'esbuild.exe'); p(42, 40, 2, 'chrome.exe'); p(43, 42, 3, 'node.exe');
  const [s] = (await get()).servers;
  const r = await stop({ id: s.id, confirm: true });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { status: 'done', freed: 2 * GB });
  assert.deepEqual(stops, [[{ pid: 40, start: String(T0 + 1n) }, { pid: 41, start: String(T0 + 2n) }]]);
});

test('encerrar recusa PID, falta de confirmação, ID velho e PID reaproveitado', async () => {
  p(50, 1, 1, 'node.exe', { port: 5173 });
  const [s] = (await get()).servers;
  assert.equal((await stop({ id: s.id })).status, 400);
  assert.equal((await stop({ id: 50, confirm: true })).status, 400);
  assert.equal((await stop({ id: '50', confirm: true })).json.error.code, 'STALE_SERVER');
  rows = rows.slice(0, 3);
  p(50, 1, 7, 'node.exe', { port: 5173 });
  assert.equal((await stop({ id: s.id, confirm: true })).status, 409);
  assert.equal(stops.length, 0);
  // trocado entre a leitura e o encerramento: quem barra é o leitor nativo
  stopResult = 'changed';
  assert.equal((await stop({ id: (await get()).servers[0].id, confirm: true })).status, 409);
});

test('falha de leitura vira erro claro e fora do Windows a rota avisa', async () => {
  const s = await startServer({ memory: { supported: true, snapshot: async () => { throw new Error('x'); } } });
  const o = await startServer({ memory: { supported: false } });
  try {
    assert.equal((await api(s, 'GET', '/api/memory')).json.error.code, 'READ_FAILED');
    assert.equal((await api(o, 'GET', '/api/memory')).status, 501);
  } finally { await s.close(); await o.close(); }
});

test('no Windows real: acha um servidor esquecido, não encerra com início trocado e encerra o certo', { skip: process.platform !== 'win32' }, async () => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(base, 'proj-')));
  const ready = path.join(dir, 'pronto.json');
  const code = `const s=require('http').createServer().listen(0,'127.0.0.1',()=>{const f=${JSON.stringify(ready)};require('fs').writeFileSync(f+'.t',JSON.stringify({pid:process.pid,port:s.address().port}));require('fs').renameSync(f+'.t',f)});setTimeout(()=>process.exit(),120000)`;
  // o intermediário sai na hora: o servidor fica órfão, como um esquecido de verdade
  spawn(process.execPath, ['-e', `require('child_process').spawn(process.execPath,['-e',${JSON.stringify(code)}],{cwd:${JSON.stringify(dir)},detached:true,stdio:'ignore',windowsHide:true}).unref()`], { stdio: 'ignore', windowsHide: true, env: { ...process.env, CLAUDECODE: '1' } });
  await waitFor(() => fs.existsSync(ready), 20000);
  const { pid, port } = JSON.parse(fs.readFileSync(ready, 'utf8'));
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const real = await startServer({ memory: { env, exec: async () => { throw new Error('sem WSL no teste'); } } });
  try {
    const j = await get(real);
    assert.ok(j.commit.used > 0 && j.commit.limit >= j.commit.used && j.programs.length > 0);
    const s = j.servers.find((x) => x.ports.includes(port));
    assert.equal(s.folder.toLowerCase(), dir.toLowerCase());
    assert.deepEqual([s.canStop, s.openedByClaude], [true, true]);
    assert.ok(Date.now() - new Date(s.startedAt) < 120000);
    const start = (await readSnapshot()).processes.get(pid).start;
    assert.equal((await stopProcesses([{ pid, start: BigInt(start) + 1n }])).get(pid), 'changed');
    assert.ok(alive());
    assert.equal((await stop({ id: s.id, confirm: true }, real)).json.status, 'done');
    assert.equal(alive(), false);
  } finally {
    await real.close();
    if (alive()) process.kill(pid);
  }
});
