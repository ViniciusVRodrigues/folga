// Commit por programa: junta os processos do mesmo programa e dá um nome que a pessoa reconhece.
const ALIAS = [
  [/^vmmem/i, 'WSL e Docker (máquina virtual)'], [/^(?:docker desktop|com\.docker\..*|docker)\.exe$/i, 'Docker Desktop'],
  [/^msmpeng\.exe$/i, 'Antivírus do Windows'], [/^svchost\.exe$/i, 'Serviços do Windows'], [/^node\.exe$/i, 'Node.js'],
  [/^javaw?\.exe$/i, 'Java'], [/^pythonw?3?\.exe$/i, 'Python'], [/^explorer\.exe$/i, 'Explorador de Arquivos'],
  [/^msedgewebview2\.exe$/i, 'Edge WebView2 (dentro de outros apps)'], [/^dwm\.exe$/i, 'Área de trabalho do Windows'],
  [/^memory compression$/i, 'Memória comprimida do Windows'],
];

export function groupPrograms({ processes, descriptions, commit }, max = 12) {
  const groups = new Map();
  let sum = 0;
  for (const p of processes.values()) {
    const name = ALIAS.find(([re]) => re.test(p.name))?.[1] || descriptions.get(p.name.toLowerCase()) || p.name.replace(/\.exe$/i, '');
    const g = groups.get(name) || { name, commit: 0, workingSet: 0, processes: 0 };
    g.commit += p.commit; g.workingSet += p.workingSet; g.processes++;
    groups.set(name, g);
    sum += p.commit;
  }
  const all = [...groups.values()].sort((a, b) => b.commit - a.commit);
  return {
    programs: all.slice(0, max),
    others: all.slice(max).reduce((o, g) => ({ commit: o.commit + g.commit, programs: o.programs + 1 }), { commit: 0, programs: 0 }),
    system: Math.max(0, commit.used - sum),
  };
}
