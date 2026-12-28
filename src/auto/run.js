import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, defaultConfigPath } from './config.js';
import { runWorktrees } from './worktrees.js';
import { runCommons, runArtifacts } from './commons.js';
import { notify as notifyDefault } from './notify.js';
import { busyReason, pauseCheck } from './busy.js';
import { locationsFor } from '../clean/guard.js';
import { measure } from '../catalog/util.js';

const GB = 1024 ** 3;
const HOUR = 3600000;
/** Espera entre rodadas completas com o disco crítico: curta, mas sem varrer o disco sem parar quando não há mais o que tirar. */
const ESPERA_CRITICO_H = 2;
const gb = (b) => Math.round((b / GB) * 10) / 10;

async function freeBytes(root) {
  const s = await fs.promises.statfs(root);
  return Number(s.bsize) * Number(s.bavail);
}
const sizeOf = (p) => { try { return fs.statSync(p).size; } catch { return 0; } };
const stamp = (d) => {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`;
};

/** O dono da trava ainda roda? Trava sem PID legível conta como viva (acabou de ser criada). */
function ownerAlive(file) {
  let pid;
  try { pid = Number(fs.readFileSync(file, 'utf8')); } catch { return true; }
  if (!Number.isInteger(pid) || pid <= 0) return true;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; }
}

/** Trava simples por arquivo: uma execução por vez. Vale até o dono morrer, ou 2 h (o PID pode ter sido reusado). */
function lock(file) {
  try {
    const fd = fs.openSync(file, 'wx');
    fs.writeSync(fd, String(process.pid));
    fs.closeSync(fd);
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    if (Date.now() - fs.statSync(file).mtimeMs < 2 * HOUR && ownerAlive(file)) return false;
    fs.writeFileSync(file, String(process.pid));
  }
  return () => fs.rmSync(file, { force: true });
}

/**
 * Tamanho de cada filho direto das pastas de `medir`, gravado em `tamanhos.csv` (data,caminho,bytes).
 * Devolve o que mais cresceu desde a medição anterior. Interrompida por `pausar`, não grava nada:
 * medição pela metade estragaria a comparação seguinte.
 */
async function measureDirs(dirs, file, quando, pausar, measureFn = measure) {
  const prev = new Map();
  try {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).slice(1).filter(Boolean);
    const last = lines.length ? lines[lines.length - 1].split(',')[0] : null;
    for (const l of lines) {
      const [data, ...rest] = l.split(',');
      if (data !== last) continue;
      const bytes = Number(rest.pop());
      prev.set(rest.join(',').toLowerCase(), bytes);
    }
  } catch { /* primeira medição */ }
  const rows = [];
  for (const dir of dirs) {
    let ents = [];
    try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      if (e.isSymbolicLink()) continue;
      if (await pausar()) return [];
      const p = path.join(dir, e.name);
      rows.push({ p, bytes: (await measureFn([p])).size });
    }
  }
  if (!fs.existsSync(file)) fs.writeFileSync(file, 'data,caminho,bytes\n');
  fs.appendFileSync(file, rows.map((r) => `${quando},${r.p},${r.bytes}`).join('\n') + (rows.length ? '\n' : ''));
  return rows
    .map((r) => ({ caminho: r.p, bytes: r.bytes, cresceu: prev.has(r.p.toLowerCase()) ? r.bytes - prev.get(r.p.toLowerCase()) : null }))
    .filter((r) => r.cresceu != null && r.cresceu > 0)
    .sort((a, b) => b.cresceu - a.cresceu)
    .slice(0, 10);
}

/** Lê o histórico e devolve o espaço livre registrado entre 20 e 26 h atrás (ou null). */
function freeYesterday(hist, now) {
  let lines;
  try { lines = fs.readFileSync(hist, 'utf8').split(/\r?\n/).slice(1); } catch { return null; }
  for (const l of lines) {
    const [data, livre] = l.split(',');
    const t = Date.parse(data?.replace(' ', 'T'));
    if (t > now - 26 * HOUR && t < now - 20 * HOUR && livre) return Number(livre);
  }
  return null;
}

function report(res) {
  const lines = [`# folga auto — ${res.quando}`, '',
    `- Modo: **${res.modo}**${res.remover ? '' : ' (simulação: nada foi apagado)'}`,
    `- Livre: ${res.livreAntesGB} GB → ${res.livreDepoisGB} GB (meta ${res.metaGB} GB, crítico ${res.criticoGB} GB)`, ''];
  if (res.adiado) lines.push(`- Parou antes do fim para ceder o PC: ${res.adiado}. O resto fica para a próxima.`, '');
  if (res.avisos.length) lines.push('## Para você decidir', '', ...res.avisos.map((a) => `- ${a}`), '');
  if (res.cresceram?.length) lines.push('## O que mais cresceu desde a rodada anterior', '', ...res.cresceram.map((r) => `- +${gb(r.cresceu)} GB · ${r.caminho} (${gb(r.bytes)} GB)`), '');
  lines.push('## Worktrees', '', '| decisão | motivo | GB | parado (dias) | pasta |', '|---|---|---|---|---|');
  const order = { removido: 0, removeria: 1, falhou: 2, fica: 3 };
  for (const w of [...res.worktrees].sort((a, b) => order[a.decision] - order[b.decision] || (b.bytes || 0) - (a.bytes || 0))) {
    const extra = w.ignorados ? ` (${w.ignorados.slice(0, 5).join(', ')})` : '';
    lines.push(`| ${w.decision} | ${w.reason || ''}${extra}${w.guarda ? ` · ${w.guarda}` : ''} | ${w.bytes ? gb(w.bytes) : ''} | ${w.parado ?? ''} | ${w.path} |`);
  }
  lines.push('', '## Outros itens', '');
  for (const a of res.acoes.filter((x) => x.tipo !== 'worktree')) lines.push(`- ${a.resultado} · ${a.tipo} · ${a.bytes ? `${gb(a.bytes)} GB · ` : ''}${a.caminho}`);
  return lines.join('\n') + '\n';
}

