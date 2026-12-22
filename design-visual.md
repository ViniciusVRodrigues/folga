# Guia visual do Folga

As regras de texto, densidade, layout e comportamento das telas estão na skill `tela-enxuta` (`~/.claude/skills/tela-enxuta/SKILL.md`). Aqui ficam só as exceções deste projeto.

- **Risco:** todo item mostra o risco com ícone e texto, mesmo quando é baixo.
- **O que se perde:** o "Depois de limpar" e os avisos de administrador ficam sempre à vista, nunca em dica ou em "Detalhes".
- **Barras no mapa:** a lista de "O que pesa" mantém a barra de cada linha, porque comparar tamanho é a função da tela.
- **Pasta aberta no mapa:** fica no estado do histórico do navegador, não na URL, porque o caminho traz o nome do usuário do Windows.
- **Só computador:** o app abre em `127.0.0.1`, então não há tela de celular nem teste a 390 px. A referência é 1280 px; a 640 px (janela estreita ou zoom alto) tudo continua usável.
