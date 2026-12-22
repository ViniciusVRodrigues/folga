# Proposal: modo automático (rotina agendada com meta de espaço livre)

Issue: https://github.com/ViniciusVRodrigues/folga/issues/5
Cartão: FOLGA-3

## Por quê
Num PC de desenvolvimento com várias sessões em paralelo, cada uma no seu `git worktree`, o disco do sistema enche toda semana. Medido em dez/2026: cerca de 5 GB por dia, com pico de 12 GB. A maior parte vinha de worktrees já mergeados e parados, ainda com `node_modules` e builds dentro. Nenhuma ferramenta mantida resolve isso de forma segura e agendada:
- kondo e npkill só tratam pastas de build.
- git-cleaner e git-trim são projetos pequenos que pedem confirmação.
- O Storage Sense não conhece worktree.

## O que muda
- **`folga auto`:** um comando sem tela, para tarefa agendada. Ele mantém uma meta de espaço livre e age cedo.
  - Sempre que roda, remove os worktrees seguros e o lixo que se refaz sozinho.
  - Abaixo da meta, aperta os prazos.
  - Abaixo do nível crítico, avisa a pessoa.
- **Worktrees:** só saem com as regras de `design.md`:
  - status limpo;
  - conteúdo já contido na branch principal (vale também para merge por squash);
  - parado há alguns dias;
  - sem uso;
  - sem arquivo ignorado que não se refaz;
  - sem ser alvo de junção de outro worktree.
  A remoção usa `git worktree remove` sem `--force` e a branch fica. HEAD solto com commit fora de qualquer ref ganha a branch `guarda/<nome>`.
- **Lixo comum:**
  - Temp parado;
  - caches de ferramentas de teste e build;
  - `docker image/builder/volume prune`, que nunca toca em volume nomeado;
  - abaixo da meta, o cache do npm, caches antigos do Gradle e dumps de travamento.
- **Ligar de propósito:** sem o arquivo de configuração local, o comando não faz nada. Com ele, simula por padrão e só apaga com `"remover": true`. Tudo o que sai fica registrado.
- **Aviso na tela só quando a pessoa precisa decidir:**
  - espaço crítico;
  - queda brusca;
  - worktree preso por arquivo que não se refaz;
  - disco do Docker grande;
  - artefatos antigos configurados como "avisar".
- **README:** a promessa "Nada apaga sozinho" passa a dizer "salvo o modo automático, que você liga".

## Fora do escopo
- Compactar o vhdx do Docker/WSL, que pede administrador. O folga nunca roda elevado, então só avisa.
- Remover worktree com mudança não commitada ou não mergeada. Isso nunca é automático.
- Linux e macOS.
