import fs from 'node:fs';
import path from 'node:path';
import { HttpError, reply } from '../router.js';
import { knownLocations } from '../platform/index.js';
import { makeDeps, runJob, inUseOf } from '../clean/job.js';
import { createUsage } from '../usage.js';
import { buildAdminScript } from '../clean/admin.js';
import { wouldBePermanent } from '../clean/bin.js';
import { isInside } from '../clean/guard.js';
import { pruneTree } from '../clean/picks.js';
import { pathKey, toLongPath } from '../scan/walk.js';

const STEAM_URL = /^steam:\/\/(uninstall|nav\/games\/details)\/\d+$/;

export function register(router, ctx) {
  const { events, state } = ctx;
  state.cleanup = state.cleanup || { running: null, result: null, items: new Map(), generatedAt: null };
  state.clean = state.clean || { jobs: new Map(), seq: 0, queue: Promise.resolve() };
  const env = ctx.catalog?.env || process.env;
  const deps = makeDeps({ ...ctx.clean, log: ctx.cleanLog });
  /** O que está em uso agora. Com ambiente injetado (testes), não olha os processos do PC. */
  const usageNow = ctx.usage || (() => createUsage({ home: knownLocations(env).home, processes: ctx.catalog?.env ? null : undefined }));
  let recent = null; // a tela pergunta pasta a pasta: vale por 30 s; a limpeza sempre confere de novo
  /** Itens do catálogo e o que a pessoa escolheu no mapa; os dois só por ID. */
  const catalogMap = () => ({ get: (id) => state.cleanup.items.get(id) || ctx.picks.get(id), has: (id) => state.cleanup.items.has(id) || !!ctx.picks.get(id) });

  /** Depois de limpar: os tamanhos guardados mudaram, e o que saiu some das telas na hora. */
  function settle(job, plan) {
    ctx.windowsSize?.forget();
    const gone = new Set(job.items.filter((i) => (i.status === 'done' && !i.reason) || i.reason === 'not-found').map((i) => i.itemId));
    const done = plan.filter((p) => gone.has(p.id));
    const scan = state.scan?.result;
    if (scan?.index) {
      // o alvo ou, quando só o conteúdo sai, o que havia dentro dele
      const near = done.flatMap((p) => p.entry.paths || []).flatMap((p) => {
        const n = scan.index.get(pathKey(p));
        return [p, ...(n ? [...n.children.map((c) => c.path), ...n.topFiles.map((f) => path.join(p, f.name))] : [])];
      });
      pruneTree(scan, near.filter((p) => !fs.existsSync(toLongPath(p))), pathKey);
    }
    ctx.afterClean?.(done.map((p) => p.id));
  }

  /** Quais destes itens pertencem a um projeto em uso: { id: motivo }. */
  router.post('/api/in-use', async ({ body }) => {
    const ids = body?.ids;
    if (!Array.isArray(ids) || ids.length > 5000 || ids.some((x) => typeof x !== 'string')) throw new HttpError(400, 'BAD_REQUEST', 'Informe ids.');
    if (body.fresh === true || !recent || Date.now() - recent.at > 30000) recent = { at: Date.now(), usage: usageNow() };
    const { usage } = recent;
    const map = catalogMap();
    const items = {};
    await Promise.all(ids.map(async (id) => {
      const e = map.get(id);
      if (!e || e.action === 'locked' || !(e.project || e.pick)) return;
      const k = await inUseOf(usage, e);
      if (k) items[id] = k;
    }));
    return { items };
  });

  router.post('/api/clean', async ({ body }) => {
    const list = body?.items;
    if (!Array.isArray(list) || !list.length) throw new HttpError(400, 'BAD_REQUEST', 'Informe items.');
    const wanted = [];
    const seen = new Set();
    for (const x of list) {
      if (!x || typeof x.id !== 'string') throw new HttpError(400, 'BAD_REQUEST', 'Item inválido.');
      const mode = x.mode === undefined ? 'trash' : x.mode;
      if (mode !== 'trash' && mode !== 'delete') throw new HttpError(400, 'BAD_REQUEST', 'mode deve ser trash ou delete.');
      if (seen.has(x.id)) continue;
      seen.add(x.id);
      wanted.push({ id: x.id, mode, confirmPermanent: x.confirmPermanent === true, confirmInUse: x.confirmInUse === true });
    }
    const map = catalogMap();
    const stale = wanted.filter((w) => !map.has(w.id)).map((w) => w.id);
    if (stale.length) {
      return reply(409, { error: { code: 'STALE_ITEM', message: 'Itens desconhecidos ou desatualizados. Atualize a lista.', items: stale } });
    }
    for (const w of wanted) {
      const e = map.get(w.id);
      if (e.action === 'locked') throw new HttpError(400, 'BAD_REQUEST', 'Local protegido: o Folga não mexe nele.');
      if (e.action === 'guided') throw new HttpError(400, 'BAD_REQUEST', `O item ${w.id} é guiado e não é limpo pelo app.`);
      if (!['trash', 'trash-contents', 'command', 'admin-contents', 'admin-task'].includes(e.method)) throw new HttpError(400, 'BAD_REQUEST', `O item ${w.id} não tem limpeza.`);
      if (w.mode === 'delete' && !e.regenerable) throw new HttpError(400, 'BAD_REQUEST', `O item ${w.id} não pode ser apagado de vez.`);
    }
    // o que já está dentro de uma pasta também pedida sai junto com ela
    const dirs = wanted.map((w) => map.get(w.id)).filter((e) => e.pick).map((e) => e.paths[0]);
    // normais primeiro, admin depois
    const plan = wanted.map((w) => ({ ...w, entry: map.get(w.id) }))
      .filter(({ entry: e }) => !e.pick || !dirs.some((d) => pathKey(d) !== pathKey(e.paths[0]) && isInside(e.paths[0], d)));
    const binCache = new Map();
    const planOut = [];
    for (const p of plan) {
      let permanent = p.mode === 'delete' || p.entry.needsAdmin || p.entry.method === 'command';
      if (!permanent && p.entry.paths?.[0]) {
        const root = path.parse(path.resolve(p.entry.paths[0])).root;
        if (!binCache.has(root)) binCache.set(root, await deps.binInfo(root));
        permanent = wouldBePermanent(binCache.get(root), p.entry.size);
      }
      planOut.push({ itemId: p.id, size: p.entry.size, permanent, needsAdmin: !!p.entry.needsAdmin });
    }
    const jobId = `j${++state.clean.seq}`;
    const job = { jobId, status: 'running', freed: 0, movedToBin: 0, deletedPermanently: 0, items: [], drive: null };
    state.clean.jobs.set(jobId, job);
    state.clean.queue = state.clean.queue.then(async () => {
      await ctx.index?.refresh(ctx.index.system, { mode: 'delta' }).catch(() => {});
      await runJob(job, plan, { events, deps, env, index: ctx.index, usage: usageNow(), settle: () => settle(job, plan) });
    }).catch(() => {
      job.status = 'done';
    });
    return reply(202, { jobId, plan: planOut });
  });

  router.get('/api/clean/:jobId', async ({ params }) => {
    const job = state.clean.jobs.get(params.jobId);
    if (!job) throw new HttpError(404, 'NOT_FOUND', 'Job não encontrado.');
    return { ...job };
  });

  router.get('/api/admin-script', async ({ query }) => {
    const ids = String(query.items || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!ids.length) throw new HttpError(400, 'BAD_REQUEST', 'Informe items.');
    const map = catalogMap();
    if (ids.some((i) => !map.has(i))) throw new HttpError(409, 'STALE_ITEM', 'Itens desconhecidos ou desatualizados.');
    const entries = [];
    for (const id of ids) {
      const e = map.get(id);
      if (!e.needsAdmin) throw new HttpError(400, 'BAD_REQUEST', `O item ${id} não é de administrador.`);
      entries.push({ id, paths: e.paths, task: e.adminTask });
    }
    try { return buildAdminScript(entries, { env }); } catch { throw new HttpError(400, 'BAD_REQUEST', 'Caminho não permitido.'); }
  });

  router.post('/api/open', async ({ body }) => {
    const { itemId, kind } = body || {};
    const e = typeof itemId === 'string' ? catalogMap().get(itemId) : null;
    if (!e) throw new HttpError(409, 'STALE_ITEM', 'Item desconhecido ou desatualizado.');
    let args;
    if (kind === 'explorer') {
      const t = e.guide?.open?.kind === 'explorer' ? e.guide.open.target : null;
      if (t && /^shell:[A-Za-z]+$/.test(t)) args = [t];
      else {
        for (const p of e.paths || []) {
          try {
            const st = await fs.promises.lstat(p);
            args = st.isDirectory() ? [p] : [`/select,${p}`];
            break;
          } catch { /* tenta o próximo */ }
        }
      }
      if (!args) throw new HttpError(404, 'NOT_FOUND', 'A pasta não existe mais.');
    } else if (kind === 'steam-uninstall' || kind === 'steam-move') {
      const appid = e.game?.appid;
      const url = kind === 'steam-uninstall' ? e.guide?.open?.target : (appid ? `steam://nav/games/details/${appid}` : null);
      if (!url || !STEAM_URL.test(url)) throw new HttpError(400, 'BAD_REQUEST', 'Este item não abre a Steam.');
      args = [url];
    } else {
      throw new HttpError(400, 'BAD_REQUEST', 'kind inválido.');
    }
    try { await deps.exec('explorer.exe', args); } catch (err) {
      if (err.code !== 1) throw new HttpError(500, 'INTERNAL', 'Não foi possível abrir.');
    }
    return { ok: true };
  });

  router.post('/api/recycle-bin/empty', async ({ body }) => {
    if (body?.confirm !== true) throw new HttpError(400, 'BAD_REQUEST', 'Confirmação necessária.');
    const L = knownLocations(env);
    const letter = L.systemDrive.replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 1);
    if (!/^[A-Z]$/.test(letter)) throw new HttpError(400, 'BAD_REQUEST', 'Unidade inválida.');
    const root = `${letter}:\\`;
    let before = null;
    try { before = (await deps.statfs(root)).free; } catch { /* sem medição */ }
    try {
      await deps.exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Clear-RecycleBin -Force -DriveLetter ${letter}`], { timeout: 5 * 60 * 1000 });
    } catch (e) {
      throw new HttpError(500, 'INTERNAL', `Não foi possível esvaziar a Lixeira: ${String(e.stderr || e.message).slice(0, 200)}`);
    }
    let freed = 0;
    try { freed = Math.max(0, (await deps.statfs(root)).free - before); } catch { /* sem medição */ }
    ctx.cleanLog?.({ etapa: 'feito', item: 'Esvaziar a Lixeira', caminhos: [], resultado: 'done', motivo: null, bytes: freed, destino: 'de vez' });
    ctx.afterClean?.(['system.recycle-bin']);
    return { freed };
  });
}
