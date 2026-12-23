# Proposal: telas instantâneas

Issue: https://github.com/ViniciusVRodrigues/folga/issues/19
Cartão: FOLGA-10

## Por quê
A pessoa pediu o folga muito mais rápido em tudo. Hoje cada tela lê o disco ou o Windows do zero, e tudo se perde ao fechar.

## O que muda
- Um ajudante PowerShell fica aberto enquanto o folga roda, com o C# do pacote já carregado.
- Um índice por pasta, gravado em `%LOCALAPPDATA%\folga\cache`, responde o mapa, os arquivos grandes e os tamanhos da limpeza.
- O diário de mudanças do NTFS diz quais pastas mudaram; só elas são relidas.
- A última limpeza medida aparece ao abrir, enquanto a nova é feita.
- `folga auto` põe o índice em dia a cada hora.

## Decisões
- **Diário sem administrador:** `FSCTL_READ_UNPRIVILEGED_USN_JOURNAL` não traz nomes, só o número da pasta, e basta.
- **Diário que não alcança:** o Windows guarda um tamanho fixo do diário, pouco mais de uma hora neste PC em uso pesado. Se ele não cobre o período, a tela mostra a leitura anterior e o disco é relido por trás.
- **Resultado guardado não limpa nada:** limpar exige a medição desta execução, e cada caminho continua revalidado antes de remover.
- **Caminho antigo fica:** sem PowerShell, em outro sistema ou fora do índice, a leitura é a de antes.

## Fora do escopo
- Leitura como administrador, que segue igual.
- Aumentar o diário do Windows, que pede administrador.
