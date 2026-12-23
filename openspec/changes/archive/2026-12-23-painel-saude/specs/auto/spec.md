## ADDED Requirements

### Requirement: Memória no histórico
Cada execução do modo automático SHALL gravar no fim da linha do `historico.csv` a memória livre e a total, em GB. Um arquivo antigo, sem essas colunas, SHALL continuar recebendo linhas sem ser reescrito.

#### Scenario: Arquivo antigo
- **WHEN** a rotina roda com um `historico.csv` de cinco colunas
- **THEN** as linhas antigas ficam iguais e a nova traz a memória no fim
