// Tela Memória: commit e RAM, programas, servidores de desenvolvimento abertos, WSL/Docker e paginação.
import { h, icon } from '../lib/dom.js';
import { t, k } from '../i18n/index.js';
import { formatBytes, formatPercent } from '../lib/format.js';
import { confirmDialog } from './modal.js';
import { stepsDetails } from './parts.js';

const ALERT_AT = 0.85;
const FIRST = 6;
const timeFmt = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const listFmt = new Intl.ListFormat('pt-BR');
const agoFmt = new Intl.RelativeTimeFormat('pt-BR');
const mb = (bytes) => new Intl.NumberFormat('pt-BR').format(Math.round(bytes / 1024 ** 2));

function ago(iso, now = Date.now()) {
  const min = Math.max(0, Math.floor((now - new Date(iso)) / 60000));
  if (min < 1) return t('memory.justNow');
  if (min < 60) return agoFmt.format(-min, 'minute');
  return min < 2880 ? agoFmt.format(-Math.floor(min / 60), 'hour') : agoFmt.format(-Math.floor(min / 1440), 'day');
}

const stateOf = (ctx) => (ctx.state.memory ||= { data: null, loading: false, error: false, stopping: null, entered: false, open: new Set() });

/** Redesenha mantendo os passos abertos e o foco no mesmo controle (ou no de `key`); sem ele, no título. */
function repaint(ctx, key) {
  if (ctx.state.route !== 'memory') return;
  const main = document.getElementById('main');
  const active = document.activeElement;
  const inside = main.contains(active);
  const want = key ?? (inside ? active.dataset.focusKey : undefined);
  const opened = [...main.querySelectorAll('details[open]')].map((e) => e.dataset.steps);
  ctx.render();
  for (const e of main.querySelectorAll('details')) e.open = opened.includes(e.dataset.steps);
  if (!inside && key === undefined) return;
  const el = [...main.querySelectorAll('[data-focus-key]')].find((e) => e.dataset.focusKey === want) || main.querySelector('#view-title');
  el?.focus({ preventScroll: true });
}

async function load(ctx) {
  const m = stateOf(ctx);
  if (m.loading) { m.again = true; return; }
  m.loading = true;
  m.again = false;
  repaint(ctx);
  let data = null;
  try { data = await ctx.api.memory(); } catch { /* mostra o erro abaixo */ }
  m.loading = false;
  // algo mudou durante a leitura (um servidor saiu): esta já nasceu velha
  if (m.again) { load(ctx); return; }
  m.error = !data;
  if (data) m.data = data;
  repaint(ctx);
}

/** As duas últimas pastas: só a última (web, app, game) se repete entre projetos. */
const nameOf = (s) => s.folder?.split('\\').slice(1).slice(-2).join('\\') || s.kind;
const portsText = (s) => t('memory.ports', { n: s.ports.length, list: listFmt.format(s.ports.map(String)) });
const sortServers = (list) => [...list].sort((a, b) => b.canStop - a.canStop || b.memory - a.memory);

async function stop(ctx, s, btn) {
  const m = stateOf(ctx);
  if (m.stopping) return;
  const name = nameOf(s);
  const text = (s.openedByClaude ? t('memory.stopClaude') + ' ' : '') + (s.connections ? t('memory.stopInUse', { n: s.connections }) + ' ' : '')
    + t('memory.stopText', { kind: s.kind, ports: portsText(s), folder: s.folder || t('memory.noFolder') });
  if (!(await confirmDialog({ title: t('memory.stopTitle', { name }), text, confirmLabel: t('memory.stopConfirm'), origin: btn }))) return;
  m.stopping = s.id;
  let focus = 'stop-' + s.id;
  let reload = true;
  repaint(ctx, focus);
  try {
    await ctx.api.memoryStop(s.id);
    const list = sortServers(m.data.servers);
    const i = list.findIndex((x) => x.id === s.id);
    const next = list.slice(i + 1).find((x) => x.canStop) || list.slice(0, Math.max(0, i)).reverse().find((x) => x.canStop);
    focus = next ? 'stop-' + next.id : 'servers';
    m.data.servers = m.data.servers.filter((x) => x.id !== s.id);
    ctx.toast(t('memory.stopped', { name }));
  } catch (e) {
    const stale = e.code === 'STALE_SERVER' || e.code === 'SERVER_LOCKED';
    if (stale) focus = 'servers';
    else reload = false;
    ctx.toast(stale ? t('memory.stale') : t('memory.stopFailed', { name }));
  }
  m.stopping = null;
  repaint(ctx, focus);
  if (reload) load(ctx);
}

const bar = (fraction) => h('span', { class: 'bar', 'aria-hidden': 'true', vars: { '--pct': Math.min(100, Math.max(0, fraction * 100)) + '%' } }, h('span', { class: 'bar-fill' }));

