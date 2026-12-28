// `folga auto` pela borda: configuração local, simulação, meta de espaço, registro e avisos.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { runAuto } from '../src/auto/run.js';
import { busyReason } from '../src/auto/busy.js';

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
    busy: async () => null,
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
  const antigo = '\uFEFFdata,livre_gb,vhdx_docker_gb,temp_gb,modo\n2026-01-01 10:00,50,0,,normal\n';
  write(path.join(s.dados, 'historico.csv'), antigo);
  const calls = [];
  const res = await runAuto({ configPath: s.configPath, env: s.env, now: Date.now() + 10 * DAY, deps: { ...deps(10, calls), memory: () => ({ free: 8 * GB, total: 32 * GB }) } });
  assert.equal(res.remover, false);
  assert.equal(res.worktrees.find((w) => w.path === s.wt).decision, 'removeria');
  assert.ok(fs.existsSync(s.wt) && fs.existsSync(path.join(s.env.TEMP, 'velho.tmp')));
  assert.deepEqual(calls, []);
  const log = fs.readFileSync(path.join(s.dados, 'acoes.jsonl'), 'utf8');
  assert.match(log, /"resultado":"removeria"/);
  const hist = fs.readFileSync(path.join(s.dados, 'historico.csv'), 'utf8');
  assert.ok(hist.startsWith(antigo), 'histórico antigo não é reescrito');
  assert.match(hist.slice(antigo.length), /^[^,]+,10,0,,critico,8,32\n$/, 'a memória entra no fim da linha');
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
  // mais arquivos do que qualquer limite de leitura razoável: pasta grande também sai
  for (let i = 0; i < 3200; i++) write(path.join(s.env.TEMP, 'claude', 's', 'velha', 'quadros', `${i}.jpg`), '');
  write(path.join(s.env.TEMP, 'claude', 's', 'funda', 'a', 'b', 'c', 'd', 'e', 'novo.txt'));
  fs.utimesSync(path.join(s.env.TEMP, 'claude', 's', 'funda', 'a', 'b', 'c', 'd', 'e', 'novo.txt'), recent, recent);
  const res = await runAuto({ configPath: s.configPath, env: s.env, now, deps: deps(10, calls) });
  assert.equal(res.modo, 'critico');
  assert.equal(fs.existsSync(s.wt), false);
  assert.equal(fs.existsSync(path.join(s.env.TEMP, 'velho.tmp')), false);
  assert.ok(fs.existsSync(path.join(s.env.TEMP, 'novo.tmp')));
  assert.ok(fs.existsSync(path.join(s.env.TEMP, 'claude', 'sessao', 'a.txt')), 'rascunho de sessão ativa fica');
  assert.equal(fs.existsSync(path.join(s.env.TEMP, 'claude', 's', 'velha')), false, 'rascunho parado sai');
  assert.ok(fs.existsSync(path.join(s.env.TEMP, 'claude', 's', 'funda')), 'arquivo recente, por mais fundo que esteja, segura a pasta');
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

test('artefatos com "lixeira": somando as pastas, fica só o mais novo assentado; build em andamento não conta', async () => {
  const s = setup('lixeira');
  const a = path.join(s.base, 'instaladores');
  const b = path.join(s.base, 'build-artifacts');
  const mk = (dir, name, ageMs) => { const p = path.join(dir, name); write(p, 'x'.repeat(100)); const t = new Date(Date.now() - ageMs); fs.utimesSync(p, t, t); return p; };
  const v1 = mk(a, 'app-1.msi', 30 * DAY);
  const v2 = mk(b, 'app-2.msi', 20 * DAY);
  const v3 = mk(b, 'app-3.msi', 2 * DAY);
  const andamento = mk(a, 'app-4.msi', 60000);
  fs.writeFileSync(s.configPath, JSON.stringify({ raizes: [s.raiz], remover: true, artefatos: [{ pastas: [a, b], extensao: 'msi', manter: 1, dias: 0, acao: 'lixeira' }] }));
  const lixeira = [];
  const res = await runAuto({ configPath: s.configPath, env: s.env, deps: { ...deps(500, []), trash: async (ps) => { lixeira.push(...ps); for (const p of ps) fs.rmSync(p); } } });
  assert.deepEqual(lixeira.sort(), [v1, v2].sort());
  assert.ok(fs.existsSync(v3), 'o mais novo assentado fica');
  assert.ok(fs.existsSync(andamento), 'o que está sendo gravado fica');
  assert.deepEqual(res.artefatos, []);
});

