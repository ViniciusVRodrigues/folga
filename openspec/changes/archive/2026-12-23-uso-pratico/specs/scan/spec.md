# Delta: scan

## MODIFIED Requirements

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
