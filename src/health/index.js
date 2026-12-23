// Saúde do PC ao longo do tempo: lê (e só lê) os registros que o `folga auto` grava.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { loadConfig, defaultConfigPath } from '../auto/config.js';

const DAY = 86400000;
const TOP = 6;
const DATE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

/** 'AAAA-MM-DD HH:MM' (hora local) em ms; NaN se não for uma data. */
const time = (s) => (DATE.test(s) ? Date.parse(s.replace(' ', 'T')) : NaN);
const num = (s) => (s === undefined || s.trim() === '' || !(Number(s) >= 0) ? null : Number(s));

/** Chama `fn(linha)` para cada linha não vazia, sem carregar o arquivo inteiro. Arquivo que não abre vale como vazio. */
async function eachLine(file, fn) {
  const input = fs.createReadStream(file, 'utf8');
  try {
    for await (const line of readline.createInterface({ input, crlfDelay: Infinity })) {
      const l = line.replace(/^\uFEFF/, '');
      if (l.trim()) fn(l);
    }
  } catch { /* ausente, em uso ou ilegível: fica com o que já leu */ } finally { input.destroy(); }
}

/** Colunas por posição: data, livre, Docker, temp, modo e, nas linhas novas, memória livre e total. */
async function readHistory(file) {
  const points = [];
  let skipped = 0;
  await eachLine(file, (l) => {
    if (l.startsWith('data,')) return;
    const c = l.split(',');
    const freeGB = num(c[1]);
    const ms = time(c[0]);
    if (Number.isNaN(ms) || freeGB === null) { skipped++; return; }
    const memFreeGB = num(c[5]);
    const memTotalGB = num(c[6]);
    const mem = memFreeGB !== null && memTotalGB > 0 && memFreeGB <= memTotalGB;
    points.push({ ms, at: c[0], freeGB, dockerGB: num(c[2]), memFreeGB: mem ? memFreeGB : null, memTotalGB: mem ? memTotalGB : null, mode: c[4] || null });
  });
  points.sort((a, b) => a.ms - b.ms);
  return { points, skipped };
}

function parseSize(l) {
  const i = l.indexOf(',');
  const j = l.lastIndexOf(',');
  const at = l.slice(0, i);
  const bytes = num(l.slice(j + 1));
  const p = l.slice(i + 1, j);
  return j > i && p && bytes !== null && !Number.isNaN(time(at)) ? { at, path: p, bytes } : null;
}

/** O que mais cresceu entre duas medições. Sem `from`/`to`, a primeira e a última desde `since`. */
async function readGrowth(file, { since, from, to }) {
  const seen = new Set();
  let skipped = 0;
  await eachLine(file, (l) => {
    if (l.startsWith('data,')) return;
    const r = parseSize(l);
    if (!r) skipped++;
    else if (!seen.has(r.at) && time(r.at) >= since) seen.add(r.at);
  });
  const dates = [...seen].sort();
  if ((from && !seen.has(from)) || (to && !seen.has(to))) throw Object.assign(new Error('data sem medição'), { code: 'BAD_DATE' });
  const a = from || dates[0];
  const b = to || dates.at(-1);
  if (from && to && a >= b) throw Object.assign(new Error('datas fora de ordem'), { code: 'BAD_DATE' });
  if (dates.length < 2 || a >= b) return { growth: { dates, from: a ?? null, to: b ?? null, items: [] }, skipped };

  const first = new Map();
  const last = new Map();
  await eachLine(file, (l) => {
    if (!l.startsWith(a) && !l.startsWith(b)) return;
    const r = parseSize(l);
    if (r) (r.at === a ? first : last).set(r.path.toLowerCase(), r);
  });
  // pasta nova só conta se a de cima já era medida: senão, incluir uma raiz em "medir" pareceria crescimento
  const roots = new Set([...first.keys()].map((p) => path.win32.dirname(p)));
  const items = [];
  for (const [key, r] of last) {
    const old = first.get(key);
    if (!old && !roots.has(path.win32.dirname(key))) continue;
    const delta = r.bytes - (old?.bytes ?? 0);
    if (delta > 0) items.push({ path: r.path, before: old ? old.bytes : null, after: r.bytes, delta });
  }
  items.sort((x, y) => y.delta - x.delta);
  return { growth: { dates, from: a, to: b, items: items.slice(0, TOP) }, skipped };
}

