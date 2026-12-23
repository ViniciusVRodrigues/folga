# ui Specification

## ADDED Requirements

### Requirement: Tela Inicialização
A tela SHALL mostrar os itens em Ligados e Desligados, agrupados pelo conselho, sem nada marcado e sem ação em lote. Toda mudança SHALL passar por confirmação. O item alterado SHALL ficar no lugar até a pessoa trocar o filtro ou atualizar.

#### Scenario: Cancelar
- **WHEN** a pessoa fecha a confirmação com Esc ou Cancelar
- **THEN** nada muda e o foco volta ao botão

#### Scenario: Lista desatualizada
- **WHEN** o servidor responde 409
- **THEN** a tela avisa e lê a lista de novo, com o mesmo filtro

#### Scenario: Grupo longo
- **WHEN** um grupo tem mais de seis itens
- **THEN** a tela mostra os seis primeiros e um botão que mostra o resto

#### Scenario: Larguras
- **WHEN** a tela é aberta a 1280 ou a 640 px, nos dois temas
- **THEN** não há rolagem horizontal
