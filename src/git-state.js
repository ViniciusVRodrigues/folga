// O que o git sabe de uma pasta ou arquivo: nome de saída de compilação não basta para chamar de lixo.
import fs from 'node:fs';
import path from 'node:path';
import { git } from './auto/git.js';

/** Nomes que também servem para código escrito à mão: fora de um repositório, não dá para saber. */
const GENERIC = new Set(['build', 'dist', 'bin', 'obj', 'target']);
const CHUNK = 80; // a linha de comando do Windows tem limite

/** Repositório ou worktree que contém `p`: { top, linked } (`linked`: é worktree, o `.git` é um arquivo), ou null. */
export function gitTop(p) {
  for (let d = path.resolve(p); ; d = path.dirname(d)) {
    try { return { top: d, linked: fs.lstatSync(path.join(d, '.git')).isFile() }; } catch { /* sobe */ }
    if (path.dirname(d) === d) return null;
  }
}

/** Há outro repositório guardado ali dentro? O git de fora só vê uma pasta ignorada. */
async function holdsRepo(dir) {
  let budget = 300;
  async function go(d, left) {
    if (budget-- <= 0) return false;
    const ents = await fs.promises.readdir(d, { withFileTypes: true }).catch(() => []);
    if (ents.some((e) => e.name === '.git')) return true;
    if (left) for (const e of ents) if (e.isDirectory() && !e.isSymbolicLink() && e.name !== 'node_modules' && await go(path.join(d, e.name), left - 1)) return true;
    return false;
  }
  return go(dir, 2);
}

/**
 * Consulta o git, juntando num comando só o que é perguntado no mesmo instante sobre o mesmo repositório.
 * A resposta: 'tracked' (há arquivo versionado), 'unsaved' (há arquivo que o git não versiona nem ignora: pode ser
 * trabalho que só existe ali), 'ignored' (tudo ignorado), 'none' (fora de um repositório) ou 'error'.
 */
export function createGitState() {
  const waiting = new Map(); // topo -> { rels, done }

  async function ask(top, rels) {
    const out = new Map();
    for (let i = 0; i < rels.length; i += CHUNK) {
      const part = rels.slice(i, i + CHUNK);
      // sem diferença de maiúsculas, como o disco do Windows; `literal`: nome com * ou [ não vira padrão
      const spec = part.map((r) => `:(top,icase,literal)${r}`);
      const list = async (flags) => (await git(top, ['ls-files', '-z', ...flags, '--', ...spec])).toLowerCase().split('\0').filter(Boolean);
      const [tracked, other] = await Promise.all([list([]), list(['-o', '--exclude-standard'])]);
      const has = (files, r) => files.some((f) => f === r || f.startsWith(r + '/'));
      for (const r of part) { const k = r.toLowerCase(); out.set(r, has(tracked, k) ? 'tracked' : has(other, k) ? 'unsaved' : 'ignored'); }
    }
    return out;
  }

  return async function gitState(p) {
    const abs = path.resolve(p);
    // o `.git` do próprio alvo: é um repositório inteiro
    const t = gitTop(abs);
    if (!t) return GENERIC.has(path.basename(abs).toLowerCase()) ? 'unsaved' : 'none';
    const rel = path.relative(t.top, abs).split(path.sep).join('/');
    if (!rel) return 'tracked';
    let b = waiting.get(t.top);
    if (!b) {
      b = { rels: [] };
      waiting.set(t.top, b);
      b.done = new Promise((r) => { setTimeout(r, 5); }).then(() => { waiting.delete(t.top); return ask(t.top, b.rels); });
    }
    b.rels.push(rel);
    try {
      const s = (await b.done).get(rel);
      return s === 'ignored' && GENERIC.has(path.basename(abs).toLowerCase()) && await holdsRepo(abs) ? 'unsaved' : s;
    } catch { return 'error'; }
  };
}
