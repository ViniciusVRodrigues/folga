import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { startServer } from '../src/server.js';
import { request, waitFor } from './helpers.js';

// Catálogo de disco do Windows, navegadores e aplicativos, exercitado pela API como a UI usa:
// atualizar o catálogo, ver o que foi achado e limpar. Só pastas temporárias.

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'folga-dw-'));
const home = path.join(base, 'home');
const env = {
  USERPROFILE: home, LOCALAPPDATA: path.join(home, 'AppData', 'Local'), APPDATA: path.join(home, 'AppData', 'Roaming'),
  TEMP: path.join(home, 'AppData', 'Local', 'Temp'), WINDIR: path.join(base, 'Windows'), ProgramData: path.join(base, 'PD'),
  'ProgramFiles(x86)': path.join(base, 'PF86'), ProgramFiles: path.join(base, 'PF'), SystemDrive: 'C:',
};
const LA = env.LOCALAPPDATA;
const RA = env.APPDATA;
const put = (p, n = 5000) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.alloc(n, 1)); return p; };

// Arquivos que podem sumir (cache) e que nunca podem (dados da pessoa), por local.
const cache = [];
const keep = [];
const c = (...p) => cache.push(put(path.join(...p)));
const k = (...p) => keep.push(put(path.join(...p)));

function fixture() {
  // Chrome: dois perfis
  const chrome = path.join(LA, 'Google', 'Chrome', 'User Data');
  for (const prof of ['Default', 'Profile 2']) {
    for (const d of ['Cache/Cache_Data/f', 'Code Cache/js/f', 'GPUCache/f', 'DawnGraphiteCache/f', 'DawnWebGPUCache/f', 'Media Cache/f']) c(chrome, prof, d);
    for (const d of ['Network/Cookies', 'Login Data', 'History', 'Sessions/s', 'Session Storage/l', 'Local Storage/leveldb/l', 'IndexedDB/i/x',
      'Web Data', 'Bookmarks', 'Preferences', 'Extensions/e/manifest.json', 'File System/f', 'blob_storage/b', 'Snapshots/x/Cookies']) k(chrome, prof, d);
  }
  for (const d of ['ShaderCache/f', 'GrShaderCache/f', 'GraphiteDawnCache/f']) c(chrome, d);
  for (const d of ['Local State', 'Snapshots/s/Cookies', 'component_crx_cache/x', 'extensions_crx_cache/x']) k(chrome, d);
  // Edge, Brave e Vivaldi
  for (const [b, rel] of [['Microsoft', 'Edge'], ['BraveSoftware', 'Brave-Browser'], ['Vivaldi', null]]) {
    const ud = rel ? path.join(LA, b, rel, 'User Data') : path.join(LA, b, 'User Data');
    c(ud, 'Default', 'Cache/Cache_Data/f');
    c(ud, 'Default', 'Code Cache/js/f');
    k(ud, 'Default', 'Network/Cookies');
    k(ud, 'Default', 'Login Data');
  }
  // Opera: o cache fica em Local, o perfil (senhas, cookies) em Roaming
  for (const v of ['Opera Stable', 'Opera GX Stable']) {
    const dir = path.join(LA, 'Opera Software', v);
    c(dir, 'Cache/Cache_Data/f');
    c(dir, 'Code Cache/js/f');
    c(dir, 'GPUCache/f');
    k(dir, 'Local State');
    k(RA, 'Opera Software', v, 'Cookies');
    k(RA, 'Opera Software', v, 'Login Data');
  }
  // Firefox: o perfil de Local só tem cache, o resto é de Roaming
  const ff = path.join(LA, 'Mozilla', 'Firefox', 'Profiles', 'abc.default-release');
  for (const d of ['cache2/entries/e', 'startupCache/s', 'thumbnails/t', 'jumpListCache/j']) c(ff, d);
  k(ff, 'cookies.sqlite');
  k(RA, 'Mozilla', 'Firefox', 'Profiles', 'abc.default-release', 'places.sqlite');
  k(RA, 'Mozilla', 'Firefox', 'Profiles', 'abc.default-release', 'logins.json');
  // Apps com Chromium embutido (Electron): cache sai; dados do app ficam
  for (const [root, app] of [[RA, 'Cursor'], [RA, 'Antigravity'], [LA, 'GitHubDesktop']]) {
    for (const d of ['Cache/Cache_Data/f', 'Code Cache/js/f', 'GPUCache/f', 'DawnGraphiteCache/f']) c(root, app, d);
    for (const d of ['Partitions/p1/x', 'Local Storage/leveldb/l', 'IndexedDB/i/x', 'WebStorage/w', 'Network/Cookies', 'Session Storage/s', 'User/settings.json', 'sentry/scope']) k(root, app, d);
  }
  c(RA, 'Cursor', 'CachedData/abc/f');
  // pasta que só tem "Cache" não é Electron: fica de fora
  k(RA, 'Outro', 'Cache/f');
  // já coberto por itens fixos: não pode aparecer duas vezes
  for (const d of ['Cache/f', 'Code Cache/f', 'GPUCache/f']) c(RA, 'discord', d);
  k(RA, 'discord', 'Local Storage/leveldb/l');
  c(RA, 'Code', 'CachedData/f'); c(RA, 'Code', 'Cache/f'); k(RA, 'Code', 'Code Cache/f'); k(RA, 'Code', 'GPUCache/f');
  k(RA, 'Code', 'User', 'settings.json');
  // Steam: o navegador embutido guarda cookies de login ao lado do cache
  const steam = path.join(LA, 'Steam', 'htmlcache');
  for (const d of ['Cache/f', 'Code Cache/f', 'GPUCache/f']) c(steam, 'Default', d);
  k(steam, 'Default', 'Cookies'); k(steam, 'Default', 'Local Storage/leveldb/l');
  // Windows
  c(LA, 'Microsoft', 'Windows', 'INetCache', 'IE', 'f');
  k(LA, 'Microsoft', 'Windows', 'WebCache', 'WebCacheV01.dat');
  c(env.WINDIR, 'SoftwareDistribution', 'Download', 'abc', 'update.cab');
  k(env.WINDIR, 'SoftwareDistribution', 'DataStore', 'DataStore.edb');
  fs.mkdirSync(path.join(env.WINDIR, 'Temp'), { recursive: true });
}

