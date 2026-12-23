// Leitor da tabela do NTFS (o que roda elevado), numa imagem de disco de verdade; aqui nada pede permissão.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHost } from '../src/index/host.js';
import { createIndex } from '../src/index/volume.js';
import { buildMftScript } from '../src/index/elevated.js';

const file = (p) => fileURLToPath(new URL(p, import.meta.url));

test('lê a unidade pela tabela do NTFS e responde como o índice comum', { skip: process.platform !== 'win32', timeout: 120000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'folga-mft-'));
  const img = path.join(tmp, 'd.img');
  fs.writeFileSync(img, zlib.gunzipSync(fs.readFileSync(file('./fixtures/volume-ntfs.img.gz'))));
  const host = createHost({ dir: path.join(tmp, 'cache') });
  t.after(async () => { await host.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
  const script = (pipe) => `Add-Type -Path '${file('../src/index/win/FolgaMft.cs')}' -ReferencedAssemblies System.Core
    $p = New-Object IO.Pipes.NamedPipeClientStream '.', '${pipe}', 'Out'
    exit [FolgaMft]::Read('${img}', $p, [Action]{ $p.Connect(10000) })`;
  const elevate = (drive, pipe) => new Promise((resolve) => {
    assert.match(buildMftScript(drive, pipe), /FolgaMft/);
    execFile('powershell.exe', ['-NoProfile', '-Command', script(pipe)], (e, out, err) => { if (e) t.diagnostic(err); resolve({ ok: !e }); });
  });

  const refused = createIndex(host, { elevate: async () => ({ ok: false, declined: true }) });
  assert.equal((await refused.refreshElevated('Q:\\')).state, 'declined');
  assert.equal(refused.has('Q:\\'), false);

  const ix = createIndex(host, { elevate });
  assert.equal((await ix.refreshElevated('Q:\\')).state, 'ready');
  const size = async (p) => { const s = await ix.size(p); return s && [s.logical, s.files]; };
  // o mesmo que o sistema de arquivos informou ao criar a imagem; os 32 nomes a mais (hardlinks) não contam de novo
  assert.deepEqual(await size('Q:\\'), [5060149, 304]);
  assert.deepEqual(await size('Q:\\Fotos ç ã'), [50000 + 9001, 2]);
  assert.deepEqual(await size('Q:\\vazia'), [3, 1], '30 nomes do mesmo arquivo, em mais de um registro da tabela');
  assert.equal((await size('Q:\\muitos'))[1], 300, 'os apagados não contam');
  assert.equal(await size('Q:\\$Extend'), null, 'o que é do próprio sistema de arquivos não aparece');
  const { files } = await ix.dev('Q:\\', { depth: 3, names: ['node_modules'] });
  assert.deepEqual(files, ['Q:\\Fotos ç ã\\três.dmp']);
});

test('o leitor elevado só aceita uma unidade e um pipe sorteado', () => {
  const pipe = 'folga-' + '0A'.repeat(16);
  assert.throws(() => buildMftScript("C:'; calc", pipe));
  assert.throws(() => buildMftScript('C:', "x'; calc"));
  assert.match(buildMftScript('C:', pipe), /if \(\$h -ne '[0-9a-f]{64}'\) \{ exit 3 \}/);
});
