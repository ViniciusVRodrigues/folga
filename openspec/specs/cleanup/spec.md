# cleanup Specification

## Purpose
TBD - created by archiving change mvp-folga. Update Purpose after archive.
## Requirements
### Requirement: Catálogo de limpeza explicado
Cada item SHALL trazer nome, "o que é", "depois de limpar", tamanho, risco (`low`, `medium` ou `high`), ação (`clean`, `guided` ou `admin`), `regenerable` e `preselect`, em pt-BR simples. As categorias sem nada detectado no PC SHALL ficar ocultas e aparecer só na lista `checked`. Itens de navegador e de aplicativo SHALL listar só pastas de cache que se refazem sozinhas; SHALL NOT listar cookies, senhas, histórico, sessões, favoritos, `Network`, `Local Storage`, `IndexedDB`, `Session Storage`, `Partitions`, `Snapshots` nem dados do aplicativo.

#### Scenario: Resumo seguro
- **WHEN** o catálogo é medido
- **THEN** `summary.safeNow` é a soma dos itens `low`, `clean` e sem admin

#### Scenario: Limpar todos os caches de navegador e de app
- **WHEN** a pessoa limpa todos os itens `low` das categorias Navegadores e Aplicativos
- **THEN** os arquivos de cache somem e cada arquivo de dados do perfil ou do app (cookies, senhas, histórico, sessões, Local Storage, IndexedDB, snapshots) continua no lugar

### Requirement: Lixo de dev por projeto
O app SHALL detectar artefatos (`node_modules`, `.next`, `dist`, `build`, `target`, `.turbo`, `.venv`, `__pycache__`, `.gradle`, `bin`/`obj` …) só quando o arquivo-marcador do projeto está na pasta pai, com `lastTouched` igual à data mais recente dos arquivos do projeto fora dos artefatos. SHALL NOT entrar em `node_modules` aninhado.

#### Scenario: build sem marcador
- **WHEN** existe uma pasta `build` sem marcador de projeto ao lado
- **THEN** ela não vira item

#### Scenario: node_modules em C:\GitHub
- **WHEN** o detector de dev varre `C:\GitHub`
- **THEN** lista os `node_modules` dos projetos com tamanho e data da última mexida (cerca de 45 pastas e 12 GB, segundo a ARM-0)

### Requirement: Jogos e grandes são guiados
Os jogos da Steam (lidos de `libraryfolders.vdf` e `appmanifest_*.acf`), o vhdx do Docker e do WSL, o WinSxS e os arquivos grandes SHALL ser itens `guided`, sem caminho de exclusão pelo app.

#### Scenario: Jogo
- **WHEN** a pessoa escolhe desinstalar um jogo
- **THEN** o app abre `steam://uninstall/<appid>` e não apaga nada

### Requirement: Navegadores em todos os perfis
O catálogo SHALL listar o cache de Chrome, Edge, Brave, Vivaldi e Chromium em cada perfil (`Default`, `Profile N`), mais um item de cache de gráficos por navegador; o cache de Opera e Opera GX; e o cache de cada perfil do Firefox. Um navegador sem perfil ou sem cache SHALL NOT gerar item.

#### Scenario: Opera
- **WHEN** a pasta de Local do Opera tem cache e a de Roaming tem cookies e senhas
- **THEN** só o cache de Local vira item

### Requirement: Apps com Chromium embutido
O catálogo SHALL achar aplicativos com Chromium embutido (pasta de Roaming ou Local com `Code Cache` e `GPUCache`) e listar só `Cache`, `Code Cache`, `GPUCache`, `Dawn*Cache`, `GrShaderCache`, `ShaderCache` e `CachedData`. O navegador da Steam SHALL entrar só com `Default\Cache`, `Code Cache` e `GPUCache`. Pastas que um item fixo já cobre SHALL NOT virar um segundo item.

#### Scenario: Pasta só com Cache
- **WHEN** uma pasta de Roaming tem `Cache` mas não tem `Code Cache` e `GPUCache`
- **THEN** ela não vira item

#### Scenario: Discord
- **WHEN** o Discord existe
- **THEN** só o item fixo do Discord o lista

### Requirement: Otimização de Entrega e Windows Update por caminho oficial
O item "Otimização de Entrega" SHALL ser de admin, ter o tamanho informado pelo Windows (`CacheSizeBytes`) e ser limpo pelo cmdlet `Delete-DeliveryOptimizationCache -Force`, sem o app ler ou apagar a pasta do serviço. Com cache vazio, o item SHALL ficar oculto. O item "Downloads do Windows Update" SHALL parar `wuauserv` e `bits` antes de esvaziar `SoftwareDistribution\Download` e religar os que estavam rodando depois, mesmo se a limpeza falhar.

#### Scenario: Otimização de Entrega vazia
- **WHEN** `CacheSizeBytes` é 0
- **THEN** o item não aparece

#### Scenario: Windows Update
- **WHEN** a pessoa limpa o item
- **THEN** o script exibido para, apaga e religa os serviços, nessa ordem

### Requirement: Última medição ao abrir
O app SHALL mostrar a última medição guardada enquanto faz a nova. Ela SHALL servir só para mostrar: limpar um item antes de a medição nova terminar SHALL responder 409 `STALE_ITEM`.

#### Scenario: Limpar cedo demais
- **WHEN** a pessoa pede a limpeza de um item que veio da medição guardada
- **THEN** a resposta é 409 `STALE_ITEM` e nada é apagado

