## ADDED Requirements

### Requirement: Índice do disco
No Windows, o app SHALL manter um índice por pasta da unidade do sistema e responder por ele o mapa e os arquivos grandes. Para atualizar, SHALL reler só as pastas que o diário de mudanças do NTFS apontar; se o diário não cobrir o período ou não existir, SHALL reler a unidade em segundo plano e, até terminar, mostrar a leitura anterior com a data dela. Os números SHALL ser iguais aos da varredura comum.

#### Scenario: Pastas mudadas
- **WHEN** arquivos são criados, aumentados, apagados, movidos ou ganham outro nome depois da leitura
- **THEN** a atualização relê só as pastas envolvidas e os totais batem com uma varredura nova

#### Scenario: Abrir de novo
- **WHEN** o programa abre com um índice gravado
- **THEN** o mapa aparece sem a pessoa pedir uma varredura

#### Scenario: Índice estragado
- **WHEN** o arquivo do índice está cortado
- **THEN** ele é ignorado e a unidade é lida de novo

#### Scenario: Cancelar a leitura do índice
- **WHEN** a pessoa cancela e havia uma leitura anterior
- **THEN** o mapa mostra a anterior, com `partial: true`
