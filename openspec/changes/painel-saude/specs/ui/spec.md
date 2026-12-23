## ADDED Requirements

### Requirement: Tela Saúde
A UI SHALL ter a tela "Saúde", com um gráfico por medida (disco livre com a meta e o nível crítico, disco do Docker com o aviso, memória em uso), o que mais cresceu e o que a rotina liberou. Todo valor do gráfico SHALL estar também numa tabela e ser alcançável pelo teclado. O período SHALL ficar na URL. O que foi simulado SHALL dizer que nada foi apagado. Medida que o PC não tem ou que ainda não foi registrada (Docker, memória) SHALL ficar fora da tela.

#### Scenario: Sem configuração, sem histórico ou com um ponto só
- **WHEN** a rotina está desligada, ainda não rodou ou rodou uma vez
- **THEN** a tela explica em linguagem simples o que falta, sem gráfico vazio

#### Scenario: Larguras e temas
- **WHEN** a tela é aberta a 1280 px e numa janela estreita de 640 px, nos dois temas
- **THEN** não há rolagem horizontal da página
