# Proposal: inicialização e segundo plano

Issue: https://github.com/ViniciusVRodrigues/folga/issues/8
Cartão: FOLGA-6

## Por quê
O PC fica pesado também pelo que abre sozinho. O Gerenciador de Tarefas mostra só parte disso, sem dizer o que é cada item nem o que muda ao desligar; tarefas agendadas e serviços ficam em outras telas.

## O que muda
- **Tela Inicialização:** reúne chaves Run, pasta Inicializar, aplicativos da Store, tarefas agendadas no logon e serviços automáticos que não são da Microsoft.
- **Cada item em linguagem simples:** o que é, de quem é, se está ligado, quanta memória usa agora e o que muda ao desligar.
- **Desligar e religar, um por vez e com confirmação,** só o que é do usuário, pelo mesmo mecanismo do Gerenciador de Tarefas. Nada é apagado.
- **O que pede administrador** sai como orientação, com os passos.
- **Segurança** (antivírus, por exemplo) nunca é sugerida para desligar e não tem esse botão.

## Fora do escopo
- Desligar serviços, tarefas ou itens de todos os usuários pelo app: o folga nunca roda elevado.
- Fechar programas abertos (a tela Memória cuida dos servidores).
- RunOnce, extensões do Explorer e outros pontos de início que o Gerenciador de Tarefas também não mostra.