test('docker: volumes do padrão saem só quando ninguém os usa há dias; protegidos e em uso ficam', async () => {
  const s = setup('docker', { remover: true, docker: { imagens: 'sem-uso', volumes: [{ padrao: 'proj-*_*', dias: 7 }], proteger: ['proj-local*'] } });
  const now = Date.now();
  const iso = (d) => new Date(now - d * DAY).toISOString();
  const vols = {
    'proj-velho_db': { criado: iso(30), conts: [{ id: 'c1', nome: '/proj-velho-db-1', estado: 'exited', fim: iso(20) }] },
    'proj-recente_db': { criado: iso(30), conts: [{ id: 'c2', nome: '/proj-recente-db-1', estado: 'exited', fim: iso(2) }] },
    'proj-rodando_db': { criado: iso(30), conts: [{ id: 'c3', nome: '/proj-rodando-db-1', estado: 'running', fim: iso(40) }] },
    'proj-local_db': { criado: iso(30), conts: [] },
    'proj-novo_db': { criado: iso(1), conts: [] },
    'outro_db': { criado: iso(30), conts: [] },
  };
  const calls = [];
  const dockerCmd = async (args) => {
    calls.push(args.join(' '));
    const [a0, a1] = args;
    if (a0 === 'version') return '29.1.0';
    if (a0 === 'volume' && a1 === 'ls') return Object.keys(vols).join('\n');
    if (a0 === 'volume' && a1 === 'inspect') return vols[args.at(-1)].criado;
    if (a0 === 'ps') return vols[args.at(-1).replace('volume=', '')].conts.map((x) => x.id).join('\n');
    if (a0 === 'inspect') { const x = Object.values(vols).flatMap((v) => v.conts).find((y) => y.id === args.at(-1)); return `${x.nome}|${x.estado}|${x.fim}`; }
    return 'Total reclaimed space: 0B';
  };
  await runAuto({ configPath: s.configPath, env: s.env, now, deps: { ...deps(500, []), docker: async () => true, dockerCmd } });
  const removidos = calls.filter((x) => x.startsWith('volume rm ')).map((x) => x.slice(10));
  assert.deepEqual(removidos, ['proj-velho_db']);
  assert.ok(calls.includes('rm c1'), 'o contêiner parado que prendia o volume sai antes');
  assert.ok(!calls.some((x) => /^rm c[23]/.test(x)));
  assert.ok(calls.some((x) => x.startsWith('image prune -a')), '"sem-uso" tira também imagens com nome');
  assert.ok(calls.includes('volume prune -f'));
});

test('"medir" grava o tamanho por pasta e o relatório mostra o que mais cresceu', async () => {
  const s = setup('medir');
  const raiz = path.join(s.base, 'medida');
  write(path.join(raiz, 'cresce', 'a.bin'), 'x'.repeat(1000));
  write(path.join(raiz, 'parada', 'b.bin'), 'x'.repeat(1000));
  fs.writeFileSync(s.configPath, JSON.stringify({ raizes: [s.raiz], medir: [raiz] }));
  await runAuto({ configPath: s.configPath, env: s.env, now: Date.now() - 3600000, deps: deps(500, []) });
  write(path.join(raiz, 'cresce', 'c.bin'), 'x'.repeat(5 * 1024 * 1024));
  const res = await runAuto({ configPath: s.configPath, env: s.env, deps: deps(500, []) });
  assert.equal(res.cresceram[0].caminho, path.join(raiz, 'cresce'));
  assert.ok(!res.cresceram.some((r) => r.caminho.endsWith('parada')));
  assert.match(fs.readFileSync(path.join(s.dados, 'tamanhos.csv'), 'utf8'), /cresce,\d+/);
});

test('trava: execução em andamento segura a próxima; trava de processo morto não', async () => {
  const s = setup('trava');
  fs.mkdirSync(s.dados, { recursive: true });
  const trava = path.join(s.dados, 'auto.lock');
  const run = () => runAuto({ configPath: s.configPath, env: s.env, deps: deps(200, []) });
  fs.writeFileSync(trava, String(process.pid));
  assert.equal((await run()).ocupado, true);
  const morto = Number(execFileSync(process.execPath, ['-p', 'process.pid'], { encoding: 'utf8' }));
  fs.writeFileSync(trava, String(morto));
  assert.equal((await run()).ocupado, undefined);
  assert.equal(fs.existsSync(trava), false);
});

