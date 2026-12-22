## ADDED Requirements

### Requirement: Modo automático ligado de propósito
`folga auto` SHALL rodar sem tela e SHALL não fazer nada sem o arquivo de configuração local. Com o arquivo e sem `"remover": true`, SHALL só simular: registra o que sairia e não apaga nada.

#### Scenario: Sem configuração
- **WHEN** `folga auto` roda sem `auto.json`
- **THEN** sai com código 0 e não remove nada

#### Scenario: Simulação
- **WHEN** a configuração não tem `remover: true` e um worktree cumpre todas as regras
- **THEN** o relatório o lista como "removeria" e a pasta continua no disco

### Requirement: Worktree só sai quando é seguro
O modo automático SHALL remover um worktree git só quando ele cumpre todas estas condições:
- não é o principal nem está travado;
- o status está limpo;
- todo arquivo ignorado é refazível;
- o conteúdo já está contido na branch principal;
- está parado há `diasParado` dias;
- não está em uso;
- não é alvo de link de um worktree que fica.

A remoção SHALL usar `git worktree remove` sem `--force` e SHALL manter a branch.

#### Scenario: Mergeado por squash
- **WHEN** a branch do worktree entrou na principal por squash e o worktree está limpo e parado
- **THEN** o worktree sai e a branch continua existindo

#### Scenario: Sujo ou não mergeado
- **WHEN** o worktree tem arquivo modificado ou não versionado, ou tem um commit que a principal não contém
- **THEN** ele fica, com o motivo `sujo` ou `nao-mergeado`

#### Scenario: Arquivo ignorado que não se refaz
- **WHEN** o worktree tem um `.env` ignorado pelo git
- **THEN** ele fica com o motivo `ignorado-unico` e o aviso lista o arquivo

#### Scenario: Junção para outro worktree
- **WHEN** o `node_modules` do candidato é uma junção para outro worktree
- **THEN** o candidato sai, o link é desfeito sem seguir o alvo e o conteúdo do alvo continua intacto

#### Scenario: Alvo de junção de quem fica
- **WHEN** um worktree que fica tem uma junção apontando para dentro do candidato
- **THEN** o candidato fica, com o motivo `alvo-de-juncao`

#### Scenario: HEAD solto
- **WHEN** o worktree está em HEAD solto, num commit que nenhuma ref contém
- **THEN** antes de remover é criada a branch `guarda/<nome>` apontando para esse commit

#### Scenario: Em uso
- **WHEN** um processo tem um arquivo aberto ou o diretório atual dentro do worktree
- **THEN** ele fica, com o motivo `em-uso`

### Requirement: Meta de espaço livre e avisos
A cada execução, o modo automático SHALL limpar o que é seguro. Abaixo de `metaLivreGB`, SHALL apertar os prazos. A rotina SHALL avisar na tela só o que pede decisão da pessoa, e o mesmo aviso SHALL não se repetir em 24 h.

#### Scenario: Registro
- **WHEN** a rotina remove algo
- **THEN** cada item fica registrado em `acoes.jsonl`, com caminho, bytes e resultado

### Requirement: Dados de assistentes nunca saem
O `protectedReason` SHALL recusar `%LOCALAPPDATA%\Claude-Data` e `~/.claude/projects`, tanto na tela quanto no modo automático.

#### Scenario: Transcrição protegida
- **WHEN** um caminho dentro de `~/.claude/projects` passa pelo `checkPath`
- **THEN** a resposta é `protected`
