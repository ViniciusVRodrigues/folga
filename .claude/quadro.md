# Quadro — folga

| Cartão | Título | Estado | Change / Issue |
|---|---|---|---|
| FOLGA-1 | MVP: varredura, resumo, categorias de limpeza e limpeza segura (Windows) | Feito (PR #2, 25bbe36) | `openspec/changes/archive/2026-11-15-mvp-folga` · issue #1 |
| FOLGA-2 | Varredura rápida no Windows (leitor em C#) e leitura como administrador | Feito (PR #4) | `openspec/changes/archive/2026-11-15-varredura-rapida` · issue #3 |
| FOLGA-3 | Modo automático: meta de espaço livre, worktrees, Docker e instaladores | Feito (PR #10 e fechamento; remoção ligada em 23/12 pela tarefa `folga auto`) | `openspec/changes/archive/2026-12-23-modo-automatico` · issue #5 |
| FOLGA-4 | Memória: o que segura o commit, tetos do WSL e do Docker, pagefile, servidores de desenvolvimento esquecidos | Feito (PR #13, 821af48) | `openspec/changes/archive/2026-12-22-memoria` · issue #6 |
| FOLGA-5 | Disco do Windows: Windows Update, cache de entrega, caches de navegador e de apps | Feito (PR #11, 53452a2) | `openspec/changes/archive/2026-12-22-disco-windows` · issue #7 |
| FOLGA-6 | Inicialização e segundo plano: o que abre com o Windows e o que roda sem necessidade (a pessoa decide cada um) | Feito (PR #15, 25bc985) | `openspec/changes/archive/2026-12-23-inicializacao` · issue #8 |
| FOLGA-7 | Painel de saúde: disco, memória e Docker ao longo do tempo, a partir dos registros da rotina | Feito (PR #16, 1402465) | `openspec/changes/archive/2026-12-23-painel-saude` · issue #9 |
| FOLGA-8 | Lote das telas: telas mais enxutas, pasta do mapa que sobrevive ao recarregar, sem layout de celular | Feito (PR #12) | sem change; `design-visual.md` e `openspec/specs/ui/spec.md` |
| FOLGA-9 | Atualização automática pelo git, ao abrir e antes de cada limpeza | Feito (PR #20, c7ff69b) | `openspec/changes/archive/2026-12-23-atualizacao` · issue #18 |
| FOLGA-10 | Telas instantâneas: índice do disco atualizado pelo diário do Windows | Feito (PR #21, 86a65a5; segundo lote no PR #22, 5c2b24e) | `openspec/changes/archive/2026-12-23-telas-instantaneas` · issue #19 |
| FOLGA-11 | Uso prático: leitura rápida com permissão, apagar pelo mapa e exclusão em paralelo | Feito (PR #24, 2b05e76); esperando a pessoa: aceitar o UAC para medir a leitura no C: | `openspec/changes/archive/2026-12-23-uso-pratico` · issue #23 |
| FOLGA-12 | Projeto em uso não sai sem confirmação, registro do que foi apagado, e mapa na hora ao abrir | Feito (PR deste cartão) | sem change; `openspec/specs/clean/spec.md` e `auto/spec.md` · issue #25 |
| FOLGA-13 | Comando `folga limpezas`: o que foi apagado, quando e para onde; cross-spawn 7.1.2 | Feito (PR deste cartão) | sem change; `openspec/specs/clean/spec.md` |
| FOLGA-14 | Exclusão rápida: o que se refaz sozinho sai de vez por padrão. Medido: Lixeira 11,8 s, folga 1,7 s, nativo 1,2 a 1,6 s (3.200 arquivos); reescrever em Rust não compensa | Feito (PR deste cartão) | sem change; `openspec/specs/clean/spec.md` e `ui/spec.md` |
| FOLGA-15 | Disco crítico espera no máximo 2 h entre as rodadas do modo automático | Feito (PR #28, 6d84646) | sem change; `openspec/specs/auto/spec.md` |
