// Servidores de desenvolvimento escutando porta: o que é um, o que nunca se oferece e o que sai junto.
import crypto from 'node:crypto';

/** Só estes executáveis podem ser um servidor de desenvolvimento; o resto nem aparece. */
export const RUNTIMES = ['node.exe', 'bun.exe', 'deno.exe', 'java.exe', 'javaw.exe', 'python.exe', 'pythonw.exe', 'python3.exe', 'php.exe', 'ruby.exe', 'dotnet.exe'];
/** Filhos que saem com o servidor. Um navegador ou outro app aberto por ele fica. */
const HELPERS = new Set([...RUNTIMES, 'esbuild.exe', 'cmd.exe', 'conhost.exe']);
const isRuntime = (p) => RUNTIMES.includes(p.name.toLowerCase());

// Em Program Files, só a pasta do próprio runtime; node.exe ou java.exe dentro de outro app é do app.
const RUNTIME_DIR = /^(nodejs|java|openjdk|jdk|jre|eclipse adoptium|eclipse foundation|microsoft|amazon corretto|zulu|bellsoft|semeru|dotnet|python|php|ruby|bun|deno)/i;
const APP_DIR = /\\(?:Program Files(?: \(x86\))?|AppData\\Local\\Programs)\\([^\\]+)\\/i;
const isAppRuntime = (exe) => {
  if (/\\WindowsApps\\/i.test(exe) || /^[a-z]:\\Windows\\/i.test(exe)) return true;
  const m = APP_DIR.exec(exe);
  return !!m && !RUNTIME_DIR.test(m[1]);
};

const isFolga = (p) => /(?:^|[\\/"'\s])bin[\\/]folga(?:\.js)?(?=["'\s]|$)/i.test(p.cmd);
const isClaude = (p) => /^claude(?:\.exe)?$/i.test(p.name) || /[\\/]@anthropic-ai[\\/]claude-code[\\/]/i.test(p.cmd);
const isDocker = (p) => /docker/i.test(p.name) || /[\\/]Docker[\\/]/i.test(p.exe);

const KINDS = [
  ['Vite', /[\\/]vite[\\/]|\bvite(?:\.js)?\b/i], ['Next.js', /[\\/]next[\\/]|\bnext(?:\.js)? (?:dev|start)\b/i],
  ['Expo', /[\\/]@?expo[\\/]/i], ['Metro', /[\\/]metro[\\/]|react-native/i], ['Angular', /[\\/]@angular[\\/]/i],
  ['Webpack', /webpack/i], ['Storybook', /storybook/i], ['Electron Forge', /electron-forge/i],
  ['Gradle', /GradleDaemon|org\.gradle/i], ['Spring Boot', /spring-boot/i],
  ['Jupyter', /jupyter/i], ['Django', /manage\.py/i], ['Uvicorn', /uvicorn/i], ['Flask', /\bflask\b/i], ['http.server', /http\.server/i],
];
const NAMES = { node: 'Node.js', bun: 'Bun', deno: 'Deno', java: 'Java', javaw: 'Java', python: 'Python', pythonw: 'Python', python3: 'Python', php: 'PHP', ruby: 'Ruby', dotnet: '.NET' };
const kindOf = (p) => KINDS.find(([, re]) => re.test(p.cmd))?.[0] || NAMES[p.name.toLowerCase().replace(/\.exe$/, '')] || p.name;

/** Pai de verdade: se o PID do pai foi reaproveitado, ele nasceu depois do filho. */
function parentOf(p, processes) {
  const q = processes.get(p.parent);
  return q && q.pid !== p.pid && BigInt(q.start) <= BigInt(p.start) ? q : null;
}
function ancestors(p, processes) {
  const out = [];
  for (let q = parentOf(p, processes); q && out.length < 64; q = parentOf(q, processes)) out.push(q);
  return out;
}
function childrenOf(p, processes) {
  return [...processes.values()].filter((c) => c.parent === p.pid && parentOf(c, processes) === p);
}
/** Todos os descendentes que passam em `follow`, com a raiz primeiro. */
function tree(root, processes, follow = () => true) {
  const out = [root];
  for (let i = 0; i < out.length; i++) for (const c of childrenOf(out[i], processes)) if (follow(c) && !out.includes(c)) out.push(c);
  return out;
}

const startedAt = (filetime) => new Date(Number(BigInt(filetime) / 10000n - 11644473600000n)).toISOString();
function folderOf(p) {
  const cwd = p.cwd.length > 3 ? p.cwd.replace(/[\\/]+$/, '') : p.cwd;
  if (cwd && !/^[a-z]:\\Windows(?:\\|$)/i.test(cwd)) return cwd;
  const m = /([a-z]:[\\/][^"*?<>|]*?)[\\/]node_modules[\\/]/i.exec(p.cmd);
  return m ? m[1].replace(/\//g, '\\') : null;
}

/** ID opaco e estável nesta execução do folga; nunca é o PID. */
const idOf = (p, secret) => 's' + crypto.createHmac('sha256', secret).update(`${p.pid}:${p.start}`).digest('hex').slice(0, 20);

/**
 * Servidores da leitura. `targets` (processos a encerrar, o servidor primeiro) fica só no servidor.
 * Processos do sistema, do Docker, do próprio folga e de dentro de outros apps não entram;
 * o que uma sessão do Claude ainda viva abriu aparece sem poder encerrar.
 */
export function findServers({ processes, listeners }, { secret, selfPid = process.pid }) {
  const self = processes.get(selfPid);
  const own = new Set([selfPid, ...(self ? ancestors(self, processes).map((p) => p.pid) : [])]);
  const byPid = new Map();
  for (const l of listeners) {
    const p = processes.get(l.pid);
    if (!p || !isRuntime(p) || !p.exe || p.session === 0 || own.has(p.pid) || isAppRuntime(p.exe) || isFolga(p) || isClaude(p) || isDocker(p)) continue;
    const up = ancestors(p, processes);
    if (up.some((q) => isDocker(q) || isFolga(q))) continue;
    let s = byPid.get(p.pid);
    if (!s) {
      const below = tree(p, processes);
      if (below.some((q) => own.has(q.pid) || isDocker(q) || isFolga(q))) continue;
      const locked = up.some(isClaude) || below.some(isClaude);
      const targets = tree(p, processes, (q) => HELPERS.has(q.name.toLowerCase()));
      s = {
        id: idOf(p, secret), kind: kindOf(p), folder: folderOf(p), ports: [], startedAt: startedAt(p.start), connections: 0,
        memory: targets.reduce((sum, q) => sum + q.commit, 0), canStop: !locked, lockReason: locked ? 'claude' : null, openedByClaude: !!p.fromClaude, targets,
      };
      byPid.set(p.pid, s);
    }
    if (!s.ports.includes(l.port)) s.ports.push(l.port);
    s.connections += l.connections;
  }
  for (const s of byPid.values()) s.ports.sort((a, b) => a - b);
  return [...byPid.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}
