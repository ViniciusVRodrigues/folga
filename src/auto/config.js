import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { protectedReason } from '../clean/guard.js';

export const DEFAULTS = {
  raizes: [], excluir: [], refaziveis: [], artefatos: [], medir: [], docker: {},
  metaLivreGB: 80, criticoGB: 30, emergenciaGB: 10, diasParado: 3, remover: false, dockerAvisoGB: 40, unidade: null, dados: null, historico: null,
  ociosoMin: 10, cpuMax: 50, ramLivreGB: 4, intervaloHoras: 0,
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
  for (const k of ['metaLivreGB', 'criticoGB', 'emergenciaGB', 'diasParado', 'dockerAvisoGB', 'ociosoMin', 'cpuMax', 'ramLivreGB', 'intervaloHoras']) {
    if (typeof c[k] !== 'number' || !(c[k] >= 0)) errs.push(`"${k}" precisa ser um número`);
  }
  if (c.diasParado < 1) errs.push('"diasParado" precisa ser pelo menos 1');
  for (const a of c.artefatos) {
    const dirs = a && (Array.isArray(a.pastas) ? a.pastas : [a.pasta]);
    if (!a || !dirs.length || dirs.some((d) => typeof d !== 'string' || !path.isAbsolute(d)) || typeof a.extensao !== 'string') errs.push('artefato precisa de "pasta" (ou "pastas") absoluta e "extensao"');
    else if (!['avisar', 'lixeira'].includes(a.acao || 'avisar')) errs.push(`acao inválida em ${dirs.join(', ')}`);
    else if (dirs.some((d) => protectedReason(d, { env }))) errs.push(`pasta protegida em artefato: ${dirs.join(', ')}`);
  }
  const d = c.docker;
  if (!d || typeof d !== 'object' || Array.isArray(d)) errs.push('"docker" precisa ser um objeto');
  else {
    if (d.imagens != null && !['soltas', 'sem-uso'].includes(d.imagens)) errs.push('"docker.imagens" é "soltas" ou "sem-uso"');
    if (d.volumes != null && (!Array.isArray(d.volumes) || d.volumes.some((v) => !v || typeof v.padrao !== 'string' || !v.padrao.trim()))) errs.push('"docker.volumes" é uma lista de { "padrao", "dias" }');
    for (const v of Array.isArray(d.volumes) ? d.volumes : []) if (v && v.dias != null && !(typeof v.dias === 'number' && v.dias >= 1)) errs.push(`"dias" do volume ${v.padrao} precisa ser pelo menos 1`);
    if (d.proteger != null && (!Array.isArray(d.proteger) || d.proteger.some((x) => typeof x !== 'string'))) errs.push('"docker.proteger" é uma lista de nomes');
  }
  if (!Array.isArray(c.medir) || c.medir.some((m) => typeof m !== 'string' || !path.isAbsolute(m))) errs.push('"medir" é uma lista de pastas absolutas');
  if (errs.length) throw Object.assign(new Error(`configuração inválida (${file}): ${errs.join('; ')}`), { code: 'CONFIG' });
  const local = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  c.dados = c.dados || path.join(local, 'folga', 'auto');
  c.historico = c.historico || path.join(c.dados, 'historico.csv');
  c.unidade = c.unidade || `${(env.SystemDrive || 'C:').toUpperCase()}\\`;
  c.remover = c.remover === true;
  return c;
}
