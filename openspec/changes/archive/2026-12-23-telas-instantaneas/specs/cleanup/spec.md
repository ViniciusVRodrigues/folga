## ADDED Requirements

### Requirement: Última medição ao abrir
O app SHALL mostrar a última medição guardada enquanto faz a nova. Ela SHALL servir só para mostrar: limpar um item antes de a medição nova terminar SHALL responder 409 `STALE_ITEM`.

#### Scenario: Limpar cedo demais
- **WHEN** a pessoa pede a limpeza de um item que veio da medição guardada
- **THEN** a resposta é 409 `STALE_ITEM` e nada é apagado
