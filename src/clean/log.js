// Registro do que saiu pela tela: uma linha JSON antes e outra depois de cada item, com hora e caminho. Fica só neste PC.
import fs from 'node:fs';
import path from 'node:path';

const MAX = 10 * 1024 ** 2;

export function createCleanLog(file) {
  return (line) => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if ((fs.statSync(file, { throwIfNoEntry: false })?.size || 0) > MAX) fs.renameSync(file, file + '.anterior');
      fs.appendFileSync(file, JSON.stringify({ quando: new Date().toISOString(), ...line }) + '\n');
    } catch { /* sem registro a limpeza segue */ }
  };
}
