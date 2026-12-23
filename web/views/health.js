// Saúde: o disco está melhorando ou piorando, quem está enchendo e a rotina está ajudando? Só lê.
import { h, icon, clear } from '../lib/dom.js';
import { t, k } from '../i18n/index.js';
import { formatBytes, baseName } from '../lib/format.js';
import { lineChart } from '../lib/chart.js';

const GB = 1024 ** 3;
const PERIODS = [['7', 7, k('health.days7')], ['30', 30, k('health.days30')], ['all', 0, k('health.all')]];
const TYPES = {
  worktree: k('health.type.worktree'), temp: k('health.type.temp'), 'cache-temp': k('health.type.cacheTemp'), 'claude-temp': k('health.type.claudeTemp'),
  docker: k('health.type.docker'), 'docker-volume': k('health.type.dockerVolume'), 'npm-cache': k('health.type.npm'), gradle: k('health.type.gradle'),
  crashdumps: k('health.type.crashdumps'), artefato: k('health.type.artifact'),
};
const gb = (n) => formatBytes(n * GB);
const ms = (at) => Date.parse(at.replace(' ', 'T'));
const shortFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });
const yearFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
/** O ano só aparece quando não é o atual. */
const day = (at) => (new Date(ms(at)).getFullYear() === new Date().getFullYear() ? shortFmt : yearFmt).format(ms(at));
const when = (at) => `${day(at)}, ${at.slice(11)}`;
const parentOf = (p) => p.slice(0, p.lastIndexOf('\\')) || p;

