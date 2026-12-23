import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { updateSelf } from '../src/update.js';

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

/** Um "GitHub" local, quem publica nele e a cópia instalada. */
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folga-upd-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const [remote, dev, app] = ['remote.git', 'dev', 'app'].map((n) => path.join(dir, n));
  git(dir, 'init', '-q', '--bare', '-b', 'main', remote);
  git(dir, 'init', '-q', '-b', 'main', dev);
  git(dev, 'remote', 'add', 'origin', remote);
  const publish = (code) => {
    fs.mkdirSync(path.join(dev, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(dev, 'bin', 'folga.js'), code);
    git(dev, 'add', '.');
    git(dev, 'commit', '-q', '-m', 'v');
    git(dev, 'push', '-q', 'origin', 'main');
  };
  publish('// v1\n');
  git(dir, 'clone', '-q', remote, app);
  return { remote, app, publish, code: () => fs.readFileSync(path.join(app, 'bin', 'folga.js'), 'utf8').trim() };
}

test('versão nova na main entra; sem novidade ou sem rede, fica como está', async (t) => {
  const s = setup(t);
  assert.equal((await updateSelf({ root: s.app })).updated, false);
  s.publish('// v2\n');
  assert.equal((await updateSelf({ root: s.app })).updated, true);
  assert.equal(s.code(), '// v2');
  fs.renameSync(s.remote, s.remote + '.fora');
  assert.equal((await updateSelf({ root: s.app })).updated, false);
  assert.equal(s.code(), '// v2');
});

test('nunca mexe em mudança local, commit local, outra branch ou worktree', async (t) => {
  const s = setup(t);
  s.publish('// v2\n');
  const file = path.join(s.app, 'bin', 'folga.js');
  fs.writeFileSync(file, '// meu\n');
  assert.equal((await updateSelf({ root: s.app })).updated, false);
  assert.equal(s.code(), '// meu');
  git(s.app, 'commit', '-q', '-am', 'meu');
  assert.equal((await updateSelf({ root: s.app })).updated, false);
  assert.equal(s.code(), '// meu');
  git(s.app, 'checkout', '-q', '-b', 'outra', 'HEAD~1');
  assert.equal((await updateSelf({ root: s.app })).updated, false);
  assert.equal(s.code(), '// v1');
  const wt = s.app + '-wt';
  git(s.app, 'worktree', 'add', '-q', wt, '--detach');
  assert.equal((await updateSelf({ root: wt })).reason, 'cópia de trabalho');
});

test('versão que não abre é desfeita e não é tentada de novo; a próxima entra', async (t) => {
  const s = setup(t);
  s.publish('isto não é javascript\n');
  assert.match((await updateSelf({ root: s.app })).reason, /voltou a anterior/);
  assert.equal(s.code(), '// v1');
  assert.match((await updateSelf({ root: s.app })).reason, /não abriu neste PC/);
  s.publish('// v3\n');
  assert.equal((await updateSelf({ root: s.app })).updated, true);
  assert.equal(s.code(), '// v3');
});
