// Tela Memória: commit e RAM, programas, servidores de desenvolvimento abertos, WSL/Docker e paginação.
import { h, icon } from '../lib/dom.js';
import { t, k } from '../i18n/index.js';
import { formatBytes, formatPercent } from '../lib/format.js';
import { confirmDialog } from './modal.js';
import { stepsDetails } from './parts.js';

const ALERT_AT = 0.85;
const FIRST = 6;
const timeFmt = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const agoFmt = new Intl.RelativeTimeFormat('pt-BR');
const mb = (bytes) => new Intl.NumberFormat('pt-BR').format(Math.round(bytes / 1024 ** 2));

function ago(iso, now = Date.now()) {
  const min = Math.max(0, Math.floor((now - new Date(iso)) / 60000));
  if (min < 1) return t('memory.justNow');
  if (min < 60) return agoFmt.format(-min, 'minute');
  return min < 2880 ? agoFmt.format(-Math.floor(min / 60), 'hour') : agoFmt.format(-Math.floor(min / 1440), 'day');
}

const stateOf = (ctx) => (ctx.state.memory ||= { data: null, loading: false, error: false, stopping: null, entered: false, open: new Set() });

/** Redesenha e devolve o foco ao mesmo controle (ou ao de `key`); sem ele, ao título. */
function repaint(ctx, key) {
  if (ctx.state.route !== 'memory') return;
  const main = document.getElementById('main');
  const active = document.activeElement;
  const inside = main.contains(active);
  const want = key ?? (inside ? active.dataset.focusKey : undefined);
  ctx.render();
  if (!inside && key === undefined) return;
  const el = [...main.querySelectorAll('[data-focus-key]')].find((e) => e.dataset.focusKey === want) || main.querySelector('#view-title');
  el?.focus({ preventScroll: true });
}

async function load(ctx) {
  const m = stateOf(ctx);
  if (m.loading) return;
  m.loading = true;
  repaint(ctx);
  try { m.data = await ctx.api.memory(); m.error = false; } catch { m.error = true; }
  m.loading = false;
  repaint(ctx);
}

/** As duas últimas pastas: só a última (web, app, game) se repete entre projetos. */
const nameOf = (s) => s.folder?.split('\\').slice(1).slice(-2).join('\\') || s.kind;
const portsText = (s) => t('memory.ports', { n: s.ports.length, list: s.ports.join(', ') });
const connText = (n) => (n ? t('memory.connections', { n }) : t('memory.noConnections'));
const sortServers = (list) => [...list].sort((a, b) => b.canStop - a.canStop || b.memory - a.memory);

