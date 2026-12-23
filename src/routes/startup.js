import { HttpError } from '../router.js';
import { createStartup } from '../startup/index.js';

const STATUS = { BAD_REQUEST: 400, STALE_ITEM: 409, NOT_APPLIED: 500 };

export function register(router, ctx) {
  const startup = createStartup(ctx.startup);

  // A lista muda pouco e lê o Windows por uns segundos: vale por alguns minutos, e o botão Atualizar relê.
  const KEEP = 10 * 60 * 1000;
  let last = null;
  const list = () => {
    const mine = last = { at: Date.now(), data: startup.list() };
    mine.data.catch(() => { if (last === mine) last = null; });
    return mine.data;
  };
  if (ctx.index) ctx.warmNext.push(list);

  router.get('/api/startup', ({ query }) => (ctx.index && last && query.fresh !== '1' && Date.now() - last.at < KEEP ? last.data : list()));

  router.post('/api/startup/set', async ({ body }) => {
    const { id, enabled } = body || {};
    if (typeof id !== 'string' || typeof enabled !== 'boolean') throw new HttpError(400, 'BAD_REQUEST', 'Informe id e enabled.');
    last = null;
    try {
      return await startup.set(id, enabled);
    } catch (e) {
      if (STATUS[e.code]) throw new HttpError(STATUS[e.code], e.code, e.message);
      throw e;
    }
  });
}
