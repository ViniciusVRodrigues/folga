// As peças rápidas do programa de verdade. Os testes (e quem chama startServer sem elas) usam o caminho direto.
import fs from 'node:fs';
import path from 'node:path';
import { createHost } from './host.js';
import { createIndex } from './volume.js';
import { readSnapshot, stopProcesses } from '../memory/snapshot.js';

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

/** Opções para o startServer no Windows; vazio nos outros sistemas. */
export function fastParts({ dir } = {}) {
  if (process.platform !== 'win32') return {};
  const host = createHost({ dir });
  return {
    index: createIndex(host),
    shelf: createShelf(host.dir),
    memory: { snapshot: () => readSnapshot(host), stop: (list) => stopProcesses(list, host) },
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
