## ADDED Requirements

### Requirement: Tela Memória
A UI SHALL ter a tela Memória como item do menu, na ordem: números, programas e servidores abertos, ajustes do Windows. A partir de 85% do limite de commit SHALL haver um alerta. Os ajustes SHALL dizer que o Folga não os altera e não ter outro botão além de copiar. Depois de atualizar ou encerrar, o foco SHALL ficar num controle da tela.

#### Scenario: Lista longa
- **WHEN** há mais de seis programas ou servidores
- **THEN** a tela mostra os seis primeiros e um botão que mostra o resto

#### Scenario: Encerrar
- **WHEN** a pessoa escolhe "Encerrar…"
- **THEN** a confirmação abre com o foco em "Cancelar" e diz tipo, porta, pasta e conexões abertas
