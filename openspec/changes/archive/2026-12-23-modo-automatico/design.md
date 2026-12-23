# Design: modo automático

## Configuração local (fora do repositório)
O arquivo fica em `%APPDATA%\folga\auto.json`; `--config <arquivo>` troca o caminho. Sem esse arquivo, `folga auto` sai sem fazer nada. Campos:

| campo | padrão | o que é |
|---|---|---|
| `raizes` | — | Pastas onde procurar repositórios git, com profundidade 4 |
| `excluir` | `[]` | Caminhos que nunca são tocados |
| `metaLivreGB` | 80 | Abaixo disto, entra o modo "apertado" |
| `criticoGB` | 30 | Abaixo disto, a rotina avisa a pessoa |
| `diasParado` | 3 | Dias sem uso para um worktree sair (1 no modo apertado) |
| `remover` | `false` | `false` = só simula e registra |
| `refaziveis` | `[]` | Nomes extras de pastas ignoradas que podem sair |
| `artefatos` | `[]` | Regras de arquivos de build antigos: `{ pasta, extensao, manter, dias, acao: "avisar"\|"lixeira" }` |
| `dockerAvisoGB` | 40 | Tamanho do `docker_data.vhdx` que gera aviso |
| `dados` | `%LOCALAPPDATA%\folga\auto` | Onde ficam log, histórico e relatório |

## Worktree: quando sai
Cada repositório principal (pasta com `.git` diretório) é lido com `git worktree list --porcelain`. O worktree principal nunca sai. Para os demais, nesta ordem, o primeiro motivo que aparecer bloqueia:

1. **Bloqueado:** `locked` → `travado`. Está dentro de `excluir` ou fora das raízes → `excluido`.
2. **Sumiu:** a pasta não existe mais → `git worktree prune` (só metadados).
3. **Sujo:** `git status --porcelain --untracked-files=all` com qualquer linha → `sujo`.
4. **Ignorado que não se refaz:** `git status --porcelain --ignored=matching`. Cada entrada `!!` precisa ter um componente na lista do que se refaz:
   - `node_modules`, `dist`, `build`, `out`, `target`, `.next`, `.nuxt`, `.svelte-kit`, `.turbo`, `.parcel-cache`, `.vite`, `.cache`, `coverage`, `.nyc_output`, `.gradle`, `bin`, `obj`, `__pycache__`, `.pytest_cache`, `.venv`, `venv`, `.expo`, `.dart_tool`, `*.log` e os de `refaziveis`.

   Qualquer outra entrada bloqueia (`ignorado-unico`) e é listada no aviso. É uma lista do que pode sair, não do que não pode: `.env`, keystore e gravações caem aqui sem regra própria.
5. **Mergeado:** antes, `git fetch` do remote, sem prompt (`GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`). Se o fetch falhar, vale a ref local, e o erro vai para o lado seguro. A principal é `origin/HEAD`, ou então a primeira entre `origin/main`, `origin/master` e `origin/develop`. Critério:

   `git merge-tree --write-tree <principal> HEAD` == `<principal>^{tree}`

   Ou seja, juntar o worktree à principal não muda nada. Isso cobre:
   - merge comum;
   - squash;
   - branch sem commits;
   - HEAD solto.

   Conflito, revert ou commit depois do merge dão "não mergeado" (`nao-mergeado`).
6. **Parado:** a atividade mais recente entre:
   - as datas de `<gitdir>/HEAD`, `index` e `logs/HEAD`;
   - os arquivos versionados (até 600 entradas, sem descer em ignorados);
   - o transcript mais novo do Claude Code em `~/.claude/projects/<caminho codificado>`.

   Precisa ser mais antiga que `diasParado` dias; senão o motivo é `recente`.
7. **Alvo de junção:** antes, as junções e os symlinks de todos os worktrees (principal incluso) são lidos até a profundidade 4, sem descer em `node_modules/.pnpm`. Se um link de um worktree que fica aponta para dentro do candidato, o motivo é `alvo-de-juncao`. Um candidato que só é alvo de outros candidatos sai depois deles.
8. **Em uso:** a pasta é renomeada para `<nome>~folga` e volta logo em seguida. No Windows, renomear falha quando algum processo tem um arquivo aberto ou o diretório atual dentro dela; nesse caso o motivo é `em-uso`. Esse comportamento é provado em teste.

## Worktree: como sai (só com `remover: true`)
1. **HEAD solto:** se o commit não está em nenhuma ref (`for-each-ref --contains`), cria `guarda/<nome-da-pasta>`.
2. **Links:** cada junção ou symlink achado é desfeito com unlink, sem seguir o alvo.
3. **Pastas que se refazem:** cada entrada ignorada refazível sai pelo `removeTree` do folga, que trata caminho longo e não desce em link.
4. **O resto:** `git worktree remove <pasta>`, sem `--force`, e depois `git worktree prune`.

Se o processo morrer entre os passos 3 e 4, o worktree continua válido, só sem os pacotes. Se o `git worktree remove` recusar, o motivo é `falhou` e entra no relatório.

## Lixo comum
O que já fazia o script antigo deste PC, agora genérico:

**Sempre:**
- Itens do `%TEMP%` parados há 3 dias (1 no modo apertado), sem a pasta `claude`, protegida pelo `protectedReason`.
- `%TEMP%\{jest,metro-cache,node-compile-cache,hyperframes-extract-cache-u}` parados há 12 h.
- `docker image prune -f`, `docker builder prune -f --filter until=72h` e `docker volume prune -f`. Sem `-a`, o `volume prune` só tira volume anônimo.

**No modo apertado, além disso:**
- `npm cache clean --force`;
- `~/.gradle/{caches,daemon,wrapper/dists}/*` parados há 30 dias;
- `%LOCALAPPDATA%\CrashDumps` parados.

Cada remoção passa pelo `checkPath`. O `protectedReason` passa a recusar `%LOCALAPPDATA%\Claude-Data` e `~/.claude/projects`.

## Registro e avisos
- **`acoes.jsonl`:** uma linha por item, com data, tipo, caminho, bytes, `simulado` e o resultado.
- **`historico.csv`:** data, GB livres, GB do vhdx do Docker, GB do Temp e modo.
- **`relatorio.md`:** a última execução, com cada worktree, a decisão, o motivo e os GB.
- **Aviso na tela (toast):** só para o que é decisão da pessoa:
  - livre abaixo de `criticoGB` depois da limpeza;
  - queda de mais de 20 GB em 24 h;
  - worktree mergeado e parado que ficou só por `ignorado-unico`;
  - vhdx acima de `dockerAvisoGB`;
  - artefatos com `acao: "avisar"`.

  O mesmo aviso não se repete em 24 h; isso fica guardado em `estado.json`.
- **Trava:** um arquivo `auto.lock` impede duas execuções ao mesmo tempo.

## Agendamento
Uma tarefa só, de hora em hora e no logon, rodando `node <folga>/bin/folga.js auto`. A rotina só começa com o PC parado e, com `intervaloHoras`, espera depois de uma rodada completa. A meta de 80 GB dá cerca de uma semana de margem no ritmo medido. A tarefa é registrada uma vez, com `schtasks` (ver README).
