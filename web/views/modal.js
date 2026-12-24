// Modal de confirmação (foco preso, Esc fecha, foco volta à origem).
import { h, icon, clear } from '../lib/dom.js';
import { t } from '../i18n/index.js';
import { formatBytes } from '../lib/format.js';
import { buildModel, canConfirm, buildRequest, isPermanent, DEFAULT_MODE, PICKS } from '../lib/selection.js';
import { inUseText, riskBadge } from './parts.js';

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [href], select, textarea, summary, pre[tabindex], [tabindex]:not([tabindex="-1"])';

export function openDialog({ title, body, footer, origin, wide = false }) {
  const app = document.getElementById('app');
  const root = document.getElementById('modal-root');
  const titleId = 'dlg-title-' + Math.random().toString(36).slice(2, 8);
  const dlg = h('div', { class: 'dialog' + (wide ? ' dialog-wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, tabindex: '-1' },
    h('h2', { id: titleId, class: 'dialog-title' }, title),
    h('div', { class: 'dialog-body' }, body),
    h('div', { class: 'dialog-footer' }, footer));
  const backdrop = h('div', { class: 'backdrop' }, dlg);
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    backdrop.remove();
    app.inert = false;
    if (origin && origin.isConnected) origin.focus();
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab') return;
    const els = [...dlg.querySelectorAll(FOCUSABLE)].filter((x) => x.offsetParent !== null || x === document.activeElement);
    if (!els.length) return;
    const first = els[0], last = els[els.length - 1];
    if (!dlg.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });
  document.addEventListener('keydown', onKey, true);
  app.inert = true;
  root.append(backdrop);
  (dlg.querySelector('[data-initial]') || dlg).focus();
  return { close, el: dlg };
}

export function confirmDialog({ title, text, confirmLabel, origin, tone = 'danger' }) {
  return new Promise((resolve) => {
    let answered = false;
    const answer = (v) => { if (!answered) { answered = true; resolve(v); } d.close(); };
    const d = openDialog({
      title, origin,
      body: h('p', null, text),
      footer: [
        h('button', { class: 'btn', type: 'button', 'data-initial': tone === 'danger' ? '' : null, onclick: () => answer(false) }, t('action.cancel')),
        h('button', { class: 'btn btn-' + tone, type: 'button', 'data-initial': tone === 'danger' ? null : '', onclick: () => answer(true) }, confirmLabel),
      ],
    });
    // Esc e clique fora fecham sem responder: resolve como falso.
    new MutationObserver((_, obs) => { if (!d.el.isConnected) { obs.disconnect(); if (!answered) { answered = true; resolve(false); } } }).observe(document.getElementById('modal-root'), { childList: true });
  });
}

/** Um destino para todos; o que não pode seguir o escolhido (só Lixeira, ou só de vez) aparece marcado. */
export function openCleanModal(ctx, origin) {
  const picked = ctx.selection.ids().map((id) => ctx.index.get(id)).filter((e) => e?.category.id === PICKS).map((e) => e.item);
  const cats = [
    ...(picked.length ? [{ id: PICKS, name: t('pick.group'), items: picked }] : []),
    ...(ctx.state.cleanup?.categories || []).filter((c) => c.items.length),
  ];
  const index = ctx.index;
  let dest = DEFAULT_MODE; // a escolha vale só para esta confirmação
  ctx.selection.setAll(dest);
  let withInUse = false; // o que está em uso só entra com um sim à parte
  const read = () => buildModel(ctx.selection, cats, index, withInUse);
  let model = read();

  if (!model.count && !model.inUse.items.length) {
    const e = openDialog({ title: t('modal.title'), origin, body: h('p', null, t('modal.empty')), footer: [h('button', { class: 'btn', type: 'button', 'data-initial': '', onclick: () => e.close() }, t('action.close'))] });
    return;
  }

  const all = () => [...model.groups.flatMap((g) => g.lines), ...model.admin.items, ...model.inUse.items];
  const canChoose = all().some((l) => l.canChoose);
  let ack = false;
  const confirm = h('button', { class: 'btn btn-danger', type: 'button', onclick: go }, icon('trash'), t('modal.confirm', { n: model.count, size: formatBytes(model.total) }));
  const list = h('div', { class: 'dlg-list' });
  const ackSlot = h('div', { class: 'ack-slot' });

  const target = canChoose
    ? h('fieldset', { class: 'mode' }, h('legend', { class: 'sr' }, t('modal.mode')),
      ['trash', 'delete'].map((m) => h('label', { class: 'mode-opt' },
        h('input', { type: 'radio', name: 'dest', value: m, checked: dest === m, onchange: () => { dest = m; ctx.selection.setAll(m); paint(); } }),
        h('span', null, t(m === 'trash' ? 'modal.optBin' : 'modal.optDelete')))))
    : all().every((l) => !l.permanent) ? h('p', { class: 'dest dest-trash' }, icon('trash'), t('modal.toBin')) : null;

  /** Com tudo indo para o destino escolhido, só a exceção leva selo. */
  function destBadge(it) {
    const perm = isPermanent(ctx.selection, it);
    if (perm === (canChoose && dest === 'delete')) return null;
    return h('span', { class: 'dest ' + (perm ? 'dest-perm' : 'dest-trash') }, icon(perm ? 'flame' : 'trash'), perm ? t('modal.permanent') : t('modal.toBin'));
  }

  function lineEl(line) {
    const it = line.item;
    const badge = destBadge(it);
    return h('li', { class: 'dlg-line' },
      h('div', { class: 'dlg-line-main' }, h('span', { class: 'dlg-name', title: it.paths?.[0] }, it.name), h('span', { class: 'num' }, formatBytes(it.size))),
      it.risk !== 'low' && !it.pick || badge ? h('div', { class: 'item-badges' }, it.risk !== 'low' && !it.pick ? riskBadge(it.risk) : null,
        badge) : null);
  }

  function paint() {
    model = read();
    clear(list).append(...model.groups.map((g) => h('section', { class: 'dlg-group', 'aria-label': g.category.name },
      h('h3', null, h('span', null, g.category.name), h('span', { class: 'num muted' }, formatBytes(g.subtotal))),
      h('ul', null, g.lines.map(lineEl)))));
    if (model.admin.items.length) list.append(adminSection());
    if (model.inUse.items.length) list.prepend(inUseSection());
    clear(confirm).append(icon('trash'), t('modal.confirm', { n: model.count, size: formatBytes(model.total) }));
    clear(ackSlot);
    if (model.needsAck) ackSlot.append(h('label', { class: 'ack' }, h('input', { type: 'checkbox', class: 'chk', checked: ack, onchange: (e) => { ack = e.target.checked; confirm.disabled = !canConfirm(model, ack); } }), h('span', null, t('modal.ack'))));
    confirm.disabled = !canConfirm(model, ack);
  }

  function inUseSection() {
    const { items, subtotal } = model.inUse;
    return h('section', { class: 'dlg-group', 'aria-label': t('inUse.title') },
      h('h3', null, h('span', null, icon('alert-triangle'), t('inUse.title')), h('span', { class: 'num muted' }, formatBytes(subtotal))),
      h('ul', null, items.map((l) => h('li', { class: 'dlg-line' },
        h('div', { class: 'dlg-line-main' }, h('span', { class: 'dlg-name', title: l.item.paths?.[0] }, l.item.name), h('span', { class: 'num' }, formatBytes(l.item.size))),
        h('span', { class: 'muted small' }, inUseText(l.item.inUse)), destBadge(l.item)))),
      h('label', { class: 'ack' }, h('input', { type: 'checkbox', class: 'chk', 'data-inuse': '', checked: withInUse, onchange: (e) => { withInUse = e.target.checked; paint(); list.querySelector('[data-inuse]')?.focus(); } }), h('span', null, t('inUse.confirm', { n: items.length }))));
  }

  function adminSection() {
    const pre = h('pre', { class: 'script', tabindex: '0', 'aria-label': t('modal.scriptLabel') });
    const copyBtn = h('button', { class: 'btn', type: 'button', hidden: true, onclick: (e) => ctx.copyText(pre.textContent, e.currentTarget) }, icon('copy'), t('item.copy'));
    pre.hidden = true;
    const showBtn = h('button', {
      class: 'btn', type: 'button', 'aria-expanded': 'false',
      onclick: async (e) => {
        const b = e.currentTarget;
        if (!pre.hidden) { pre.hidden = true; copyBtn.hidden = true; b.setAttribute('aria-expanded', 'false'); return; }
        try {
          const r = await ctx.api.adminScript(model.admin.items.map((l) => l.item.id));
          pre.textContent = r.script; pre.hidden = false; copyBtn.hidden = false; b.setAttribute('aria-expanded', 'true');
        } catch (err) { pre.textContent = err.message; pre.hidden = false; }
      },
    }, t('modal.viewScript'));
    return h('section', { class: 'dlg-group dlg-admin', 'aria-label': t('modal.adminTitle') },
      h('h3', null, h('span', null, icon('shield'), t('modal.adminTitle')), h('span', { class: 'num muted' }, formatBytes(model.admin.subtotal))),
      h('ul', null, model.admin.items.map(lineEl)),
      h('div', { class: 'item-actions' }, showBtn, copyBtn), pre);
  }

  async function go() {
    confirm.disabled = true;
    const items = buildRequest(ctx.selection, index, withInUse);
    d.close();
    await ctx.startClean(items);
  }

  paint();
  // tudo com volta: Enter confirma. Algo sai de vez: o foco começa em Cancelar.
  const safe = !all().some((l) => l.permanent);
  confirm.toggleAttribute('data-initial', safe);
  const d = openDialog({
    title: t('modal.title'), origin, wide: true,
    body: [target, list],
    footer: [ackSlot, h('button', { class: 'btn', type: 'button', 'data-initial': safe ? null : '', onclick: () => d.close() }, t('action.cancel')), confirm],
  });
}
