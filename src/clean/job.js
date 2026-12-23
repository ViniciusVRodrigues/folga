import fs from 'node:fs';
import path from 'node:path';
import trashDefault from 'trash';
import { checkPath, isInside, realNative } from './guard.js';
import { removeTree, reasonOf } from './remove.js';
import { binInfo as binInfoDefault, wouldBePermanent } from './bin.js';
import { runCommand } from './commands.js';
import { buildAdminScript, runElevated, adminTaskSize } from './admin.js';
import { run } from './exec.js';
import { pickReason } from './picks.js';
import { createLimiter, diskIndex, measure } from '../catalog/util.js';

const slot = createLimiter(32);
/** Itens limpos ao mesmo tempo. */
const ITEMS = 6;
/** Tamanho de agora, lido no disco: o índice ainda não sabe do que acabou de sair. */
const measureNow = (paths) => diskIndex.run(null, () => measure(paths));

/** Junta num envio só o que chega à Lixeira no mesmo instante: cada envio abre um programa do Windows. */
function joinTrash(send) {
  let batch = null;
  return (list) => {
    if (!batch) {
      const b = batch = { list: [], done: null };
      b.done = new Promise((r) => { setTimeout(r, 25); }).then(() => { batch = null; return send(b.list); });
    }
    batch.list.push(...list);
    return batch.done;
  };
}

/** Dependências injetáveis nos testes. */
export function makeDeps(over = {}) {
  const exec = over.exec || run;
  const d = {
    exec,
    log: over.log,
    trash: over.trash || ((list) => trashDefault(list)),
    get trashTogether() { return together; },
    binInfo: over.binInfo || ((root) => binInfoDefault(root, exec)),
    runAdmin: over.runAdmin || ((script) => runElevated(script, { exec })),
    runCommand: over.runCommand || ((cmd) => runCommand(cmd, { exec })),
    statfs: over.statfs || (async (root) => {
      const s = await fs.promises.statfs(root);
      return { free: Number(s.bsize) * Number(s.bavail) };
    }),
  };
  const together = joinTrash((list) => d.trash(list));
  return d;
}

function trashReason(e) {
  const m = `${e && e.message}`;
  if (/in use|being used|sharing|busy/i.test(m)) return 'in-use';
  if (/too long|filename.*long|too deep/i.test(m)) return 'too-deep';
  if (/not found|no such|cannot find/i.test(m)) return 'not-found';
  return 'access-denied';
}

const driveOf = (p) => path.parse(path.resolve(p)).root;
const exists = async (p) => { try { await fs.promises.lstat(p); return true; } catch { return false; } };

/** Lista de alvos que o item remove, já revalidados. Devolve { targets:[{p,size}], failures:[reason], ignored } */
async function collectTargets(entry, env) {
  const failures = [];
  let notFound = 0;
  const check = async (p, opts, quiet) => {
    const c = await slot(() => checkPath(p, { env, ...opts }));
    if (c.ok) return true;
    if (c.reason === 'not-found') { if (!quiet) notFound++; } else if (c.reason !== 'claude-temp') failures.push(c.reason);
    return false;
  };
  const target = async (p) => ({ p, size: (await measure([p])).size });
  const contents = entry.method === 'trash-contents' || entry.method === 'admin-contents';
  const lists = await Promise.all((entry.paths || []).map(async (base) => {
    if (!contents) {
      // Sem raiz que contenha o caminho, falha: nunca promover o próprio alvo a raiz.
      const root = (entry.roots || entry.paths).find((r) => isInside(base, r));
      if (!root) { failures.push('outside-root'); return []; }
      if (!await check(base, { allowedRoot: root })) return [];
      if (entry.pick && (pickReason(base, env) || pickReason(await realNative(base).catch(() => path.parse(base).root), env))) { failures.push('protected'); return []; }
      return [await target(base)];
    }
    if (!await check(base, { allowedRoot: base, contents: true })) return [];
    let names = [];
    try { names = await fs.promises.readdir(base); } catch (e) { failures.push(reasonOf(e)); return []; }
    const kids = await Promise.all(names.map(async (n) => {
      const child = path.join(base, n);
      return await check(child, { allowedRoot: base }, true) ? target(child) : null;
    }));
    return kids.filter(Boolean);
  }));
  return { targets: lists.flat(), failures, notFound };
}

