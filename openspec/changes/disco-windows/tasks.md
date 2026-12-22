# Tarefas: disco-windows (FOLGA-5)

## 1. Comparar o pedido com o catálogo
- [x] 1.1 Já existiam: Temp, Windows Update (Download), Prefetch, WinSxS (guiado), cache de Chrome/Edge/Brave/Firefox
- [x] 1.2 Fontes da Microsoft conferidas (ver proposal)

## 2. Windows
- [x] 2.1 Otimização de Entrega: tarefa de admin com cmdlet oficial, tamanho por `CacheSizeBytes`
- [x] 2.2 Windows Update: parar e religar `wuauserv` e `bits` em `try/finally`
- [x] 2.3 `INetCache`

## 3. Navegadores e aplicativos
- [x] 3.1 Vivaldi, Chromium, Opera, Opera GX; Dawn/Media Cache; shaders por navegador; Firefox
- [x] 3.2 Detector de apps com Chromium embutido, sem repetir Discord e VS Code; cache da Steam

## 4. Testes e docs
- [x] 4.1 Teste pela borda: limpar todos os caches seguros e provar que os dados do perfil ficam (substitui o teste de caminhos por regex em `catalog.test.js`)
- [x] 4.2 Testes de admin: DO e Windows Update, sha exibido = executado, tarefa inventada recusada
- [x] 4.3 Medição neste PC, README, specs

## 5. Entrega
- [ ] 5.1 verificador, qa-senior, PR (`Closes #7`), merge, arquivar a change
