// `folga auto` pela borda: configuração local, simulação, meta de espaço, registro e avisos.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { runAuto } from '../src/auto/run.js';

const GB = 1024 ** 3;
const DAY = 86400000;
let tmp;

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function write(p, text = 'x') {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
}
const old = (p, days) => { const t = new Date(Date.now() - days * DAY); fs.utimesSync(p, t, t); };

/** Ambiente isolado: Temp, AppData e uma raiz com um repositório e um worktree mergeado. */
function setup(name, cfg = {}) {
  const base = path.join(tmp, name);
  const env = {
    ...process.env, USERPROFILE: path.join(base, 'home'), APPDATA: path.join(base, 'roaming'),
    LOCALAPPDATA: path.join(base, 'local'), TEMP: path.join(base, 'temp'), TMP: path.join(base, 'temp'),
  };
  for (const d of [env.USERPROFILE, env.APPDATA, env.LOCALAPPDATA, env.TEMP]) fs.mkdirSync(d, { recursive: true });
  const raiz = path.join(base, 'code');
  const origin = path.join(raiz, 'origin.git');
  const main = path.join(raiz, 'app');
  fs.mkdirSync(raiz, { recursive: true });
  git(raiz, 'init', '-q', '--bare', '-b', 'main', origin);
  git(raiz, 'clone', '-q', origin, main);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['commit.gpgsign', 'false']]) git(main, 'config', k, v);
  write(path.join(main, 'README.md'), 'ok\n');
  write(path.join(main, '.gitignore'), 'node_modules/\n');
  git(main, 'add', '.');
  git(main, 'commit', '-q', '-m', 'base');
  git(main, 'push', '-q', '-u', 'origin', 'main');
  git(main, 'remote', 'set-head', 'origin', 'main');
  const wt = path.join(raiz, 'wt-velho');
  git(main, 'worktree', 'add', '-q', wt, '-b', 'feat/velho');
  write(path.join(wt, 'node_modules', 'p', 'i.js'), 'x'.repeat(10000));
  const configPath = path.join(base, 'auto.json');
  fs.writeFileSync(configPath, JSON.stringify({ raizes: [raiz], ...cfg }));
  return { base, env, raiz, main, wt, configPath, dados: path.join(env.LOCALAPPDATA, 'folga', 'auto') };
}

function deps(freeGB, calls) {
  return {
    freeBytes: async () => freeGB * GB,
    notify: async (t, c) => { calls.push(c); return true; },
    docker: async () => false,
    command: async () => ({ ok: true }),
    vhdxBytes: 0,
    worktrees: { claudeProjects: path.join(tmp, '_sem-transcricoes'), fetch: false, prLookup: async () => false },
  };
}

before(() => { tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'folga-autorun-'))); });
after(() => { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); });

test('sem configuração, não faz nada', async () => {
  const res = await runAuto({ configPath: path.join(tmp, 'nao-existe.json') });
  assert.equal(res.desligado, true);
});

test('configuração inválida é recusada com o motivo', async () => {
  const p = path.join(tmp, 'ruim.json');
  fs.writeFileSync(p, JSON.stringify({ raizes: ['relativa'] }));
  await assert.rejects(runAuto({ configPath: p }), /raiz inválida/);
});

test('sem "remover": simula, registra e não apaga nem avisa', async () => {
  const s = setup('simula');
  write(path.join(s.env.TEMP, 'velho.tmp'));
  old(path.join(s.env.TEMP, 'velho.tmp'), 10);
  const calls = [];
  const res = await runAuto({ configPath: s.configPath, env: s.env, now: Date.now() + 10 * DAY, deps: deps(10, calls) });
  assert.equal(res.remover, false);
  assert.equal(res.worktrees.find((w) => w.path === s.wt).decision, 'removeria');
  assert.ok(fs.existsSync(s.wt) && fs.existsSync(path.join(s.env.TEMP, 'velho.tmp')));
  assert.deepEqual(calls, []);
  const log = fs.readFileSync(path.join(s.dados, 'acoes.jsonl'), 'utf8');
  assert.match(log, /"resultado":"removeria"/);
  assert.ok(fs.readFileSync(res.relatorio, 'utf8').includes('simulação'));
});

test('com "remover" e disco crítico: remove o seguro, tira só os rascunhos parados do Claude no Temp e avisa uma vez em 24 h', async () => {
  const s = setup('remove', { remover: true });
  write(path.join(s.env.TEMP, 'velho.tmp'));
  old(path.join(s.env.TEMP, 'velho.tmp'), 10);
  write(path.join(s.env.TEMP, 'novo.tmp'));
  write(path.join(s.env.TEMP, 'claude', 'sessao', 'a.txt'));
  old(path.join(s.env.TEMP, 'claude'), 10);
  const calls = [];
  const now = Date.now() + 10 * DAY;
  const recent = new Date(now - 3600000);
  fs.utimesSync(path.join(s.env.TEMP, 'novo.tmp'), recent, recent);
  fs.utimesSync(path.join(s.env.TEMP, 'claude', 'sessao', 'a.txt'), recent, recent);
  write(path.join(s.env.TEMP, 'claude', 's', 'velha', 'b.txt'));
  const res = await runAuto({ configPath: s.configPath, env: s.env, now, deps: deps(10, calls) });
  assert.equal(res.modo, 'critico');
  assert.equal(fs.existsSync(s.wt), false);
  assert.equal(fs.existsSync(path.join(s.env.TEMP, 'velho.tmp')), false);
  assert.ok(fs.existsSync(path.join(s.env.TEMP, 'novo.tmp')));
  assert.ok(fs.existsSync(path.join(s.env.TEMP, 'claude', 'sessao', 'a.txt')), 'rascunho de sessão ativa fica');
  assert.equal(fs.existsSync(path.join(s.env.TEMP, 'claude', 's', 'velha')), false, 'rascunho parado sai');
  assert.equal(calls.length, 1);
  assert.match(calls[0], /GB livres/);
  const again = await runAuto({ configPath: s.configPath, env: s.env, now: now + 3600000, deps: deps(10, calls) });
  assert.equal(again.avisos.length, 1);
  assert.equal(calls.length, 1, 'o mesmo aviso não se repete em 24 h');
  assert.match(fs.readFileSync(s.configPath.replace('auto.json', path.join('local', 'folga', 'auto', 'historico.csv')), 'utf8'), /,critico/);
});

test('artefatos: mantém os mais novos e avisa sobre os antigos', async () => {
  const s = setup('artefatos');
  const pasta = path.join(s.base, 'instaladores');
  for (let i = 0; i < 5; i++) {
    write(path.join(pasta, `app-${i}.msi`), 'x'.repeat(1000));
    old(path.join(pasta, `app-${i}.msi`), 30 - i);
  }
  fs.writeFileSync(s.configPath, JSON.stringify({ raizes: [s.raiz], remover: true, artefatos: [{ pasta, extensao: 'msi', manter: 3, dias: 14 }] }));
  const calls = [];
  const res = await runAuto({ configPath: s.configPath, env: s.env, deps: deps(500, calls) });
  assert.equal(res.artefatos[0].arquivos, 2);
  assert.equal(fs.readdirSync(pasta).length, 5, '"avisar" não apaga');
  assert.match(calls[0], /2 arquivo\(s\) antigo\(s\)/);
});
