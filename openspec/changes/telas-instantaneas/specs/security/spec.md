## ADDED Requirements

### Requirement: Ajudante residente
O ajudante SHALL rodar sem elevação, carregar só código do pacote com o sha256 conferido e receber os argumentos em base64, como dados. SHALL sair quando o servidor sair. O índice e a última medição SHALL ficar só neste PC.

#### Scenario: Servidor encerrado
- **WHEN** o servidor termina, mesmo de forma brusca
- **THEN** o ajudante grava o índice e sai
