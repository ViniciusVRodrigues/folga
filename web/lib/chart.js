// Gráfico de linha no tempo, em SVG próprio. Um eixo Y, leitura por mouse, toque e teclado.
import { h, clear } from './dom.js';

const HOUR = 3600000;
const GAP = 36 * HOUR; // a rotina roda algumas vezes por dia ou a cada 12 h: mais que isso é falta de registro

/** Marcas redondas de 0 até no máximo `max`. */
export function niceTicks(max, count = 4) {
  if (!(max > 0)) return [0];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  return Array.from({ length: Math.floor(max / step + 1e-9) + 1 }, (_, i) => +(i * step).toFixed(6));
}

/** Datas do eixo X em passos de horas ou dias inteiros, no máximo `count`. */
export function timeTicks(from, to, count = 5) {
  const hours = [1, 3, 6, 12, 24, 48, 72, 168, 240, 336, 720, 1440, 2160, 4320, 8760];
  const step = hours.find((s) => (to - from) / (s * HOUR) <= count) ?? Math.ceil((to - from) / (count * 24 * HOUR)) * 24;
  const out = [];
  const d = new Date(from);
  d.setHours(0, 0, 0, 0);
  while (d.getTime() <= to) {
    if (d.getTime() >= from) out.push(d.getTime());
    if (step < 24) d.setHours(d.getHours() + step); else d.setDate(d.getDate() + step / 24);
  }
  return { ticks: out, byHour: step < 24, byMonth: step >= 1440 };
}

/** Quebra a série onde falta registro: buraco de mais de 36 h que ocupe mais de 8 px. */
export function segments(points, x) {
  const out = [];
  points.forEach((p, i) => {
    const prev = points[i - 1];
    if (!prev || (p.ms - prev.ms > GAP && x(p.ms) - x(prev.ms) > 8)) out.push([]);
    out.at(-1).push(p);
  });
  return out;
}

/** Índice do ponto mais perto de `ms` (pontos em ordem de tempo). */
export function nearest(points, ms) {
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (points[mid].ms < ms) lo = mid; else hi = mid; }
  return ms - points[lo].ms <= points[hi].ms - ms ? lo : hi;
}

