# Tarefas: painel-saude (FOLGA-7)

- [x] 1.1 `folga auto` grava a memória no histórico (teste em `test/auto-run.test.js`)
- [x] 1.2 `src/health/` e `GET /api/health` (testes pela rota)
- [x] 1.3 Tela "Saúde", gráficos em SVG, mock e estados
- [x] 1.4 README e prints, nos dois temas
- [ ] 1.5 verificador, PR, merge, arquivar a change

## Retomada
Um cartão por vez; este vem depois do lote das telas atuais, do FOLGA-4 e do FOLGA-6. Quando for a vez:
- [x] 2.1 Rebasear em `main` (conflitos esperados: `web/app.js`, `src/auto/run.js` e `test/auto-run.test.js`)
- [x] 2.1a Tirar o layout de celular: apagar `web/views/more.js`, a rota `more`, `nav.more`, a lista `MORE`, o `only-wide`/`only-narrow` e as regras de `max-width: 720px` da Saúde; a tela vira item normal do menu lateral
- [x] 2.2 Passar a tela Saúde pela skill `tela-enxuta` e pelo `design-visual.md`, e refazer os prints a 1280 px, mais 640 px só para ver se nada quebra
- [ ] 2.3 Suíte pela fila do PC, em segundo plano (ainda não rodou inteira)
