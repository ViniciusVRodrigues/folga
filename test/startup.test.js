import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../src/server.js';
import { run } from '../src/clean/exec.js';
import { runScript } from '../src/startup/ps.js';
import { request } from './helpers.js';

// Registro e pastas de verdade, mas numa chave só do teste, apagada no fim.
// Tarefas, serviços e processos vêm de dados fixos: nada deste PC entra no resultado.
const ROOT = `Software\\folga-teste-${process.pid}-${Date.now()}`;
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'folga-ini-'));
const dirs = { user: path.join(base, 'inicializar'), machine: path.join(base, 'inicializar-todos'), app: path.join(base, 'pacote') };
const places = {
  user: `HKCU:\\${ROOT}\\user`, machine: `HKCU:\\${ROOT}\\machine`, machine32: `HKCU:\\${ROOT}\\machine32`,
  appModel: `HKCU:\\${ROOT}\\appmodel`, userFolder: dirs.user, machineFolder: dirs.machine,
};
const FAKE = {
  tasks: [{ kind: 'task', scope: 'machine', path: '\\Exemplo\\Abrir', name: 'Abrir', command: '"wscript.exe" "C:\\x\\a.vbs"', enabled: true, elevated: false, exe: 'C:\\Windows\\System32\\wscript.exe', company: 'Microsoft Corporation' }],
  services: [{ kind: 'service', scope: 'machine', name: 'ExemploSvc', title: 'Exemplo Serviço', command: 'C:\\Exemplo\\svc.exe', running: true, pid: 77, exe: 'C:\\Exemplo\\svc.exe', company: 'Exemplo Ltda' }],
  processes: [
    { pid: 1, name: 'player.exe', path: 'C:\\Apps\\Player\\player.exe', memory: 100 },
    { pid: 2, name: 'ajudante.exe', path: 'C:\\Apps\\Player\\bin\\ajudante.exe', memory: 50 },
    { pid: 3, name: 'outro.exe', path: 'C:\\Apps\\Outro\\outro.exe', memory: 7 },
    { pid: 77, name: 'svc.exe', path: null, memory: 9 },
  ],
  antivirus: [{ name: 'Escudo', exe: 'C:\\Apps\\Escudo\\escudo.exe' }],
};
let broken = null;
let beforeSet = null;
const script = async (name, params) => {
  if (name === broken) throw new Error('fonte quebrada');
  if (name === 'set' && beforeSet) await beforeSet();
  return FAKE[name] || runScript(name, params);
};
const ps = (code) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; ${code}`]).then((r) => r.stdout.trim());
/** Lê pelo reg.exe: não passa pelo código testado e abre rápido. Devolve null se o valor não existe. */
const reg = (key, name) => run('reg.exe', ['query', `HKCU\\${ROOT}\\${key}`, '/v', name]).then((r) => /REG_\w+\s+(.*?)\s*$/m.exec(r.stdout)[1], () => null);
const approved = (name, sub = 'Run') => reg(`user\\Explorer\\StartupApproved\\${sub}`, name);

let srv;
const api = (p, o = {}) => request(srv.port, { ...o, path: p, headers: { 'X-Token': srv.token, 'Content-Type': 'application/json' } });
const list = async () => (await api('/api/startup')).json;
const HARD = 'Difícil\\a [b]* "c"';
let items; // a lista inicial: os IDs não mudam com o estado
const find = (name) => { const i = items.find((x) => x.name === name); assert.ok(i, `${name} na lista`); return i; };
const set = (id, enabled) => api('/api/startup/set', { method: 'POST', body: { id, enabled } });
const opts = { skip: process.platform !== 'win32' };

before(async () => {
  if (opts.skip) return;
  Object.values(dirs).forEach((d) => fs.mkdirSync(d));
  fs.writeFileSync(path.join(dirs.user, 'Notas.bat'), '');
  fs.writeFileSync(path.join(dirs.user, 'desktop.ini'), '');
  fs.writeFileSync(path.join(dirs.app, 'AppxManifest.xml'), `<Package xmlns="urn:a" xmlns:d="urn:b"><Properties><PublisherDisplayName>Loja Exemplo</PublisherDisplayName></Properties>
    <Applications><d:StartupTask TaskId="Abre" DisplayName="App da Loja"/><d:StartupTask TaskId="Politica" DisplayName="App da Empresa"/></Applications></Package>`);
  await ps(`
    $r = '${ROOT}'; $cu = [Microsoft.Win32.Registry]::CurrentUser
    $k = $cu.CreateSubKey("$r\\user\\Run")
    $k.SetValue('Player', '"C:\\Apps\\Player\\player.exe" -oculto')
    $k.SetValue('Outro', 'C:\\Apps\\Outro\\outro.exe')
    $k.SetValue('Escudo', 'C:\\Apps\\Escudo\\bandeja.exe')
    $k.SetValue('EscudoOff', 'C:\\Apps\\Escudo\\b2.exe')
    $k.SetValue('Difícil\\a [b]* "c"', ('C:\\Apps\\D\\d.exe ' + ('é' * 4000)))
    $k.SetValue('Trocado', 'C:\\Apps\\T\\antes.exe')
    $a = $cu.CreateSubKey("$r\\user\\Explorer\\StartupApproved\\Run")
    $a.SetValue('Outro', [byte[]](7,0,0,0,1,2,3,4,5,6,7,8)); $a.SetValue('EscudoOff', [byte[]](3,0,0,0,0,0,0,0,0,0,0,0))
    $cu.CreateSubKey("$r\\machine\\Run").SetValue('DaMaquina', 'C:\\Apps\\M\\m.exe')
    $cu.CreateSubKey("$r\\machine32\\Run").SetValue('DaMaquina32', 'C:\\Apps\\M\\m32.exe')
    $cu.CreateSubKey("$r\\machine\\Explorer\\StartupApproved\\Run32").SetValue('DaMaquina32', [byte[]](3,0,0,0,0,0,0,0,0,0,0,0))
    $cu.CreateSubKey("$r\\appmodel\\Repository\\Packages\\Exemplo.App_1.0.0.0_x64__abc").SetValue('PackageRootFolder', '${dirs.app}')
    $cu.CreateSubKey("$r\\appmodel\\SystemAppData\\Exemplo.App_abc\\Abre").SetValue('State', 2)
    $cu.CreateSubKey("$r\\appmodel\\SystemAppData\\Exemplo.App_abc\\Politica").SetValue('State', 4)`);
  srv = await startServer({ port: 0, startup: { places, script } });
  items = (await list()).items;
});
after(async () => {
  if (opts.skip) return;
  await srv?.close();
  await ps(`[Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree('${ROOT}', $false)`);
  fs.rmSync(base, { recursive: true, force: true });
});

test('lista junta todas as fontes, com estado, peso e quem pode mexer', opts, async () => {
  const by = Object.fromEntries(items.map((i) => [i.name, i]));
  assert.deepEqual(Object.keys(by).sort(), ['Abrir', 'App da Empresa', 'App da Loja', 'DaMaquina', 'DaMaquina32', 'Escudo', 'EscudoOff', 'Exemplo Serviço', 'Notas', 'Outro', 'Player', 'Trocado', HARD].sort());
  const pick = (n) => [by[n].kind, by[n].enabled, by[n].canToggle];
  assert.deepEqual(pick('Player'), ['run', true, true]);
  assert.deepEqual(pick('Outro'), ['run', false, true]);
  assert.deepEqual(pick('Notas'), ['folder', true, true]);
  assert.deepEqual(pick('App da Loja'), ['store', true, true]);
  assert.deepEqual(pick('App da Empresa'), ['store', true, false], 'política da empresa não se muda');
  assert.deepEqual(pick('DaMaquina'), ['run', true, false]);
  assert.deepEqual(pick('DaMaquina32'), ['run', false, false]);
  assert.equal(by.Player.memory, 150, 'soma os processos da pasta do programa');
  assert.equal(by.Trocado.running, false);
  assert.equal(by['Exemplo Serviço'].memory, 9);
  assert.equal(by['App da Loja'].publisher, 'Loja Exemplo');
  assert.equal(by.Abrir.publisher, null, 'script não herda o editor do Windows');
  assert.equal(by.Abrir.memory, null);
  for (const n of ['DaMaquina', 'Abrir', 'Exemplo Serviço']) assert.ok(by[n].guide.steps.length, `${n} vem com os passos`);
  for (const i of items) assert.ok(i.what && i.effect, i.name);
});

test('desliga e religa no formato do Gerenciador de Tarefas, sem tocar na origem', opts, async () => {
  const { id } = find('Player');
  assert.equal((await set(id, false)).status, 200);
  const off = await approved('Player');
  assert.match(off, /^03000000[0-9A-F]{16}$/);
  const when = Buffer.from(off, 'hex').readBigUInt64LE(4) / 10000n - 11644473600000n;
  assert.ok(Math.abs(Number(when) - Date.now()) < 120000, 'data em que foi desligado');
  assert.equal((await list()).items.find((i) => i.id === id).enabled, false, 'mesmo ID, agora desligado');
  assert.equal((await set(id, true)).status, 200);
  assert.equal(await approved('Player'), '020000000000000000000000');

  await set((find('Outro')).id, true);
  assert.equal((await set(find(HARD).id, false)).status, 200, 'nome com barra, curinga e aspas; comando longo');
  assert.match(await approved('Outro'), /^06/, 'mantém a variante 06/07 do Windows');
  await set((find('Notas')).id, false);
  assert.match(await approved('Notas.bat', 'StartupFolder'), /^03/);
  assert.ok(fs.existsSync(path.join(dirs.user, 'Notas.bat')));
  assert.equal(await reg('user\\Run', 'Player'), '"C:\\Apps\\Player\\player.exe" -oculto');
});

test('aplicativo da Store desliga e religa pelo estado do pacote', opts, async () => {
  const value = async (name) => Number(await reg('appmodel\\SystemAppData\\Exemplo.App_abc\\Abre', name));
  const { id } = find('App da Loja');
  assert.equal((await set(id, false)).status, 200);
  assert.equal(await value('State'), 1);
  assert.ok(Math.abs(await value('LastDisabledTime') - Date.now() / 1000) < 120);
  assert.equal((await set(id, true)).status, 200);
  assert.equal(await value('State'), 2);
});

test('proteção do PC não desliga, mas religa', opts, async () => {
  const on = find('Escudo');
  assert.equal(on.advice, 'security');
  assert.equal(on.guide, null, 'nem ensina a desligar');
  assert.equal((await set(on.id, false)).status, 400);
  assert.equal(await approved('Escudo'), null);
  assert.equal((await set((find('EscudoOff')).id, true)).status, 200);
});

test('recusa o que não é do usuário, o que mudou e o pedido malfeito', opts, async () => {
  for (const n of ['DaMaquina', 'App da Empresa', 'Abrir', 'Exemplo Serviço']) assert.equal((await set((find(n)).id, false)).status, 400, n);
  assert.equal((await set('run:0000000000000000', false)).status, 409);
  assert.equal((await set('constructor:x', false)).status, 400);
  assert.equal((await api('/api/startup/set', { method: 'POST', body: { id: 'run:1', enabled: 'não' } })).status, 400);
  assert.equal((await api('/api/startup/set', { method: 'POST', body: { name: 'Player', command: 'x' } })).status, 400);

  // o comando muda entre a leitura e a gravação
  const { id } = find('Trocado');
  beforeSet = () => run('reg.exe', ['add', `HKCU\\${ROOT}\\user\\Run`, '/v', 'Trocado', '/d', 'C:\\Apps\\T\\depois.exe', '/f']);
  const r = await set(id, false);
  beforeSet = null;
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'STALE_ITEM');
  assert.equal(await approved('Trocado'), null);
});

test('fonte que falha não derruba as outras', opts, async () => {
  broken = 'services';
  const r = await list();
  broken = null;
  assert.deepEqual(r.failed, ['services']);
  assert.ok(r.items.some((i) => i.name === 'Player'));
});