export function renderHealth(ctx, param) {
  const [period, days] = PERIODS.find(([p]) => p === param) || PERIODS[1];
  const cache = (ctx.state.health ??= {});
  const body = h('div', { class: 'health' });
  const filter = h('nav', { class: 'st-filter', 'aria-label': t('health.filter'), hidden: true },
    PERIODS.map(([p, , key]) => h('a', { class: 'btn', href: '#/health/' + p, 'aria-current': p === period ? 'page' : null }, t(key))));
  const root = h('section', { class: 'view', 'aria-labelledby': 'view-title' },
    h('div', { class: 'mem-head' }, h('h1', { id: 'view-title', tabindex: '-1' }, t('health.title')), filter), body);

  const charts = [];
  let seq = 0;
  let alive = true;
  const drop = () => { for (const c of charts.splice(0)) c.destroy(); };
  ctx.cleanups.push(() => { alive = false; drop(); });

  async function load({ from, to } = {}) {
    const mine = ++seq;
    if (body.firstChild) body.setAttribute('aria-busy', 'true');
    else body.append(h('div', { class: 'banner', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), t('health.loading')));
    let data = null;
    try { data = await ctx.api.health({ days, ...(from && to ? { from, to } : {}) }); } catch { /* mostra o erro abaixo */ }
    if (!alive || mine !== seq) return;
    if (!from) cache[period] = data;
    const focused = body.contains(document.activeElement) ? document.activeElement.id : null;
    paint(data);
    if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
  }
  const retry = () => h('button', { class: 'btn', type: 'button', onclick: () => load() }, icon('refresh'), t('action.retry'));
  const message = (...kids) => body.append(h('div', { class: 'card empty' }, kids));

  function paint(d) {
    drop();
    body.removeAttribute('aria-busy');
    clear(body);
    filter.hidden = !!d && d.state !== 'ok';
    if (!d) { message(h('p', { class: 'error', role: 'alert' }, t('health.error')), retry()); return; }
    if (d.state === 'off') { message(h('h2', null, t('health.offTitle')), h('p', null, t('health.offText')), h('p', null, t('health.offHow'))); return; }
    if (d.state === 'invalid') { message(h('h2', null, t('health.invalidTitle')), h('code', { class: 'path-full' }, d.message), h('p', null, t('health.invalidHow')), retry()); return; }
    if (d.state === 'empty') { message(h('p', null, t('health.emptyText'))); return; }
    if (!d.points.length) { message(h('p', null, t('health.noPoints')), h('a', { class: 'btn', href: '#/health/all' }, t('health.seeAll'))); return; }

    const c = d.config;
    const pts = d.points.map((p) => ({ ...p, ms: ms(p.at) }));
    const domain = [pts[0].ms, pts.at(-1).ms];
    body.append(answer(pts, c), chartCard({
      title: t('health.disk'), points: pts.map((p) => ({ ...p, v: p.freeGB })), domain, height: 240, read: 'health.freeValue',
      refs: [{ v: c.metaLivreGB, label: t('health.goal', { size: gb(c.metaLivreGB) }), cls: 'ref-goal' }, { v: c.criticoGB, label: t('health.critical', { size: gb(c.criticoGB) }), cls: 'ref-critical' }],
    }), growth(d.growth, c), routine(d.actions, c));

    const others = [];
    const docker = pts.filter((p) => p.dockerGB !== null).map((p) => ({ ...p, v: p.dockerGB }));
    if (docker.some((p) => p.v > 0)) {
      others.push(chartCard({
        title: t('health.docker'), points: docker, domain, read: 'health.usedValue', refs: [{ v: c.dockerAvisoGB, label: t('health.warnAt', { size: gb(c.dockerAvisoGB) }), cls: 'ref-warn' }],
        note: docker.at(-1).v > c.dockerAvisoGB ? t('health.dockerOver') : null,
      }));
    }
    const mem = pts.filter((p) => p.memFreeGB !== null).map((p) => ({ ...p, v: Math.round((p.memTotalGB - p.memFreeGB) * 10) / 10 }));
    if (mem.length) {
      const total = mem.at(-1).memTotalGB;
      others.push(chartCard({ title: t('health.memory'), points: mem, domain, read: 'health.usedValue', top: Math.max(...mem.map((p) => p.memTotalGB)) * 1.1, refs: [{ v: total, label: t('health.total', { size: gb(total) }), cls: 'ref-total' }] }));
    }
    if (others.length) body.append(h('div', { class: 'health-pair' }, others));
  }

  /** A frase que responde à pergunta da tela, com a data real do primeiro registro do período. */
  function answer(pts, c) {
    const first = pts[0];
    const last = pts.at(-1);
    const diff = last.freeGB - first.freeGB;
    const critical = last.freeGB < c.criticoGB;
    const trend = pts.length > 1 ? t(Math.abs(diff) < 2 ? 'health.same' : diff > 0 ? 'health.up' : 'health.down', { size: gb(Math.abs(diff)), date: day(first.at) }) + ' ' : '';
    const text = h('p', critical ? null : { class: 'health-answer' }, trend, critical ? t('health.belowCritical', { size: gb(c.criticoGB) })
      : last.freeGB >= c.metaLivreGB ? t('health.aboveGoal', { size: gb(c.metaLivreGB) })
        : t('health.toGoal', { size: gb(c.metaLivreGB - last.freeGB), goal: gb(c.metaLivreGB) }));
    return critical ? h('div', { class: 'banner banner-warn health-answer' }, icon('alert-triangle'), text) : text;
  }

  function chartCard({ title, points, domain, height = 200, refs, top, read, note }) {
    const num = h('strong', { class: 'read-num' });
    const at = h('span', { class: 'muted' });
    const show = (i) => { num.textContent = gb(points[i].v); at.textContent = when(points[i].at); };
    show(points.length - 1);
    const card = h('section', { class: 'card' }, h('h2', null, title), h('p', { class: 'read' }, num, at));
    if (points.length > 1) {
      const chart = lineChart({
        points, domain, refs, height, label: t('health.chartLabel', { title }),
        max: top ?? Math.max(1, ...refs.map((r) => r.v), ...points.map((p) => p.v)) * 1.1,
        valueText: (i) => t(read, { size: gb(points[i].v), when: when(points[i].at) }), onRead: show,
      });
      charts.push(chart);
      card.append(chart.el);
    } else card.append(h('p', { class: 'muted' }, t('health.onePoint')));
    if (note) card.append(h('p', null, note));
    if (points.length > 1) card.append(tableDetails(title, points));
    return card;
  }

  function tableDetails(title, points) {
    const det = h('details', {
      ontoggle: () => {
        if (!det.open || det.querySelector('table')) return;
        det.append(h('div', { class: 'table-wrap health-table', tabindex: '0', role: 'region', 'aria-label': title }, h('table', { class: 'tbl' },
          h('thead', null, h('tr', null, h('th', { scope: 'col' }, t('health.colWhen')), h('th', { scope: 'col', class: 'r' }, title))),
          h('tbody', null, [...points].reverse().map((p) => h('tr', null, h('td', null, when(p.at)), h('td', { class: 'r num' }, gb(p.v))))))));
      },
    }, h('summary', null, t('health.table')));
    return det;
  }

  function growth(g, c) {
    const sec = h('section', null, h('h2', null, t('health.growth')));
    const say = (key) => { sec.append(h('p', { class: 'muted' }, t(key))); return sec; };
    if (!c.measures && !g.dates.length) return say('health.noMeasure');
    if (g.dates.length < 2) return say('health.fewSizes');
    const pick = (id, key, value, off, change) => h('label', { class: 'health-date', for: id }, t(key),
      h('select', { class: 'input', id, onchange: (e) => change(e.target.value) }, g.dates.map((x) => h('option', { value: x, selected: x === value, disabled: off(x) }, when(x)))));
    sec.append(h('div', { class: 'health-dates' },
      pick('health-from', 'health.from', g.from, (x) => x >= g.to, (v) => load({ from: v, to: g.to })),
      pick('health-to', 'health.to', g.to, (x) => x <= g.from, (v) => load({ from: g.from, to: v }))));
    if (!g.items.length) return say('health.noGrowth');
    sec.append(h('ul', { class: 'mem-servers' }, g.items.map((i) => h('li', { class: 'health-row' },
      h('h3', { class: 'item-name' }, baseName(i.path) + ' ', i.before === null ? h('span', { class: 'chip' }, t('health.new')) : null),
      h('span', { class: 'num strong' }, '+' + formatBytes(i.delta)),
      h('code', { class: 'path' }, parentOf(i.path)),
      h('span', { class: 'num small muted' }, t('health.nowSize', { size: formatBytes(i.after) }))))));
    return sec;
  }

  const byType = (list) => h('details', null, h('summary', null, t('health.byType')), h('ul', { class: 'mem-servers' }, list.map((x) => h('li', { class: 'health-row' },
    h('span', null, TYPES[x.type] ? t(TYPES[x.type]) : x.type), h('span', { class: 'num' }, x.bytes ? formatBytes(x.bytes) : t('health.noSize'))))));

  function routine(a, c) {
    const sec = h('section', null, h('h2', null, t('health.routine')));
    const row = (label, b, hint) => (b.count ? h('li', { class: 'health-row' }, h('h3', null, label), h('span', { class: 'num strong' }, formatBytes(b.bytes)), hint ? h('p', { class: 'small muted' }, hint) : null) : null);
    if (a.byType.length) {
      if (a.removed.count + a.trash.count + a.docker.count) {
        sec.append(h('ul', { class: 'mem-servers' }, row(t('health.removed'), a.removed), row(t('health.trash'), a.trash, t('health.trashHint')), row(t('health.inDocker'), a.docker, t('health.inDockerHint'))));
      }
      sec.append(byType(a.byType));
    } else if (c.remover) sec.append(h('p', { class: 'muted' }, t('health.noActions')));
    if (a.simulated) sec.append(h('p', null, t('health.sim', { date: when(a.simulated.at), size: formatBytes(a.simulated.bytes) })), byType(a.simulated.byType));
    else if (!c.remover) sec.append(h('p', { class: 'muted' }, t('health.simOnly')));
    return sec;
  }

  if (cache[period]) paint(cache[period]);
  load();
  return root;
}
