import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adviseWsl, advisePagefile, pagefileMode, GB } from '../src/memory/advice.js';
import { parseWslConfig } from '../src/memory/wsl.js';

test('teto do WSL: recomendação pelo uso medido', () => {
  const a = (ram, ceiling, used, source = 'wslconfig') => adviseWsl({ ram: (ram - 0.1) * GB, ceiling: ceiling * GB, used: used && used * GB, source }).level;
  assert.equal(a(32, 16, null), 'unknown');
  assert.equal(a(32, 8, 7.5), 'raise');
  assert.equal(a(16, 8, 7.5), 'full'); // já é metade da RAM
  assert.equal(a(32, 16, 3, 'default'), 'set');
  assert.equal(a(32, 24, 5), 'lower');
  assert.equal(a(32, 8, 1), 'ok'); // teto pequeno não baixa por uma medida calma
  assert.equal(a(8, 4, 3.9), 'full');
});

test('pagefile: recomendação cobre o pico, e a sugestão de aumento é maior que o atual', () => {
  const a = (mode, size, peak, limit = 32 + size) => advisePagefile({ ram: 32 * GB, mode, size: size * GB, commit: { peak: peak * GB, limit: limit * GB } });
  assert.equal(a('none', 0, 20).level, 'enable');
  assert.equal(a('auto', 8, 39).level, 'ok');
  assert.equal(a('fixed', 16, 30).level, 'ok');
  const up = a('fixed', 16, 47);
  assert.equal(up.level, 'raise');
  assert.ok(up.suggested > 16 * GB);
  assert.equal(a('fixed', 64, 30).level, 'lower');
});

test('lê o modo do pagefile no registro e o .wslconfig com comentários', () => {
  assert.equal(pagefileMode(['?:\\pagefile.sys'], [{}]), 'auto');
  assert.equal(pagefileMode(['C:\\pagefile.sys 0 0'], [{}]), 'auto');
  assert.equal(pagefileMode(['C:\\pagefile.sys 16384 16384'], [{}]), 'fixed');
  assert.equal(pagefileMode([], []), 'none');
  assert.equal(parseWslConfig('\uFEFF[WSL2]\r\n# memory=2GB\r\nmemory = 6144MB').memory, 6 * GB);
  assert.equal(parseWslConfig('[outra]\nmemory=6GB').memory, null);
  assert.equal(parseWslConfig('[experimental]\nautoMemoryReclaim=disabled').reclaimOff, true);
});