// PowerShell falso: tamanho do cache da Otimização de Entrega e execução do script de admin
const state = { doBytes: 734003200, calls: [], declineUac: false };
const fakeExec = async (file, args) => {
  state.calls.push([file, args]);
  if (file === 'powershell.exe' && args.includes('-Command') && /CacheSizeBytes/.test(args.at(-1))) {
    return { stdout: `${state.doBytes}\r\n`, stderr: '' };
  }
  if (file === 'powershell.exe' && args.includes('-EncodedCommand') && /RunAs/.test(Buffer.from(args.at(-1), 'base64').toString('utf16le'))) {
    if (state.declineUac) { const e = new Error('cancelada pelo usuário'); e.code = 1223; throw e; }
    state.doBytes = 0; // o cmdlet esvaziou o cache
    return { stdout: '', stderr: '' };
  }
  const e = new Error('x'); e.code = 1; throw e;
};
const fakeTrash = async (list) => { for (const p of list) fs.rmSync(p, { recursive: true, force: true }); };

let srv;
const api = (p, o = {}) => request(srv.port, { ...o, path: p, headers: { 'X-Token': srv.token, 'Content-Type': 'application/json' } });
const refresh = async () => {
  await api('/api/cleanup/refresh', { method: 'POST', body: {} });
  await waitFor(async () => !(await api('/api/cleanup/status')).json.running);
  const r = await api('/api/cleanup');
  return r.json.categories.flatMap((cat) => cat.items.map((i) => ({ ...i, category: cat.id })));
};
const clean = async (ids, extra = {}) => {
  const r = await api('/api/clean', { method: 'POST', body: { items: ids.map((id) => ({ id, ...extra })) } });
  assert.equal(r.status, 202, r.text);
  return waitFor(async () => { const j = (await api('/api/clean/' + r.json.jobId)).json; return j.status === 'done' ? j : null; }, 30000);
};

before(async () => {
  fixture();
  srv = await startServer({
    port: 0, catalog: { env, devRoots: [], modelDirs: [], exec: fakeExec },
    clean: { exec: fakeExec, trash: fakeTrash, binInfo: async () => ({ nuke: false, maxBytes: null }) },
  });
});
after(async () => { await srv.close(); fs.rmSync(base, { recursive: true, force: true }); });

test('limpar todos os caches seguros de navegadores e apps apaga o cache e nunca os dados da pessoa', async () => {
  const items = await refresh();
  const mine = items.filter((i) => (i.category === 'browsers' || i.category === 'apps' || i.id === 'system.inetcache') && i.action === 'clean');
  const safe = mine.filter((i) => i.risk === 'low');
  const groups = new Set(mine.map((i) => i.name));
  for (const n of ['Chrome', 'Edge', 'Brave', 'Vivaldi', 'Opera', 'Opera GX', 'Firefox', 'Cursor', 'Antigravity', 'GitHubDesktop', 'Steam']) {
    assert.ok([...groups].some((g) => g.includes(n)), `faltou ${n}`);
  }
  assert.ok(![...groups].some((g) => /Outro/.test(g)), 'pasta só com Cache não é Electron');
  // todo item vem explicado e "dados de sites offline" (medium) nunca é pré-selecionado
  for (const i of mine) { assert.ok(i.whatItIs && i.afterCleaning, i.id); if (i.risk !== 'low') assert.equal(i.preselect, false, i.id); }
  // Discord e VS Code já têm itens fixos: não ganham um segundo item de Electron nem repetem caminho
  assert.ok(!items.some((i) => /^Cache de (discord|Code)$/.test(i.name)));
  const all = items.flatMap((i) => (i.paths || []).map((p) => p.toLowerCase()));
  assert.equal(new Set(all).size, all.length, 'caminho repetido em dois itens');

  const job = await clean(safe.map((i) => i.id));
  assert.ok(job.items.every((i) => i.status === 'done'), JSON.stringify(job.items));
  for (const f of cache) {
    if (f.includes(`${path.sep}Download${path.sep}`)) continue; // é de admin, não entra aqui
    assert.ok(!fs.existsSync(f), `devia ter saído: ${f}`);
  }
  for (const f of keep) assert.ok(fs.existsSync(f), `não podia sair: ${f}`);
});

