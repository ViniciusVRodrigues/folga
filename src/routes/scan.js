import fs from 'node:fs';
import path from 'node:path';
import { HttpError, reply } from '../router.js';
import { realNative } from '../clean/guard.js';
import { scanTree, pathKey } from '../scan/walk.js';
import * as platform from '../platform/index.js';

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

const DRIVE = /^[a-z]:\\$/i;
/** Menor arquivo que entra em "Arquivos grandes". */
const LARGE = 100 * 1024 ** 2;

export function register(router, ctx) {
  const { events, state } = ctx;

  /** Pelo índice: unidade inteira, ou pasta de uma unidade já indexada. null = varredura comum. */
  async function scanIndexed(root, { signal, onProgress }) {
    const ix = ctx.index;
    if (!ix || !(DRIVE.test(root) || ix.rootOf(root))) return null;
    const drive = ix.rootOf(root) || root;
    const t0 = performance.now();
    try {
      const r = await ix.refresh(drive, { signal, onProgress });
      // cancelou: fica a leitura anterior, se havia uma
      if (r.state === 'cancelled' && ix.has(root)) return { ...(await indexed(root)), partial: true };
      if (r.state !== 'ready') return null;
      return await indexed(root, performance.now() - t0);
    } catch { return null; }
  }

  async function indexed(root, elapsedMs = 0) {
    const top = await ctx.index.tree(root);
    if (!top) return null;
    const { unreadable = 0 } = await ctx.index.size(root) || {};
    return {
      live: ctx.index, root: { path: top.path }, partial: false, admin: false, elapsedMs: Math.round(elapsedMs),
      files: top.files, dirs: top.dirs, bytes: top.size, unreadable,
    };
  }

  // Ao abrir, o mapa já aparece com a última leitura; a atualização troca os números por baixo.
  if (ctx.index) {
    ctx.warm.push(async () => {
      const root = ctx.index.system;
      const r = await ctx.index.refresh(root, { mode: 'show', wait: false });
      if (!ctx.index.has(root) && r.state === 'building') {
        // primeira leitura: a tela mostra o andamento e oferece a leitura rápida
        const scan = { id: 's' + (++state.seq), root, running: true, auto: true, controller: new AbortController(), result: null, admin: false };
        if (state.scan) return;
        state.scan = scan;
        const end = await ctx.index.refresh(root, {
          signal: scan.controller.signal,
          onProgress: (pr) => { scan.progress = pr; events.broadcast('scan-progress', { scanId: scan.id, ...pr }); },
        }).catch(() => null);
        scan.running = false;
        if (end?.state !== 'ready') { if (state.scan === scan) state.scan = null; events.broadcast('scan-done', { scanId: scan.id, partial: true, failed: true }); return; }
      }
      const show = async (stale = null) => {
        const result = await indexed(root);
        if (!result || (state.scan && !state.scan.auto)) return;
        result.stale = stale; // leitura anterior, enquanto a nova é feita
        const id = state.scan?.id || 's' + (++state.seq);
        state.scan = {
          id, root, running: false, controller: new AbortController(), result, admin: false, auto: true,
          progress: { files: result.files, dirs: result.dirs, bytes: result.bytes, unreadable: result.unreadable, elapsedMs: 0 },
        };
        events.broadcast('scan-done', summary(id, result));
      };
      const old = r.state === 'building' && await ctx.index.status(root);
      await show(old?.state === 'building' ? iso(old.readAt) : null);
      if (old?.state === 'building') { await ctx.index.refresh(root); await show(); }
    });
  }

  router.get('/api/drives', async () => ({
    drives: await platform.drives(),
    home: platform.home(),
    shortcuts: platform.shortcuts(),
  }));

  const canElevate = process.platform === 'win32';
  const summary = (scanId, res, extra = {}) => ({
    scanId, partial: !!res?.partial, files: res?.files || 0, dirs: res?.dirs || 0, bytes: res?.bytes || 0,
    unreadable: res?.unreadable || 0, elapsedMs: res?.elapsedMs || 0, admin: !!res?.admin, stale: res?.stale || null, ...extra,
  });

  router.post('/api/scan', async ({ body }) => {
    const p = body?.path;
    const admin = body?.admin;
    if (admin !== undefined && typeof admin !== 'boolean') throw new HttpError(400, 'BAD_REQUEST', 'admin deve ser booleano');
    if (admin && !canElevate) throw new HttpError(400, 'BAD_REQUEST', 'Leitura como administrador só existe no Windows');
    if (typeof p !== 'string' || !path.isAbsolute(p)) throw new HttpError(400, 'BAD_REQUEST', 'Caminho deve ser absoluto');
    let st;
    try { st = await fs.promises.stat(p); } catch { throw new HttpError(400, 'BAD_REQUEST', 'Caminho não existe'); }
    if (!st.isDirectory()) throw new HttpError(400, 'BAD_REQUEST', 'Caminho não é uma pasta');
    // o nome de verdade: um nome curto (PROGRA~1) ou um link esconderia que o lugar é protegido
    const root = await realNative(path.resolve(p)).catch(() => path.resolve(p));
    const table = admin && DRIVE.test(root) && ctx.index?.refreshElevated; // unidade inteira: pela tabela do NTFS
    if (table && state.scan?.running && !state.scan.admin && !state.scan.boost && pathKey(state.scan.root) === pathKey(root)) {
      // a leitura comum já anda: a rápida termina por ela; recusada a permissão, a comum segue
      const scan = state.scan;
      scan.boost = true;
      ctx.index.refreshElevated(root, { signal: scan.controller.signal }).catch(() => ({ state: 'failed' })).then((r) => {
        scan.boost = false;
        if (r.state !== 'ready' && scan.running) events.broadcast('scan-boost', { scanId: scan.id, declined: r.state === 'declined' });
      });
      return reply(202, { scanId: scan.id, boost: true });
    }
    if (state.scan?.running) throw new HttpError(409, 'SCAN_RUNNING', 'Já existe uma varredura em andamento');

    const scanId = 's' + (++state.seq);
    const controller = new AbortController();
    const prev = state.scan;
    const scan = { id: scanId, root, running: true, controller, result: null, admin: !!admin };
    state.scan = scan;
    // UAC recusado ou leitor elevado que falhou: a varredura anterior continua valendo
    const restore = (extra) => {
      if (state.scan === scan) state.scan = prev;
      events.broadcast('scan-done', summary(scanId, prev?.result, { root: prev?.root || null, ...extra }));
    };
    const direct = ctx.scanTree || scanTree;
    const fast = async (root, { onProgress, signal }) => {
      const t0 = performance.now();
      const r = await ctx.index.refreshElevated(root, { onProgress, signal });
      if (r.state === 'declined') return { declined: true };
      if (r.state !== 'ready') throw new Error('a leitura rápida falhou');
      return { ...await indexed(root, performance.now() - t0), admin: true };
    };
    const read = async (root, opts) => (table ? fast(root, opts) : (!admin && await scanIndexed(root, opts)) || direct(root, opts));
    read(scan.root, {
      signal: controller.signal,
      largeFileMin: ctx.largeFileMin ?? LARGE,
      admin: !!admin,
      onProgress: (pr) => { scan.progress = pr; events.broadcast('scan-progress', { scanId, ...pr }); },
    }).then((result) => {
      scan.running = false;
      if (result.declined) { restore({ declined: true }); return; }
      scan.result = result;
      scan.progress = { files: result.files, dirs: result.dirs, bytes: result.bytes, unreadable: result.unreadable, elapsedMs: result.elapsedMs };
      events.broadcast('scan-done', summary(scanId, result));
    }).catch(() => {
      scan.running = false;
      scan.failed = true;
      if (admin) { restore(controller.signal.aborted ? { cancelled: true } : { failed: true }); return; }
      events.broadcast('scan-done', summary(scanId, null, { partial: true, failed: true }));
    });
    return reply(202, { scanId, root });
  });

  router.get('/api/scan/status', async () => {
    const scan = state.scan;
    if (!scan) return { state: 'idle', root: null, progress: null, partial: false, admin: false, canElevate };
    const st = scan.running ? 'running' : scan.result ? 'done' : 'idle';
    return { state: st, root: scan.root, progress: scan.progress || null, partial: !!(scan.result?.partial), admin: !!scan.admin, stale: scan.result?.stale || null, canElevate };
  });

  router.post('/api/scan/cancel', async () => {
    state.scan?.controller.abort();
    return { ok: true };
  });

  router.get('/api/tree', async ({ query }) => {
    const scan = state.scan;
    if (!scan?.result) throw new HttpError(409, 'NO_SCAN', 'Nenhuma varredura concluída');
    const result = scan.result;
    if (typeof query.path !== 'string' || !path.isAbsolute(query.path)) throw new HttpError(404, 'NOT_FOUND', 'Fora da raiz da varredura');
    const inside = (p) => (pathKey(p) + '\\').startsWith(pathKey(result.root.path).replace(/\\$/, '') + '\\');
    const node = result.live ? inside(query.path) && await result.live.tree(path.resolve(query.path)) : result.index.get(pathKey(query.path));
    if (!node) throw new HttpError(404, 'NOT_FOUND', 'Fora da raiz da varredura');
    const limit = Math.max(1, Math.min(5000, parseInt(query.limit, 10) || 200));

    const items = [
      ...node.children.map((c) => ({
        name: c.name, path: c.path, type: 'dir', size: c.size, alloc: c.alloc,
        items: c.items ?? c.children.length + c.directFiles,
        noAccess: c.noAccess, mtime: iso(c.mtime),
      })),
      ...node.topFiles.map((f) => ({
        name: f.name, path: path.join(node.path, f.name), type: 'file', size: f.size, alloc: f.alloc, mtime: iso(f.mtime),
      })),
    ].sort((a, b) => b.size - a.size);
    const shown = items.slice(0, limit).map((x) => ({ ...x, ...ctx.picks.offer(x.path, x.alloc || x.size, result.root.path) }));
    const cut = items.slice(limit);
    const more = {
      count: cut.length + node.otherFiles.count,
      size: cut.reduce((s, x) => s + x.size, 0) + node.otherFiles.size,
    };
    const isRoot = pathKey(node.path) === pathKey(result.root.path);
    return {
      path: node.path, name: node.name, size: node.size, alloc: node.alloc, files: node.files, dirs: node.dirs,
      noAccess: node.noAccess, partial: result.partial,
      parent: isRoot ? null : path.dirname(node.path),
      children: shown, more,
    };
  });

  router.get('/api/large-files', async ({ query }) => {
    const result = state.scan?.result;
    if (!result) throw new HttpError(409, 'NO_SCAN', 'Nenhuma varredura concluída');
    const min = Number(query.min);
    const floor = Number.isFinite(min) && query.min !== undefined ? min : LARGE;
    const files = result.live ? await result.live.large(result.root.path, floor) : result.largeFiles;
    return {
      files: files.filter((f) => f.size >= floor).map((f) => ({ path: f.path, size: f.size, mtime: iso(f.mtime), ext: f.ext, ...ctx.picks.offer(f.path, f.size, result.root.path) })),
    };
  });
}
