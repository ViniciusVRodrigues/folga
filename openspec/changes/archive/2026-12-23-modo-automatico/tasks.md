# Tasks: modo automático

- [x] 1. Testes pela borda com repositórios git reais em pasta temporária: sujo, não mergeado, squash, commit pós-merge, HEAD solto, junção (alvo intacto), alvo de junção, ignorado único, em uso, simulação
- [x] 2. `src/auto/`: config, descoberta de repositórios, avaliação e remoção de worktrees
- [x] 3. Lixo comum (Temp, caches, Docker) e modo apertado
- [x] 4. Registro (acoes.jsonl, historico.csv, relatorio.md), avisos com repetição contida e trava
- [x] 5. `folga auto` no bin; `protectedReason` recusa Claude-Data e transcrições
- [x] 6. README e spec atualizados ("nada apaga sozinho, salvo o modo automático que você liga")
- [x] 7. Correções do QA: entrada ignorada só se refaz pelo próprio nome (sem `out`/`bin`), pasta sumida guarda o HEAD solto e não poda o repositório inteiro, `assume-unchanged`, link versionado, caminho com junção, `volume prune` só no Engine 23+
- [x] 8. Decisões da pessoa: instaladores somando pastas (mantém o mais novo, Lixeira, poupa build em andamento), Docker forte configurável com proteção, tamanho por pasta a cada execução
- [x] 9. Ceder o PC: prioridade ociosa, adiar com PC em uso, CPU ou RAM apertadas, parar no meio, trava de processo morto
- [x] 10. Simulação no PC real conferida (22 e 23/12). Ligar a remoção e trocar a tarefa agendada é configuração local, fora do repositório, e espera a decisão da pessoa
