// Fala com o ajudante residente (win/host.ps1): um PowerShell só, sem elevação, aberto enquanto o folga roda.
// Subir o PowerShell e compilar o C# custa segundos; aqui isso acontece uma vez, e não a cada leitura.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StringDecoder } from 'node:string_decoder';
import { POWERSHELL } from '../scan/fast.js';

const HOST = fileURLToPath(new URL('./win/host.ps1', import.meta.url));
const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');

export const cacheDir = (env = process.env) => path.join(env.LOCALAPPDATA || path.join(env.USERPROFILE || '.', 'AppData', 'Local'), 'folga', 'cache');

/** Parado por `idleMs`, o ajudante grava o índice e sai, para não segurar memória; o próximo pedido abre outro. */
export function createHost({ dir = cacheDir(), start, idleMs = 5 * 60 * 1000 } = {}) {
  let idle = null;
  let child = null;
  let seq = 0;
  let epoch = 0; // muda quando o ajudante sai: o que estava carregado nele se perdeu
  let waiting = new Map();
  const sources = new Map(); // tipo -> promessa de carga, por processo

  function open() {
    if (child) return child;
    // -EncodedCommand dispensa mudar a política de execução do PC
    const script = fs.readFileSync(HOST, 'utf8');
    child = (start || ((s) => spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(s, 'utf16le').toString('base64')], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    })))(script);
    const me = child;
    const dec = new StringDecoder('utf8');
    let rest = '';
    let cur = null;
    child.stdout.on('data', (d) => {
      const lines = (rest + dec.write(d)).split('\n');
      rest = lines.pop();
      for (const l of lines) {
        if (!cur) {
          const m = /^=(\d+)\t(ok|erro)\t(\d+)$/.exec(l);
          if (!m) continue;
          cur = { id: Number(m[1]), ok: m[2] === 'ok', left: Number(m[3]), rows: [] };
        } else { cur.rows.push(l); cur.left--; }
        if (cur.left === 0) {
          const w = waiting.get(cur.id);
          waiting.delete(cur.id);
          if (w) { if (cur.ok) w.resolve(cur.rows); else w.reject(new Error(cur.rows.join(' ') || 'falhou')); }
          cur = null;
        }
      }
    });
    const gone = () => {
      if (child !== me) return;
      child = null;
      epoch++;
      sources.clear();
      const all = waiting;
      waiting = new Map();
      for (const w of all.values()) w.reject(new Error('o ajudante saiu'));
    };
    child.on('error', gone);
    child.on('exit', gone);
    child.stdin.on('error', () => {});
    child.unref();
    child.stdout.unref?.();
    child.stdin.unref?.();
    return child;
  }

  /** Solta o processo já: quem pedir daqui em diante abre outro, e este termina de gravar sozinho. */
  function leave() {
    const c = child;
    if (!c || waiting.size) return;
    child = null;
    epoch++;
    sources.clear();
    c.stdin.end();
  }

  /** Um pedido; as linhas da resposta. O ajudante atende um por vez, na ordem. */
  function call(cmd, args = [], { timeout = 120000 } = {}) {
    return new Promise((resolve, reject) => {
      const c = open();
      const id = ++seq;
      clearTimeout(idle);
      // passou do tempo: o ajudante travou; o próximo pedido abre outro
      const tm = setTimeout(() => { waiting.delete(id); reject(new Error('o ajudante não respondeu')); c.kill(); }, timeout);
      const end = (fn) => (v) => { clearTimeout(tm); if (!waiting.size) { c.stdout.unref?.(); clearTimeout(idle); idle = setTimeout(leave, idleMs); idle.unref(); } fn(v); };
      waiting.set(id, { resolve: end(resolve), reject: end(reject) });
      c.stdout.ref?.();
      c.stdin.write(`${id}\t${cmd}\t${args.map(b64).join(',')}\n`);
    });
  }

  /** Carrega um .cs do pacote no ajudante, conferindo o sha256. */
  function load(type, file) {
    open();
    if (!sources.has(type)) {
      const sha = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').toUpperCase();
      sources.set(type, call('load', [type, file, sha, dir]).catch((e) => { sources.delete(type); throw e; }));
    }
    return sources.get(type);
  }

  return {
    call, load, dir,
    get epoch() { return epoch; },
    kill() { child?.kill(); if (child) child.emit('exit'); },
    /** Fecha a entrada: o ajudante grava o índice e sai sozinho. */
    close() {
      const c = child;
      clearTimeout(idle);
      if (!c) return Promise.resolve();
      return new Promise((resolve) => {
        const tm = setTimeout(() => { c.kill(); resolve(); }, 20000);
        c.once('exit', () => { clearTimeout(tm); resolve(); });
        c.ref();
        c.stdin.end();
      });
    },
  };
}
