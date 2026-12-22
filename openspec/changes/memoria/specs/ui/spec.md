## ADDED Requirements

### Requirement: Tela Memória
A UI SHALL ter a tela Memória, na ordem: números, programas, servidores abertos e ajustes. Acima de 85% do limite de commit SHALL haver um alerta. Os ajustes SHALL ter o selo "Só orientação" e nenhum botão além de copiar. Depois de atualizar ou encerrar, o foco SHALL ficar num controle da tela.

#### Scenario: Barra inferior com mais telas
- **WHEN** o app é aberto a 390 px
- **THEN** os itens da barra seguem a largura do rótulo, com pelo menos 44 px, e o que não couber rola só dentro da barra

#### Scenario: Encerrar
- **WHEN** a pessoa escolhe "Encerrar…"
- **THEN** a confirmação abre com o foco em "Cancelar" e diz tipo, porta, pasta e conexões abertas
