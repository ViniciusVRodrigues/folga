// Arquivos e pastas que a pessoa escolhe no mapa ou em "Arquivos grandes". O servidor sorteia um ID para cada um que
// mostra; o cliente só devolve IDs. Vão sempre para a Lixeira, e o que quebraria o Windows ou um programa não entra.
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isInside, locationsFor, protectedReason } from './guard.js';

const APP = fileURLToPath(new URL('../..', import.meta.url));
const MAX = 100000;
/** Na raiz de uma unidade, estas pastas são do Windows. */
const SYSTEM_DIRS = new Set(['windows', 'program files', 'program files (x86)', 'programdata', 'recovery', 'boot', 'efi', 'perflogs', 'msocache', 'documents and settings', '$winreagent', '$sysreset', 'config.msi']);

/** Motivo para não oferecer `p` à limpeza, ou null. Só nomes; o disco é conferido de novo na hora de limpar. */
export function pickReason(p, env) {
  const base = protectedReason(p, { env });
  if (base) return base;
  const L = locationsFor(env);
  const abs = path.resolve(p);
  const { root } = path.parse(abs);
  const parts = abs.slice(root.length).toLowerCase().split(path.sep).filter(Boolean);
  if (SYSTEM_DIRS.has(parts[0])) return 'protected';
  // arquivo solto na raiz da unidade do Windows pode ser do boot
  if (parts.length === 1 && root.toLowerCase().startsWith(L.systemDrive.toLowerCase()) && !L.home.toLowerCase().startsWith(abs.toLowerCase()) && /^(bootmgr|bootnxt|bootsect\.bak|ntldr|dumpstack\.log.*)$/.test(parts[0])) return 'protected';
  // perfil de outra pessoa, ou a pasta que guarda os perfis
  const users = path.dirname(L.home);
  if (path.parse(users).root !== users && isInside(abs, users) && !isInside(abs, L.home) && path.basename(users).toLowerCase() === 'users') return 'protected';
  for (const keep of [
    path.join(L.localAppData, 'Microsoft'), path.join(L.appData, 'Microsoft'), path.join(L.localAppData, 'Packages'),
    path.join(L.home, '.ssh'), path.join(L.home, '.claude'), APP,
  ]) if (isInside(abs, keep)) return 'protected';
  // pasta que contém algo protegido
  for (const inner of [L.home, L.windir, L.programFiles, L.programFilesX86, L.programData, L.localAppData, L.appData, path.join(L.home, '.ssh'), path.join(L.home, '.claude'), APP]) {
    if (inner && isInside(inner, abs)) return 'protected';
  }
  return null;
}

export function createPicks({ env } = {}) {
  const secret = crypto.randomBytes(32);
  const items = new Map(); // id -> entrada de limpeza
  return {
    /** `{ id, locked }` do que está sendo mostrado. */
    offer(p, size, root) {
      const id = 'p:' + crypto.createHmac('sha256', secret).update(path.resolve(p).toLowerCase()).digest('hex').slice(0, 24);
      const locked = pickReason(p, env) !== null;
      items.delete(id);
      items.set(id, { paths: [p], roots: [root], size, method: locked ? null : 'trash', action: locked ? 'locked' : 'clean', needsAdmin: false, regenerable: false, pick: true, name: path.basename(p) });
      if (items.size > MAX) items.delete(items.keys().next().value);
      return { id, locked };
    },
    get: (id) => items.get(id),
    env,
  };
}

/** Tira da árvore de uma varredura o que saiu do disco, sem varrer de novo. */
export function pruneTree(result, gone, pathKey) {
  for (const p of gone) {
    const key = pathKey(p);
    const up = result.index.get(pathKey(path.dirname(p)));
    if (!up) continue;
    const dir = result.index.get(key);
    let cut;
    if (dir) {
      up.children = up.children.filter((c) => c !== dir);
      cut = { size: dir.size, alloc: dir.alloc, files: dir.files, dirs: dir.dirs + 1 };
      for (const k of [...result.index.keys()]) if (k === key || k.startsWith(key + path.sep)) result.index.delete(k);
    } else {
      const name = path.basename(p).toLowerCase();
      const f = up.topFiles.find((x) => x.name.toLowerCase() === name);
      if (!f) continue;
      up.topFiles = up.topFiles.filter((x) => x !== f);
      up.directFiles--;
      cut = { size: f.size, alloc: f.alloc, files: 1, dirs: 0 };
    }
    for (let q = up.path; ;) {
      const n = result.index.get(pathKey(q));
      if (n) for (const k of Object.keys(cut)) n[k] -= cut[k];
      const next = path.dirname(q);
      if (next === q || !n) break;
      q = next;
    }
    result.files -= cut.files; result.dirs -= cut.dirs; result.bytes -= cut.size;
    result.largeFiles = result.largeFiles.filter((f) => { const k = pathKey(f.path); return k !== key && !k.startsWith(key + path.sep); });
  }
}
