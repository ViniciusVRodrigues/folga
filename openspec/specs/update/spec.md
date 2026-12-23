# update Specification

## Purpose
Manter o folga na última versão sem a pessoa cuidar disso.

## Requirements
### Requirement: Atualiza sozinho sem perder nada
Ao abrir e antes de cada `folga auto` com configuração, o app SHALL buscar a `main` do `origin` e avançar só por fast-forward, e só numa pasta clonada, na branch `main` e sem mudanças locais. Sem rede ou fora dessas condições, SHALL seguir com a versão que tem. `--sem-atualizar` SHALL pular a atualização.

#### Scenario: Versão nova
- **WHEN** a `main` tem uma versão nova e a pasta está intacta
- **THEN** o app avança e roda o mesmo comando já nela

#### Scenario: Mudança local
- **WHEN** há mudança ou commit local, outra branch ou um worktree
- **THEN** nada é alterado e o app abre normalmente

### Requirement: Volta atrás se a versão nova não abre
O app SHALL carregar a versão nova antes de usá-la. Se falhar, SHALL voltar à anterior e não tentar de novo aquela mesma versão.

#### Scenario: Versão quebrada
- **WHEN** a versão nova não carrega
- **THEN** a anterior volta e continua valendo até sair outra
