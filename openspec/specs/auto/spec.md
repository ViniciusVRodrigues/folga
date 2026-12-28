# auto Specification

## Purpose
TBD - created by archiving change modo-automatico. Update Purpose after archive.
## Requirements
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
- o status está limpo, sem contar arquivo versionado que só falta na pasta (o git o tem);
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
- **WHEN** o worktree tem arquivo modificado, não versionado ou escondido por `assume-unchanged`/`skip-worktree`, ou tem um commit que a principal não contém
- **THEN** ele fica, com o motivo `sujo` ou `nao-mergeado`

#### Scenario: Só faltam arquivos versionados
- **WHEN** a única diferença do worktree são arquivos versionados apagados da pasta
- **THEN** ele pode sair; os arquivos voltam do índice antes, sem sobrescrever nenhum que exista

#### Scenario: Arquivo ignorado que não se refaz
- **WHEN** o worktree tem um `.env` ignorado pelo git
- **THEN** ele fica com o motivo `ignorado-unico` e o aviso lista o arquivo

#### Scenario: Gravação dentro de pasta de nome comum
- **WHEN** o worktree tem uma pasta `out/` ignorada com uma gravação, ou um `.keystore` ignorado dentro de `bin/`
- **THEN** ele fica com o motivo `ignorado-unico`: só sai sem pedir a entrada ignorada cujo próprio nome é da lista do que se refaz

#### Scenario: Junção para outro worktree
- **WHEN** o `node_modules` do candidato é uma junção para outro worktree
- **THEN** o candidato sai, o link é desfeito sem seguir o alvo e o conteúdo do alvo continua intacto

#### Scenario: Alvo de junção de quem fica
- **WHEN** um worktree que fica tem uma junção apontando para dentro do candidato
- **THEN** o candidato fica, com o motivo `alvo-de-juncao`

#### Scenario: HEAD solto
- **WHEN** o worktree está em HEAD solto, num commit que nenhuma ref contém
- **THEN** antes de remover é criada a branch `guarda/<nome>` apontando para esse commit

#### Scenario: Pasta sumida
- **WHEN** a pasta do worktree não existe mais e o HEAD dele era solto, num commit que nenhuma ref contém
- **THEN** a branch `guarda/<nome>` é criada antes de tirar só o registro desse worktree (sem `git worktree prune` no repositório inteiro)

#### Scenario: Sessão aberta
- **WHEN** há uma sessão do Claude Code aberta no worktree, ou num worktree que o contém, mesmo parada há dias
- **THEN** ele fica inteiro, com o `node_modules`, e isso é conferido de novo logo antes de remover

#### Scenario: Em uso
- **WHEN** um processo tem um arquivo aberto ou o diretório atual dentro do worktree
- **THEN** ele fica, com o motivo `em-uso`

### Requirement: Meta de espaço livre e avisos
A cada execução, o modo automático SHALL limpar o que é seguro. Abaixo de `metaLivreGB`, SHALL apertar os prazos. A rotina SHALL avisar na tela só o que pede decisão da pessoa, e o mesmo aviso SHALL não se repetir em 24 h.

#### Scenario: Pasta grande no Temp
- **WHEN** uma pasta do Temp ou de rascunho do Claude tem milhares de arquivos e nenhum foi mexido dentro do prazo
- **THEN** ela sai como as outras; um arquivo recente em qualquer nível a mantém

#### Scenario: Registro
- **WHEN** a rotina remove algo
- **THEN** cada item fica registrado em `acoes.jsonl`, com caminho, bytes e resultado

#### Scenario: Tamanho por pasta
- **WHEN** a configuração lista pastas em `medir`
- **THEN** cada execução grava em `tamanhos.csv` o tamanho de cada subpasta, e o relatório mostra o que mais cresceu desde a anterior

### Requirement: Ceder o PC a quem está usando
O modo automático SHALL rodar na prioridade mais baixa do sistema. SHALL não começar com a pessoa usando o PC, com a CPU ocupada ou com pouca RAM livre, e SHALL parar no próximo passo se a pessoa voltar ou a RAM apertar no meio. Com o espaço livre abaixo de `criticoGB`, a CPU ocupada SHALL deixar de adiar; a pessoa e a RAM continuam valendo. Abaixo de `emergenciaGB`, nada SHALL adiar nem interromper. Depois de uma rodada completa, SHALL esperar `intervaloHoras`; abaixo de `criticoGB`, no máximo 2 horas; abaixo de `emergenciaGB`, nenhuma. `--agora` ignora essa espera.

#### Scenario: PC em uso
- **WHEN** houve teclado ou mouse há menos de `ociosoMin` minutos, ou não dá para saber
- **THEN** a rotina não varre nem apaga nada e tenta na próxima vez

#### Scenario: Disco quase zerado
- **WHEN** o espaço livre está abaixo de `emergenciaGB` e a pessoa está usando o PC
- **THEN** a rotina roda e só volta a ceder quando o espaço passa desse valor

#### Scenario: A pessoa volta no meio
- **WHEN** a pessoa volta a usar o PC durante a execução
- **THEN** a rotina para, o que não foi decidido fica com o motivo `adiado`, e medição pela metade não é gravada

#### Scenario: Execução interrompida
- **WHEN** o processo que criou a trava já não existe
- **THEN** a próxima execução roda, sem esperar a trava vencer

### Requirement: Instaladores e Docker
Os artefatos SHALL ser contados somando as pastas da regra, e arquivo mexido na última hora SHALL ficar sem contar para `manter`. A limpeza forte do Docker SHALL ser ligada na configuração; volume nomeado SHALL sair só quando casa com um padrão configurado, não está protegido, foi criado há mais de `dias` dias e nenhum contêiner rodando ou parado há menos de `dias` dias o usa.

#### Scenario: Build em andamento
- **WHEN** há um instalador sendo gravado e `manter` é 1
- **THEN** o instalador em gravação e o mais novo dos assentados ficam; os outros vão para a Lixeira

#### Scenario: Volume protegido ou em uso
- **WHEN** um volume casa com o padrão mas está em `proteger`, é usado por contêiner rodando ou por contêiner parado há pouco
- **THEN** o volume fica

### Requirement: Dados de assistentes nunca saem
O `protectedReason` SHALL recusar `%LOCALAPPDATA%\Claude-Data` e `~/.claude/projects`, tanto na tela quanto no modo automático.

#### Scenario: Transcrição protegida
- **WHEN** um caminho dentro de `~/.claude/projects` passa pelo `checkPath`
- **THEN** a resposta é `protected`

### Requirement: Memória no histórico
Cada execução do modo automático SHALL gravar no fim da linha do `historico.csv` a memória livre e a total, em GB. Um arquivo antigo, sem essas colunas, SHALL continuar recebendo linhas sem ser reescrito.

#### Scenario: Arquivo antigo
- **WHEN** a rotina roda com um `historico.csv` de cinco colunas
- **THEN** as linhas antigas ficam iguais e a nova traz a memória no fim

