# Proposal: catálogo de disco do Windows, navegadores e aplicativos

Issue: https://github.com/ViniciusVRodrigues/folga/issues/7
Cartão: FOLGA-5

## Por quê
O catálogo já limpa Temp, Prefetch, downloads do Windows Update e um cache por navegador (Chrome, Edge, Brave, Firefox). Falta o que mais pesa no dia a dia: o cache de Otimização de Entrega do Windows, os outros navegadores, o cache de gráficos dos navegadores e os caches dos aplicativos feitos em Electron (Cursor, Antigravity, GitHub Desktop e outros), que cada um guarda centenas de MB.

## O que muda
- **Otimização de Entrega (admin).** Item novo, medido pelo próprio Windows (`Get-DeliveryOptimizationPerfSnap`, campo `CacheSizeBytes`, sem elevar) e limpo pelo cmdlet oficial `Delete-DeliveryOptimizationCache -Force`, dentro do script de admin que a pessoa vê antes. O app não lê nem apaga a pasta do serviço (`ServiceProfiles`), que a guarda recusa.
- **Windows Update (admin).** O item existente passa a parar `wuauserv` e `bits` antes de esvaziar `SoftwareDistribution\Download` e a religar os dois depois (em `try/finally`, para voltarem mesmo se a limpeza falhar). Só ligam de volta os que estavam rodando. `DataStore` e `catroot2` não entram: a Microsoft os trata como último recurso.
- **Navegadores.** Vivaldi, Chromium, Opera e Opera GX entram. Em todos os perfis do Chromium o cache passa a incluir `DawnGraphiteCache`, `DawnWebGPUCache`, `DawnCache` e `Media Cache`, e cada navegador ganha um item "cache de gráficos (shaders)" com `ShaderCache`, `GrShaderCache` e `GraphiteDawnCache`. Firefox: `cache2`, `startupCache`, `shader-cache`, `thumbnails`, `jumpListCache` (perfil de Local, que só tem cache). Os navegadores medem em paralelo.
- **Aplicativos.** Detector de apps com Chromium embutido: toda pasta de Roaming ou Local com `Code Cache` e `GPUCache` vira "Cache de <app>", só com `Cache`, `Code Cache`, `GPUCache`, `Dawn*Cache`, `GrShaderCache`, `ShaderCache` e `CachedData`. Pastas que um item fixo já cobre (Discord, VS Code) não aparecem duas vezes. Novos itens fixos: cache do navegador da Steam (`htmlcache\Default\{Cache,Code Cache,GPUCache}`, sem os cookies de login que ficam ao lado) e `INetCache` do Windows.

## Fora do escopo (ficam de fora de propósito)
- `WebStorage` e `Service Worker\Database`: o item "dados de sites offline" (que já existia) passa a limpar só `Service Worker\CacheStorage` e `ScriptCache`; `WebStorage` saiu porque guarda dados dos sites.
- Cookies, senhas, histórico, sessões, favoritos, `Network`, `Local Storage`, `IndexedDB`, `Session Storage`, `Partitions`, `Snapshots` (cópia do perfil), `Extensions`, `blob_storage`, `File System`: nunca entram em item de limpeza.
- `component_crx_cache` e `extensions_crx_cache` dos navegadores: se refazem, mas na dúvida ficam de fora.
- Versões antigas do GitHub Desktop (`app-*`) e `Package Cache`: não são cache.
- Repor `DataStore`/`catroot2` do Windows Update, `Dism /StartComponentCleanup` (já é guiado no WinSxS).
- Tela nova: os itens aparecem nas categorias que já existem.

## Fontes (Microsoft, conferidas em 22/12/2026)
- Cmdlets da Otimização de Entrega (`Delete-DeliveryOptimizationCache` com `-FileID`, `-IncludePinnedFiles`, `-Force`; `Get-DeliveryOptimizationPerfSnap` com `CacheSizeBytes`): https://learn.microsoft.com/en-us/windows/deployment/do/waas-delivery-optimization-monitor
- Windows Update: parar `wuauserv` e `bits`, limpar `SoftwareDistribution` e religar os serviços: https://learn.microsoft.com/en-us/troubleshoot/windows-client/installing-updates-features-roles/additional-resources-for-windows-update (mesmo conteúdo em https://learn.microsoft.com/en-us/windows/deployment/update/windows-update-resources)

## Medição neste PC (sem apagar nada; só tamanhos)
- Cache do Chrome (perfil principal) ~990 MB, Edge ~190 MB, outro perfil do Chrome ~55 MB; cache de gráficos ~15 MB por navegador.
- Apps com Chromium embutido: o maior ~775 MB; outros entre 5 e 200 MB. Cache do navegador da Steam ~420 MB.
- Otimização de Entrega: 0 byte (`CacheSizeBytes`), então o item fica oculto aqui. Downloads do Windows Update: ~2 MB.
- Medido no PC com outras sessões usando disco e CPU: detectores isolados levaram 28 s (navegadores) e 18 s (apps).
