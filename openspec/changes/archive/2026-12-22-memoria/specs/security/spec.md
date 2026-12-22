## ADDED Requirements

### Requirement: Encerrar só servidores de desenvolvimento
O encerramento SHALL aceitar apenas o ID de um servidor listado, nunca PID ou caminho, e exigir confirmação. O servidor SHALL reler os processos e refazer as regras no pedido, e SHALL conferir a hora de início no mesmo handle que encerra. Processos do sistema, do Claude, do Docker, do próprio folga e de dentro de outros apps SHALL NOT ser oferecidos.

#### Scenario: PID no lugar do ID
- **WHEN** o corpo traz um PID
- **THEN** o pedido é recusado e nada é encerrado

#### Scenario: PID reaproveitado
- **WHEN** o processo do ID saiu e outro ocupa o mesmo PID
- **THEN** a resposta é 409 `STALE_SERVER` e o outro processo continua

#### Scenario: Servidor travado
- **WHEN** o ID é de um servidor aberto por uma sessão do Claude ativa
- **THEN** a resposta é 403 `SERVER_LOCKED` e nada é encerrado
