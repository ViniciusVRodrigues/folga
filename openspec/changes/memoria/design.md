# Design: memória

## Leitura
`src/memory/win/FolgaMem.cs`, compilado pelo `Add-Type` do PowerShell 5.1 (como o leitor da varredura), sem elevação. Uma chamada traz tudo: memória e commit (`GetPerformanceInfo`), processos (`NtQuerySystemInformation`), paginação, portas (`GetExtendedTcpTable`) e, só dos runtimes de desenvolvimento, executável, linha de comando e pasta atual (PEB). CIM e `Get-NetTCPConnection` levaram cerca de 10 s no mesmo PC e não dão a pasta atual, que é o que diz de qual projeto é um `vite` aberto por caminho relativo.

A linha de comando pode ter segredo: serve só para dar o tipo do servidor e nunca sai na resposta. Do ambiente do processo, o leitor só devolve se existe `CLAUDECODE` (sim ou não).

## API
- `GET /api/memory` → `{ generatedAt, physical{total,used,available}, commit{used,limit,peak}, programs[{name,commit,workingSet,processes}], others{commit,programs}, system, servers[…], wsl{…}, pagefile{…} }`
  - `servers[]`: `{ id, kind, folder, ports[], startedAt, connections, memory, canStop, lockReason, openedByClaude }`
  - `wsl`: `{ installed, running, usesDocker, engine, ceiling, ceilingSource: wslconfig|default|docker, used, held, hasConfig, reclaimOff, recommendation{level,suggested} }`; níveis `ok|lower|raise|full|set|off|unknown`
  - `pagefile`: `{ mode: auto|fixed|none, size, files[{path,size,used,peak}], recommendation{level,suggested} }`; níveis `ok|raise|lower|enable`
- `POST /api/memory/servers/stop { id, confirm: true }` → `{ status: done|gone, freed }`. Erros: 400 `BAD_REQUEST`, 403 `SERVER_LOCKED`, 409 `STALE_SERVER`, 500 `STOP_DENIED`/`STOP_FAILED`. Fora do Windows, 501 `UNSUPPORTED`.

## Encerrar com segurança
1. O ID é um HMAC de PID e início com um segredo da execução; o PID não aparece na resposta e não é aceito no pedido.
2. No pedido, o servidor lê tudo de novo, refaz as regras e procura o ID nessa leitura. Sumiu ou mudou: 409.
3. O leitor nativo abre o processo, compara o início **no mesmo handle** e só então encerra. PID reaproveitado entre a leitura e o encerramento não é atingido.
4. Saem o servidor e os filhos que são runtime, `esbuild`, `cmd` ou `conhost`. Um navegador aberto por ele fica.

**Nunca entram:** processo que não seja runtime de desenvolvimento, sessão 0 (serviços), runtime de dentro de outro app (WindowsApps, Program Files de terceiros), Docker, Claude, o folga, os pais dele e o que contém um deles entre os filhos.

**Servidor aberto pelo Claude:** com um Claude vivo entre os pais (ou filhos), aparece travado. No Git Bash a cadeia de pais se quebra com frequência; aí o servidor pode ser encerrado, mas a tela e a confirmação avisam que uma sessão do Claude o abriu.

## Recomendações
- **WSL:** uso por dentro (`MemTotal - MemAvailable`, lido por uma distribuição que já está rodando) mais 50%, entre 4 GB e metade da RAM. Só manda baixar teto acima de 30% da RAM, porque a medida é de um momento. O padrão do Windows é metade da RAM; `autoMemoryReclaim` já vem ligado, então só se recomenda quando está `disabled` ([wsl-config](https://learn.microsoft.com/en-us/windows/wsl/wsl-config)).
- **Docker:** no motor WSL 2 o teto é o do `.wslconfig` ([Docker](https://docs.docker.com/desktop/settings-and-maintenance/settings/)); no Hyper-V, o da configuração do Docker Desktop.
- **Paginação:** gerenciada pelo Windows está bem. Fixa precisa cobrir o pico de commit com folga ([page file sizing](https://learn.microsoft.com/en-us/troubleshoot/windows-client/performance/how-to-determine-the-appropriate-page-file-size-for-64-bit-versions-of-windows)).
