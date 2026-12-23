// Limpando (progresso por item) e resumo final.
import { h, icon, clear } from '../lib/dom.js';
import { t, k } from '../i18n/index.js';
import { formatBytes } from '../lib/format.js';

const REASON_KEY = {
  'in-use': k('reason.in-use'), 'access-denied': k('reason.access-denied'), 'not-found': k('reason.not-found'),
  'too-deep': k('reason.too-deep'), 'admin-declined': k('reason.admin-declined'), protected: k('reason.protected'), reparse: k('reason.reparse'),
  'outside-root': k('reason.outside-root'), versioned: k('reason.versioned'), 'project-in-use': k('reason.project-in-use'), 'would-be-permanent': k('reason.would-be-permanent'), 'command-failed': k('reason.command-failed'), timeout: k('reason.timeout'),
};
const STATUS_KEY = { pending: k('clean.status.pending'), running: k('clean.status.running'), done: k('clean.status.done'), failed: k('clean.status.failed'), skipped: k('clean.status.skipped') };
const STATUS_ICON = { pending: 'info', running: 'refresh', done: 'check-circle', failed: 'octagon-x', skipped: 'alert-triangle' };

export function reasonText(reason) {
  return t(REASON_KEY[reason] || k('reason.unknown'));
}

export function renderClean(ctx) {
  const job = ctx.state.job;
  const root = h('section', { class: 'view', 'aria-labelledby': 'view-title' });
  if (!job) {
    root.append(h('h1', { id: 'view-title', tabindex: '-1' }, t('nav.summary')), h('a', { class: 'btn', href: '#/summary' }, t('nav.summary')));
    return root;
  }
  return job.result ? renderResult(ctx, root, job) : renderRunning(ctx, root, job);
}

function renderRunning(ctx, root, job) {
  const list = h('ul', { class: 'progress-list' });
  const counter = h('p', { class: 'num', role: 'status' });
  const note = h('p', { class: 'banner', hidden: true }, icon('shield'), h('span', null));
  function paint() {
    const entries = [...job.meta.entries()];
    const finished = entries.filter(([id]) => ['done', 'failed', 'skipped'].includes(job.status.get(id)?.status)).length;
    counter.textContent = t('clean.progress', { done: finished, total: entries.length });
    clear(list);
    for (const [id, m] of entries) {
      const st = job.status.get(id)?.status || 'pending';
      list.append(h('li', { class: 'prog prog-' + st }, icon(STATUS_ICON[st], st === 'running' ? 'spin' : ''), h('span', { class: 'prog-name' }, m.name, m.project ? h('span', { class: 'muted small prog-project' }, ' (' + m.project + ')') : null), h('span', { class: 'muted small' }, t(STATUS_KEY[st]))));
    }
    const adminLeft = entries.filter(([, m]) => m.needsAdmin).some(([id]) => ['pending', 'running'].includes(job.status.get(id)?.status || 'pending'));
    const normalLeft = entries.filter(([, m]) => !m.needsAdmin).some(([id]) => ['pending', 'running'].includes(job.status.get(id)?.status || 'pending'));
    note.hidden = !(adminLeft && !normalLeft);
    note.lastChild.textContent = t('clean.waitingAdmin');
    ctx.announce(counter.textContent);
  }
  paint();
  ctx.view.onEvent = (name, d) => {
    if (d.jobId !== job.jobId) return;
    if (name === 'clean-progress') { job.status.set(d.itemId, { status: d.status, reason: d.reason }); paint(); }
    if (name === 'clean-done') finish(ctx, job);
  };
  const poll = setInterval(async () => {
    try { const r = await ctx.api.job(job.jobId); if (r.status === 'done') finish(ctx, job); } catch { /* tenta de novo */ }
  }, 1500);
  ctx.cleanups.push(() => clearInterval(poll));
  root.append(h('h1', { id: 'view-title', tabindex: '-1' }, t('clean.running')), counter, note, list);
  return root;
}

let finishing = false;
export async function finish(ctx, job) {
  if (finishing || job.result) return;
  finishing = true;
  try {
    job.result = await ctx.api.job(job.jobId);
    ctx.state.cleanup && ctx.refreshCleanup(false, true);
    ctx.drop(job.meta);
    ctx.cleaned(job);
  } catch (e) {
    ctx.announce(e.message);
  } finally { finishing = false; }
}

function renderResult(ctx, root, job) {
  const r = job.result;
  const failed = r.items.filter((i) => i.status === 'failed' && i.reason !== 'admin-declined');
  const skippedAdmin = r.items.filter((i) => i.reason === 'admin-declined');
  const nameOf = (id) => job.meta.get(id)?.name || id;
  root.append(h('h1', { id: 'view-title', tabindex: '-1' }, t('clean.doneTitle')));
  // o que está na Lixeira ainda ocupa o disco: só conta como liberado depois de esvaziar
  const inBin = job.binEmptied ? 0 : r.movedToBin;
  const freed = r.deletedPermanently + job.binEmptied;
  root.append(h('div', { class: 'card result' },
    freed || !inBin ? h('p', { class: 'stat-label' }, t('clean.freed')) : null,
    freed || !inBin ? h('p', { class: 'stat-num num' }, formatBytes(freed)) : null,
    inBin ? h('div', { class: 'result-bin' },
      h('p', { class: 'stat-label' }, t('clean.toBin')),
      h('p', { class: 'stat-num stat-bin num' }, formatBytes(inBin)),
      h('p', { class: 'muted' }, t('clean.binHint')),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: (e) => ctx.emptyBin(e.currentTarget, job) }, icon('trash'), t('item.emptyBin'))) : null,
    r.drive?.root ? h('p', { class: 'num' }, t('clean.freeNow', { drive: r.drive.root.slice(0, 2), free: formatBytes(r.drive.free) })) : null));
  if (skippedAdmin.length) root.append(h('p', { class: 'banner banner-warn', role: 'status' }, icon('alert-triangle'), h('span', null, t('clean.adminDeclined'))));
  const partial = r.items.filter((i) => i.status === 'done' && i.reason);
  if (partial.length) {
    root.append(h('h2', null, t('clean.partial', { n: partial.length })),
      h('ul', { class: 'progress-list' }, partial.map((f) => h('li', { class: 'prog prog-skipped' }, icon('alert-triangle'), h('span', { class: 'prog-name' }, nameOf(f.itemId)), h('span', { class: 'muted small' }, reasonText(f.reason))))));
  }
  if (failed.length) {
    root.append(h('h2', null, t('clean.failures', { n: failed.length })),
      h('ul', { class: 'progress-list' }, failed.map((f) => h('li', { class: 'prog prog-failed' }, icon('octagon-x'), h('span', { class: 'prog-name' }, nameOf(f.itemId), job.meta.get(f.itemId)?.project ? h('span', { class: 'muted small' }, ' (' + job.meta.get(f.itemId).project + ')') : null), h('span', { class: 'muted small' }, reasonText(f.reason))))),
      !failed.some((f) => f.reason !== 'project-in-use') ? null : h('button', { class: 'btn', type: 'button', onclick: () => ctx.retry(failed.filter((f) => f.reason !== 'project-in-use').map((f) => f.itemId), job) }, icon('refresh'), t('clean.retry')));
  }
  root.append(h('p', null, h('a', { class: 'btn', href: job.from || '#/summary' }, t('clean.back'))));
  return root;
}
