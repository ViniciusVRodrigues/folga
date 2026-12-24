// `folga limpezas` pela borda: o comando de verdade sobre um registro em pasta temporária.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const bin = path.resolve('bin/folga.js');
function run(lines, args = [], anterior = []) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'folga-limp-'));
  const dir = path.join(base, 'folga');
  fs.mkdirSync(dir);
  const enc = (l) => l.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n') + '\n';
  if (lines) fs.writeFileSync(path.join(dir, 'limpezas.jsonl'), enc(lines));
  if (anterior.length) fs.writeFileSync(path.join(dir, 'limpezas.jsonl.anterior'), enc(anterior));
  const r = spawnSync(process.execPath, [bin, 'limpezas', ...args], {
    encoding: 'utf8', env: { ...process.env, LOCALAPPDATA: base, USERPROFILE: base },
  });
  fs.rmSync(base, { recursive: true, force: true });
  return r;
}
const L = (quando, etapa, extra) => ({ quando, etapa, item: 'Cache', caminhos: ['C:\\a'], ...extra });

test('une vai apagar e feito, mostra tamanho, destino e hora local', () => {
  const t = new Date(2026, 11, 20, 9, 5);
  const r = run([
    L(t.toISOString(), 'vai apagar', { destino: 'Lixeira' }),
    L(new Date(t.getTime() + 1000).toISOString(), 'feito', { resultado: 'done', bytes: 1.5 * 1024 ** 3, destino: 'Lixeira', caminhos: ['C:\\b'] }),
  ]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /20\/12\/2026 09:05 · Cache · 1,5 GB · Lixeira/);
  assert.match(r.stdout, /C:\\a/);
  assert.match(r.stdout, /C:\\b/);
  assert.equal(r.stdout.match(/Cache/g).length, 1);
});

test('falhou, interrompida, feito sem vai apagar, linhas ruins e arquivo anterior', () => {
  const r = run([
    'lixo', '{"quando":"x"}', '{"a":1}', '[1]',
    L('2026-12-02T10:00:00Z', 'vai apagar'),
    L('2026-12-03T10:00:00Z', 'feito', { item: 'Solto', resultado: 'done', bytes: 10, destino: 'de vez' }),
    L('2026-12-04T10:00:00Z', 'vai apagar', { item: 'Outro' }),
    L('2026-12-04T11:00:00Z', 'feito', { item: 'Outro', resultado: 'failed', motivo: 'access-denied' }),
  ], [], [L('2026-12-01T10:00:00Z', 'feito', { item: 'Velho', resultado: 'done', bytes: 2048 })]);
  const out = r.stdout;
  assert.match(out, /Cache · interrompida/);
  assert.match(out, /Outro · falhou: access-denied/);
  assert.match(out, /Solto · 10 B · de vez/);
  assert.match(out, /Velho · 2,0 KB/);
  assert.ok(out.indexOf('Outro') < out.indexOf('Solto') && out.indexOf('Solto') < out.indexOf('Cache') && out.indexOf('Cache') < out.indexOf('Velho'));
});

test('--ultimas limita; valor inválido sai com 1; sem registro avisa', () => {
  const lines = [1, 2, 3].map((n) => L(`2026-12-0${n}T10:00:00Z`, 'feito', { item: `i${n}`, resultado: 'done', bytes: 1 }));
  const r = run(lines, ['--ultimas', '2']);
  assert.match(r.stdout, /i3/);
  assert.doesNotMatch(r.stdout, /i1/);
  for (const a of [['--ultimas'], ['--ultimas', '0'], ['--ultimas', 'x'], ['--ultimas', '1.5']]) {
    const bad = run(lines, a);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /^folga/);
    assert.doesNotMatch(bad.stderr, /\bat \w/);
  }
  const vazio = run(null);
  assert.equal(vazio.status, 0);
  assert.match(vazio.stdout, /nenhuma limpeza registrada/);
});