/** Começo da lista e um botão que mostra o resto. */
function shorten(ctx, key, list) {
  const { open } = stateOf(ctx);
  const all = open.has(key);
  if (list.length <= FIRST) return { items: list, toggle: null };
  return {
    items: all ? list : list.slice(0, FIRST),
    toggle: h('button', {
      class: 'btn', type: 'button', 'aria-expanded': String(all), 'data-focus-key': 'more-' + key,
      onclick: () => { if (all) open.delete(key); else open.add(key); repaint(ctx); },
    }, t(all ? 'memory.less' : 'memory.more', { n: list.length - FIRST })),
  };
}

function numberCard(label, used, total, hint) {
  return h('div', { class: 'card drive' },
    h('p', { class: 'stat-label' }, label),
    h('p', { class: 'stat-num num' }, formatBytes(used)),
    h('p', null, t('memory.of', { total: formatBytes(total), pct: formatPercent(used / total) })),
    bar(used / total),
    hint ? h('p', { class: 'muted small' }, hint) : null);
}

function programs(ctx, d) {
  if (!d.programs.length) return h('p', { class: 'muted' }, t('memory.noPrograms'));
  const { items, toggle } = shorten(ctx, 'programs', d.programs);
  const row = (name, size) => h('tr', null, h('th', { scope: 'row' }, name), h('td', { class: 'r num' }, formatBytes(size)));
  const hidden = d.programs.slice(items.length).reduce((s, p) => s + p.commit, 0);
  return [
    h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' },
      h('caption', { class: 'sr' }, t('memory.programsTitle')),
      h('thead', { class: 'sr' }, h('tr', null, h('th', { scope: 'col' }, t('memory.program')), h('th', { scope: 'col' }, t('memory.commit')))),
      h('tbody', null, items.map((p) => row(p.name, p.commit)), row(t('memory.others'), d.others + hidden), row(t('memory.system'), d.system)))),
    toggle,
  ];
}

function serverRow(ctx, s) {
  const busy = stateOf(ctx).stopping === s.id;
  const name = nameOf(s);
  const note = !s.canStop ? t(s.lockReason === 'claude' ? 'memory.lockedClaude' : 'memory.locked') : s.openedByClaude ? t('memory.fromClaude') : null;
  return h('li', { class: 'mem-server' },
    h('div', null,
      h('h3', { class: 'item-name', title: s.folder }, name),
      h('p', { class: 'small' }, t('memory.serverLine', { kind: s.kind, ports: portsText(s), when: ago(s.startedAt) })),
      s.connections ? h('p', { class: 'small' }, t('memory.connections', { n: s.connections })) : null,
      note ? h('p', { class: 'small muted' }, note) : null),
    h('span', { class: 'num' }, formatBytes(s.memory)),
    s.canStop ? h('button', {
      class: 'btn', type: 'button', 'data-focus-key': 'stop-' + s.id, 'aria-disabled': busy ? 'true' : null,
      'aria-label': busy ? null : t('memory.stopLabel', { name, ports: portsText(s) }), onclick: (e) => stop(ctx, s, e.currentTarget),
    }, t(busy ? 'memory.stopping' : 'memory.stop')) : null);
}

function servers(ctx, d) {
  if (!d.servers.length) return h('p', { class: 'muted' }, t('memory.noServers'));
  const { items, toggle } = shorten(ctx, 'servers', sortServers(d.servers));
  return [h('ul', { class: 'mem-servers' }, items.map((s) => serverRow(ctx, s))), toggle];
}

const WSL_TEXT = { ok: k('memory.wsl.ok'), lower: k('memory.wsl.lower'), raise: k('memory.wsl.raise'), full: k('memory.wsl.full'), set: k('memory.wsl.set'), off: k('memory.wsl.off'), unknown: k('memory.wsl.unknown') };
const SOURCE_TEXT = { wslconfig: k('memory.wsl.fromConfig'), default: k('memory.wsl.fromDefault'), docker: k('memory.wsl.fromDocker') };
const PF_TEXT = { ok: k('memory.pf.ok'), raise: k('memory.pf.raise'), lower: k('memory.pf.lower'), enable: k('memory.pf.enable') };

/** O que colar no .wslconfig; vazio quando não há o que mudar ou quando o limite é do Docker (Hyper-V). */
function wslSnippet(w) {
  if (w.engine === 'hyper-v') return '';
  const blocks = [];
  if (w.recommendation.suggested) blocks.push(`[wsl2]\nmemory=${Math.round(w.recommendation.suggested / 1024 ** 3)}GB`);
  if (w.reclaimOff) blocks.push('[experimental]\nautoMemoryReclaim=gradual');
  return blocks.join('\n\n');
}

function howTo(key, steps, ...extra) {
  const el = stepsDetails({ guide: { steps } });
  el.dataset.steps = key;
  el.firstChild.dataset.focusKey = 'steps-' + key;
  el.append(...extra);
  return el;
}