test('PC em uso: não começa; se a pessoa volta no meio, para sem apagar nem gravar medição pela metade', async () => {
  const s = setup('em-uso', { remover: true, medir: [path.join(tmp, 'em-uso', 'code')] });
  const run = (busy, extra) => runAuto({ configPath: s.configPath, env: s.env, now: Date.now() + 10 * DAY, ...extra, deps: { ...deps(10, []), pausaMs: 0, busy } });
  const res = await run(async () => 'PC em uso');
  assert.deepEqual([res.adiado, res.naoComecou], ['PC em uso', true]);
  assert.ok(fs.existsSync(s.wt) && !fs.existsSync(path.join(s.dados, 'relatorio.md')));

  const meio = await run(async ({ durante }) => (durante ? 'PC em uso' : null));
  assert.equal(meio.adiado, 'PC em uso');
  assert.ok(fs.existsSync(s.wt) && !fs.existsSync(path.join(s.dados, 'tamanhos.csv')));

  const forcado = await run(async () => 'PC em uso', { agora: true });
  assert.equal(forcado.worktrees.find((w) => w.path === s.wt).decision, 'removido');
});

test('disco crítico: a rotina começa mesmo com a CPU ocupada; com folga, adia', async () => {
  const s = setup('critico-cpu');
  const run = (livreGB) => runAuto({ configPath: s.configPath, env: s.env, deps: { ...deps(livreGB, []), busy: async ({ critico }) => (critico ? null : 'CPU ocupada') } });
  assert.equal((await run(200)).adiado, 'CPU ocupada');
  assert.equal((await run(10)).naoComecou, undefined);
});

test('disco quase zerado: limpa mesmo com a pessoa no PC; acima disso, cede', async () => {
  const s = setup('emergencia', { remover: true, intervaloHoras: 12 });
  const run = (livreGB, extra = {}) => runAuto({ configPath: s.configPath, env: s.env, now: Date.now() + 10 * DAY, deps: { ...deps(livreGB, []), pausaMs: 0, busy: async ({ emergencia }) => (emergencia ? null : 'PC em uso'), ...extra } });
  assert.equal((await run(12)).naoComecou, true);
  assert.equal((await run(4)).adiado, null);
  assert.equal(fs.existsSync(s.wt), false);
  assert.equal((await run(4)).naoComecou, undefined, 'não espera o intervalo');
});

test('intervaloHoras: depois de uma rodada completa, a próxima espera', async () => {
  const s = setup('intervalo', { remover: true, intervaloHoras: 12 });
  const run = (horas, livreGB = 200) => runAuto({ configPath: s.configPath, env: s.env, now: Date.now() + horas * 3600000, deps: deps(livreGB, []) });
  assert.equal((await run(0)).naoComecou, undefined);
  assert.equal((await run(1)).naoComecou, true);
  assert.equal((await run(13)).naoComecou, undefined);
  // disco crítico: não espera as 12 h, mas também não roda sem parar
  assert.equal((await run(14, 10)).naoComecou, true);
  assert.equal((await run(17)).naoComecou, true);
  assert.equal((await run(17, 10)).naoComecou, undefined);
  assert.equal((await run(18, 10)).naoComecou, true);
});

test('quando ceder o PC: uso recente, ociosidade ilegível, RAM curta ou CPU ocupada', async () => {
  const cfg = { ociosoMin: 10, cpuMax: 50, ramLivreGB: 4 };
  const why = (x, o) => busyReason(cfg, { ...o, sensors: { idleSeconds: async () => 3600, cpuPct: async () => 5, freeRam: () => 16 * GB, ...x } });
  assert.equal(await why({}), null);
  assert.equal(await why({ idleSeconds: async () => 30 }), 'PC em uso');
  assert.equal(await why({ idleSeconds: async () => { throw new Error('x'); } }), 'PC em uso');
  assert.equal(await why({ freeRam: () => GB }), 'pouca RAM livre');
  assert.equal(await why({ cpuPct: async () => 90 }), 'CPU ocupada');
  assert.equal(await why({ cpuPct: async () => 90 }, { durante: true }), null);
  // disco crítico: a CPU deixa de adiar; a pessoa e a RAM continuam mandando
  const critico = { critico: true };
  assert.equal(await why({ cpuPct: async () => 90 }, critico), null);
  assert.equal(await why({ idleSeconds: async () => 30 }, critico), 'PC em uso');
  assert.equal(await why({ freeRam: () => GB }, critico), 'pouca RAM livre');
  assert.equal(await why({ idleSeconds: async () => 0, freeRam: () => GB }, { durante: true, emergencia: true }), null, 'disco quase zerado: nada adia');
});
