import crypto from 'node:crypto';
import path from 'node:path';
import { runScript, WINDOWS_PLACES } from './ps.js';
import { describe } from './known.js';

const W = path.win32;
const lower = (s) => String(s || '').toLowerCase();
/** Programas que só executam outro: o nome e a memória deles não dizem nada sobre o item. */
const HOSTS = /^(wscript|cscript|powershell|pwsh|cmd|conhost|rundll32|regsvr32|mshta|msiexec|node|python\w*|javaw?|bash|wsl)\.exe$/i;
const SCRIPT_FILE = /\.(bat|cmd|vbs|ps1|js)$/i;
const UPDATE_STUB = /^update\.exe$/i;

const KIND_WHAT = {
  run: 'Programa.',
  folder: 'Atalho na pasta Inicializar.',
  store: 'Aplicativo da Store.',
  task: 'Tarefa agendada.',
  service: 'Serviço em segundo plano.',
};
const KIND_EFFECT = {
  run: 'Ele deixa de abrir sozinho, mas continua instalado.',
  folder: 'Ele deixa de abrir sozinho, mas continua instalado.',
  store: 'Ele deixa de abrir sozinho, mas continua instalado.',
  task: 'O que essa tarefa faz deixa de acontecer sozinho.',
  service: 'O programa dono do serviço pode perder alguma função.',
};

const refOf = (r) => {
  if (r.kind === 'store') return [r.family, r.task];
  if (r.kind === 'task') return [r.path, r.command];
  if (r.kind === 'service') return [r.name, r.command];
  return [r.scope, r.view, r.name, r.command];
};
/** O ID muda quando o comando muda: um item trocado depois da leitura não é aceito. */
export const idOf = (r) => `${r.kind}:${crypto.createHash('sha256').update(JSON.stringify(refOf(r))).digest('hex').slice(0, 16)}`;

function isOn(r) {
  if (r.kind === 'store') return r.state === 2 || r.state === 4;
  if (r.kind === 'task') return r.enabled;
  if (r.kind === 'service') return true;
  return !r.approved || (parseInt(r.approved.slice(0, 2), 16) & 1) === 0;
}

const isHost = (r) => r.kind !== 'store' && (HOSTS.test(W.basename(r.exe || '')) || SCRIPT_FILE.test(r.exe || ''));

/** Decide se um processo pertence ao item. Devolve null quando não dá para saber. */
function matcher(r) {
  if (r.kind === 'service') return r.pid ? (p) => p.pid === r.pid : () => false;
  if (isHost(r)) return null;
  if (r.kind === 'store') {
    const dir = lower(r.dir) + '\\';
    return (p) => lower(p.path).startsWith(dir);
  }
  if (!r.exe) return null;
  const exe = lower(r.exe);
  const base = W.basename(exe);
  // Atalho da Store (…\WindowsApps\<família>\x.exe): o programa mora em Program Files\WindowsApps\<nome>_…__<editor>
  const alias = /\\microsoft\\windowsapps\\([^\\]+)_([^\\_]+)\\[^\\]+$/.exec(exe);
  if (alias) return (p) => { const q = lower(p.path); return q.includes(`\\windowsapps\\${alias[1]}_`) && q.includes(`__${alias[2]}\\`); };
  const dir = W.dirname(exe) + '\\';
  const shared = /^[a-z]:\\(windows\\.*|program files( \(x86\))?\\|programdata\\|users\\[^\\]+\\(desktop\\|downloads\\|documents\\)?)?$/.test(dir);
  return (p) => {
    if (!p.path) return lower(p.name) === base; // elevado: o Windows esconde o caminho
    const q = lower(p.path);
    if (q === exe) return true;
    return !shared && q.startsWith(dir) && !q.includes('\\steamapps\\common\\');
  };
}

function weigh(r, processes) {
  const mine = processes && matcher(r);
  if (!mine) return { running: r.kind === 'service' ? r.running : null, memory: null };
  const list = processes.filter(mine);
  if (r.kind === 'service' && r.running && !list.length) return { running: true, memory: null };
  return { running: list.length > 0, memory: list.reduce((s, p) => s + p.memory, 0) };
}

const TASK_MANAGER = 'Aperte Ctrl + Shift + Esc para abrir o Gerenciador de Tarefas.';
function guideOf(r, on, label) {
  if (r.kind === 'task') {
    const folder = r.path.slice(0, r.path.lastIndexOf('\\')) || '\\';
    return { steps: [
      'Abra o menu Iniciar, digite "Agendador de Tarefas" e abra.' + (r.elevated ? ' Escolha "Executar como administrador".' : ''),
      folder === '\\' ? 'À esquerda, clique em "Biblioteca do Agendador de Tarefas".' : `À esquerda, abra a pasta ${folder}.`,
      `Clique com o botão direito em "${r.name}" e escolha "${on ? 'Desabilitar' : 'Habilitar'}".`,
    ] };
  }
  if (r.kind === 'service') {
    return { steps: [
      'Abra o menu Iniciar, digite "Serviços" e escolha "Executar como administrador".',
      `Dê dois cliques em "${r.title || r.name}".`,
      'Em "Tipo de inicialização", troque "Automático" por "Manual" e clique em OK. Para voltar, escolha "Automático".',
    ] };
  }
  return { steps: [
    TASK_MANAGER,
    'Abra "Aplicativos de inicialização".',
    `Clique com o botão direito em "${label}" e escolha "${on ? 'Desabilitar' : 'Habilitar'}". O Windows pode pedir permissão.`,
  ] };
}

