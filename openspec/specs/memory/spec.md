# memory Specification

## Purpose
Mostrar o que segura a memória do PC, encerrar servidores de desenvolvimento esquecidos e orientar os ajustes do WSL, do Docker e da paginação.
## Requirements
### Requirement: Leitura da memória
O app SHALL mostrar, no Windows, a memória física e o commit (usado, limite e pico) e os programas que mais seguram commit, somando os processos do mesmo programa. O que não é de nenhum programa listado SHALL aparecer separado. A leitura SHALL rodar sem elevação e só quando pedida.

#### Scenario: Programas agrupados
- **WHEN** há vários processos do mesmo programa
- **THEN** eles aparecem numa linha só, com a soma e a contagem

#### Scenario: Leitura falha
- **WHEN** a leitura falha depois de uma anterior ter dado certo
- **THEN** a tela mantém os números antigos e diz de que hora são

### Requirement: Servidores de desenvolvimento abertos
O app SHALL listar os runtimes de desenvolvimento que escutam uma porta, com tipo, pasta, portas, hora de início, conexões e memória, e SHALL encerrar um por vez, só com confirmação. A linha de comando e o PID SHALL NOT sair na resposta.

#### Scenario: Servidor esquecido
- **WHEN** a pessoa confirma o encerramento de um servidor
- **THEN** ele e os processos ajudantes dele saem, e um navegador aberto por ele continua

#### Scenario: Aberto por sessão do Claude ativa
- **WHEN** há um processo do Claude vivo entre os pais do servidor
- **THEN** ele aparece sem botão, com o motivo

#### Scenario: Aberto pelo Claude, sem o pai vivo
- **WHEN** o servidor foi aberto por uma sessão do Claude e a cadeia de pais não chega a ela
- **THEN** a lista e a confirmação avisam disso

### Requirement: Teto do WSL e do Docker
O app SHALL mostrar o teto configurado e de onde ele vem, o uso por dentro da máquina virtual e o que ela segura do Windows, com uma recomendação. SHALL NOT ligar, desligar ou alterar o WSL ou o Docker.

#### Scenario: WSL desligado
- **WHEN** a máquina virtual não está rodando
- **THEN** nenhum comando é executado nela e a tela diz que está desligada

#### Scenario: Teto a mudar
- **WHEN** a recomendação muda o teto
- **THEN** a tela traz os passos e o texto do `.wslconfig` para copiar

### Requirement: Arquivo de paginação
O app SHALL mostrar modo, tamanho, uso e pico do arquivo de paginação, com uma recomendação baseada no pico de commit. A mudança SHALL sair só como passos.

#### Scenario: Pico perto do limite
- **WHEN** o tamanho é fixo e o pico de commit passou de 90% do limite
- **THEN** a recomendação é aumentar ou deixar o Windows gerenciar, com um tamanho maior que o atual

