# Proposal: memória

Issue: https://github.com/ViniciusVRodrigues/folga/issues/6
Cartão: FOLGA-4

## Por quê
Um PC de desenvolvimento trava com RAM sobrando quando o commit (memória que o Windows já prometeu aos programas) chega ao limite. O Gerenciador de Tarefas não junta os processos por programa, não diz qual teto o WSL e o Docker têm, nem mostra que há um servidor de desenvolvimento aberto há dias, em qual pasta e em qual porta.

## O que muda
- **Tela Memória:** commit e RAM (usado, limite, pico) e os programas que mais seguram commit, somados por programa.
- **Servidores de desenvolvimento abertos:** tipo, pasta, porta, há quanto tempo, conexões e memória. A pessoa encerra um a um, com confirmação.
- **WSL e Docker:** teto configurado, uso por dentro e o que a máquina virtual segura do Windows, com recomendação.
- **Arquivo de paginação:** tamanho, uso, pico e recomendação.
- `.wslconfig` e paginação são só orientação: passos e texto para copiar. O app nunca os altera.

## Capabilities
- Nova: `memory`
- Alteradas: `security` (encerrar processo), `ui` (tela nova e barra inferior)

## Fora
- Encerrar programa que não seja servidor de desenvolvimento; encerrar em lote; histórico de uso; aplicar ajuste de sistema.