const UNIT = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 };
/** Bytes do resumo que o Docker imprime ("Total reclaimed space: 1.5GB" ou "Total: 500MB"); null se não achar. */
function dockerBytes(text) {
  const m = /^Total(?: reclaimed space)?:\s*([\d.]+)\s*([kKMGT]?B)\s*$/.exec(text || '');
  return m && Number.isFinite(Number(m[1])) ? Math.round(Number(m[1]) * UNIT[m[2].toUpperCase()]) : null;
}

const bucket = () => ({ bytes: 0, count: 0 });
const add = (b, bytes) => { b.bytes += bytes; b.count++; };
const types = (map) => [...map].map(([type, v]) => ({ type, ...v })).sort((a, b) => b.bytes - a.bytes || b.count - a.count);
const into = (map, type) => { if (!map.has(type)) map.set(type, bucket()); return map.get(type); };

/** Separa o que saiu do disco, foi para a Lixeira, foi liberado no Docker e o que a última simulação tiraria. */
async function readActions(file, since) {
  const removed = bucket();
  const trash = bucket();
  const docker = bucket();
  const byType = new Map();
  let unsized = 0;
  let skipped = 0;
  let sim = null;
  await eachLine(file, (l) => {
    let a;
    try { a = JSON.parse(l); } catch { skipped++; return; }
    const ms = typeof a?.quando === 'string' ? time(a.quando) : NaN;
    if (Number.isNaN(ms) || typeof a.resultado !== 'string' || typeof a.tipo !== 'string') { skipped++; return; }
    if (ms < since) return;
    const bytes = Number.isFinite(a.bytes) && a.bytes >= 0 ? a.bytes : null;
    if (a.simulado !== false) {
      if (!['simulado', 'removeria'].includes(a.resultado)) return;
      // cada simulação repete os mesmos itens (nada saiu): vale só a última
      if (!sim || ms > sim.ms) sim = { ms, at: a.quando, bytes: 0, count: 0, unsized: 0, types: new Map() };
      if (ms < sim.ms) return;
      add(sim, bytes ?? 0);
      if (bytes === null) sim.unsized++;
      add(into(sim.types, a.tipo), bytes ?? 0);
      return;
    }
    const partial = a.resultado.startsWith('parcial');
    if (!partial && !['removido', 'ok', 'lixeira'].includes(a.resultado)) return;
    const inDocker = a.tipo.startsWith('docker');
    // na remoção parcial, o registro guarda o tamanho de antes, não o que saiu
    const size = partial ? null : inDocker ? bytes ?? dockerBytes(a.saida) : bytes;
    add(into(byType, a.tipo), size ?? 0);
    if (size === null) unsized++;
    else add(inDocker ? docker : a.resultado === 'lixeira' ? trash : removed, size);
  });
  const simulated = sim && { at: sim.at, bytes: sim.bytes, count: sim.count, unsized: sim.unsized, byType: types(sim.types) };
  return { actions: { removed, trash, docker, unsized, byType: types(byType), simulated }, skipped };
}

/** Tudo o que a tela Saúde mostra. `days` 0 = histórico inteiro. Os locais vêm só da configuração. */
export async function readHealth({ days = 30, from, to, env = process.env, now = Date.now() } = {}) {
  let cfg;
  try { cfg = loadConfig(defaultConfigPath(env), env); } catch (e) { return { state: 'invalid', message: e.message }; }
  if (!cfg) return { state: 'off' };
  const { metaLivreGB, criticoGB, dockerAvisoGB, unidade, remover } = cfg;
  const config = { metaLivreGB, criticoGB, dockerAvisoGB, unidade, remover, measures: cfg.medir.length > 0 };
  const since = days ? now - days * DAY : -Infinity;
  const hist = await readHistory(cfg.historico);
  if (!hist.points.length) return { state: 'empty', config, skipped: hist.skipped };
  const [g, a] = await Promise.all([
    readGrowth(path.join(cfg.dados, 'tamanhos.csv'), { since, from, to }),
    readActions(path.join(cfg.dados, 'acoes.jsonl'), since),
  ]);
  return {
    state: 'ok', config, total: hist.points.length,
    points: hist.points.filter((p) => p.ms >= since).map(({ ms, ...p }) => p),
    growth: g.growth, actions: a.actions, skipped: hist.skipped + g.skipped + a.skipped,
  };
}
