#!/usr/bin/env node
// Precisa vir antes de qualquer módulo que faça I/O.
process.env.UV_THREADPOOL_SIZE ??= process.argv[2] === 'auto' ? '4' : '32';

const args = process.argv.slice(2);

if (args[0] === 'auto') {
  // Modo automático, sem tela (tarefa agendada). Só age com a configuração local; simula por padrão.
  // Prioridade ociosa: git, docker e PowerShell abertos daqui herdam.
  const os = await import('node:os');
  try { os.setPriority(os.constants.priority.PRIORITY_LOW); } catch { /* segue na prioridade normal */ }
  const { runAuto } = await import('../src/auto/run.js');
  const c = args.indexOf('--config');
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
    process.exit(0);
  } catch (e) {
    console.error(`folga auto: ${e.message}`);
    process.exit(1);
  }
}

const { execFile } = await import('node:child_process');
const { startServer } = await import('../src/server.js');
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

const srv = await startServer({ port });
console.log(`folga rodando em ${srv.url}`);

if (!noOpen && process.platform === 'win32') {
  // O título vazio é '' (o Node o entrega como ""); a URL só tem http://127.0.0.1:porta/#t=hex.
  execFile('cmd', ['/c', 'start', '', srv.url], { windowsHide: true }, () => {});
}

const stop = () => { srv.close().then(() => process.exit(0)); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
