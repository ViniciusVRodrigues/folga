# Delta: ui

## ADDED Requirements

### Requirement: Seleção rápida
No mapa, em "Arquivos grandes" e nas categorias, Shift+clique SHALL marcar o intervalo, Ctrl+A tudo o que está na tela e Delete SHALL abrir a confirmação. O botão direito num arquivo SHALL oferecer abrir no Explorer, copiar o caminho e apagar. A confirmação SHALL ter um destino só para todos os itens e SHALL abrir sempre em "Lixeira".

#### Scenario: Só com o teclado
- **WHEN** a pessoa está numa linha do mapa e aperta Delete e Enter
- **THEN** o arquivo vai para a Lixeira e ela continua na mesma pasta

## MODIFIED Requirements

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