test('cache de service workers é um item médio à parte; WebStorage, banco dos workers e cookies ficam', async () => {
  const prof = path.join(LA, 'Google', 'Chrome', 'User Data', 'Default');
  const gone = [put(path.join(prof, 'Service Worker', 'CacheStorage', 's')), put(path.join(prof, 'Service Worker', 'ScriptCache', 's'))];
  const stay = [put(path.join(prof, 'Service Worker', 'Database', 'd')), put(path.join(prof, 'WebStorage', 'w')), put(path.join(prof, 'Network', 'Cookies'))];
  const items = await refresh();
  const site = items.find((i) => i.id.startsWith('browsers.chrome.sitedata:'));
  assert.equal(site.risk, 'medium');
  assert.equal(site.preselect, false);
  await clean([site.id]);
  for (const f of gone) assert.ok(!fs.existsSync(f), f);
  for (const f of stay) assert.ok(fs.existsSync(f), f);
});

test('Otimização de Entrega: item de admin medido pelo próprio Windows, limpo pelo cmdlet oficial', async () => {
  state.doBytes = 734003200; state.calls = [];
  const items = await refresh();
  const it = items.find((i) => i.id === 'system.delivery-optimization');
  assert.equal(it.size, 734003200);
  assert.equal(it.risk, 'low');
  assert.equal(it.needsAdmin, true);
  assert.equal(it.preselect, false);
  assert.ok(it.whatItIs && it.afterCleaning);
  const shown = (await api('/api/admin-script?items=system.delivery-optimization')).json;
  assert.match(shown.script, /Delete-DeliveryOptimizationCache -Force/);
  assert.doesNotMatch(shown.script, /Remove-Item/);
  state.calls = [];
  const job = await clean(['system.delivery-optimization']);
  assert.equal(job.items[0].status, 'done');
  assert.equal(job.items[0].freed, 734003200);
  const ps = state.calls.filter(([f, a]) => f === 'powershell.exe' && a.includes('-EncodedCommand'));
  assert.equal(ps.length, 1);
  const outer = Buffer.from(ps[0][1].at(-1), 'base64').toString('utf16le');
  const inner = /'-EncodedCommand','([A-Za-z0-9+/=]+)'/.exec(outer)[1];
  const executed = Buffer.from(inner, 'base64').toString('utf16le');
  assert.equal(crypto.createHash('sha256').update(executed, 'utf8').digest('hex'), shown.sha256);
});

test('Otimização de Entrega some da lista quando o cache está vazio', async () => {
  state.doBytes = 0;
  assert.ok(!(await refresh()).some((i) => i.id === 'system.delivery-optimization'));
});

test('Windows Update: para os serviços, limpa Download e religa os serviços mesmo se a limpeza falhar', async () => {
  const items = await refresh();
  const wu = items.find((i) => i.id === 'system.windows-update');
  assert.equal(wu.needsAdmin, true);
  const { script, sha256 } = (await api('/api/admin-script?items=system.windows-update')).json;
  const stop = script.indexOf('Stop-Service');
  const del = script.indexOf('Remove-Item');
  const start = script.indexOf('Start-Service');
  assert.ok(stop > 0 && del > stop && start > del, 'ordem: parar, apagar, religar');
  assert.match(script, /wuauserv/);
  assert.match(script, /bits/);
  assert.match(script, /finally\s*\{[^}]*Start-Service/);
  assert.equal(crypto.createHash('sha256').update(script, 'utf8').digest('hex'), sha256);
  // só a pasta Download: DataStore e catroot2 não entram
  assert.ok(!/DataStore|catroot2/i.test(script));
});

test('admin-script não aceita tarefa inventada nem caminho fora da lista', async () => {
  srv.state.cleanup.items.set('x.task', { paths: [], roots: [], method: 'admin-task', action: 'admin', needsAdmin: true, adminTask: 'rm-rf', regenerable: true, size: 1 });
  assert.equal((await api('/api/admin-script?items=x.task')).status, 400);
});