function wslCard(ctx, w) {
  if (!w.installed) return null;
  const { level, suggested } = w.recommendation;
  const size = formatBytes(suggested);
  const snippet = wslSnippet(w);
  let steps = null;
  if (snippet) {
    steps = howTo('wsl', [t('memory.wsl.step1'), t(w.hasConfig ? 'memory.wsl.step2edit' : 'memory.wsl.step2new'), t('memory.wsl.step3'), t('memory.wsl.step4')],
      h('pre', { class: 'script', tabindex: '0', 'aria-label': t('memory.wsl.snippetLabel') }, snippet),
      h('button', { class: 'btn mem-copy', type: 'button', 'data-focus-key': 'copy-wsl', onclick: (e) => ctx.copyText(snippet, e.currentTarget) }, icon('copy'), t('memory.wsl.copy')));
  } else if (suggested) steps = howTo('wsl', [t('memory.wsl.stepDocker1'), t('memory.wsl.stepDocker2', { suggested: size }), t('memory.wsl.stepDocker3')]);
  return h('div', { class: 'card item' },
    h('h3', null, t('memory.wsl.title')),
    h('p', { class: 'strong' }, t(WSL_TEXT[level], { suggested: size })),
    w.used ? h('p', null, t('memory.wsl.usage', { held: formatBytes(w.held), used: formatBytes(w.used) })) : null,
    h('p', null, t('memory.wsl.ceiling', { ceiling: formatBytes(w.ceiling), source: t(SOURCE_TEXT[w.ceilingSource]) })),
    w.reclaimOff ? h('p', null, t('memory.wsl.reclaim')) : null,
    steps);
}

function pagefileCard(p) {
  const { level, suggested } = p.recommendation;
  const used = p.files.reduce((s, f) => s + f.used, 0);
  const steps = level === 'ok' ? [] : [t('memory.pf.step1'), t('memory.pf.step2'),
    level === 'enable' ? t('memory.pf.step3auto') : t('memory.pf.step3', { mb: mb(suggested) }), t('memory.pf.step4')];
  return h('div', { class: 'card item' },
    h('h3', null, t('memory.pf.title')),
    h('p', { class: 'strong' }, t(PF_TEXT[level], { suggested: formatBytes(suggested) })),
    p.mode === 'none' ? null : h('p', null, t(p.mode === 'auto' ? 'memory.pf.auto' : 'memory.pf.fixed', { size: formatBytes(p.size), used: formatBytes(used) })),
    steps.length ? h('p', null, t('memory.pf.admin')) : null,
    steps.length ? howTo('pagefile', steps) : null);
}

export function renderMemory(ctx) {
  const m = stateOf(ctx);
  const d = m.data;
  // entrar na tela lê de novo; os números antigos ficam até a leitura nova chegar
  if (!m.entered) { m.entered = true; queueMicrotask(() => load(ctx)); }
  ctx.cleanups.push(() => { if (ctx.state.route !== 'memory') m.entered = false; });
  const reload = (label) => h('button', { class: 'btn', type: 'button', 'data-focus-key': 'refresh', 'aria-disabled': m.loading ? 'true' : null, onclick: () => { if (!m.loading) load(ctx); } },
    icon('refresh', m.loading ? 'spin' : ''), label);
  return h('section', { class: 'view', 'aria-labelledby': 'view-title' },
    h('div', { class: 'mem-head' }, h('h1', { id: 'view-title', tabindex: '-1' }, t('memory.title')), d ? reload(t('memory.refresh')) : null),
    !d && !m.error ? h('div', { class: 'banner', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), t('memory.loading')) : null,
    !d && m.error ? h('div', { class: 'card empty' }, h('p', { class: 'error', role: 'alert' }, t('memory.error')), reload(t('action.retry'))) : null,
    d && m.error ? h('div', { class: 'banner banner-warn', role: 'status' }, icon('alert-triangle'), t('memory.refreshError', { time: timeFmt.format(new Date(d.generatedAt)) })) : null,
    d && d.commit.used / d.commit.limit >= ALERT_AT ? h('div', { class: 'banner banner-warn' }, icon('alert-triangle'), h('p', null, t('memory.alert'))) : null,
    d ? [
      h('div', { class: 'stats' },
        numberCard(t('memory.commit'), d.commit.used, d.commit.limit, t('memory.commitHint')),
        numberCard(t('memory.ram'), d.physical.used, d.physical.total)),
      h('div', { class: 'mem-cols' },
        h('section', null, h('h2', null, t('memory.programsTitle')), programs(ctx, d)),
        h('section', null, h('h2', { tabindex: '-1', 'data-focus-key': 'servers' }, t('memory.serversTitle')), servers(ctx, d))),
      h('h2', null, t('memory.guideTitle')),
      h('p', { class: 'muted' }, t('memory.guideIntro')),
      h('div', { class: 'stats' }, wslCard(ctx, d.wsl), pagefileCard(d.pagefile)),
    ] : null);
}
