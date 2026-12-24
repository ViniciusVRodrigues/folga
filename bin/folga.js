#!/usr/bin/env node
// Precisa vir antes de qualquer módulo que faça I/O.
process.env.UV_THREADPOOL_SIZE ??= process.argv[2] === 'auto' ? '4' : '32';

const args = process.argv.slice(2);

if (args[0] === '--conferir') {
  // Só carrega tudo e sai: é como a atualização sabe que a versão nova abre.
  await import('../src/server.js');
  await import('../src/auto/run.js');
  await import('../src/index/index.js');
  await import('../src/update.js');
  process.exit(0);
}

if (args[0] === 'limpezas') {
  // Só lê o registro local: não abre servidor nem navegador, não atualiza e não usa a rede.
  const i = args.indexOf('--ultimas');
  const n = i === -1 ? 20 : /^\d+$/.test(args[i + 1] ?? '') ? Number(args[i + 1]) : 0;
  if (n < 1) {
    console.error('folga: --ultimas precisa de um número inteiro maior que zero');
    process.exit(1);
  }
  const { readCleanings, formatCleaning, limpezasFile } = await import('../src/clean/historico.js');
  const list = readCleanings(limpezasFile()).slice(0, n);
  console.log(list.length ? list.map(formatCleaning).join('\n\n') : 'nenhuma limpeza registrada');
  process.exit(0);
}

/** Atualiza e, se mudou de versão, roda este mesmo comando nela. FOLGA_ATUALIZADO evita repetir. */
async function updateAndRerun({ fetch = true } = {}) {
  if (args.includes('--sem-atualizar') || process.env.FOLGA_ATUALIZADO) return;
  let r;
  try {
    const { updateSelf, updateWaiting } = await import('../src/update.js');
    if (!fetch && !updateWaiting()) return;
    r = await updateSelf({ fetch });
  } catch (e) { r = { updated: false, reason: `não abriu a atualização (${e.message})` }; }
  if (!r.updated) {
    if (/abriu|diferentes/.test(r.reason)) console.log(`folga: ${r.reason}.`);
    return;
  }
  console.log(`folga: atualizado (${r.from} -> ${r.to}).`);
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, process.argv.slice(1), { stdio: 'inherit', windowsHide: true, env: { ...process.env, FOLGA_ATUALIZADO: '1' } });
  process.on('SIGINT', () => {}); // o Ctrl+C chega também ao filho, que encerra o servidor
  const code = await new Promise((resolve) => { child.on('error', () => resolve(1)); child.on('exit', (c) => resolve(c ?? 1)); });
  process.exit(code);
}

if (args[0] === 'auto') {
  // Modo automático, sem tela (tarefa agendada). Só age com a configuração local; simula por padrão.
  // Prioridade ociosa: git, docker e PowerShell abertos daqui herdam.
  const os = await import('node:os');
  try { os.setPriority(os.constants.priority.PRIORITY_LOW); } catch { /* segue na prioridade normal */ }
  const { runAuto } = await import('../src/auto/run.js');
  const c = args.indexOf('--config');
  const { existsSync } = await import('node:fs');
  const { defaultConfigPath } = await import('../src/auto/config.js');
  if (existsSync(c !== -1 ? args[c + 1] ?? '' : defaultConfigPath())) await updateAndRerun(); // desligado não usa a rede
  try {
    const res = await runAuto({ simular: args.includes('--simular'), agora: args.includes('--agora'), ...(c !== -1 ? { configPath: args[c + 1] } : {}) });
    if (res.desligado) console.log(`folga auto: desligado (sem ${res.configPath}); nada feito.`);
    else if (res.ocupado) console.log('folga auto: outra execução em andamento; nada feito.');
    else if (res.naoComecou) console.log(`folga auto: adiado (${res.adiado}); nada feito.`);
    else {
      const n = (d) => res.worktrees.filter((w) => w.decision === d).length;
      console.log(`folga auto: modo ${res.modo}${res.remover ? '' : ' (simulação)'}; livre ${res.livreAntesGB} -> ${res.livreDepoisGB} GB; worktrees: ${n('removido')} removidos, ${n('removeria')} removeria, ${n('falhou')} falharam, ${n('fica')} ficam.`);
      for (const a of res.avisos) console.log(`aviso: ${a}`);
      console.log(`relatório: ${res.relatorio}`);
    }
    if (!res.desligado && !res.ocupado) {
      const { keepIndex } = await import('../src/index/index.js');
      await keepIndex({ full: !res.naoComecou });
    }
    process.exit(0);
  } catch (e) {
    console.error(`folga auto: ${e.message}`);
    process.exit(1);
  }
}

await updateAndRerun({ fetch: false }); // só o que já foi baixado: abrir não espera a rede

const { execFile } = await import('node:child_process');
const { startServer } = await import('../src/server.js');
const { fastParts } = await import('../src/index/index.js');
let port = 0;
const i = args.indexOf('--port');
if (i !== -1) {
  port = Number(args[i + 1]);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error('folga: --port precisa de um número entre 0 e 65535');
    process.exit(1);
  }
}
const noOpen = args.includes('--no-open');

const srv = await startServer({ port, ...fastParts() }).catch(async (e) => {
  // esta versão não abriu: já busca outra, senão ela nunca seria trocada
  if (!args.includes('--sem-atualizar')) await (await import('../src/update.js')).lookForUpdate();
  throw e;
});
console.log(`folga rodando em ${srv.url}`);

if (!noOpen && process.platform === 'win32') {
  // O título vazio é '' (o Node o entrega como ""); a URL só tem http://127.0.0.1:porta/#t=hex.
  execFile('cmd', ['/c', 'start', '', srv.url], { windowsHide: true }, () => {});
}

srv.warm().catch(() => {});
if (!args.includes('--sem-atualizar')) import('../src/update.js').then(async ({ lookForUpdate }) => {
  if (await lookForUpdate()) console.log('folga: há versão nova; ela entra na próxima vez que você abrir.');
}).catch(() => {});

const stop = () => { srv.close().then(() => process.exit(0)); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