/** Executa um item de limpeza normal. Devolve { status, freed, bin, perm, reason }. */
export async function cleanItem(entry, { mode, confirmPermanent }, deps, env, binCache) {
  const log = deps.log || (() => {});
  if (entry.method === 'command') {
    const before = (await measure(entry.paths || [])).size;
    const r = await deps.runCommand(entry.command);
    if (!r.ok) return { status: 'failed', freed: 0, bin: 0, perm: 0, reason: r.reason };
    const after = (await measureNow(entry.paths || [])).size;
    const freed = Math.max(0, before - after);
    // o programa disse que limpou, mas nada saiu
    if (before > 0 && !freed) return { status: 'failed', freed: 0, bin: 0, perm: 0, reason: 'command-failed' };
    return { status: 'done', freed, bin: 0, perm: freed, reason: null };
  }
  const { targets, failures, notFound } = await collectTargets(entry, env);
  // antes de mexer: se o programa cair no meio, fica escrito o que ele ia tirar
  if (targets.length) log({ etapa: 'vai apagar', item: entry.name || null, destino: mode === 'delete' ? 'de vez' : 'Lixeira', caminhos: targets.map((t) => t.p) });
  const res = { freed: 0, bin: 0, perm: 0 };
  const fails = [...failures];
  const ok = [];
  if (mode === 'delete') {
    await Promise.all(targets.map(async (t) => {
      const r = await removeTree(t.p);
      if (r.failed.length) fails.push(r.failed[0].reason); else { res.freed += t.size; res.perm += t.size; }
    }));
  } else {
    const toTrash = [];
    for (const t of targets) {
      const root = driveOf(t.p);
      if (!binCache.has(root)) binCache.set(root, deps.binInfo(root));
      const perm = wouldBePermanent(await binCache.get(root), t.size);
      if (perm && !confirmPermanent) { fails.push('would-be-permanent'); continue; }
      toTrash.push({ ...t, perm });
    }
    const settle = async (list) => {
      for (const t of list) {
        if (await exists(t.p)) fails.push('access-denied');
        else { res.freed += t.size; if (t.perm) res.perm += t.size; else res.bin += t.size; ok.push(t); }
      }
    };
    if (toTrash.length) {
      try {
        await deps.trashTogether(toTrash.map((t) => t.p));
        await settle(toTrash);
      } catch {
        // isola quem falhou; nunca cai para exclusão definitiva
        for (const t of toTrash) {
          try { await deps.trash([t.p]); await settle([t]); } catch (e) { fails.push(trashReason(e)); }
        }
      }
    }
  }
  if (!fails.length) {
    if (!targets.length && notFound) return { status: 'skipped', ...res, reason: 'not-found' };
    return { status: 'done', ...res, reason: null };
  }
  const reason = fails[0];
  if (res.freed === 0) return { status: 'failed', ...res, reason };
  return { status: 'done', ...res, reason };
}

/** Executa o job inteiro: itens normais, alguns por vez, e, depois, os de admin numa só elevação. */
export async function runJob(job, plan, { events, deps, env, index, usage, settle }) {
  return diskIndex.run(index || null, () => runAll(job, plan, { events, deps, env, usage, settle }));
}

/** Primeiro sinal de uso entre as pastas do item, ou null. */
export async function inUseOf(usage, entry) {
  for (const p of entry.paths || []) { const k = await usage.of(p); if (k) return k; }
  return null;
}

