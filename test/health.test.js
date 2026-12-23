// Painel de saúde pela borda: GET /api/health lendo registros de exemplo numa pasta temporária.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../src/server.js';
import { request } from './helpers.js';

const GB = 1024 ** 3;
let tmp, srv, dados, conf;
const saved = { APPDATA: process.env.APPDATA, LOCALAPPDATA: process.env.LOCALAPPDATA };

/** 'AAAA-MM-DD HH:MM' de `h` horas atrás, como o `folga auto` grava. */
const at = (h) => {
  const d = new Date(Date.now() - h * 3600000);
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`;
};
const get = async (q = '') => request(srv.port, { path: '/api/health' + q, headers: { 'X-Token': srv.token } });
const config = (c = {}) => fs.writeFileSync(conf, JSON.stringify({ metaLivreGB: 80, criticoGB: 30, medir: ['C:\\code'], ...c }));
const put = (name, lines) => fs.writeFileSync(path.join(dados, name), lines.join('\n') + '\n');
const HIST = '\uFEFFdata,livre_gb,vhdx_docker_gb,temp_gb,modo';
const SIZES = 'data,caminho,bytes';

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'folga-health-'));
  process.env.APPDATA = path.join(tmp, 'roaming');
  process.env.LOCALAPPDATA = path.join(tmp, 'local');
  dados = path.join(tmp, 'local', 'folga', 'auto');
  conf = path.join(tmp, 'roaming', 'folga', 'auto.json');
  fs.mkdirSync(path.dirname(conf), { recursive: true });
  srv = await startServer({ port: 0 });
});
beforeEach(() => {
  fs.rmSync(conf, { force: true });
  fs.rmSync(dados, { recursive: true, force: true });
  fs.mkdirSync(dados, { recursive: true });
});
after(async () => {
  await srv.close();
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
});

test('estados: desligada, configuração com erro e sem histórico respondem 200, e sem token é 403', async () => {
  assert.equal((await get()).json.state, 'off');
  fs.writeFileSync(conf, '{ quebrado');
  const inv = await get();
  assert.equal(inv.status, 200);
  assert.equal(inv.json.state, 'invalid');
  assert.ok(inv.json.message);
  config();
  assert.equal((await get()).json.state, 'empty');
  assert.equal((await request(srv.port, { path: '/api/health' })).status, 403);
});

test('histórico: linha antiga sem memória vale, linha ruim é pulada e contada, e o período filtra', async () => {
  config();
  const [a, b, c, d] = [at(24 * 60), at(48), at(24), at(1)];
  put('historico.csv', [HIST, `${a},100,20,,normal`, `${b},50.5,30,3.2,apertado`, 'lixo\u0000,,,', '2026-99-99 10:00,1,2,,normal', `${c},abc,30,,normal`, `${d},40,31,,apertado,8.5,32`]);
  const mes = (await get('?days=30')).json;
  assert.equal(mes.state, 'ok');
  assert.deepEqual(mes.points.map((p) => [p.at, p.freeGB, p.memFreeGB, p.memTotalGB]), [[b, 50.5, null, null], [d, 40, 8.5, 32]]);
  assert.equal(mes.total, 3);
  assert.equal(mes.skipped, 3);
  assert.deepEqual([mes.config.metaLivreGB, mes.config.criticoGB], [80, 30]);
  assert.equal((await get('?days=0')).json.points.length, 3);
  assert.equal((await get('?days=abc')).status, 400);
});

test('crescimento: compara duas datas, com pasta nova, caminho com vírgula e raiz incluída depois', async () => {
  config({ medir: ['C:\\code', 'D:\\depois'] });
  const [a, b, c] = [at(72), at(48), at(2)];
  put('historico.csv', [HIST, `${c},40,0,,normal`]);
  put('tamanhos.csv', [SIZES,
    `${a},C:\\code\\app,${GB}`, `${a},C:\\code\\com, virgula,${GB}`, `${a},C:\\code\\menor,${3 * GB}`,
    `${b},C:\\code\\app,${2 * GB}`, 'linha ruim',
    `${c},C:\\code\\APP,${5 * GB}`, `${c},C:\\code\\com, virgula,${2 * GB}`, `${c},C:\\code\\menor,${GB}`, `${c},C:\\code\\nova,${2 * GB}`, `${c},D:\\depois\\x,${90 * GB}`]);
  const g = (await get()).json.growth;
  assert.deepEqual(g.dates, [a, b, c]);
  assert.deepEqual([g.from, g.to], [a, c]);
  assert.deepEqual(g.items.map((i) => [i.path, i.before, i.delta]), [
    ['C:\\code\\APP', GB, 4 * GB], ['C:\\code\\nova', null, 2 * GB], ['C:\\code\\com, virgula', GB, GB]]);
  const q = (f, t) => get('?' + new URLSearchParams({ from: f, to: t }));
  assert.equal((await q(b, c)).json.growth.items[0].delta, 3 * GB);
  assert.equal((await q('C:\\Windows', c)).status, 400);
  assert.equal((await q(c, a)).status, 400);
});

test('ações: removido, Lixeira, Docker e simulado não se misturam; simulação repetida conta uma vez', async () => {
  config({ remover: true });
  const [velha, s1, s2, r] = [at(24 * 50), at(30), at(20), at(5)];
  put('historico.csv', [HIST, `${r},40,0,,normal`]);
  const j = (o) => JSON.stringify(o);
  put('acoes.jsonl', [
    j({ quando: velha, simulado: false, tipo: 'temp', caminho: 'z', bytes: 50 * GB, resultado: 'removido' }),
    ...[s1, s2].flatMap((q) => [
      j({ quando: q, simulado: true, tipo: 'worktree', caminho: 'w', bytes: 7 * GB, resultado: 'removeria' }),
      j({ quando: q, simulado: true, tipo: 'docker', caminho: 'docker image prune -f', resultado: 'simulado' }),
      j({ quando: q, simulado: true, tipo: 'temp', caminho: 'p', resultado: 'pulado:in-use' })]),
    '{"quando": cortado',
    j({ quando: r, simulado: false, tipo: 'worktree', caminho: 'a', bytes: 2 * GB, resultado: 'removido' }),
    j({ quando: r, simulado: false, tipo: 'temp', caminho: 'b', bytes: GB, resultado: 'removido' }),
    j({ quando: r, simulado: false, tipo: 'temp', caminho: 'c', bytes: 9 * GB, resultado: 'parcial:in-use' }),
    j({ quando: r, simulado: false, tipo: 'worktree', caminho: 'd', bytes: 9 * GB, resultado: 'falhou' }),
    j({ quando: r, simulado: false, tipo: 'artefato', caminho: 'e', bytes: 3 * GB, resultado: 'lixeira' }),
    j({ quando: r, simulado: false, tipo: 'docker', caminho: 'docker image prune -f', resultado: 'ok', saida: 'Total reclaimed space: 1.5GB' }),
    j({ quando: r, simulado: false, tipo: 'docker', caminho: 'docker builder prune -f', resultado: 'ok', saida: 'Total:\t500MB' }),
    j({ quando: r, simulado: false, tipo: 'npm-cache', caminho: 'npm', resultado: 'ok' })]);
  const res = (await get()).json;
  const { removed, trash, docker, unsized, simulated, byType } = res.actions;
  assert.deepEqual(removed, { bytes: 3 * GB, count: 2 });
  assert.deepEqual(trash, { bytes: 3 * GB, count: 1 });
  assert.deepEqual(docker, { bytes: 2e9, count: 2 });
  assert.equal(unsized, 2, 'a parcial e o cache do npm');
  assert.equal(simulated.at, s2);
  assert.equal(simulated.bytes, 7 * GB);
  assert.deepEqual([simulated.count, simulated.unsized], [2, 1]);
  assert.equal(byType.find((x) => x.type === 'worktree').bytes, 2 * GB);
  assert.equal(res.skipped, 1);
});

test('só lê: os registros ficam iguais e nada novo aparece na pasta', async () => {
  config();
  put('historico.csv', [HIST, `${at(1)},40,0,,normal`]);
  const snap = () => fs.readdirSync(dados).map((n) => [n, fs.readFileSync(path.join(dados, n), 'utf8')]);
  const antes = snap();
  await get('?days=7');
  assert.deepEqual(snap(), antes);
});
