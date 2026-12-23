// Mede quanto cada tela leva, pela API e só com leitura: node bench/telas-bench.js [--sem-varredura] [--cache=pasta] [raiz]
import { startServer } from '../src/server.js';
import { fastParts } from '../src/index/index.js';

const args = process.argv.slice(2);
const root = args.find((a) => !a.startsWith('--')) || (process.env.SystemDrive || 'C:') + '\\';
const t0 = performance.now();
const srv = await startServer({ port: 0, ...fastParts({ dir: args.find((a) => a.startsWith('--cache='))?.slice(8) }) });
const warm = srv.warm();
const [base, token] = srv.url.split('/#t=');
const call = async (path, body) => {
  const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'X-Token': token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, bytes: text.length, json: text ? JSON.parse(text) : null };
};
const line = (name, ms, extra = '') => console.log(`${name.padEnd(34)} ${(ms / 1000).toFixed(3).padStart(9)} s  ${extra}`);
const time = async (name, fn) => { const t = performance.now(); const r = await fn(); line(name, performance.now() - t, r?.extra ?? (r?.status ? `HTTP ${r.status}, ${(r.bytes / 1024).toFixed(0)} KB` : '')); return r; };
const until = async (path, ok) => { for (;;) { const r = await call(path); if (ok(r.json)) return r; await new Promise((s) => { setTimeout(s, 20); }); } };
line('subir o servidor', performance.now() - t0);
{ const r = await call('/api/cleanup'); line('limpeza na tela ao abrir', performance.now() - t0, r.status === 200 ? 'sim' : 'ainda não'); }
until('/api/scan/status', (s) => s.state === 'done').then(() => line('mapa na tela ao abrir', performance.now() - t0));
await warm;
line('tudo em dia depois de abrir', performance.now() - t0);
for (const p of ['/api/drives', '/api/health', '/api/startup', '/api/memory']) { await time(p, () => call(p)); await time(p + ' (de novo)', () => call(p)); }
const first = await call('/api/cleanup');
line('limpeza: já tem o que mostrar?', 0, first.status === 200 ? 'sim' : 'não');
await call('/api/cleanup/refresh', {});
const seen = new Set();
const tc = performance.now();
await time('limpeza: medir tudo', () => until('/api/cleanup/status', (s) => {
  const pend = new Set(s.progress?.pending || []);
  for (const g of until.last || []) if (!pend.has(g) && !seen.has(g)) { seen.add(g); if (performance.now() - tc > 2000) line('  ' + g, performance.now() - tc); }
  until.last = pend;
  return !s.running;
}));
const c = await call('/api/cleanup');
line('limpeza: total', 0, `${c.json?.categories?.reduce((n, x) => n + x.items.length, 0)} itens, ${(c.json?.categories?.reduce((n, x) => n + x.size, 0) / 2 ** 30).toFixed(2)} GB`);
if (!args.includes('--sem-varredura')) {
  await call('/api/scan', { path: root });
  await time('mapa: varrer ' + root, async () => { const r = await until('/api/scan/status', (s) => s.state !== 'running'); const p = r.json.progress; return { extra: `${p?.files} arquivos, ${p?.dirs} pastas, ${(p?.bytes / 2 ** 30).toFixed(1)} GB` }; });
  await time('mapa: abrir a raiz', () => call('/api/tree?path=' + encodeURIComponent(root)));
  await time('arquivos grandes', () => call('/api/large-files'));
}
await srv.close();
process.exit(0);
