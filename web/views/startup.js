// Tela Inicialização: o que abre com o Windows. Um item por vez, sempre com confirmação.
import { h, icon, clear } from '../lib/dom.js';
import { t, k } from '../i18n/index.js';
import { formatBytes } from '../lib/format.js';
import { confirmDialog } from './modal.js';

const FIRST = 6;
const GROUP = { optional: k('startup.group.optional'), yours: k('startup.group.yours'), keep: k('startup.group.keep'), security: k('startup.group.security') };
const SOURCE = {
  run: k('startup.source.run'), store: k('startup.source.store'), tasks: k('startup.source.tasks'),
  services: k('startup.source.services'), processes: k('startup.source.processes'), antivirus: k('startup.source.antivirus'),
};
// Entre os desligados, primeiro o que faz falta.
const ORDER = { on: ['optional', 'yours', 'keep', 'security'], off: ['security', 'keep', 'yours', 'optional'] };

const rank = (i) => (i.running ? (i.memory === null ? 1 : 0) : 2);
const byWeight = (a, b) => rank(a) - rank(b) || (b.memory || 0) - (a.memory || 0) || a.name.localeCompare(b.name, 'pt-BR');

export function renderStartup(ctx, param) {
  const st = ctx.state.startup ||= { data: null, loading: false, error: false, busy: null, filter: null, shown: null, open: new Set() };
  const filter = param === 'off' ? 'off' : 'on';
  if (st.filter !== filter) Object.assign(st, { filter, shown: null, open: new Set() });
  const reloadBtn = h('button', { class: 'btn', type: 'button', onclick: () => load({ fresh: true }) });
  const body = h('div');
  const root = h('section', { class: 'view', 'aria-labelledby': 'view-title' },
    h('div', { class: 'mem-head' }, h('h1', { id: 'view-title', tabindex: '-1' }, t('startup.title')), reloadBtn),
    h('p', { class: 'muted' }, t('startup.intro')), body);
  const current = () => ctx.state.route === 'startup';
  const focusTitle = () => document.getElementById('view-title')?.focus({ preventScroll: true });

  async function load({ focus = false, fresh = false } = {}) {
    if (st.loading || st.busy) return;
    st.loading = true;
    paint();
    let data = null;
    try { data = await ctx.api.startup(fresh); } catch { /* mostra o erro abaixo */ }
    st.loading = false;
    st.error = !data;
    if (data) Object.assign(st, { data, shown: null });
    if (!current()) return;
    if (root.isConnected) paint(); else ctx.render();
    if (focus || document.activeElement === document.body) focusTitle();
  }

  /** O item alterado fica no lugar até trocar o filtro ou atualizar. */
  function shownIds() {
    st.shown ||= new Set(st.data.items.filter((i) => i.enabled === (filter === 'on')).map((i) => i.id));
    return st.shown;
  }

  async function toggle(item, btn) {
    if (st.busy || st.loading) return;
    const on = !item.enabled;
    const ok = await confirmDialog({
      title: t(on ? 'startup.askOn' : 'startup.askOff', { name: item.name }),
      text: on ? t('startup.askOnText') : (item.advice === 'keep' ? t('startup.askKeep') + ' ' : '') + t('startup.askOffText', { effect: item.effect }),
      confirmLabel: t(on ? 'startup.turnOn' : 'startup.turnOff'), tone: 'primary', origin: btn,
    });
    if (!ok || st.busy || st.loading) return;
    st.busy = item.id;
    sync();
    let stale = false;
    try {
      await ctx.api.startupSet(item.id, on);
      item.enabled = on;
      ctx.toast(t(on ? 'startup.doneOn' : 'startup.doneOff', { name: item.name }));
    } catch (e) {
      stale = e.code === 'STALE_ITEM';
      ctx.toast(stale ? t('startup.stale') : t('startup.failed', { name: item.name }));
    }
    st.busy = null;
    if (stale) { load({ focus: true, fresh: true }); return; }
    if (!root.isConnected) { if (current()) ctx.render(); return; }
    // Só os textos mudam: a lista não pula e o foco fica no botão.
    sync();
    if (btn.hidden) btn.closest('li').querySelector('summary').focus();
  }

  /** Botões, rótulos e contagens conforme o estado, sem redesenhar a lista. */
  function sync() {
    clear(reloadBtn).append(icon('refresh', st.loading ? 'spin' : ''), t('memory.refresh'));
    reloadBtn.hidden = !st.data;
    reloadBtn.toggleAttribute('aria-disabled', false);
    if (st.loading || st.busy) reloadBtn.setAttribute('aria-disabled', 'true');
    if (!st.data) return;
    const on = st.data.items.filter((i) => i.enabled).length;
    for (const el of body.querySelectorAll('[data-count]')) el.textContent = el.dataset.count === 'on' ? t('startup.filterOn', { n: on }) : t('startup.filterOff', { n: st.data.items.length - on });
    for (const li of body.querySelectorAll('[data-startup]')) {
      const item = st.data.items.find((i) => i.id === li.dataset.startup);
      li.querySelector('.st-effect').textContent = t(item.enabled ? 'startup.effectOn' : 'startup.effectOff');
      const b = li.querySelector('.st-toggle');
      if (!b) continue;
      const mine = st.busy === item.id;
      b.textContent = mine ? t(item.enabled ? 'startup.turningOff' : 'startup.turningOn') : t(item.enabled ? 'startup.off' : 'startup.on');
      b.setAttribute('aria-label', t('startup.actionFor', { action: b.textContent, name: item.name }));
      if (st.busy || st.loading) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
      // Proteção religada não volta a oferecer "Desligar".
      b.hidden = !mine && item.advice === 'security' && item.enabled;
    }
  }

  function row(item) {
    const label = item.guide ? t(item.enabled ? 'startup.howOff' : 'startup.howOn') : t('item.details');
    return h('li', { class: 'st-row', 'data-startup': item.id },
      h('div', { class: 'st-main' },
        h('h3', null, item.name),
        item.publisher ? h('p', { class: 'small muted' }, item.publisher) : null,
        h('p', null, item.what),
        h('p', null, h('strong', { class: 'st-effect' }), ' ', item.effect),
        item.byPolicy ? h('p', null, t('startup.byPolicy')) : null),
      item.running ? h('span', { class: 'num' }, item.memory === null ? t('startup.open') : t('startup.memory', { size: formatBytes(item.memory) })) : null,
      item.canToggle ? h('button', { class: 'btn st-toggle', type: 'button', onclick: (e) => toggle(item, e.currentTarget) }) : null,
      h('details', { class: 'steps' },
        h('summary', null, label, h('span', { class: 'sr' }, ' ' + item.name)),
        h('div', { class: 'more-body' },
          item.guide ? h('ol', null, item.guide.steps.map((s) => h('li', null, s))) : null,
          h('code', { class: 'path-full' }, item.detail),
          item.scope === 'machine' && item.kind === 'run' ? h('p', { class: 'small muted' }, t('startup.allUsers')) : null)));
  }

  function group(advice, items) {
    const all = st.open.has(advice);
    const list = [
      advice === 'yours' && filter === 'on' ? h('p', { class: 'muted st-hint' }, t('startup.yoursHint')) : null,
      h('ul', { class: 'mem-servers' }, (all ? items : items.slice(0, FIRST)).map(row)),
      items.length > FIRST ? h('button', {
        class: 'btn', type: 'button', 'aria-expanded': String(all), 'data-more': advice,
        onclick: () => {
          if (all) st.open.delete(advice); else st.open.add(advice);
          const sec = group(advice, items);
          const fold = sec.querySelector('.st-fold');
          if (fold) fold.open = true;
          body.querySelector(`[data-group="${advice}"]`).replaceWith(sec);
          sync();
          sec.querySelector('[data-more]').focus({ preventScroll: true });
        },
      }, t(all ? 'memory.less' : 'memory.more', { n: items.length - FIRST })) : null];
    const title = h('h2', null, t(GROUP[advice]));
    // Recolhido só entre os ligados: o que recomendamos deixar não precisa de atenção.
    const folded = filter === 'on' && (advice === 'keep' || advice === 'security');
    return h('section', { class: 'group', 'data-group': advice }, folded ? h('details', { class: 'st-fold' }, h('summary', null, icon('next'), title), list) : [title, list]);
  }

  function paint() {
    clear(body);
    if (!st.data) {
      body.append(st.error && !st.loading
        ? h('div', { class: 'card empty' }, h('p', { class: 'error', role: 'alert' }, t('startup.error')), h('button', { class: 'btn', type: 'button', onclick: () => load({ focus: true }) }, icon('refresh'), t('action.retry')))
        : h('div', { class: 'banner', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), t('startup.loading')));
      sync();
      return;
    }
    const link = (value, href) => h('a', { class: 'btn', href, 'data-count': value, 'aria-current': filter === value ? 'page' : null });
    body.append(h('nav', { class: 'st-filter', 'aria-label': t('startup.filter') }, link('on', '#/startup'), link('off', '#/startup/off')));
    const warn = st.error ? t('startup.refreshError') : st.data.failed.length ? t('startup.partial', { list: st.data.failed.map((f) => t(SOURCE[f])).join(', ') }) : null;
    if (warn) body.append(h('div', { class: 'banner banner-warn group', role: 'status' }, icon('alert-triangle'), h('p', null, warn)));
    const ids = shownIds();
    const shown = st.data.items.filter((i) => ids.has(i.id)).sort(byWeight);
    if (!shown.length) body.append(h('p', { class: 'muted group' }, t(filter === 'on' ? 'startup.noneOn' : 'startup.noneOff')));
    for (const a of ORDER[filter]) {
      const items = shown.filter((i) => i.advice === a);
      if (items.length) body.append(group(a, items));
    }
    sync();
  }

  paint();
  if (!st.data && !st.loading && !st.error) queueMicrotask(() => load());
  return root;
}
