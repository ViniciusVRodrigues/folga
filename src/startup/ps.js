import fs from 'node:fs';
import { run } from '../clean/exec.js';
import { POWERSHELL } from '../scan/fast.js';

const file = (name) => fs.promises.readFile(new URL(`./win/${name}.ps1`, import.meta.url), 'utf8');
const CV = 'Software\\Microsoft\\Windows\\CurrentVersion';

/** Onde o Windows guarda a inicialização. Os testes trocam tudo por uma chave própria. */
export const WINDOWS_PLACES = {
  user: `HKCU:\\${CV}`,
  machine: `HKLM:\\${CV}`,
  machine32: 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion',
  appModel: `HKCU:\\Software\\Classes\\Local Settings\\${CV}\\AppModel`,
  userFolder: null,
  machineFolder: null,
};

/**
 * Roda um script fixo do pacote. Os parâmetros vão em base64 e viram dados ($P), nunca código.
 * -EncodedCommand dispensa mudar a política de execução do PC.
 */
export async function runScript(name, params = {}, { exec = run, timeout = 60000 } = {}) {
  const b64 = Buffer.from(JSON.stringify(params), 'utf8').toString('base64');
  const script = [
    await file('comum'),
    `$P = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')) | ConvertFrom-Json`,
    await file(name),
  ].join('\n');
  const { stdout } = await exec(POWERSHELL, [
    '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
  ], { timeout, maxBuffer: 32 * 1024 * 1024 });
  const text = stdout.trim();
  return text ? JSON.parse(text) : [];
}
