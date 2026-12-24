# ui Specification

## Purpose
TBD - created by archiving change mvp-folga. Update Purpose after archive.
## Requirements
### Requirement: Telas do MVP
A UI SHALL ter estas telas:
- Resumo de entrada;
- O que pesa (treemap e lista sincronizados);
- uma tela por categoria;
- Arquivos grandes;
- Varrer outra pasta;
- o modal de confirmação;
- o resumo da limpeza.

A UI SHALL estar em pt-BR, com as strings num arquivo de mensagens. O tema SHALL seguir o sistema e ter um botão para alternar.

#### Scenario: Larguras
- **WHEN** a tela é aberta a 1280 px, nos dois temas, ou numa janela estreita do computador (640 px)
- **THEN** não há rolagem horizontal, e na janela estreita o menu fica acima do conteúdo, com as mesmas telas

#### Scenario: Modal
- **WHEN** o modal de confirmação abre
- **THEN** o foco está em "Limpar" se tudo vai para a Lixeira, ou em "Cancelar" se algo será apagado de vez; Esc fecha e o foco volta ao botão de origem

#### Scenario: Risco acessível
- **WHEN** um item é exibido
- **THEN** o risco tem ícone e texto, e os itens guiados ou protegidos não têm checkbox

### Requirement: Oferecer leitura como administrador
Depois de uma varredura no Windows com pastas sem acesso, o mapa SHALL mostrar quantas são e um botão "Ler como administrador". Sem varredura, ou com a leitura da unidade em andamento, SHALL haver o botão "Ler em segundos". O botão SHALL avisar que o Windows vai pedir permissão. Recusada a permissão, a tela SHALL dizer que nada mudou.

#### Scenario: Pastas sem acesso
- **WHEN** a varredura termina com `unreadable > 0`
- **THEN** o mapa mostra "N pastas sem acesso" e o botão "Ler como administrador"

#### Scenario: Já lido como administrador
- **WHEN** a varredura atual já foi feita como administrador
- **THEN** o botão não aparece

### Requirement: Tela Memória
A UI SHALL ter a tela Memória como item do menu, na ordem: números, programas e servidores abertos, ajustes do Windows. A partir de 85% do limite de commit SHALL haver um alerta. Os ajustes SHALL dizer que o Folga não os altera e não ter outro botão além de copiar. Depois de atualizar ou encerrar, o foco SHALL ficar num controle da tela.

#### Scenario: Lista longa
- **WHEN** há mais de seis programas ou servidores
- **THEN** a tela mostra os seis primeiros e um botão que mostra o resto

#### Scenario: Encerrar
- **WHEN** a pessoa escolhe "Encerrar…"
- **THEN** a confirmação abre com o foco em "Cancelar" e diz tipo, porta, pasta e conexões abertas

### Requirement: Tela Inicialização
A tela SHALL mostrar os itens em Ligados e Desligados, agrupados pelo conselho, sem nada marcado e sem ação em lote. Toda mudança SHALL passar por confirmação. O item alterado SHALL ficar no lugar até a pessoa trocar o filtro ou atualizar.

#### Scenario: Cancelar
- **WHEN** a pessoa fecha a confirmação com Esc ou Cancelar
- **THEN** nada muda e o foco volta ao botão

#### Scenario: Lista desatualizada
- **WHEN** o servidor responde 409
- **THEN** a tela avisa e lê a lista de novo, com o mesmo filtro

#### Scenario: Grupo longo
- **WHEN** um grupo tem mais de seis itens
- **THEN** a tela mostra os seis primeiros e um botão que mostra o resto

#### Scenario: Larguras
- **WHEN** a tela é aberta a 1280 ou a 640 px, nos dois temas
- **THEN** não há rolagem horizontal

### Requirement: Tela Saúde
A UI SHALL ter a tela "Saúde", com um gráfico por medida (disco livre com a meta e o nível crítico, disco do Docker com o aviso, memória em uso), o que mais cresceu e o que a rotina liberou. Todo valor do gráfico SHALL estar também numa tabela e ser alcançável pelo teclado. O período SHALL ficar na URL. O que foi simulado SHALL dizer que nada foi apagado. Medida que o PC não tem ou que ainda não foi registrada (Docker, memória) SHALL ficar fora da tela.

#### Scenario: Sem configuração, sem histórico ou com um ponto só
- **WHEN** a rotina está desligada, ainda não rodou ou rodou uma vez
- **THEN** a tela explica em linguagem simples o que falta, sem gráfico vazio

#### Scenario: Larguras e temas
- **WHEN** a tela é aberta a 1280 px e numa janela estreita de 640 px, nos dois temas
- **THEN** não há rolagem horizontal da página

### Requirement: Seleção rápida
No mapa, em "Arquivos grandes" e nas categorias, Shift+clique SHALL marcar o intervalo, Ctrl+A tudo o que está na tela e Delete SHALL abrir a confirmação. O botão direito num arquivo SHALL oferecer abrir no Explorer, copiar o caminho e apagar. A confirmação SHALL ter um destino só para todos os itens e SHALL abrir em "Apagar de vez" quando algum item se refaz sozinho. O que não se refaz e o que é de projeto em uso SHALL ir para a Lixeira com qualquer escolha, com o destino escrito na linha.

#### Scenario: Só com o teclado
- **WHEN** a pessoa está numa linha do mapa e aperta Delete e Enter
- **THEN** o arquivo vai para a Lixeira e ela continua na mesma pasta

