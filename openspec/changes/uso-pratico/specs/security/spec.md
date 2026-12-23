# Delta: security

## MODIFIED Requirements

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
