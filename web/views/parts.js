// Peças compartilhadas pelas telas: selo de risco, card de item, lista de categorias.
import { measureFraction } from '../lib/measure.js';
import { h, icon } from '../lib/dom.js';
import { t, k } from '../i18n/index.js';
import { formatBytes, formatRelative, middleEllipsis } from '../lib/format.js';
import { isSelectable } from '../lib/selection.js';
import { openMenu } from '../lib/menu.js';

const RISK_KEY = { low: k('risk.low'), medium: k('risk.medium'), high: k('risk.high') };
const RISK_ICON = { low: 'check-circle', medium: 'alert-triangle', high: 'octagon-x' };

export function riskBadge(risk) {
  return h('span', { class: 'badge risk-' + risk }, icon(RISK_ICON[risk] || 'info'), h('span', null, t(RISK_KEY[risk] || RISK_KEY.medium)));
}

export function adminChip() {
  return h('span', { class: 'badge badge-admin' }, icon('shield'), h('span', null, t('item.needsAdmin')));
}

const IN_USE = { session: k('inUse.session'), process: k('inUse.process'), linked: k('inUse.linked'), recent: k('inUse.recent'), unknown: k('inUse.unknown'), tracked: k('inUse.tracked'), unsaved: k('inUse.unsaved') };
const BADGE = { tracked: k('inUse.badgeTracked'), unsaved: k('inUse.badgeUnsaved') };
export const inUseText = (kind) => t(IN_USE[kind] || IN_USE.recent);
export function inUseBadge(kind) {
  return h('span', { class: 'badge risk-medium badge-inuse', title: inUseText(kind) }, icon('alert-triangle'), h('span', null, t(BADGE[kind] || k('inUse.badge'))), h('span', { class: 'sr' }, ': ' + inUseText(kind)));
}

export function pathText(p, max = 56) {
  return h('code', { class: 'path', title: p }, middleEllipsis(p, max));
}

export function lastUsedLine(item) {
  if (item.game) {
    return item.game.lastPlayed ? t('item.lastPlayed', { when: formatRelative(item.game.lastPlayed) }) : t('item.neverPlayed');
  }
  const d = item.lastUsed || item.project?.lastTouched;
  return d ? t('item.lastUsed', { when: formatRelative(d) }) : null;
}

/** Botões de um item guiado. */
export function guidedActions(ctx, item) {
  const g = item.guide || {};
  const out = [];
  if (item.id === 'system.recycle-bin') {
    out.push(h('button', { class: 'btn', type: 'button', onclick: (e) => ctx.emptyBin(e.currentTarget) }, icon('trash'), t('item.emptyBin')));
  }
  if (g.open?.kind === 'steam') {
    out.push(h('button', { class: 'btn', type: 'button', onclick: (e) => ctx.openItem(item, 'steam-uninstall', e.currentTarget) }, icon('external'), t('item.openSteam')));
  } else if (g.open?.kind === 'explorer') {
    out.push(h('button', { class: 'btn', type: 'button', onclick: (e) => ctx.openItem(item, 'explorer', e.currentTarget) }, icon('folder'), t('item.openExplorer')));
  }
  if (item.paths?.length && g.open?.kind !== 'explorer' && item.id !== 'system.recycle-bin' && item.id !== 'system.winsxs') {
    out.push(h('button', { class: 'btn', type: 'button', onclick: (e) => ctx.openItem(item, 'explorer', e.currentTarget) }, icon('folder'), t('item.openExplorer')));
  }
  if (g.copy) {
    out.push(h('button', { class: 'btn', type: 'button', onclick: (e) => ctx.copyText(g.copy, e.currentTarget) }, icon('copy'), t('item.copyCommand')));
  }
  return out;
}

export function stepsDetails(item) {
  const steps = item.guide?.steps || [];
  if (!steps.length) return null;
  return h('details', { class: 'steps' }, h('summary', null, t('item.steps')), h('ol', null, steps.map((s) => h('li', null, s))));
}

export function detailsBlock(item) {
  return h('details', { class: 'more' },
    h('summary', null, t('item.details')),
    h('div', { class: 'more-body' },
      h('p', { class: 'small' }, h('strong', null, t('item.whatLabel') + ' '), item.whatItIs),
      h('p', { class: 'muted small' }, t('item.pathsLabel')),
      h('ul', { class: 'paths' }, (item.paths || []).map((p) => h('li', null, h('code', { class: 'path-full' }, p)))),
      item.inUseBy?.length ? h('p', { class: 'small' }, t('item.inUseBy', { apps: item.inUseBy.join(', '), n: item.inUseBy.length })) : null,
      item.unreadable ? h('p', { class: 'small' }, t('item.unreadable')) : null));
}

