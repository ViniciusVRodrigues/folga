import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRouter, sendError } from './router.js';
import { createEvents } from './events.js';
import { createPicks } from './clean/picks.js';
import { registrars } from './routes/index.js';

const DEFAULT_WEB_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');

const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'";

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function tokenOk(given, expected) {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** A tela inteira na memória: a atualização automática troca os arquivos com o programa aberto, e tela nova não fala com programa velho. */
function readWeb(webRoot) {
  const files = new Map();
  for (const e of fs.readdirSync(webRoot, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const file = path.join(e.parentPath ?? e.path, e.name);
    files.set('/' + path.relative(webRoot, file).split(path.sep).join('/'), fs.readFileSync(file));
  }
  return files;
}

function serveStatic(req, res, url, web) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendError(res, 404, 'NOT_FOUND', 'Não encontrado');
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { return sendError(res, 400, 'BAD_REQUEST', 'Caminho inválido'); }
  if (rel.endsWith('/')) rel += 'index.html';
  const body = web.get(rel); // só o que foi lido da pasta: não há caminho para escapar dela
  if (!body) return sendError(res, 404, 'NOT_FOUND', 'Não encontrado');
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(rel).toLowerCase()] || 'application/octet-stream', 'Content-Length': body.length });
  return res.end(req.method === 'HEAD' ? undefined : body);
}

export async function startServer({ port = 0, host = '127.0.0.1', webRoot = DEFAULT_WEB_ROOT, token, largeFileMin, catalog, clean, scanTree, memory, startup, index, shelf, windowsSize, usage, cleanLog, closeFast } = {}) {
  token = token || crypto.randomBytes(32).toString('hex');
  const events = createEvents();
  const state = { scan: null, seq: 0 };
  const router = createRouter();
  const web = readWeb(path.resolve(webRoot));
  const ctx = { events, state, largeFileMin, catalog, clean, scanTree, memory, startup, index, shelf, windowsSize, usage, cleanLog };
  ctx.picks = createPicks({ env: catalog?.env || process.env });
  ctx.warm = []; // o que a primeira tela mostra
  ctx.warmNext = []; // o resto, para não disputar o disco com ela
  for (const register of registrars) register(router, ctx);
  router.get('/api/events', ({ req, res }) => { events.add(req, res); });

  let boundPort = port;
  const server = http.createServer(async (req, res) => {
    const hosts = new Set([`127.0.0.1:${boundPort}`, `localhost:${boundPort}`]);
    const origins = new Set([`http://127.0.0.1:${boundPort}`, `http://localhost:${boundPort}`]);
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    try {
      if (!hosts.has(req.headers.host || '')) return sendError(res, 403, 'FORBIDDEN', 'Host não permitido');
      if (req.headers.origin !== undefined && !origins.has(req.headers.origin)) return sendError(res, 403, 'FORBIDDEN', 'Origin não permitido');
      const url = new URL(req.url, `http://127.0.0.1:${boundPort}`);
      if (url.pathname.startsWith('/api/')) {
        res.setHeader('Cache-Control', 'no-store');
        const given = url.pathname === '/api/events' ? url.searchParams.get('t') : req.headers['x-token'];
        if (!tokenOk(given, token)) return sendError(res, 403, 'FORBIDDEN', 'Token inválido');
        if (!(await router.handle(req, res, url))) sendError(res, 404, 'NOT_FOUND', 'Rota não encontrada');
        return;
      }
      serveStatic(req, res, url, web);
    } catch {
      if (!res.headersSent) sendError(res, 500, 'INTERNAL', 'Erro interno');
      else res.end();
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  boundPort = server.address().port;

  return {
    url: `http://127.0.0.1:${boundPort}/#t=${token}`,
    port: boundPort,
    token,
    events,
    state,
    /** Deixa prontas, por trás, as telas que a pessoa vai abrir. */
    async warm() {
      for (const group of [ctx.warm, ctx.warmNext]) await Promise.all(group.map((f) => f().catch(() => {})));
    },
    close() {
      state.scan?.controller.abort();
      events.closeAll();
      const closed = new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
      return Promise.all([closed, closeFast?.()]).then(() => {});
    },
  };
}
