# Tarefas: inicializacao (FOLGA-6)

## 1. Servidor
- [x] 1.1 Teste pela borda com registro real numa chave própria
- [x] 1.2 Leitores (`src/startup/win/`), classificação e peso
- [x] 1.3 `GET /api/startup` e `POST /api/startup/set`

## 2. Tela
- [x] 2.1 Plano do ux-ui
- [x] 2.2 Tela, mock com os estados e menu "Mais"
- [x] 2.3 Prints em 390 e 1280 px, com dados reais e com o mock

## 3. Conferência
- [x] 3.1 Lista igual à página de inicialização do Windows neste PC (mesma do Gerenciador de Tarefas)
- [x] 3.2 Gravação vista pelo Windows fora do processo, com chave de teste
- [x] 3.3 qa-senior: aprovado, sugestões aplicadas e teste da área verde
- [ ] 3.4 Suíte completa (verificador, pela fila) e ux-ui em validação: interrompidas, refazer
- [ ] 3.5 PR, merge e arquivar a change

## 4. Na minha vez (depois do lote das telas e do FOLGA-4)
- [ ] 4.1 Rebasear em `main`
- [ ] 4.2 Sem layout de celular: tirar o menu "Mais" (`web/views/more.js`, rota `more`, `nav.more`, `MORE`), pôr a tela como item normal do menu lateral e tirar o requisito da spec, da proposta e do design
- [ ] 4.3 Passar a tela pela `tela-enxuta` e pelo `design-visual.md`
- [ ] 4.4 Conferir a 1280 px e, só para ver se nada quebra, a 640 px; depois suíte pela fila e `entregar`
