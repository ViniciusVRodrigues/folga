// As peças rápidas do programa de verdade. Os testes (e quem chama startServer sem elas) usam o caminho direto.
import fs from 'node:fs';
import path from 'node:path';
import { createHost } from './host.js';
import { createIndex } from './volume.js';
import { readSnapshot, stopProcesses } from '../memory/snapshot.js';
import { usedInside } from '../memory/wsl.js';
import { adminTaskSize } from '../clean/admin.js';
import { createCleanLog } from '../clean/log.js';

const MIN = 60 * 1000;

/** Guarda um resultado em disco para a próxima abertura. Só para mostrar: nunca vira ordem de limpeza. */
export function createShelf(dir) {
  const file = (name) => path.join(dir, `${name}.json`);
  return {
    read(name) { try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { return null; } },
    async write(name, value) {
      const tmp = `${file(name)}.${process.pid}.tmp`;
      try {
        await fs.promises.mkdir(dir, { recursive: true });
        await fs.promises.writeFile(tmp, JSON.stringify(value));
        await fs.promises.rename(tmp, file(name));
      } catch { fs.promises.rm(tmp, { force: true }).catch(() => {}); }
    },
  };
}

/**
 * Resposta lenta que muda pouco: entrega a última na hora e pergunta de novo por trás.
 * Acima de `maxAge` a resposta guardada não serve, e quem pediu espera.
 */
export function lastAnswer(ask, { maxAge, load, save, now = Date.now } = {}) {
  let last = load?.() || null;
  let asking = null;
  let turn = 0;
  const again = (...args) => {
    const mine = turn;
    if (asking) return asking;
    const mineAsk = asking = ask(...args).then((value) => {
      if (value !== null && mine === turn) { last = { at: now(), value }; save?.(last); }
      return value;
    }).finally(() => { if (asking === mineAsk) asking = null; });
    return mineAsk;
  };
  const get = (...args) => {
    const asked = again(...args);
    if (!last || now() - last.at > maxAge) return asked;
    asked.catch(() => {});
    return Promise.resolve(last.value);
  };
  /** O que está guardado deixou de valer (a pessoa acabou de limpar). */
  get.forget = () => { turn++; last = null; asking = null; save?.(null); };
  return get;
}

/** Opções para o startServer no Windows; vazio nos outros sistemas. */
export function fastParts({ dir } = {}) {
  if (process.platform !== 'win32') return {};
  const host = createHost({ dir });
  const shelf = createShelf(host.dir);
  return {
    index: createIndex(host),
    shelf,
    cleanLog: createCleanLog(path.join(host.dir, '..', 'limpezas.jsonl')),
    // o Windows leva mais de 1 s para dizer o tamanho do cache de entrega dele
    windowsSize: lastAnswer(() => adminTaskSize('delivery-optimization'), {
      maxAge: 24 * 60 * MIN, load: () => shelf.read('entrega'), save: (v) => shelf.write('entrega', v),
    }),
    memory: { snapshot: () => readSnapshot(host), stop: (list) => stopProcesses(list, host), wslUsed: lastAnswer(usedInside, { maxAge: 5 * MIN }) },
    closeFast: () => host.close(),
  };
}

/**
 * Modo automático: a cada hora põe o índice em dia, para o diário do Windows ainda alcançar a última leitura
 * quando a pessoa abrir o programa. Só relê o disco inteiro se `full` (PC parado).
 */
export async function keepIndex({ full = false, dir } = {}) {
  if (process.platform !== 'win32') return;
  const host = createHost({ dir });
  try {
    const ix = createIndex(host);
    const r = await ix.refresh(ix.system, { mode: 'delta' });
    if (r.state === 'stale' && full) await ix.refresh(ix.system, { signal: AbortSignal.timeout(15 * 60 * 1000) });
  } catch { /* o programa lê o disco quando abrir */ } finally { await host.close(); }
}