export function checkbox(ctx, item) {
  const id = 'chk-' + item.id.replace(/[^\w-]/g, '_');
  const input = h('input', {
    type: 'checkbox', id, class: 'chk', checked: ctx.selection.has(item.id),
    'data-item': item.id,
    onchange: (e) => { if (e.target.checked) ctx.selection.add(item.id); else ctx.selection.remove(item.id); ctx.updateSelBar(); },
  });
  return h('label', { class: 'chk-wrap', for: id }, input, h('span', { class: 'sr' }, t('item.select', { name: item.name })));
}

/** Botão direito num arquivo ou pasta. */
export function fileMenu(ctx, e, item, origin) {
  e.preventDefault();
  const chosen = ctx.selection.has(item.id) && ctx.selection.size > 1;
  openMenu(e.clientX, e.clientY, [
    { label: t('item.openExplorer'), icon: 'folder', onclick: () => ctx.openItem(item, 'explorer') },
    { label: t('item.copyPath'), icon: 'copy', onclick: () => ctx.copyText(item.paths[0]) },
    { label: chosen ? t('pick.deleteMany', { n: ctx.selection.size }) : t('pick.delete'), icon: 'trash', danger: true, disabled: item.action === 'locked', why: item.action === 'locked' ? t('pick.locked') : null, onclick: () => {
      if (!ctx.selection.has(item.id)) { ctx.selection.clear(); ctx.selection.add(item.id); ctx.syncChecks(); }
      ctx.openModal(origin);
    } },
  ], origin);
}

/** Card de CleanupItem: tamanho, risco e o que se perde ao limpar; o que é e os caminhos ficam em Detalhes. */
export function itemCard(ctx, item, { after = true } = {}) {
  const selectable = isSelectable(item);
  const last = lastUsedLine(item);
  const guided = item.action === 'guided';
  const title = h('h3', { class: 'item-name' }, item.name);
  return h('li', { class: 'card item' + (guided ? ' guided' : ''), 'data-item': item.id },
    h('div', { class: 'item-head' },
      selectable ? checkbox(ctx, item) : h('span', { class: 'chk-wrap chk-off', 'aria-disabled': 'true', title: t(guided ? 'item.guidedWhy' : 'item.protectedWhy') }, icon('lock'), h('span', { class: 'sr' }, t(guided ? 'item.guidedWhy' : 'item.protectedWhy'))),
      title,
      h('div', { class: 'item-badges' }, item.inUse ? inUseBadge(item.inUse) : riskBadge(item.risk), item.needsAdmin ? adminChip() : null, last ? h('span', { class: 'muted small' }, last) : null),
      h('span', { class: 'num item-size' }, formatBytes(item.size))),
    after ? h('p', { class: 'item-text' }, h('strong', null, t('item.afterLabel') + ' '), item.afterCleaning) : null,
    guided ? h('div', { class: 'item-actions' }, guidedActions(ctx, item), stepsDetails(item)) : null,
    detailsBlock(item));
}

export function categoryRows(ctx, categories) {
  return h('ul', { class: 'cat-list' }, categories.map((c) => h('li', null, h('a', { class: 'cat-row', href: '#/cat/' + c.id },
    h('span', { class: 'cat-name' }, c.name),
    h('span', { class: 'num' }, formatBytes(c.size)),
    icon('next'),
    c.counts.admin || c.counts.decision ? h('span', { class: 'chips' },
      c.counts.admin ? h('span', { class: 'chip chip-admin' }, icon('shield'), t('chip.admin', { n: c.counts.admin })) : null,
      c.counts.decision ? h('span', { class: 'chip chip-decision' }, icon('alert-triangle'), t('chip.decision', { n: c.counts.decision })) : null) : null))));
}

/** Faixa "Medindo… N de M" com barra. Atualizada por ctx.updateMeasure sem redesenhar a tela. */
export function measureBanner(ctx) {
  const p = ctx.state.measure;
  const text = h('span', { class: 'measure-text' }, measureText(p));
  const bar = h('span', { class: 'bar', 'aria-hidden': 'true', vars: { '--pct': measureFraction(p) * 100 + '%' } }, h('span', { class: 'bar-fill' }));
  return h('div', { class: 'banner measure', 'data-measure': '', role: 'status' }, icon('refresh', 'spin'),
    h('div', { class: 'measure-body' }, text, bar, h('span', { class: 'muted small' }, t('summary.measuringHint'))));
}

export function measureText(p) {
  if (!(p && p.total)) return t('summary.loading');
  const pend = (p.pending || []).slice(0, 3).join(', ');
  return pend ? t('summary.measuringPending', { done: p.done, total: p.total, pending: pend }) : t('summary.measuring', { done: p.done, total: p.total });
}
