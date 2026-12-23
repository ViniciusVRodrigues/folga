# security Specification

## Purpose
TBD - created by archiving change mvp-folga. Update Purpose after archive.
## Requirements
### Requirement: Servidor só local e autenticado
O servidor SHALL escutar apenas em 127.0.0.1 e exigir em toda rota `/api/*` o token aleatório gerado na inicialização. Também SHALL recusar com 403 um Host diferente de `127.0.0.1:<porta>` ou `localhost:<porta>` e um Origin presente que não seja o do próprio app.

#### Scenario: Chamada sem token
- **WHEN** uma requisição a `/api/clean` chega sem `X-Token`
- **THEN** a resposta é 403 `FORBIDDEN` e nada é executado

#### Scenario: DNS rebinding
- **WHEN** uma requisição chega com `Host: evil.example:4711`
- **THEN** a resposta é 403

#### Scenario: Origin de outro site
- **WHEN** uma requisição POST chega com `Origin: https://evil.example`
- **THEN** a resposta é 403

### Requirement: Cliente nunca escolhe caminhos para apagar
A limpeza SHALL aceitar apenas IDs de itens da sessão atual. O servidor SHALL revalidar cada caminho imediatamente antes de remover: o caminho existe, não é ponto de reparse nem está sob um, fica dentro da raiz permitida do item e não está na lista de protegidos.

#### Scenario: ID desconhecido
- **WHEN** o corpo traz um ID que não existe na sessão
- **THEN** a resposta é 409 `STALE_ITEM` e nenhum item é limpo

#### Scenario: Junction dentro de node_modules
- **WHEN** um `node_modules` com uma junction para uma pasta externa é apagado de vez
- **THEN** a junction é removida e a pasta externa continua intacta

#### Scenario: Caminho protegido
- **WHEN** um item resolve para `C:\Windows`, a raiz de uma unidade, `Program Files` ou a raiz do perfil
- **THEN** a guarda recusa e o item termina como `failed` com o motivo `protected`

### Requirement: Nunca elevado, sem telemetria
O processo do servidor SHALL rodar sem elevação. Só dois tipos de filho podem subir pelo UAC:
- itens de admin, com um script montado só de caminhos fixos do catálogo e de blocos de texto fixo do próprio pacote (parar e religar `wuauserv` e `bits`; `Delete-DeliveryOptimizationCache -Force`), passado inline (`-EncodedCommand`) e idêntico ao exibido em "Ver script". O cliente nunca envia texto de script nem escolhe a tarefa; uma tarefa fora da lista do pacote faz o script não ser montado;
- o leitor de varredura, somente leitura. Ele compila o código do próprio pacote só se o sha256 bater com o que o servidor calculou, e recebe a pasta em base64, nunca interpolada no script. Na unidade inteira, recebe só a letra dela, lê a tabela de arquivos do NTFS, não grava arquivo e devolve o resultado por um canal nomeado de uso único.

A única chamada de rede do app SHALL ser a da atualização: `git fetch` da `main` do `origin` e, se as dependências mudaram, `npm install --ignore-scripts`. Nenhum dado do PC SHALL ser enviado, e hooks do git SHALL NOT rodar nela.

#### Scenario: Script exibido igual ao executado
- **WHEN** a UI pede `/api/admin-script` para um conjunto de itens e depois limpa esses itens
- **THEN** o sha256 do script executado é igual ao exibido

#### Scenario: Tarefa de admin desconhecida
- **WHEN** um item de admin traz uma tarefa que não está na lista do pacote
- **THEN** `/api/admin-script` responde 400 e nada é executado

### Requirement: Encerrar só servidores de desenvolvimento
O encerramento SHALL aceitar apenas o ID de um servidor listado, nunca PID ou caminho, e exigir confirmação. O servidor SHALL reler os processos e refazer as regras no pedido, e SHALL conferir a hora de início no mesmo handle que encerra. Processos do sistema, do Claude, do Docker, do próprio folga e de dentro de outros apps SHALL NOT ser oferecidos.

#### Scenario: PID no lugar do ID
- **WHEN** o corpo traz um PID
- **THEN** o pedido é recusado e nada é encerrado

#### Scenario: PID reaproveitado
- **WHEN** o processo do ID saiu e outro ocupa o mesmo PID
- **THEN** a resposta é 409 `STALE_SERVER` e o outro processo continua

#### Scenario: Servidor travado
- **WHEN** o ID é de um servidor aberto por uma sessão do Claude ativa
- **THEN** a resposta é 403 `SERVER_LOCKED` e nada é encerrado

### Requirement: Inicialização muda só por ID relido
O pedido de ligar ou desligar SHALL trazer só o ID e o estado desejado. O servidor SHALL reler a origem antes de gravar e recusar com 409 `STALE_ITEM` se o item não existe mais ou se o comando mudou. Nomes e comandos SHALL ir ao PowerShell como dados em base64, nunca interpolados no script.

#### Scenario: Comando trocado
- **WHEN** o comando do item muda entre a leitura e a gravação
- **THEN** a resposta é 409 e nada é gravado

### Requirement: Ajudante residente
O ajudante SHALL rodar sem elevação, carregar só código do pacote com o sha256 conferido e receber os argumentos em base64, como dados. SHALL sair quando o servidor sair ou depois de 5 minutos sem pedidos. O índice e a última medição SHALL ficar só neste PC.

#### Scenario: Servidor encerrado
- **WHEN** o servidor termina, mesmo de forma brusca
- **THEN** o ajudante grava o índice e sai

