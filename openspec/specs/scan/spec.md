# scan Specification

## Purpose
TBD - created by archiving change mvp-folga. Update Purpose after archive.
## Requirements
### Requirement: Varredura com progresso e cancelamento
O app SHALL varrer uma pasta ou unidade escolhida em paralelo, sem abrir cada arquivo quando a listagem do sistema já traz o tamanho. SHALL NOT seguir junctions nem symlinks (reparse points do tipo "name surrogate"), mas SHALL ler pastas de nuvem como o OneDrive. SHALL contar hardlinks uma vez. SHALL emitir progresso no máximo a cada 250 ms e permitir cancelar em até 1 s, mantendo o resultado parcial. No Windows, SHALL usar o leitor rápido e, se ele não puder ser iniciado, o walker em JS, com o mesmo formato de resultado.

#### Scenario: Pasta sem acesso
- **WHEN** uma subpasta devolve EPERM
- **THEN** a varredura continua, a pasta fica `noAccess` e o contador `unreadable` aumenta

#### Scenario: Cancelar
- **WHEN** a pessoa cancela no meio
- **THEN** em até 1 s chega `scan-done` com `partial: true` e a árvore parcial fica navegável

#### Scenario: Hardlink
- **WHEN** dois nomes apontam para o mesmo arquivo
- **THEN** o tamanho entra uma vez só no total

#### Scenario: Leitor rápido indisponível
- **WHEN** o PowerShell ou o compilador não estão disponíveis
- **THEN** a varredura roda pelo walker em JS e o resultado tem o mesmo formato

#### Scenario: C: inteiro
- **WHEN** a pessoa varre o C: de ~1 TB e ~2,4 milhões de arquivos
- **THEN** a varredura termina em menos de 2 minutos

### Requirement: O que pesa
O app SHALL expor a árvore por pasta, com os filhos em ordem decrescente de tamanho, até um limite, e o restante agregado. SHALL também expor os arquivos de 100 MB ou mais.

#### Scenario: Navegar
- **WHEN** a UI pede `/api/tree` de uma pasta varrida
- **THEN** recebe os filhos ordenados, com `parent` e `more`

#### Scenario: Caminho longo
- **WHEN** a árvore tem um caminho com mais de 260 caracteres
- **THEN** o tamanho dele é contado sem erro

### Requirement: Leitura como administrador
Quando uma varredura termina com pastas sem acesso, o app SHALL oferecer ler de novo como administrador. Na unidade inteira, SHALL ler pela tabela de arquivos do NTFS e pôr o resultado no índice, também com a leitura comum em andamento. SHALL elevar, pelo UAC, só o leitor, que é somente leitura. O servidor SHALL continuar sem elevação. Se a pessoa recusar o UAC, a varredura anterior SHALL continuar disponível.

#### Scenario: UAC recusado
- **WHEN** a pessoa recusa o UAC
- **THEN** chega `scan-done` com `declined: true` e a árvore anterior continua navegável

#### Scenario: Recusa no meio da leitura comum
- **WHEN** a pessoa pede a leitura rápida com a comum em andamento e recusa o UAC
- **THEN** chega `scan-boost` com `declined: true` e a leitura comum segue até o fim

#### Scenario: Servidor encerrado
- **WHEN** o servidor termina enquanto o leitor elevado roda
- **THEN** o leitor percebe em até 1 s e sai

### Requirement: Índice do disco
No Windows, o app SHALL manter um índice por pasta da unidade do sistema e responder por ele o mapa e os arquivos grandes. Para atualizar, SHALL reler só as pastas que o diário de mudanças do NTFS apontar; se o diário não cobrir o período ou não existir, SHALL reler a unidade em segundo plano e, até terminar, mostrar a leitura anterior com a data dela. Os números SHALL ser iguais aos da varredura comum.

#### Scenario: Pastas mudadas
- **WHEN** arquivos são criados, aumentados, apagados, movidos ou ganham outro nome depois da leitura
- **THEN** a atualização relê só as pastas envolvidas e os totais batem com uma varredura nova

#### Scenario: Abrir de novo
- **WHEN** o programa abre com um índice gravado
- **THEN** o mapa aparece sem a pessoa pedir uma varredura, já com a leitura gravada e a data dela, e os números são trocados quando a atualização termina

#### Scenario: Índice estragado
- **WHEN** o arquivo do índice está cortado
- **THEN** ele é ignorado e a unidade é lida de novo

#### Scenario: Cancelar a leitura do índice
- **WHEN** a pessoa cancela e havia uma leitura anterior
- **THEN** o mapa mostra a anterior, com `partial: true`

