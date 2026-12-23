// Índice do disco: as perguntas que as telas fazem, respondidas pelo ajudante sem reler o disco.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readElevated } from './elevated.js';

const SOURCE = fileURLToPath(new URL('./win/FolgaIndex.cs', import.meta.url));
const THREADS = 16;
const name = (s) => (s.startsWith('=') ? Buffer.from(s.slice(1), 'base64').toString('utf8') : s);
const delay = (ms) => new Promise((r) => { setTimeout(r, ms); });
const keyOf = (p) => { const k = path.win32.resolve(p).toLowerCase(); return k.endsWith('\\') ? k : k + '\\'; };

/** `system`: a raiz que o programa mantém em dia (a unidade do Windows). */
export function createIndex(host, { system = (process.env.SystemDrive || 'C:') + '\\', elevate = readElevated } = {}) {
  const ready = new Map(); // raízes com índice aberto: chave -> como foi pedida
  const rootOf = (p) => { const k = keyOf(p); return [...ready].find(([r]) => k.startsWith(r))?.[1] || null; };
  let epoch = host.epoch;
  const has = (p) => host.epoch === epoch && !!rootOf(p);

  /** Se o ajudante saiu, o próximo pedido abre outro: recarrega nele os índices que estavam abertos. */
  async function reopen() {
    if (host.epoch === epoch) return;
    epoch = host.epoch;
    const roots = [...ready.values()];
    ready.clear();
    for (const r of roots) await refresh(r, { mode: 'show', wait: false });
  }
  const call = async (cmd, args, opts) => { await host.load('FolgaIndex', SOURCE); return host.call(cmd, args, opts); };
  const query = async (cmd, ...args) => { await reopen(); return call('query', [cmd, ...args]); };

  async function status(root) {
    const f = (await call('status', [root]))[0].split('\t');
    if (f[0] === 'none') return { state: 'none' };
    // `readAt`: até quando o índice aberto está em dia
    const s = { state: f[0], readAt: +f.at(-1), files: +f[1], dirs: +f[2], bytes: +f[3], unreadable: +f[4] };
    if (f[0] === 'building') return { ...s, current: name(f.slice(5, -1).join('\t')) };
    return s;
  }

  /**
   * Deixa o índice da raiz em dia. `mode`: 'auto' lê tudo só se o diário do Windows não basta, 'full' lê tudo,
   * 'delta' nunca lê tudo, 'show' responde já com o índice gravado e o põe em dia por trás. `wait: false` não espera uma leitura completa.
   * Devolve { state: 'ready' | 'building' | 'stale' | 'cancelled', reread, full }.
   */
  async function refresh(root, { mode = 'auto', wait = true, signal, onProgress } = {}) {
    if (host.epoch !== epoch) { epoch = host.epoch; ready.clear(); }
    const f = (await call('refresh', [root, host.dir, THREADS, mode]))[0].split('\t');
    if (f[0] === 'stale') return { state: 'stale', full: false };
    if (f[0] === 'ok') { ready.set(keyOf(root), root); return { state: 'ready', reread: +f[1], full: false }; }
    if ((await status(root)).readAt) ready.set(keyOf(root), root);
    if (!wait) return { state: 'building', full: true };
    for (;;) {
      if (signal?.aborted) await call('cancel', [root]);
      const s = await status(root);
      if (s.state === 'building') onProgress?.(s);
      else {
        if (signal?.aborted) return { state: 'cancelled', full: true };
        if (s.state === 'none') throw new Error('o índice não pôde ser lido');
        ready.set(keyOf(root), root);
        return { state: 'ready', full: true };
      }
      await delay(200);
    }
  }

  /**
   * Lê a unidade inteira pela tabela do NTFS, com o leitor elevado (o Windows pede permissão).
   * Devolve { state: 'ready' | 'declined' | 'failed' }; o que já estava aberto ou sendo lido continua valendo.
   */
  async function refreshElevated(root, { onProgress, signal } = {}) {
    if (host.epoch !== epoch) { epoch = host.epoch; ready.clear(); }
    const pipe = (await call('elevated', [root, host.dir, THREADS]))[0];
    let end = null;
    const reader = elevate(root.slice(0, 2), pipe, { signal }).then((r) => { end = r; }, () => { end = { ok: false }; });
    while (!end) {
      const s = await status(root);
      if (s.state === 'building') onProgress?.(s);
      await Promise.race([reader, delay(150)]);
    }
    if (!end.ok) {
      await call('drop', [root]);
      return { state: end.declined ? 'declined' : 'failed' };
    }
    ready.set(keyOf(root), root); // já pôs em dia o que mudou durante a leitura
    return { state: 'ready' };
  }

  /** Pasta no formato do mapa, ou null se não está no índice. */
  async function tree(p) {
    const rows = await query('tree', p);
    if (!rows.length) return null;
    const out = { children: [], topFiles: [] };
    for (const l of rows) {
      const f = l.split('\t');
      if (f[0] === 'N') {
        Object.assign(out, { size: +f[1], alloc: +f[2], files: +f[3], dirs: +f[4], noAccess: f[5] === '1', mtime: +f[6], otherFiles: { count: +f[7], size: +f[8] }, path: name(f.slice(9).join('\t')) });
        out.name = path.win32.basename(out.path) || out.path;
      } else if (f[0] === 'D') {
        const n = name(f.slice(6).join('\t'));
        out.children.push({ name: n, path: path.win32.join(out.path, n), size: +f[1], alloc: +f[2], items: +f[3], noAccess: f[4] === '1', mtime: +f[5] });
      } else out.topFiles.push({ size: +f[1], alloc: +f[2], mtime: +f[3], name: name(f.slice(4).join('\t')) });
    }
    return out;
  }

  async function large(p, min) {
    return (await query('large', p, min)).map((l) => {
      const f = l.split('\t');
      const file = name(f.slice(4).join('\t'));
      return { path: file, size: +f[1], mtime: +f[3], ext: path.win32.extname(file).toLowerCase() };
    });
  }

  // medições pedidas no mesmo instante vão juntas
  let batch = null;
  /** { size, logical, files, unreadable, newest } de uma pasta, ou null se não está no índice. */
  function size(p) {
    if (!has(p)) return Promise.resolve(null);
    if (!batch) {
      const b = batch = { paths: [], done: null };
      b.done = new Promise((r) => { setImmediate(r); }).then(() => { batch = null; return query('sizes', ...b.paths); });
    }
    const b = batch;
    const i = b.paths.push(p) - 1;
    return b.done.then((rows) => {
      const f = rows[i].split('\t');
      return f[0] === 'S' ? { size: +f[2], logical: +f[1], files: +f[3], unreadable: +f[4], newest: +f[5] } : null;
    });
  }

  /** Pastas com nome de artefato e arquivos especiais sob `root`, ou null se não está no índice. */
  async function dev(root, { depth, names, dirs = true }) {
    const rows = await query('dev', depth, names.join('|'), root, dirs ? 1 : 0);
    if (!rows.length) return null;
    const out = { artifacts: [], files: [] };
    for (const l of rows.slice(1)) {
      const f = l.split('\t');
      if (f[0] === 'A') out.artifacts.push({ project: name(f[1]), name: name(f[2]) });
      else out.files.push(name(f.slice(2).join('\t')));
    }
    return out;
  }

  /** Data mais recente de cada projeto (ms), ou null para o que não está no índice. */
  async function touched(projects, { depth, names }) {
    if (!projects.length) return [];
    return (await query('touched', depth, names.join('|'), ...projects)).map((l) => (l === '-' ? null : +l.split('\t')[1]));
  }

  return { refresh, refreshElevated, status, tree, large, size, dev, touched, has, rootOf, system };
}
