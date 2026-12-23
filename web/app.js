import { createApi } from './lib/api.js';
import { createMockApi } from './lib/mock-api.js';
import { h, icon, clear, append } from './lib/dom.js';
import { t } from './i18n/index.js';
import { formatBytes } from './lib/format.js';
import { measureFraction } from './lib/measure.js';
import { inUseBadge, measureText } from './views/parts.js';
import { createSelection, indexItems, selectionTotals, PICKS } from './lib/selection.js';
import { createAnnouncer } from './lib/live.js';
import { renderSummary } from './views/summary.js';
import { renderMap } from './views/map.js';
import { renderCategory } from './views/category.js';
import { renderScan, renderLarge } from './views/scan.js';
import { renderClean, finish } from './views/clean.js';
import { renderMemory } from './views/memory.js';
import { renderStartup } from './views/startup.js';
import { renderHealth } from './views/health.js';
import { openCleanModal, confirmDialog } from './views/modal.js';

// ---------- token ----------
function readToken() {
  const m = /(?:^#|&)t=([^&]+)/.exec(location.hash);
  let tok = m ? decodeURIComponent(m[1]) : null;
  if (tok) {
    try { sessionStorage.setItem('folga.t', tok); } catch { /* sem sessionStorage */ }
    history.replaceState(null, '', location.pathname + location.search);
  } else {
    try { tok = sessionStorage.getItem('folga.t'); } catch { tok = null; }
  }
  return tok;
}

const query = new URLSearchParams(location.search);
const token = readToken();
const useMock = !token && query.get('mock') === '1';
const api = token ? createApi(token) : useMock ? createMockApi({ adminDeclined: query.get('admin') === 'declined', health: query.get('health') }) : null;

// ---------- tema ----------
function applyTheme(theme) {
  if (theme) document.documentElement.dataset.theme = theme;
}
function effectiveTheme() {
  return document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
}
function toggleTheme() {
  const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  try { localStorage.setItem('folga.theme', next); } catch { /* sem localStorage */ }
  renderTop();
}

// ---------- estado ----------
const app = document.getElementById('app');
const mainEl = document.getElementById('main');
const navEl = document.getElementById('nav');
const topEl = document.getElementById('top');
const selbarEl = document.getElementById('selbar');
const toastEl = document.getElementById('toast');
const announcer = createAnnouncer(document.getElementById('live'));

const selection = createSelection();
const ctx = {
  api,
  selection,
  index: new Map(),
  cleanups: [],
  view: {},
  state: {
    route: 'summary', param: null, cleanup: null, cleanupError: false, measure: null, drives: null, job: null,
    scan: { status: 'idle', path: null, rootPath: null, progress: null, partial: false, unreadable: 0, error: null, admin: false },
    canElevate: false, mapPath: null,
  },
  announce: (m) => announcer.announce(m),
};

// ---------- destino e seleção ----------
/** Arquivo ou pasta do mapa, no formato dos itens de limpeza. */
const picks = new Map();
/** Pergunta ao servidor o que está em uso, guarda no item e põe o selo na linha. */
ctx.checkInUse = async (ids, fresh = false) => {
  if (!ids.length) return;
  let found;
  try { found = (await api.inUse(ids, fresh)).items; } catch { return; } // a limpeza confere de novo
  for (const id of ids) {
    const item = ctx.index.get(id)?.item;
    if (!item) continue;
    item.inUse = found[id] || null;
    const row = [...mainEl.querySelectorAll('input.chk[data-item]')].find((c) => c.dataset.item === id)?.closest('.row, .tr-pick');
    row?.querySelector('.badge-inuse')?.remove();
    if (item.inUse) row?.querySelector('.row-name, .file-name')?.append(inUseBadge(item.inUse));
  }
};
ctx.pick = (x) => {
  const item = { inUse: picks.get(x.id)?.inUse || null, id: x.id, name: x.name, size: x.size, paths: [x.path], risk: 'medium', action: x.locked ? 'locked' : 'clean', regenerable: false, needsAdmin: false, pick: true };
  picks.set(x.id, item);
  ctx.index.set(x.id, { item, category: { id: PICKS } });
  return item;
};
ctx.syncChecks = () => {
  mainEl.querySelectorAll('input.chk[data-item]').forEach((c) => { c.checked = selection.has(c.dataset.item); });
  ctx.updateSelBar();
};

// Shift+clique marca o intervalo; Ctrl+A, tudo o que está na tela; Delete abre a confirmação.
let lastCheck = null;
mainEl.addEventListener('click', (e) => {
  const c = e.target.closest?.('input.chk[data-item]');
  if (!c) return;
  if (e.shiftKey && lastCheck?.isConnected) {
    const all = [...mainEl.querySelectorAll('input.chk[data-item]')];
    const [from, to] = [all.indexOf(lastCheck), all.indexOf(c)].sort((x, y) => x - y);
    for (const x of all.slice(from, to + 1)) { if (!c.checked) selection.remove(x.dataset.item); else if (x === c || !ctx.index.get(x.dataset.item)?.item.inUse) selection.add(x.dataset.item); }
    ctx.syncChecks();
  }
  lastCheck = c;
});
ctx.lockedToast = () => toast(t('pick.locked'));
document.addEventListener('keydown', (e) => {
  if (app.inert || e.defaultPrevented && e.key !== 'Delete' || e.target.closest?.('input:not(.chk), select, textarea, pre')) return;
  if (e.key === 'a' && (e.ctrlKey || e.metaKey)) {
    const all = [...mainEl.querySelectorAll('input.chk[data-item]')];
    if (!all.length && ctx.state.route !== 'map') return;
    e.preventDefault();
    all.forEach((c) => { if (!ctx.index.get(c.dataset.item)?.item.inUse) selection.add(c.dataset.item); });
    ctx.syncChecks();
  } else if (e.key === 'Delete' && selection.size) { e.preventDefault(); ctx.openModal(document.activeElement); }
});

let toastTimer = null;
function toast(msg, stay = false, action = null) {
  clear(toastEl).append(h('span', null, msg), ...(action ? [action] : []));
  clearTimeout(toastTimer);
  if (!stay) toastTimer = setTimeout(() => { clear(toastEl); }, action ? 12000 : 6000);
}
ctx.toast = toast;

// ---------- roteamento ----------
function parseRoute() {
  const [r, p] = (location.hash.replace(/^#\/?/, '') || 'summary').split('/');
  const known = ['summary', 'map', 'cat', 'large', 'scan', 'clean', 'memory', 'startup', 'health'];
  return { route: known.includes(r) ? r : 'summary', param: p || null };
}

ctx.navigate = (hash) => { if (location.hash === hash) ctx.render({ focus: true }); else location.hash = hash; };

ctx.render = ({ focus = false } = {}) => {
  for (const fn of ctx.cleanups.splice(0)) fn();
  ctx.view = {};
  const { route, param } = ctx.state;
  const views = {
    summary: () => renderSummary(ctx), map: () => renderMap(ctx),
    cat: () => renderCategory(ctx, param), large: () => renderLarge(ctx), scan: () => renderScan(ctx), clean: () => renderClean(ctx),
    memory: () => renderMemory(ctx), startup: () => renderStartup(ctx, param), health: () => renderHealth(ctx, param),
  };
  const el = views[route]();
  clear(mainEl).append(el);
  const title = el.querySelector('#view-title');
  document.title = (title ? title.textContent + ' - ' : '') + t('app.title');
  renderNav();
  if (focus && title) title.focus({ preventScroll: false });
  if (focus) window.scrollTo(0, 0);
};

// A pasta aberta no mapa fica no estado do histórico, não na URL: o caminho traz o nome do usuário.
function restoreFolder() {
  if (history.state?.mapPath) ctx.state.mapPath = history.state.mapPath;
}

function onRoute() {
  Object.assign(ctx.state, parseRoute());
  if (ctx.state.route === 'map') { restoreFolder(); ctx.syncScan(); }
  ctx.render({ focus: true });
}

// ---------- navegação ----------
function renderTop() {
  const dark = effectiveTheme() === 'dark';
  append(clear(topEl), [
    h('span', { class: 'brand' }, icon('broom'), t('app.name')),
    api?.mock ? h('span', { class: 'badge risk-medium mock-badge' }, t('app.mock')) : null,
    h('button', { class: 'btn btn-icon', type: 'button', onclick: toggleTheme, 'aria-label': t(dark ? 'theme.toLight' : 'theme.toDark') }, icon(dark ? 'sun' : 'moon'))]);
}

function renderNav() {
  const { route, param } = ctx.state;
  const cur = (r) => (route === r ? 'page' : null);
  const cats = (ctx.state.cleanup?.categories || []).filter((c) => c.items.length);
  const link = (href, ic, label, current, cls = '', extra = null) =>
    h('a', { class: 'nav-link ' + cls, href, 'aria-current': current }, icon(ic), h('span', { class: 'nav-label' }, label), extra);
  clear(navEl).append(h('ul', { class: 'nav-list' },
    h('li', null, link('#/summary', 'home', t('nav.summary'), cur('summary'))),
    h('li', null, link('#/map', 'pie', t('nav.map'), cur('map'))),
    h('li', { class: 'nav-section' },
      h('p', { class: 'nav-heading' }, t('nav.cleanup')),
      h('ul', null, cats.map((c) => h('li', null, link('#/cat/' + c.id, 'folder', c.name, route === 'cat' && param === c.id ? 'page' : null, 'nav-sub', h('span', { class: 'num nav-size' }, formatBytes(c.size))))))),
    h('li', null, link('#/large', 'file', t('nav.large'), cur('large'))),
    h('li', null, link('#/scan', 'search', t('nav.scanShort'), cur('scan'))),
    h('li', null, link('#/memory', 'memory', t('nav.memory'), cur('memory'))),
    h('li', null, link('#/startup', 'power', t('nav.startup'), cur('startup'))),
    h('li', null, link('#/health', 'pulse', t('nav.health'), cur('health')))));
}

// ---------- barra de seleção ----------
ctx.updateSelBar = () => {
  clear(selbarEl);
  const { count, size } = selectionTotals(selection, ctx.index);
  selbarEl.hidden = count === 0;
  if (!count) return;
  selbarEl.append(h('div', { class: 'selbar-in', role: 'region', 'aria-label': t('selbar.label') },
    h('span', { class: 'selbar-text num' }, t('selbar.summary', { n: count, size: formatBytes(size) })),
    h('button', { class: 'btn', type: 'button', onclick: () => { selection.clear(); ctx.syncChecks(); } }, t('selbar.clear')),
    h('button', { class: 'btn btn-danger', type: 'button', onclick: (e) => ctx.openModal(e.currentTarget) }, icon('trash'), t('selbar.go'))));
};

ctx.openModal = async (origin) => {
  const ids = selection.ids().filter((id) => { const i = ctx.index.get(id)?.item; return i && (i.project || i.pick || i.inUse); });
  await ctx.checkInUse(ids, true);
  if (!app.inert) openCleanModal(ctx, origin);
};

// ---------- dados ----------
// O servidor só entrega o catálogo quando termina de medir (GET dá 409 NO_SCAN antes disso).
// Por isso: pedimos a medição (POST refresh), mostramos "Medindo… N de M" pelos eventos
// cleanup-progress e buscamos o resultado em cleanup-done (com um sondador de reserva).
let measurePoll = null;
function stopMeasurePoll() { clearInterval(measurePoll); measurePoll = null; }

ctx.updateMeasure = () => {
  const p = ctx.state.measure;
  for (const el of mainEl.querySelectorAll('[data-measure]')) {
    el.querySelector('.measure-text').textContent = measureText(p);
    el.querySelector('.bar').style.setProperty('--pct', measureFraction(p) * 100 + '%');
  }
  if (p?.total) ctx.announce(measureText(p));
};

async function loadCleanup(silent) {
  try {
    const d = await api.cleanup();
    ctx.state.cleanup = d;
    ctx.state.cleanupError = false;
    ctx.index = indexItems(d.categories);
    for (const [id, item] of picks) ctx.index.set(id, { item, category: { id: PICKS } });
    selection.reconcile(ctx.index);
    return d;
  } catch (e) {
    if (!silent && e.code !== 'NO_SCAN') ctx.state.cleanupError = true;
    return null;
  }
}

function paintCleanup() {
  ctx.updateSelBar();
  if (['summary', 'cat'].includes(ctx.state.route)) ctx.render();
  else renderNav();
}

ctx.refreshCleanup = async (remeasure = false, silent = false) => {
  if (remeasure) {
    if (ctx.state.measure) return;
    try {
      await api.cleanupRefresh();
    } catch {
      if (!silent) { ctx.state.cleanupError = true; paintCleanup(); }
      return;
    }
    ctx.state.cleanupError = false;
    ctx.state.measure = { done: 0, total: 0 };
    stopMeasurePoll();
    measurePoll = setInterval(async () => {
      const d = await loadCleanup(true);
      if (d && !d.categories.some((c) => c.scanning)) finishMeasure();
    }, 5000);
    paintCleanup();
    return;
  }
  await loadCleanup(silent);
  paintCleanup();
};

async function finishMeasure(failed = false) {
  if (!ctx.state.measure) return;
  stopMeasurePoll();
  ctx.state.measure = null;
  await loadCleanup(false);
  if (!ctx.state.cleanup || failed) ctx.state.cleanupError = true;
  paintCleanup();
}

ctx.refreshDrives = async () => {
  try { ctx.state.drives = await api.drives(); } catch { /* sem unidades */ }
  if (['summary', 'scan', 'map'].includes(ctx.state.route)) ctx.render();
};

// Depois de um reload: o servidor pode estar medindo o catálogo ou ter uma varredura pronta.
async function resumeServerState() {
  try {
    const m = await api.cleanupStatus();
    if (m.running && !ctx.state.measure) {
      ctx.state.measure = { done: m.progress?.done || 0, total: m.progress?.total || 0, pending: m.progress?.pending || [] };
      stopMeasurePoll();
      measurePoll = setInterval(async () => {
        const st = await api.cleanupStatus().catch(() => null);
        if (st && !st.running) finishMeasure(!!st.error);
      }, 5000);
      paintCleanup();
    }
  } catch { /* servidor antigo: segue sem */ }
}

ctx.syncScan = async () => {
  if (ctx.state.scan.status !== 'idle') return;
  try {
    const st = await api.scanStatus();
    ctx.state.canElevate = !!st.canElevate;
    if (st.state === 'idle' || ctx.state.scan.status !== 'idle') return;
    ctx.state.scan = {
      status: st.state, path: st.root, rootPath: st.root, progress: st.progress, partial: !!st.partial,
      unreadable: st.progress?.unreadable || 0, error: null, admin: !!st.admin, stale: st.stale || null,
    };
    if (ctx.state.route === 'map') ctx.render();
  } catch { /* sem estado de varredura */ }
};

// ---------- varredura ----------
ctx.startScan = async (path, { admin = false } = {}) => {
  const prev = { scan: ctx.state.scan, mapPath: ctx.state.mapPath };
  let root = path;
  try {
    const r = await api.scan(path, { admin });
    root = r.root || path; // o nome de verdade da pasta
    // a leitura que já andava continua a mesma, só mais rápida
    if (r.boost) { ctx.state.scan.admin = true; ctx.render(); return null; }
  } catch (e) {
    const msg = e.code === 'SCAN_RUNNING' ? t('error.scanRunning') : e.code === 'BAD_REQUEST' ? t('error.badPath') : e.message;
    toast(msg);
    return msg;
  }
  ctx.state.scan = { status: 'running', path: root, rootPath: root, progress: null, partial: false, unreadable: 0, error: null, admin, prev: admin ? prev : null };
  if (!admin) ctx.state.mapPath = null;
  ctx.navigate('#/map');
  return null;
};

ctx.cancelScan = async () => {
  try { await api.cancelScan(); } catch (e) { toast(e.message); }
};

// ---------- ações de itens ----------
ctx.copyText = async (text, btn, key) => {
  try {
    await navigator.clipboard.writeText(text);
    toast(t('item.copied'));
    if (btn) { btn.dataset.copied = '1'; setTimeout(() => delete btn.dataset.copied, 1500); }
  } catch { toast(t('item.copyFailed')); }
};

ctx.openItem = async (item, kind) => {
  try { await api.open(item.id, kind); toast(t('item.opened')); } catch (e) { toast(e.message); }
};

ctx.emptyBin = async (btn, job) => {
  const ok = await confirmDialog({ title: t('bin.title'), text: t('bin.text'), confirmLabel: t('bin.confirm'), origin: btn });
  if (!ok) return;
  toast(t('bin.running'), true);
  if (btn) btn.disabled = true;
  try {
    const { freed } = await api.emptyBin();
    toast(t('clean.binEmptied', { size: formatBytes(freed) }));
    if (job) {
      job.binEmptied = freed;
      if (job.result?.drive) job.result.drive.free += freed;
      ctx.render();
    }
    ctx.refreshCleanup(false, true);
    ctx.state.drives = await api.drives().catch(() => ctx.state.drives);
  } catch (e) { toast(e.message); } finally { if (btn) btn.disabled = false; }
};

// ---------- limpeza ----------
ctx.startClean = async (items) => {
  const meta = new Map();
  for (const x of items) {
    const e = ctx.index.get(x.id);
    if (e) meta.set(x.id, { name: e.item.name, project: e.item.project && !e.item.name.includes(e.item.project.name) ? e.item.project.name : null, size: e.item.size, mode: x.mode, confirmPermanent: x.confirmPermanent, confirmInUse: x.confirmInUse, needsAdmin: e.item.needsAdmin });
  }
  try {
    const r = await api.clean(items);
    const inPlace = ['map', 'large'].includes(ctx.state.route);
    const job = { jobId: r.jobId, plan: r.plan, meta, status: new Map(), result: null, binEmptied: 0, inPlace, from: inPlace ? '#/' + ctx.state.route : null };
    ctx.state.job = job;
    selection.clear(); // já está sendo limpo: não sobra nada marcado
    ctx.syncChecks();
    if (!inPlace) { ctx.navigate('#/clean'); return; }
    // no mapa a pessoa continua onde está; a tela de resultado só abre se algo falhar
    toast(t('clean.running'), true);
    const poll = setInterval(async () => {
      if (job.result) { clearInterval(poll); return; }
      const st = await api.job(job.jobId).catch(() => null);
      if (st?.status === 'done') { clearInterval(poll); finish(ctx, job); }
    }, 1500);
  } catch (e) {
    toast(e.code === 'STALE_ITEM' ? t('error.stale') : e.message);
    if (e.code === 'STALE_ITEM') ctx.refreshCleanup(true);
  }
};

/** Fim de uma limpeza: no mapa, troca os números ali mesmo; nas outras telas, mostra o resultado. */
ctx.cleaned = async (job) => {
  ctx.refreshDrives();
  if (!job.inPlace) { if (ctx.state.route === 'clean') ctx.render({ focus: true }); return; }
  const r = job.result;
  for (const i of r.items) if (i.status === 'done' && !i.reason) { picks.delete(i.itemId); ctx.index.delete(i.itemId); }
  if (r.items.some((i) => i.status === 'failed' || i.reason)) { ctx.navigate('#/clean'); return; }
  toast(t(r.movedToBin ? 'clean.inBin' : 'clean.gone', { size: formatBytes(r.freed) }), false, r.movedToBin ? h('button', { class: 'btn', type: 'button', onclick: (e) => ctx.emptyBin(e.currentTarget) }, t('item.emptyBin')) : null);
  ctx.view.reload?.();
};

ctx.retry = (ids, job) => ctx.startClean(ids.map((id) => ({ id, mode: job.meta.get(id)?.mode || 'trash', confirmPermanent: job.meta.get(id)?.confirmPermanent, confirmInUse: job.meta.get(id)?.confirmInUse })));
ctx.drop = (meta) => { for (const id of meta.keys()) selection.remove(id); ctx.updateSelBar(); };

// ---------- eventos do servidor ----------
function onEvent(name, d) {
  const s = ctx.state.scan;
  // o servidor leu o disco sozinho ao abrir: pega o estado inteiro de lá
  if ((name === 'scan-done' || name === 'scan-progress') && s.status === 'idle') { ctx.syncScan(); return; }
  if (name === 'scan-boost') { s.admin = false; toast(t(d.declined ? 'scan.boostDeclined' : 'scan.boostFailed')); if (ctx.state.route === 'map') ctx.render(); return; }
  if (name === 'clean-done' && ctx.state.job?.inPlace && ctx.state.job.jobId === d.jobId) { finish(ctx, ctx.state.job); return; }
  if (name === 'scan-progress') s.progress = d;
  if (name === 'scan-done' && (d.declined || d.cancelled || (d.failed && s.admin))) {
    // UAC recusado ou leitura elevada que falhou: volta ao que havia antes
    const prev = s.prev;
    ctx.state.scan = prev?.scan || { status: 'idle', path: null, rootPath: null, progress: null, partial: false, unreadable: 0, error: null, admin: false };
    ctx.state.mapPath = prev?.mapPath || null;
    toast(t(d.declined ? 'scan.adminDeclined' : d.cancelled ? 'scan.cancelled' : 'scan.adminFailed')); // o toast já é role=status
    if (ctx.state.route === 'map') ctx.render();
  } else if (name === 'scan-done') {
    s.admin = !!d.admin; s.prev = null; s.status = 'done'; s.partial = !!d.partial; s.unreadable = d.unreadable || 0; s.progress = d; s.stale = d.stale || null;
    ctx.announce(t(d.partial ? 'scan.donePartial' : 'scan.done'));
    if (ctx.state.route === 'map') ctx.render();
  }
  if (name === 'cleanup-progress' && ctx.state.measure) { ctx.state.measure = { done: d.done, total: d.total, pending: d.pending || [] }; ctx.updateMeasure(); }
  if (name === 'cleanup-done') {
    const failed = d && d.ok === false;
    if (failed) toast(t('error.measureFailed', { msg: d.error || '' }));
    if (ctx.state.measure) finishMeasure(failed);
    else ctx.refreshCleanup(false, true);
  }
  ctx.view.onEvent?.(name, d);
}

// ---------- início ----------
function showNoToken() {
  clear(mainEl).append(h('section', { class: 'view' }, h('h1', { id: 'view-title', tabindex: '-1' }, t('noToken.title')), h('p', null, t('noToken.text'))));
  navEl.hidden = true;
}

function start() {
  renderTop();
  if (!api) { showNoToken(); return; }
  window.addEventListener('hashchange', onRoute);
  api.events(onEvent);
  Object.assign(ctx.state, parseRoute());
  restoreFolder();
  ctx.render();
  ctx.updateSelBar();
  ctx.refreshDrives();
  ctx.syncScan();
  // mostra o que o servidor já tem (se tiver) e pede uma medição nova por cima
  resumeServerState().then(() => ctx.refreshCleanup(false, true)).then(() => ctx.refreshCleanup(true));
}

start();
