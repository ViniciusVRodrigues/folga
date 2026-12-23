import fs from 'node:fs';
import path from 'node:path';
import { toLongPath } from '../scan/walk.js';
import { createLimiter } from '../catalog/util.js';

/** Quantas chamadas ao disco por vez, somando todos os itens. */
const slot = createLimiter(32);

/** Código de erro do fs -> motivo do contrato. */
export function reasonOf(e) {
  const c = e && e.code;
  if (c === 'EBUSY' || c === 'ETXTBSY') return 'in-use';
  if (c === 'ENOENT' || c === 'ENOTDIR') return 'not-found';
  if (c === 'ENAMETOOLONG') return 'too-deep';
  if (c === 'EPERM' || c === 'EACCES') return 'access-denied';
  return 'access-denied';
}

const lp = (p) => toLongPath(path.resolve(p));

async function removeLink(p) {
  try { await fs.promises.unlink(lp(p)); } catch (e) {
    if (e.code === 'EPERM' || e.code === 'EISDIR' || e.code === 'EACCES') await fs.promises.rmdir(lp(p));
    else throw e;
  }
}

/**
 * Exclusão definitiva própria, em paralelo. Nunca desce em symlink/junction: remove só o link.
 * Devolve { failed: [{ path, reason }] }; continua nos outros filhos quando um falha.
 * O chamador revalida o alvo com checkPath antes.
 */
export async function removeTree(target) {
  const failed = [];
  const fail = (p, e) => { if (e.code !== 'ENOENT') failed.push({ path: p, reason: reasonOf(e) }); return e.code === 'ENOENT'; };

  /** true se saiu. `kind` vem da listagem da pasta de cima. */
  async function visit(p, kind) {
    try {
      if (kind === 'link') { await slot(() => removeLink(p)); return true; }
      if (kind === 'file') { await slot(() => fs.promises.unlink(lp(p))); return true; }
      // confere de novo na hora de entrar: pode ter virado um link desde a listagem
      const ents = await slot(async () => {
        const st = await fs.promises.lstat(lp(p));
        if (st.isSymbolicLink()) { await removeLink(p); return null; }
        if (!st.isDirectory()) { await fs.promises.unlink(lp(p)); return null; }
        return fs.promises.readdir(lp(p), { withFileTypes: true });
      });
      if (!ents) return true;
      const gone = await Promise.all(ents.map((e) => visit(path.join(p, e.name), e.isSymbolicLink() ? 'link' : e.isDirectory() ? 'dir' : 'file')));
      if (gone.includes(false)) return false;
      await slot(() => fs.promises.rmdir(lp(p)));
      return true;
    } catch (e) { return fail(p, e); }
  }
  await visit(path.resolve(target), 'dir');
  return { failed };
}
