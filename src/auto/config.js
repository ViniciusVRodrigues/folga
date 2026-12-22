import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { protectedReason } from '../clean/guard.js';

export const DEFAULTS = {
  raizes: [], excluir: [], refaziveis: [], artefatos: [],
  metaLivreGB: 80, criticoGB: 30, diasParado: 3, remover: false, dockerAvisoGB: 40, unidade: null, dados: null, historico: null,
};

export function defaultConfigPath(env = process.env) {
  return path.join(env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'folga', 'auto.json');
}

/** Lê e valida a configuração. Devolve null se o arquivo não existe (modo automático desligado). */
export function loadConfig(file = defaultConfigPath(), env = process.env) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
  const c = { ...DEFAULTS, ...JSON.parse(raw.replace(/^\uFEFF/, '')) };
  const errs = [];
  if (!Array.isArray(c.raizes)) errs.push('"raizes" precisa ser uma lista');
  for (const r of c.raizes || []) {
    if (typeof r !== 'string' || !path.isAbsolute(r)) errs.push(`raiz inválida: ${r}`);
    else if (protectedReason(r, { env })) errs.push(`raiz protegida: ${r}`);
  }
  for (const k of ['metaLivreGB', 'criticoGB', 'diasParado', 'dockerAvisoGB']) {
    if (typeof c[k] !== 'number' || !(c[k] >= 0)) errs.push(`"${k}" precisa ser um número`);
  }
  if (c.diasParado < 1) errs.push('"diasParado" precisa ser pelo menos 1');
  for (const a of c.artefatos) {
    if (!a || typeof a.pasta !== 'string' || !path.isAbsolute(a.pasta) || typeof a.extensao !== 'string') errs.push('artefato precisa de "pasta" absoluta e "extensao"');
    else if (!['avisar', 'lixeira'].includes(a.acao || 'avisar')) errs.push(`acao inválida em ${a.pasta}`);
  }
  if (errs.length) throw Object.assign(new Error(`configuração inválida (${file}): ${errs.join('; ')}`), { code: 'CONFIG' });
  const local = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  c.dados = c.dados || path.join(local, 'folga', 'auto');
  c.historico = c.historico || path.join(c.dados, 'historico.csv');
  c.unidade = c.unidade || `${(env.SystemDrive || 'C:').toUpperCase()}\\`;
  c.remover = c.remover === true;
  return c;
}
