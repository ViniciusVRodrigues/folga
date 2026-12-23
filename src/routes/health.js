import { HttpError } from '../router.js';
import { readHealth } from '../health/index.js';

const DAYS = new Set(['0', '7', '30']);

/** Só leitura. O cliente escolhe período e datas de medições que existem, nunca um caminho. */
export function register(router) {
  router.get('/api/health', async ({ query }) => {
    const days = query.days ?? '30';
    if (!DAYS.has(days)) throw new HttpError(400, 'BAD_REQUEST', 'Período inválido');
    try {
      return await readHealth({ days: Number(days), from: query.from, to: query.to });
    } catch (e) {
      if (e.code === 'BAD_DATE') throw new HttpError(400, 'BAD_REQUEST', 'Data sem medição de pastas');
      throw e;
    }
  });
}