function nameOf(r) {
  if (r.kind === 'store') return r.name || r.family.split('_')[0];
  if (r.kind === 'service') return r.title || r.name;
  if (r.kind === 'task') return r.name.replace(/-S-1-5-[\d-]+$/, '');
  if (r.kind === 'folder') return r.name.replace(/\.[^.]+$/, '');
  if (isHost(r) || UPDATE_STUB.test(W.basename(r.exe || ''))) return r.name;
  return (r.description || r.product || r.name).trim() || r.name;
}

function textOf(r) {
  return [r.name, r.title, r.family, r.task, r.company, r.product, r.description, r.command, r.dir].filter(Boolean).join(' | ');
}

function underAntivirus(r, antivirus) {
  const exe = lower(r.exe || r.dir);
  return antivirus.some((a) => {
    const dir = /^[a-z]:\\/i.test(a.exe || '') ? lower(W.dirname(a.exe)) + '\\' : null;
    return dir && dir.length > 3 && exe.startsWith(dir);
  });
}

function toItem(r, { processes, antivirus }) {
  const enabled = isOn(r);
  const label = nameOf(r);
  const host = isHost(r);
  let info = describe(textOf(r));
  if (info.advice !== 'security' && underAntivirus(r, antivirus)) info = describe('windows defender');
  const name = (r.kind === 'run' && label === r.name && info.name) || label;
  const byUser = r.kind === 'store' ? r.state <= 2 : ['run', 'folder'].includes(r.kind) && r.scope === 'user';
  // Proteção do PC pode ser religada aqui, mas nunca desligada.
  const canToggle = byUser && !(info.advice === 'security' && enabled);
  const byPolicy = r.kind === 'store' && r.state > 2;
  return {
    id: idOf(r), kind: r.kind, scope: r.scope, name,
    publisher: host ? null : (r.company || '').trim() || null,
    enabled, ...weigh(r, processes),
    advice: info.advice,
    what: info.what || (r.about || '').trim().slice(0, 200) || KIND_WHAT[r.kind],
    effect: info.effect || KIND_EFFECT[r.kind],
    canToggle,
    byPolicy,
    guide: canToggle || byPolicy || info.advice === 'security' ? null : guideOf(r, enabled, label),
    detail: r.kind === 'store' ? `${r.family}!${r.task}` : r.command,
  };
}

const SOURCES = ['run', 'store', 'tasks', 'services'];
const TOGGLE_SOURCE = { run: 'run', folder: 'run', store: 'store' };

export class StartupError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** `places` e `script` são trocados nos testes. */
export function createStartup({ places = WINDOWS_PLACES, script = runScript } = {}) {
  let reading = null;
  let queue = Promise.resolve();
  const read = (name) => script(name, places);

  async function readAll() {
    const failed = [];
    const soft = (name) => read(name).catch(() => { failed.push(name); return null; });
    const [processes, antivirus, ...raw] = await Promise.all([soft('processes'), soft('antivirus'), ...SOURCES.map(soft)]);
    const items = raw.flatMap((x) => x || []).map((r) => toItem(r, { processes, antivirus: antivirus || [] }));
    return { generatedAt: new Date().toISOString(), items, failed };
  }

  async function change(id, enabled) {
    const kind = id.split(':')[0];
    const source = Object.hasOwn(TOGGLE_SOURCE, kind) && TOGGLE_SOURCE[kind];
    if (!source) throw new StartupError('BAD_REQUEST', 'Este item não é ligado nem desligado pelo Folga.');
    const [rows, antivirus] = await Promise.all([read(source), read('antivirus').catch(() => [])]);
    const r = rows.find((x) => idOf(x) === id);
    if (!r) throw new StartupError('STALE_ITEM', 'Este item mudou ou não existe mais. Atualize a lista.');
    const item = toItem(r, { processes: null, antivirus });
    if (item.enabled === enabled) return { id, enabled };
    if (!item.canToggle) throw new StartupError('BAD_REQUEST', 'Este item não é ligado nem desligado pelo Folga.');
    const { status } = await script('set', {
      ...places, enabled, kind: r.kind, scope: r.scope, view: r.view, name: r.name, approved: r.approved, family: r.family, task: r.task, state: r.state,
      command: r.command && crypto.createHash('sha256').update(r.command).digest('hex'), // o texto pode passar do limite da linha de comando
    });
    if (status === 'stale') throw new StartupError('STALE_ITEM', 'Este item mudou ou não existe mais. Atualize a lista.');
    if (status !== 'ok') throw new StartupError('NOT_APPLIED', 'O Windows não aceitou a mudança. Nada foi alterado.');
    return { id, enabled };
  }

  return {
    list() {
      reading = reading || readAll().finally(() => { reading = null; });
      return reading;
    },
    /** Um pedido por vez: cada um relê a origem antes de gravar. */
    set(id, enabled) {
      const p = queue.then(() => change(id, enabled));
      queue = p.catch(() => {});
      return p;
    },
  };
}
