# health Specification

## Purpose
Mostrar como o disco, o Docker e a memória do PC mudam ao longo do tempo, o que mais cresceu e o que a rotina automática liberou, só com leitura dos registros dela.
## Requirements
### Requirement: Histórico de saúde só de leitura
`GET /api/health` SHALL devolver os registros do `folga auto` lidos dos locais da configuração, e SHALL NOT aceitar caminho do cliente nem alterar arquivo algum. Linha ou arquivo corrompido SHALL ser pulado sem derrubar a resposta, e a resposta SHALL dizer quantas linhas foram puladas.

#### Scenario: Linha corrompida
- **WHEN** o histórico tem uma linha ilegível entre duas boas
- **THEN** as duas boas voltam e `skipped` conta uma

#### Scenario: Registro antigo sem memória
- **WHEN** a linha do histórico só tem as cinco colunas antigas
- **THEN** o ponto volta com o disco e a memória nula

#### Scenario: Rotina desligada
- **WHEN** não há arquivo de configuração
- **THEN** a resposta é 200 com `state: "off"`

### Requirement: Crescimento entre duas medições
O painel SHALL comparar duas medições de `tamanhos.csv` e mostrar as pastas que mais cresceram. Pasta nova SHALL contar só se a pasta de cima já era medida na primeira data.

#### Scenario: Pasta incluída depois na medição
- **WHEN** uma raiz só passou a ser medida depois da primeira data
- **THEN** as pastas dela não aparecem como crescimento

#### Scenario: Data desconhecida
- **WHEN** `from` não é a data de uma medição
- **THEN** a resposta é 400

### Requirement: Simulado nunca se soma ao removido
O painel SHALL separar o que foi removido de verdade, o que foi para a Lixeira, o que foi liberado dentro do Docker e o que foi só simulado. Da simulação SHALL valer só a última execução.

#### Scenario: Duas simulações iguais e uma remoção
- **WHEN** o registro tem o mesmo item simulado em duas execuções e outro item removido
- **THEN** o removido soma só o que saiu, e a simulação conta o item uma vez