async function runAll(job, plan, { events, deps, env, usage, settle }) {
  const binCache = new Map();
  const emit = (itemId, status, reason) => events.broadcast('clean-progress', { jobId: job.jobId, itemId, status, ...(reason ? { reason } : {}) });
  const push = (itemId, r) => {
    job.items.push({ itemId, status: r.status, freed: r.freed || 0, reason: r.reason || null });
    job.freed += r.freed || 0;
    job.movedToBin += r.bin || 0;
    job.deletedPermanently += r.perm || 0;
    const { entry, mode } = plan.find((p) => p.id === itemId);
    deps.log?.({
      etapa: 'feito', item: entry.name || null, caminhos: entry.paths || [], resultado: r.status, motivo: r.reason || null,
      bytes: r.freed || 0, destino: r.bin ? 'Lixeira' : r.perm ? 'de vez' : mode === 'delete' ? 'de vez' : null, ...(r.inUse ? { emUso: r.inUse } : {}),
    });
    emit(itemId, r.status, r.reason);
  };
  const admin = [];
  const turn = createLimiter(ITEMS);
  await Promise.all(plan.map((it) => {
    if (it.entry.needsAdmin) { admin.push(it); return null; }
    return turn(async () => {
      emit(it.id, 'running');
      try {
        // conferido de novo agora: a tela pode ter horas, e o cliente não decide por conta própria
        if (usage && it.entry.checked) {
          // artefato que virou código, ou que deixou de se refazer, desde a medição
          const saved = await usage.gitState(it.entry.paths[0]);
          if (saved === 'tracked' || saved === 'error' || (saved === 'unsaved' && it.entry.regenerable)) { push(it.id, { status: 'failed', freed: 0, reason: 'versioned' }); return; }
        }
        const inUse = usage && (it.entry.checked || it.entry.pick) ? await inUseOf(usage, it.entry) : null;
        if (inUse && !it.confirmInUse) { push(it.id, { status: 'failed', freed: 0, reason: 'project-in-use', inUse }); return; }
        push(it.id, { ...await cleanItem(it.entry, it, deps, env, binCache), inUse });
      } catch {
        push(it.id, { status: 'failed', freed: 0, reason: 'access-denied' });
      }
    });
  }));
  if (admin.length) {
    for (const a of admin) emit(a.id, 'running');
    try {
      const { script } = buildAdminScript(admin.map((a) => ({ id: a.id, paths: a.entry.paths, task: a.entry.adminTask })), { env });
      // itens sem pasta lida pelo app (cmdlet) são medidos pelo próprio Windows
      const sizeOf = async (a) => (a.entry.method === 'admin-task'
        ? (await adminTaskSize(a.entry.adminTask, deps.exec)) ?? 0
        : (await measureNow(a.entry.paths)).size);
      const before = new Map();
      for (const a of admin) before.set(a.id, await sizeOf(a));
      const r = await deps.runAdmin(script);
      for (const a of admin) {
        if (r.declined) { push(a.id, { status: 'failed', freed: 0, reason: 'admin-declined' }); continue; }
        if (!r.ok) { push(a.id, { status: 'failed', freed: 0, reason: 'access-denied' }); continue; }
        const after = await sizeOf(a);
        const freed = Math.max(0, before.get(a.id) - after);
        push(a.id, { status: 'done', freed, perm: freed, reason: after > 0 ? 'in-use' : null });
      }
    } catch {
      for (const a of admin) push(a.id, { status: 'failed', freed: 0, reason: 'protected' });
    }
  }
  const first = plan[0]?.entry?.paths?.[0];
  const root = first ? driveOf(first) : (env?.SystemDrive || 'C:') + '\\';
  try { job.drive = { root, free: (await deps.statfs(root)).free }; } catch { job.drive = null; }
  settle?.(); // antes do aviso: quem recarregar já vê a lista sem o que saiu
  job.status = 'done';
  events.broadcast('clean-done', { jobId: job.jobId });
}
