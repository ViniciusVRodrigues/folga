import { readSnapshot, stopProcesses } from './snapshot.js';
import { findServers } from './servers.js';
import { groupPrograms } from './programs.js';
import { advisePagefile, pagefileMode } from './advice.js';
import { readWsl } from './wsl.js';

/** Peças que tocam o PC, trocáveis nos testes. */
export const makeMemoryDeps = (over = {}) => ({ supported: process.platform === 'win32', snapshot: readSnapshot, stop: stopProcesses, env: process.env, ...over });

export async function readMemory(deps, secret) {
  const snap = await deps.snapshot();
  const size = snap.pagefiles.reduce((s, f) => s + f.size, 0);
  const mode = pagefileMode(snap.pagefileConfig, snap.pagefiles);
  return {
    generatedAt: new Date().toISOString(),
    physical: snap.physical,
    commit: snap.commit,
    ...groupPrograms(snap),
    servers: findServers(snap, { secret }).map(({ targets, ...s }) => s),
    wsl: await readWsl(snap, deps),
    pagefile: { mode, size, files: snap.pagefiles, recommendation: advisePagefile({ ram: snap.physical.total, commit: snap.commit, mode, size }) },
  };
}

/** Encerra o servidor do ID numa leitura feita agora. Devolve null se ele não está mais lá. */
export async function stopServer(deps, secret, id) {
  const server = findServers(await deps.snapshot(), { secret }).find((s) => s.id === id);
  if (!server) return null;
  if (!server.canStop) return { status: 'locked' };
  const result = await deps.stop(server.targets.map(({ pid, start }) => ({ pid, start })));
  const status = result.get(server.targets[0].pid) || 'failed';
  if (status === 'changed') return null;
  return { status, freed: server.targets.reduce((s, p) => s + (result.get(p.pid) === 'done' ? p.commit : 0), 0) };
}
