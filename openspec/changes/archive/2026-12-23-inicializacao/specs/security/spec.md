# security Specification

## ADDED Requirements

### Requirement: Inicialização muda só por ID relido
O pedido de ligar ou desligar SHALL trazer só o ID e o estado desejado. O servidor SHALL reler a origem antes de gravar e recusar com 409 `STALE_ITEM` se o item não existe mais ou se o comando mudou. Nomes e comandos SHALL ir ao PowerShell como dados em base64, nunca interpolados no script.

#### Scenario: Comando trocado
- **WHEN** o comando do item muda entre a leitura e a gravação
- **THEN** a resposta é 409 e nada é gravado