async function stop(ctx, s, btn) {
  const m = stateOf(ctx);
  if (m.stopping || m.loading) return;
  const name = nameOf(s);
  const text = (s.openedByClaude ? t('memory.stopClaude') + ' ' : '') + (s.connections ? t('memory.stopInUse', { n: s.connections }) + ' ' : '')
    + t('memory.stopText', { kind: s.kind, ports: portsText(s).toLowerCase(), folder: s.folder || t('memory.noFolder') });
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

function details(ctx, key, summary, body) {
  const open = stateOf(ctx).open;
  return h('details', { open: open.has(key), ontoggle: (e) => { if (e.currentTarget.open) open.add(key); else open.delete(key); } },
    h('summary', { 'data-focus-key': 'more-' + key }, summary), body);
}

function numberCard(label, used, total, hint) {
  return h('div', { class: 'card drive' },
    h('p', { class: 'stat-label' }, label),
    h('p', { class: 'stat-num num' }, formatBytes(used)),
    h('p', null, t('memory.of', { total: formatBytes(total), pct: formatPercent(used / total) })),
    bar(used / total),
    h('p', { class: 'muted small' }, hint));
}

function programs(ctx, d) {
  if (!d.programs.length) return h('p', { class: 'muted' }, t('memory.noPrograms'));
  const max = Math.max(1, ...d.programs.map((p) => p.commit));
  const row = (p) => h('tr', null,
    h('th', { scope: 'row' }, p.name, ' ', h('span', { class: 'muted small mem-count' }, t('memory.processes', { n: p.processes })), bar(p.commit / max)),
    h('td', { class: 'r num' }, formatBytes(p.commit)), h('td', { class: 'r num' }, formatBytes(p.workingSet)));
  const sum = (name, size) => h('tr', null, h('th', { scope: 'row', class: 'muted' }, name), h('td', { class: 'r num' }, formatBytes(size)), h('td', { class: 'r' }, '—'));
  const tail = [d.others.programs ? sum(t('memory.others', { n: d.others.programs }), d.others.commit) : null, sum(t('memory.system'), d.system)];
  const table = (caption, rows) => h('div', { class: 'table-wrap' }, h('table', { class: 'tbl' },
    h('caption', { class: 'sr' }, caption),
    h('thead', null, h('tr', null, h('th', { scope: 'col' }, t('memory.program')), h('th', { scope: 'col', class: 'r' }, t('memory.colCommit')), h('th', { scope: 'col', class: 'r' }, t('memory.colRam')))),
    h('tbody', null, rows)));
  const rest = d.programs.slice(FIRST);
  const more = t('memory.morePrograms', { n: rest.length });
  return [
    table(t('memory.programsTitle'), [d.programs.slice(0, FIRST).map(row), rest.length ? null : tail]),
    rest.length ? details(ctx, 'programs', more, table(more, [rest.map(row), tail])) : null,
  ];
}

function serverCard(ctx, s) {
  const busy = stateOf(ctx).stopping === s.id;
  const name = nameOf(s);
  return h('li', { class: 'card item' },
    h('div', { class: 'item-head' }, h('h3', { class: 'item-name' }, name), h('span', { class: 'num' }, formatBytes(s.memory))),
    h('div', { class: 'chips' }, h('span', { class: 'chip' }, s.kind), h('span', { class: 'chip' }, portsText(s))),
    h('p', { class: 'small' }, t('memory.opened', { when: ago(s.startedAt) }) + ' · ' + connText(s.connections)),
    s.openedByClaude && s.canStop ? h('p', { class: 'small' }, t('memory.fromClaude')) : null,
    s.folder ? h('code', { class: 'path-full' }, s.folder) : null,
    s.canStop
      ? h('div', { class: 'item-actions' }, h('button', {
        class: 'btn', type: 'button', 'data-focus-key': 'stop-' + s.id, 'aria-disabled': busy ? 'true' : null,
        'aria-label': busy ? null : t('memory.stopLabel', { name, ports: portsText(s).toLowerCase() }), onclick: (e) => stop(ctx, s, e.currentTarget),
      }, t(busy ? 'memory.stopping' : 'memory.stop')))
      : h('p', { class: 'small muted' }, t(s.lockReason === 'claude' ? 'memory.lockedClaude' : 'memory.locked')));
}

function servers(ctx, d) {
  if (!d.servers.length) return h('p', { class: 'muted' }, t('memory.noServers'));
  const all = sortServers(d.servers);
  const list = (items) => h('ul', { class: 'mem-list' }, items.map((s) => serverCard(ctx, s)));
  const rest = all.slice(FIRST);
  return [list(all.slice(0, FIRST)), rest.length ? details(ctx, 'servers', t('memory.moreServers', { n: rest.length }), list(rest)) : null];
}

const WSL_TEXT = { ok: k('memory.wsl.ok'), lower: k('memory.wsl.lower'), raise: k('memory.wsl.raise'), full: k('memory.wsl.full'), set: k('memory.wsl.set'), off: k('memory.wsl.off'), unknown: k('memory.wsl.unknown') };
const SOURCE_TEXT = { wslconfig: k('memory.wsl.fromConfig'), default: k('memory.wsl.fromDefault'), docker: k('memory.wsl.fromDocker') };
const PF_TEXT = { ok: k('memory.pf.ok'), raise: k('memory.pf.raise'), lower: k('memory.pf.lower'), enable: k('memory.pf.enable') };
const MODE_TEXT = { auto: k('memory.pf.auto'), fixed: k('memory.pf.fixed'), none: k('memory.pf.none') };

function guide(title, ...body) {
  return h('div', { class: 'card item guided' },
    h('div', { class: 'item-head' }, h('h3', { class: 'item-name' }, title), h('span', { class: 'badge' }, icon('info'), t('memory.guideOnly'))), body);
}

/** O que colar no .wslconfig; vazio quando não há o que mudar ou quando o teto é do Docker (Hyper-V). */
function wslSnippet(w) {
  if (w.engine === 'hyper-v') return '';
  const blocks = [];
  if (w.recommendation.suggested) blocks.push(`[wsl2]\nmemory=${Math.round(w.recommendation.suggested / 1024 ** 3)}GB`);
  if (w.reclaimOff) blocks.push('[experimental]\nautoMemoryReclaim=gradual');
  return blocks.join('\n\n');
}

function wslCard(ctx, w) {
  const title = t('memory.wsl.title');
  if (!w.installed) return guide(title, h('p', null, t('memory.wsl.none')));
  const { level, suggested } = w.recommendation;
  const snippet = wslSnippet(w);
  let steps = [];
  if (snippet) steps = [t('memory.wsl.step1'), t(w.hasConfig ? 'memory.wsl.step2edit' : 'memory.wsl.step2new'), t('memory.wsl.step3'), t('memory.wsl.step4')];
  else if (suggested) steps = [t('memory.wsl.stepDocker1'), t('memory.wsl.stepDocker2', { suggested: formatBytes(suggested) }), t('memory.wsl.stepDocker3')];
  return guide(title,
    w.running ? h('p', null, w.used ? t('memory.wsl.usage', { held: formatBytes(w.held), used: formatBytes(w.used) }) : t('memory.wsl.held', { held: formatBytes(w.held) })) : null,
    h('p', null, t('memory.wsl.ceiling', { ceiling: formatBytes(w.ceiling), source: t(SOURCE_TEXT[w.ceilingSource]) })),
    w.used ? bar(w.used / w.ceiling) : null,
    h('p', { class: 'strong' }, t(WSL_TEXT[level], { suggested: formatBytes(suggested) })),
    suggested ? h('p', { class: 'muted small' }, t('memory.wsl.measuredNow')) : null,
    w.reclaimOff ? h('p', null, t('memory.wsl.reclaim')) : null,
    steps.length ? stepsDetails({ guide: { steps } }) : null,
    snippet ? h('pre', { class: 'script', tabindex: '0', 'aria-label': t('memory.wsl.snippetLabel') }, snippet) : null,
    snippet ? h('div', { class: 'item-actions' }, h('button', { class: 'btn', type: 'button', 'data-focus-key': 'copy-wsl', onclick: (e) => ctx.copyText(snippet, e.currentTarget) }, icon('copy'), t('item.copy'))) : null,
    steps.length && w.usesDocker ? h('p', { class: 'muted small' }, t('memory.wsl.dockerNote')) : null);
}

function pagefileCard(p) {
  const { level, suggested } = p.recommendation;
  const steps = level === 'ok' ? [] : [t('memory.pf.step1'), t('memory.pf.step2'),
    level === 'enable' ? t('memory.pf.step3auto') : t('memory.pf.step3', { mb: mb(suggested) }), t('memory.pf.step4')];
  return guide(t('memory.pf.title'),
    h('p', { class: 'muted small' }, t('memory.pf.what')),
    h('p', null, t(MODE_TEXT[p.mode])),
    p.files.length ? h('ul', { class: 'paths' }, p.files.map((f) => h('li', null, h('code', { class: 'path-full' }, f.path), h('br'),
      t('memory.pf.file', { size: formatBytes(f.size), used: formatBytes(f.used), peak: formatBytes(f.peak) })))) : null,
    h('p', { class: 'strong' }, t(PF_TEXT[level], { suggested: formatBytes(suggested) })),
    steps.length ? stepsDetails({ guide: { steps } }) : null,
    steps.length ? h('p', { class: 'muted small' }, t('memory.pf.admin')) : null);
}

export function renderMemory(ctx) {
  const m = stateOf(ctx);
  const d = m.data;
  // entrar na tela lê de novo; os números antigos ficam até a leitura nova chegar
  if (!m.entered) { m.entered = true; queueMicrotask(() => load(ctx)); }
  ctx.cleanups.push(() => { if (ctx.state.route !== 'memory') m.entered = false; });
  const time = d ? timeFmt.format(new Date(d.generatedAt)) : '';
  const frac = d ? d.commit.used / d.commit.limit : 0;
  const reload = (label) => h('button', { class: 'btn', type: 'button', 'data-focus-key': 'refresh', 'aria-disabled': m.loading ? 'true' : null, onclick: () => load(ctx) },
    icon('refresh', m.loading ? 'spin' : ''), m.loading ? t('memory.reading') : label);
  return h('section', { class: 'view', 'aria-labelledby': 'view-title' },
    h('h1', { id: 'view-title', tabindex: '-1' }, t('memory.title')),
    h('p', { class: 'muted' }, t('memory.intro')),
    d ? h('div', { class: 'item-actions' }, reload(t('memory.refresh')), h('span', { class: 'muted small' }, t('memory.readAt', { time }))) : null,
    !d && !m.error ? h('div', { class: 'banner', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), t('memory.loading')) : null,
    !d && m.error ? h('div', { class: 'card empty' }, h('p', { class: 'error', role: 'alert' }, t('memory.error')), reload(t('action.retry'))) : null,
    d && m.error ? h('div', { class: 'banner banner-warn', role: 'status' }, icon('alert-triangle'), t('memory.refreshError', { time })) : null,
    d && frac >= ALERT_AT ? h('div', { class: 'banner banner-warn' }, icon('alert-triangle'), h('p', null, t('memory.alert', { pct: formatPercent(frac) }))) : null,
    d ? [
      h('div', { class: 'stats' },
        numberCard(t('memory.commit'), d.commit.used, d.commit.limit, t('memory.commitHint', { peak: formatBytes(d.commit.peak) })),
        numberCard(t('memory.ram'), d.physical.used, d.physical.total, t('memory.ramHint', { available: formatBytes(d.physical.available) }))),
      h('h2', null, t('memory.programsTitle')), programs(ctx, d),
      h('h2', { tabindex: '-1', 'data-focus-key': 'servers' }, t('memory.serversTitle')),
      h('p', { class: 'muted' }, t('memory.serversIntro')), servers(ctx, d),
      h('h2', null, t('memory.guideTitle')),
      h('p', { class: 'muted' }, t('memory.guideIntro')),
      h('div', { class: 'stats' }, wslCard(ctx, d.wsl), pagefileCard(d.pagefile)),
    ] : null);
}
