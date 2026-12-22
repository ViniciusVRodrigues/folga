import { HttpError } from '../router.js';
import { createStartup } from '../startup/index.js';

const STATUS = { BAD_REQUEST: 400, STALE_ITEM: 409, NOT_APPLIED: 500 };

export function register(router, ctx) {
  const startup = createStartup(ctx.startup);

  router.get('/api/startup', () => startup.list());

  router.post('/api/startup/set', async ({ body }) => {
    const { id, enabled } = body || {};
    if (typeof id !== 'string' || typeof enabled !== 'boolean') throw new HttpError(400, 'BAD_REQUEST', 'Informe id e enabled.');
    try {
      return await startup.set(id, enabled);
    } catch (e) {
      if (STATUS[e.code]) throw new HttpError(STATUS[e.code], e.code, e.message);
      throw e;
    }
  });
}
