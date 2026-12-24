// Lê o registro de limpezas (só leitura) e monta as linhas de `folga limpezas`.
import fs from 'node:fs';
import path from 'node:path';

export const limpezasFile = (env = process.env) =>
  path.join(env.LOCALAPPDATA || path.join(env.USERPROFILE || '.', 'AppData', 'Local'), 'folga', 'limpezas.jsonl');

const readLines = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n'); } catch { return []; } };
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

/** Junta `vai apagar` e `feito` do mesmo item em uma limpeza; mais recentes primeiro. */
export function readCleanings(file) {
  const open = []; // vai apagar ainda sem feito
  const list = [];
  for (const line of [...readLines(file + '.anterior'), ...readLines(file)]) {
    const r = parse(line);
    const t = Date.parse(r?.quando);
    if (!r || typeof r !== 'object' || Number.isNaN(t) || !['vai apagar', 'feito'].includes(r.etapa)) continue;
    const item = typeof r.item === 'string' ? r.item : null;
    const paths = Array.isArray(r.caminhos) ? r.caminhos.filter((p) => typeof p === 'string') : [];
    if (r.etapa === 'vai apagar') {
      const c = { t, item, paths, destino: r.destino ?? null, interrompida: true };
      open.push(c);
      list.push(c);
      continue;
    }
    let c = open.findLast((o) => o.item === item);
    if (c) open.splice(open.indexOf(c), 1);
    else list.push(c = { item, paths: [] });
    Object.assign(c, {
      t, interrompida: false, ok: r.resultado === 'done', motivo: r.motivo ?? null,
      bytes: Number.isFinite(r.bytes) ? r.bytes : 0, destino: r.destino ?? c.destino ?? null,
    });
    c.paths = [...new Set([...c.paths, ...paths])];
  }
  return list.map((c, i) => [c, i]).sort(([a, i], [b, j]) => b.t - a.t || j - i).map(([c]) => c);
}

export function formatSize(b) {
  if (b < 1024) return `${b} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let n = b;
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return `${n.toFixed(1).replace('.', ',')} ${u[i]}`;
}

const p2 = (n) => String(n).padStart(2, '0');
export function formatCleaning(c) {
  const d = new Date(c.t);
  const when = `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
  const status = c.interrompida ? 'interrompida' : c.ok ? `${formatSize(c.bytes)}` : `falhou${c.motivo ? `: ${c.motivo}` : ''}`;
  const head = [when, c.item ?? '(sem nome)', status, c.destino].filter(Boolean).join(' · ');
  return [head, ...c.paths.map((p) => `  ${p}`)].join('\n');
}
