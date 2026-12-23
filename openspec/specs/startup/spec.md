# startup Specification

## Purpose
Mostrar o que abre com o Windows ou roda em segundo plano e deixar a pessoa desligar e religar, um por vez, o que é só dela.
## Requirements
### Requirement: Lista do que abre com o Windows
O app SHALL listar chaves Run (usuário e máquina), pastas Inicializar, aplicativos da Store com inicialização, tarefas agendadas no logon ou na partida fora das do Windows e serviços automáticos que não são da Microsoft. Cada item SHALL dizer o que é, o editor, se está ligado, se está rodando e com quanta memória, e o que muda ao desligar.

#### Scenario: Mesmo estado do Windows
- **WHEN** um item foi desligado no Gerenciador de Tarefas
- **THEN** ele aparece como desligado

#### Scenario: Fonte que falha
- **WHEN** os serviços não podem ser lidos
- **THEN** a resposta traz os itens das outras fontes e `failed: ["services"]`

#### Scenario: Item que só chama um script
- **WHEN** o comando é de um hospedeiro, como `powershell.exe`
- **THEN** o editor e a memória saem como desconhecidos, sem usar os do hospedeiro

### Requirement: Desligar e religar sem apagar
O app SHALL ligar e desligar um item por vez, só do usuário, pelo mecanismo do Gerenciador de Tarefas (`StartupApproved` e o estado do pacote). O app SHALL NOT alterar nem apagar a entrada de origem.

#### Scenario: Desligar e religar
- **WHEN** um programa da chave Run do usuário é desligado e religado
- **THEN** só o valor em `StartupApproved` muda, e a entrada em Run continua igual

#### Scenario: Item de todos os usuários, tarefa ou serviço
- **WHEN** o pedido traz o ID de um deles
- **THEN** a resposta é 400, nada muda e a tela mostra os passos para fazer no Windows

#### Scenario: Definido pela organização
- **WHEN** o estado do pacote vem de política
- **THEN** o item não pode ser mudado

### Requirement: Segurança nunca é desligada
Itens de proteção do PC SHALL ficar num grupo próprio, sem botão nem passos para desligar. O servidor SHALL recusar o pedido de desligar. Religar é permitido.

#### Scenario: Antivírus ligado
- **WHEN** chega um pedido para desligar um item da pasta de um antivírus registrado
- **THEN** a resposta é 400 e nada muda

