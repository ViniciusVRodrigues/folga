import crypto from 'node:crypto';
import { HttpError } from '../router.js';
import { makeMemoryDeps, readMemory, stopServer } from '../memory/index.js';

export function register(router, ctx) {
  const deps = makeMemoryDeps(ctx.memory);
  const secret = crypto.randomBytes(32);
  let reading = null;
  const needWindows = () => { if (!deps.supported) throw new HttpError(501, 'UNSUPPORTED', 'A leitura de memória só existe no Windows.'); };

  if (ctx.index && deps.supported) ctx.warmNext.push(() => readMemory(deps, secret)); // a primeira leitura carrega o leitor e pergunta ao WSL

  router.get('/api/memory', async () => {
    needWindows();
    // pedidos simultâneos dividem a mesma leitura
    reading ||= readMemory(deps, secret).finally(() => { reading = null; });
    try { return await reading; } catch { throw new HttpError(500, 'READ_FAILED', 'Não foi possível ler a memória.'); }
  });

  router.post('/api/memory/servers/stop', async ({ body }) => {
    needWindows();
    if (typeof body?.id !== 'string') throw new HttpError(400, 'BAD_REQUEST', 'Informe o id do servidor.');
    if (body.confirm !== true) throw new HttpError(400, 'BAD_REQUEST', 'Confirmação necessária.');
    let out;
    try { out = await stopServer(deps, secret, body.id); } catch { throw new HttpError(500, 'STOP_FAILED', 'Não foi possível encerrar o servidor.'); }
    if (!out) throw new HttpError(409, 'STALE_SERVER', 'Esse servidor não está mais rodando. Atualize a lista.');
    if (out.status === 'locked') throw new HttpError(403, 'SERVER_LOCKED', 'Esse servidor foi aberto por uma sessão do Claude que ainda está rodando.');
    if (out.status === 'denied') throw new HttpError(500, 'STOP_DENIED', 'O Windows não deixou encerrar esse servidor.');
    if (out.status === 'failed') throw new HttpError(500, 'STOP_FAILED', 'Não foi possível encerrar o servidor.');
    return out; // done | gone
  });
}
