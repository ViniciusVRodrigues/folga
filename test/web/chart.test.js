import { test } from 'node:test';
import assert from 'node:assert/strict';
import { niceTicks, timeTicks, segments, nearest } from '../../web/lib/chart.js';

const H = 3600000;
test('eixos: marcas redondas que cabem na escala e datas em número limitado, de horas a anos', () => {
  for (const max of [0.4, 7, 33, 88, 953]) {
    const tk = niceTicks(max);
    assert.ok(tk[0] === 0 && tk.length >= 2 && tk.length <= 6 && tk.at(-1) <= max, String(max));
  }
  const from = new Date(2026, 0, 5, 9).getTime();
  for (const h of [2, 30, 24 * 7, 24 * 30, 24 * 900, 24 * 9000]) {
    const { ticks } = timeTicks(from, from + h * H, 5);
    assert.ok(ticks.length >= 1 && ticks.length <= 6 && ticks.every((v) => v >= from && v <= from + h * H), `${h} h`);
  }
});
test('buraco longo interrompe a linha só quando aparece na tela; a leitura pega o ponto mais perto', () => {
  const pts = [0, 4, 52, 56].map((h) => ({ ms: h * H }));
  assert.deepEqual(segments(pts, (ms) => ms / H).map((s) => s.length), [2, 2]);
  assert.equal(segments(pts, (ms) => ms / H / 10).length, 1);
  assert.deepEqual([-5, 1, 3, 40, 99].map((h) => nearest(pts, h * H)), [0, 0, 1, 2, 3]);
  assert.equal(nearest(pts.slice(0, 1), 9), 0);
});
