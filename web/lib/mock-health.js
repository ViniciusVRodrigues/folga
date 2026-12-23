// Saúde de mentira para o ?mock=1. `variant` força um estado: off, invalid, empty, one, old (sem memória e sem Docker), error.
const GB = 1024 ** 3;
const HOUR = 3600000;
const pad = (n) => String(n).padStart(2, '0');
const stamp = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const round = (n) => Math.round(n * 10) / 10;

export function mockHealth(variant, { days = 30, from, to } = {}, now = Date.now()) {
  if (variant === 'error') throw new Error('Erro de exemplo');
  if (variant === 'off') return { state: 'off' };
  if (variant === 'invalid') return { state: 'invalid', message: 'configuração inválida: "metaLivreGB" precisa ser um número' };
  const config = { metaLivreGB: 80, criticoGB: 30, dockerAvisoGB: 40, unidade: 'C:\\', remover: variant !== 'old', measures: true };
  if (variant === 'empty') return { state: 'empty', config, skipped: 0 };
  const all = [];
  for (let i = 0; i < 270; i++) {
    const h = (270 - i) * 4;
    if (h % 24 >= 16 || (h > 200 && h < 260)) continue; // PC desligado
    const wave = Math.sin(i / 9) * 12;
    const old = i < 90 || variant === 'old';
    all.push({ at: stamp(now - h * HOUR), freeGB: round(96 - i * 0.16 + wave), dockerGB: variant === 'old' ? 0 : round(24 + i * 0.07), memFreeGB: old ? null : round(13 + Math.sin(i / 3) * 6), memTotalGB: old ? null : 32, mode: 'normal' });
  }
  const list = variant === 'one' ? all.slice(-1) : all;
  const cut = days ? stamp(now - days * 24 * HOUR) : '';
  const points = list.filter((p) => p.at >= cut);
  const dates = points.filter((_, i) => i % 5 === 0).map((p) => p.at);
  const a = from || dates[0];
  const b = to || dates.at(-1);
  const span = dates.length ? (dates.indexOf(b) - dates.indexOf(a)) / dates.length : 0;
  const grow = (path, before, delta) => ({ path, before: before && before * GB, after: ((before || 0) + delta * span) * GB, delta: delta * span * GB });
  const items = dates.length < 2 ? [] : [
    grow('C:\\Users\\voce\\AppData\\Local\\Docker', 21.4, 12.7), grow('C:\\code\\loja-virtual', 2.1, 6.3), grow('C:\\Users\\voce\\AppData\\Local\\ferramenta-com-um-nome-de-pasta-bem-comprido-para-testar-a-quebra-de-linha', null, 3.2),
    grow('C:\\code\\site-institucional', 1.4, 0.9), grow('C:\\ProgramData\\Atualizador', 0.6, 0.2)];
  return {
    state: 'ok', config, total: list.length, points, growth: { dates, from: a ?? null, to: b ?? null, items },
    actions: variant === 'old' || variant === 'one'
      ? { removed: { bytes: 0, count: 0 }, trash: { bytes: 0, count: 0 }, docker: { bytes: 0, count: 0 }, unsized: 0, byType: [], simulated: { at: list.at(-1).at, bytes: 9.4 * GB, count: 14, unsized: 3, byType: [{ type: 'worktree', bytes: 8.1 * GB, count: 9 }, { type: 'temp', bytes: 1.3 * GB, count: 2 }, { type: 'docker', bytes: 0, count: 3 }] } }
      : { removed: { bytes: 18.6 * GB, count: 42 }, trash: { bytes: 2.4 * GB, count: 3 }, docker: { bytes: 7.8 * GB, count: 4 }, unsized: 2, byType: [{ type: 'worktree', bytes: 14.2 * GB, count: 21 }, { type: 'docker', bytes: 7.8 * GB, count: 4 }, { type: 'temp', bytes: 4.4 * GB, count: 21 }, { type: 'artefato', bytes: 2.4 * GB, count: 3 }, { type: 'npm-cache', bytes: 0, count: 2 }], simulated: null },
    skipped: variant === 'one' ? 0 : 1,
  };
}
