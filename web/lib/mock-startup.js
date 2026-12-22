// Inicialização de mentira (?mock=1). Para ver os outros estados: &startup=falha | parcial | vazio | mudou | recusa
import { ApiError } from './api.js';

const MB = 1024 ** 2;
let seq = 0;
const it = (kind, name, publisher, advice, enabled, memory, what, effect, o = {}) => ({
  id: kind + ':' + String(++seq).padStart(16, '0'), kind, scope: ['task', 'service'].includes(kind) ? 'machine' : 'user', name, publisher, enabled,
  running: memory === undefined ? null : memory > 0, memory: memory === undefined ? null : memory * MB, advice, what, effect, byPolicy: false,
  canToggle: !['task', 'service'].includes(kind) && !(advice === 'security' && enabled), guide: null, detail: `"C:\\Program Files\\${name}\\${name.split(' ')[0].toLowerCase()}.exe" --segundo-plano`, ...o,
});
const STAYS = 'Ele deixa de abrir sozinho, mas continua instalado.';
const steps = (...s) => ({ steps: s });

export function buildStartup() {
  seq = 0;
  const task = ['Tarefa agendada.', 'O que essa tarefa faz deixa de acontecer sozinho.'];
  const service = ['Serviço em segundo plano.', 'O programa dono do serviço pode perder alguma função.'];
  const list = [
    it('run', 'Loja de Jogos', 'Exemplo Jogos', 'optional', true, 312, 'Loja e biblioteca de jogos.', 'Ela abre quando você for jogar. As atualizações dos jogos esperam até lá.'),
    it('run', 'Conversa', 'Exemplo Conversa', 'optional', true, 486, 'Conversa por voz e texto.', 'Você só recebe chamadas e avisos depois de abrir o programa.'),
    it('store', 'Música', 'Exemplo Som', 'optional', true, 174, 'Música.', 'O programa abre quando você quiser ouvir.'),
    it('run', 'Navegador', 'Exemplo Web', 'optional', false, 0, 'Deixa o navegador pronto em segundo plano.', 'A primeira abertura fica um pouco mais lenta.'),
    it('run', 'Arquivos na Nuvem', 'Exemplo Nuvem', 'yours', true, 134, 'Sincroniza seus arquivos com a nuvem.', 'Seus arquivos param de sincronizar até você abrir o programa.'),
    it('run', 'ProgramaComNomeMuitoCompridoQueNaoTemEspacoNenhumParaQuebrarALinha_4F2A', null, 'yours', true, 0, 'Programa.', STAYS, { detail: '"C:\\Users\\voce\\AppData\\Local\\Programs\\PastaComNomeMuitoComprido\\Versao-2026.12.22.1\\programa-com-nome-comprido.exe" --iniciar --perfil=padrao --sem-janela' }),
    it('folder', 'Atalho antigo', null, 'yours', true, undefined, 'Atalho na pasta Inicializar.', STAYS),
    it('task', 'Minha rotina', null, 'yours', true, undefined, ...task, { guide: steps('Abra o menu Iniciar, digite "Agendador de Tarefas" e abra.', 'À esquerda, clique em "Biblioteca do Agendador de Tarefas".', 'Clique com o botão direito em "Minha rotina" e escolha "Desabilitar".') }),
    it('service', 'Rede Privada', 'Exemplo Rede', 'yours', true, 7, 'Rede privada entre os seus aparelhos.', 'Este PC pode ficar fora da rede privada.', { guide: steps('Abra o menu Iniciar, digite "Serviços" e escolha "Executar como administrador".', 'Dê dois cliques em "Rede Privada".', 'Em "Tipo de inicialização", troque "Automático" por "Manual" e clique em OK. Para voltar, escolha "Automático".') }),
    it('run', 'Painel de Áudio', 'Exemplo Áudio', 'keep', true, 12, 'Acompanha uma peça do PC, como som, vídeo ou rede.', 'Algum recurso dessa peça pode parar de funcionar. Na dúvida, deixe ligado.'),
    it('run', 'Ícone da Segurança do Windows', 'Microsoft Corporation', 'security', true, 3, 'Protege este PC.', 'O PC ficaria sem essa proteção. Deixe ligado.', { scope: 'machine' }),
    it('run', 'Antivírus Exemplo', 'Exemplo Proteção', 'security', false, 0, 'Protege este PC.', 'O PC ficaria sem essa proteção. Deixe ligado.'),
    it('store', 'App da Empresa', 'Exemplo Ltda', 'yours', true, 0, 'Aplicativo da Store.', STAYS, { byPolicy: true, canToggle: false }),
  ];
  for (let i = 1; i <= 19; i++) list.push(it(i % 2 ? 'store' : 'run', 'Aplicativo ' + i, 'Exemplo ' + i, i % 3 ? 'optional' : 'yours', i > 14, i > 14 ? i * 9 : 0, 'Programa.', STAYS));
  for (let i = 1; i <= 19; i++) list.push(it('service', 'Serviço ' + i, 'Exemplo ' + i, i % 2 ? 'keep' : 'yours', true, i, ...service, { guide: steps('Abra "Serviços" como administrador.', `Dê dois cliques em "Serviço ${i}".`, 'Troque "Automático" por "Manual".') }));
  return list;
}

export function createStartupMock(mode = new URLSearchParams(globalThis.location?.search || '').get('startup')) {
  let items = mode === 'vazio' ? [] : buildStartup();
  const wait = (v, ms) => new Promise((r) => setTimeout(() => r(v), ms));
  return {
    async startup() {
      await wait(null, 1200);
      if (mode === 'falha') throw new ApiError('INTERNAL', 'Erro interno', 500);
      return { generatedAt: new Date().toISOString(), items: items.map((i) => ({ ...i })), failed: mode === 'parcial' ? ['tasks', 'services'] : [] };
    },
    async startupSet(id, enabled) {
      await wait(null, 900);
      const i = items.find((x) => x.id === id);
      if (mode === 'mudou' || !i) throw new ApiError('STALE_ITEM', 'Este item mudou.', 409);
      if (mode === 'recusa') throw new ApiError('NOT_APPLIED', 'O Windows não aceitou a mudança.', 500);
      i.enabled = enabled;
      return { id, enabled };
    },
  };
}