const pad = (n) => String(n).padStart(2, '0');
function tickLabel(ms, { byHour, byMonth }) {
  const d = new Date(ms);
  if (byHour && d.getHours()) return pad(d.getHours()) + 'h';
  return byMonth ? `${pad(d.getMonth() + 1)}/${d.getFullYear()}` : `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
}

/**
 * points: [{ ms, v }] em ordem; domain: [de, até] em ms; refs: [{ v, label, cls }]; max: topo da escala.
 * onRead(índice): chamado quando a leitura muda. valueText(i): texto para o leitor de tela.
 */
export function lineChart({ points, domain, refs = [], max, height = 200, label, valueText, onRead }) {
  const last = points.length - 1;
  let cur = last;
  let width = 0;
  let geo = null;
  const svg = h('svg:svg', { class: 'chart-svg', 'aria-hidden': 'true', focusable: 'false' });
  const box = h('div', {
    class: 'chart', role: 'slider', tabindex: '0', 'aria-label': label,
    'aria-valuemin': 1, 'aria-valuemax': points.length,
    onkeydown: (e) => {
      const jump = Math.max(1, Math.round(points.length / 10));
      const to = { ArrowLeft: cur - 1, ArrowDown: cur - 1, ArrowRight: cur + 1, ArrowUp: cur + 1, PageDown: cur - jump, PageUp: cur + jump, Home: 0, End: last, Escape: last }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      read(to);
    },
    onpointermove: (e) => { if (geo) read(nearest(points, geo.ms(e.clientX - box.getBoundingClientRect().left))); },
    onpointerdown: (e) => { if (geo) read(nearest(points, geo.ms(e.clientX - box.getBoundingClientRect().left))); },
    onpointerleave: (e) => { if (e.pointerType === 'mouse') read(last); },
  }, svg);

  function read(i, force = false) {
    const n = Math.min(last, Math.max(0, i));
    if (n === cur && !force) return;
    cur = n;
    box.setAttribute('aria-valuenow', n + 1);
    box.setAttribute('aria-valuetext', valueText(n));
    if (geo) {
      const px = geo.x(points[n].ms);
      geo.dot.setAttribute('cx', px);
      geo.dot.setAttribute('cy', geo.y(points[n].v));
      geo.guide.setAttribute('x1', px);
      geo.guide.setAttribute('x2', px);
      geo.guide.setAttribute('visibility', n === last ? 'hidden' : 'visible');
    }
    onRead(n);
  }

  function draw() {
    const w = Math.floor(box.clientWidth);
    if (!w || w === width) return;
    width = w;
    const L = 44, R = 10, T = 10, B = 26;
    const [t0, t1] = domain;
    const x = (ms) => L + ((ms - t0) / Math.max(1, t1 - t0)) * (w - L - R);
    const y = (v) => T + (1 - v / max) * (height - T - B);
    const ms = (px) => t0 + ((px - L) / (w - L - R)) * (t1 - t0);
    svg.setAttribute('viewBox', `0 0 ${w} ${height}`);
    svg.setAttribute('width', w);
    svg.setAttribute('height', height);
    clear(svg);
    for (const v of niceTicks(max)) {
      svg.append(h('svg:line', { class: 'chart-grid', x1: L, x2: w - R, y1: y(v), y2: y(v) }),
        h('svg:text', { class: 'chart-tick', x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, v.toLocaleString('pt-BR')));
    }
    const tt = timeTicks(t0, t1, w < 500 ? 4 : 6);
    for (const v of tt.ticks) {
      const px = x(v);
      if (px < L + 14 || px > w - R - 18) continue;
      svg.append(h('svg:text', { class: 'chart-tick', x: px, y: height - 6, 'text-anchor': 'middle' }, tickLabel(v, tt)));
    }
    for (const r of refs) svg.append(h('svg:line', { class: 'chart-ref ' + r.cls, x1: L, x2: w - R, y1: y(r.v), y2: y(r.v) }));
    const parts = segments(points, x);
    // buraco: um traço claro liga os dois lados, para a tendência continuar legível
    parts.slice(1).forEach((s, i) => {
      const a = parts[i].at(-1);
      svg.append(h('svg:line', { class: 'chart-gap', x1: x(a.ms), y1: y(a.v), x2: x(s[0].ms), y2: y(s[0].v) }));
    });
    for (const s of parts) {
      svg.append(s.length === 1
        ? h('svg:circle', { class: 'chart-dot', cx: x(s[0].ms), cy: y(s[0].v), r: 3 })
        : h('svg:path', { class: 'chart-line', d: s.map((p, i) => `${i ? 'L' : 'M'}${x(p.ms).toFixed(1)} ${y(p.v).toFixed(1)}`).join('') }));
    }
    // rótulos por cima dos dados, afastados quando duas referências ficam perto
    let above = Infinity;
    for (const r of [...refs].sort((a, b) => a.v - b.v)) {
      let ty = y(r.v) - 5;
      if (ty < T + 10) ty = y(r.v) + 14;
      ty = Math.min(ty, above - 16);
      above = ty;
      svg.append(h('svg:text', { class: 'chart-ref-label', x: L + 6, y: ty }, r.label));
    }
    const guide = h('svg:line', { class: 'chart-guide', y1: T, y2: height - B });
    const dot = h('svg:circle', { class: 'chart-dot chart-dot-now', r: 5 });
    svg.append(guide, dot);
    geo = { x, y, ms, guide, dot };
    read(cur, true);
  }

  const ro = new ResizeObserver(draw);
  ro.observe(box);
  box.setAttribute('aria-valuenow', last + 1);
  box.setAttribute('aria-valuetext', valueText(last));
  return { el: box, destroy: () => ro.disconnect() };
}