/**
 * Uma execução do modo automático. Sem configuração, não faz nada.
 * Devolve o resumo, ou { desligado } / { ocupado } / { adiado, naoComecou }. `agora` roda mesmo com o PC em uso.
 * `deps` permite trocar disco, sensores, avisos e Docker nos testes.
 */
export async function runAuto({ configPath = defaultConfigPath(), env = process.env, now = Date.now(), simular = false, agora = false, deps = {} } = {}) {
  const cfg = loadConfig(configPath, env);
  if (!cfg) return { desligado: true, configPath };
  const remover = cfg.remover && !simular;
  fs.mkdirSync(cfg.dados, { recursive: true });
  const estadoFile = path.join(cfg.dados, 'estado.json');
  let estado = {};
  try { estado = JSON.parse(fs.readFileSync(estadoFile, 'utf8')); } catch { /* primeira vez */ }
  const busy = agora ? async () => null : deps.busy || ((o) => busyReason(cfg, o));
  const free = deps.freeBytes || (() => freeBytes(cfg.unidade));
  const livre = await free();
  const critico = livre < cfg.criticoGB * GB;
  const emergencia = livre < cfg.emergenciaGB * GB;
  const espera = emergencia ? 0 : critico ? Math.min(cfg.intervaloHoras, ESPERA_CRITICO_H) : cfg.intervaloHoras;
  if (!agora && now - (estado.ultimaCompleta || 0) < espera * HOUR) return { adiado: 'já rodou há pouco', naoComecou: true };
  const motivo = await busy({ durante: false, critico, emergencia });
  if (motivo) return { adiado: motivo, naoComecou: true };
  const pausar = pauseCheck(async () => busy({ durante: true, emergencia: (await free()) < cfg.emergenciaGB * GB }), deps.pausaMs);
  const unlock = lock(path.join(cfg.dados, 'auto.lock'));
  if (!unlock) return { ocupado: true };
  try {
    const notify = deps.notify || notifyDefault;
    const acoes = [];
    const quando = stamp(new Date(now));
    const record = (a) => acoes.push({ quando, simulado: !remover, ...a });
    const livreAntes = await free();
    const apertado = livreAntes < cfg.metaLivreGB * GB;
    const modo = livreAntes < cfg.criticoGB * GB ? 'critico' : apertado ? 'apertado' : 'normal';

    // antes dos worktrees: é o que mais libera, e avaliar dezenas deles leva minutos
    await runCommons({
      pausar, apertado, remover, now, env, record, dockerCfg: cfg.docker,
      ...(deps.docker ? { docker: deps.docker } : {}), ...(deps.dockerCmd ? { dockerCmd: deps.dockerCmd } : {}), ...(deps.command ? { command: deps.command } : {}),
    });

    const wt = await runWorktrees({
      roots: cfg.raizes, excluir: cfg.excluir, refaziveis: cfg.refaziveis, diasParado: apertado ? Math.max(1, Math.ceil(cfg.diasParado / 2)) : cfg.diasParado,
      remover, now, pausar, ...(deps.worktrees || {}),
    });
    for (const w of wt.worktrees) {
      if (['removido', 'removeria', 'falhou'].includes(w.decision)) {
        record({ tipo: 'worktree', caminho: w.path, bytes: w.bytes || 0, resultado: w.decision, motivo: w.reason, branch: w.branch, guarda: w.guarda });
      }
    }
    const artefatos = (await pausar()) ? [] : await runArtifacts(cfg.artefatos, { remover, now, env, record, ...(deps.trash ? { trash: deps.trash } : {}) });
    const livreDepois = await free();
    const cresceram = cfg.medir.length && !(await pausar()) ? await measureDirs(cfg.medir, path.join(cfg.dados, 'tamanhos.csv'), quando, pausar) : [];
    const adiado = await pausar();

    // histórico
    const L = locationsFor(env);
    const vhdx = path.join(L.localAppData, 'Docker', 'wsl', 'disk', 'docker_data.vhdx');
    const vhdxGB = gb(deps.vhdxBytes ?? sizeOf(vhdx));
    const ontem = freeYesterday(cfg.historico, now);
    if (!fs.existsSync(cfg.historico)) fs.writeFileSync(cfg.historico, 'data,livre_gb,vhdx_docker_gb,temp_gb,modo,mem_livre_gb,mem_total_gb\n');
    // a memória entra no fim: arquivo antigo, sem essas colunas, continua valendo
    const mem = (deps.memory || (() => ({ free: os.freemem(), total: os.totalmem() })))();
    fs.appendFileSync(cfg.historico, `${quando},${gb(livreDepois)},${vhdxGB},,${modo},${gb(mem.free)},${gb(mem.total)}\n`);
    fs.appendFileSync(path.join(cfg.dados, 'acoes.jsonl'), acoes.map((a) => JSON.stringify(a)).join('\n') + (acoes.length ? '\n' : ''));

    // avisos: só o que é decisão da pessoa
    const avisos = [];
    if (livreDepois < cfg.criticoGB * GB) avisos.push({ k: 'critico', t: `Só ${gb(livreDepois)} GB livres em ${cfg.unidade} mesmo depois da limpeza: escolha o que tirar no folga (npm start).` });
    if (ontem != null && ontem - gb(livreDepois) > 20) avisos.push({ k: 'queda', t: `${cfg.unidade} perdeu ${Math.round(ontem - gb(livreDepois))} GB em 24 h: algo está enchendo o disco${cresceram.length ? ` (o que mais cresceu: ${cresceram[0].caminho}, +${gb(cresceram[0].cresceu)} GB)` : ''}.` });
    const presos = wt.worktrees.filter((w) => w.reason === 'ignorado-unico');
    if (presos.length) {
      const total = presos.reduce((s, w) => s + (w.bytes || 0), 0);
      avisos.push({ k: 'presos', t: `${presos.length} worktree(s) mergeados e parados (${gb(total)} GB) só ficaram por arquivos ignorados que não se refazem (ex.: ${presos[0].ignorados.slice(0, 3).join(', ')} em ${path.basename(presos[0].path)}). Confira e apague à mão se não servem.` });
    }
    if (vhdxGB > cfg.dockerAvisoGB) avisos.push({ k: 'docker', t: `O disco do Docker está com ${vhdxGB} GB: compactar (como administrador) devolve o espaço vazio.` });
    for (const a of artefatos) avisos.push({ k: `artefato:${a.pasta}`, t: `${a.arquivos} arquivo(s) antigo(s) em ${a.pasta} (${gb(a.bytes)} GB): apague se não precisa mais.` });

    const res = {
      quando, modo, remover, metaGB: cfg.metaLivreGB, criticoGB: cfg.criticoGB,
      livreAntesGB: gb(livreAntes), livreDepoisGB: gb(livreDepois), worktrees: wt.worktrees, acoes, cresceram, adiado, avisos: avisos.map((a) => a.t), artefatos,
    };
    const relatorio = path.join(cfg.dados, 'relatorio.md');
    fs.writeFileSync(relatorio, report(res));
    res.relatorio = relatorio;

    // o mesmo aviso não se repete em 24 h
    const novos = avisos.filter((a) => !(estado[a.k] > now - 24 * HOUR));
    res.avisados = [];
    if (novos.length && remover) {
      await notify('Disco: decisão sua', `${novos.map((a) => a.t).join(' ')} Relatório: ${relatorio}`);
      for (const a of novos) estado[a.k] = now;
      res.avisados = novos.map((a) => a.t);
    }
    if (remover && !adiado) estado.ultimaCompleta = now;
    if (remover) fs.writeFileSync(estadoFile, JSON.stringify(estado));
    return res;
  } finally { unlock(); }
}
