# Proposal: uso prático

Issue: https://github.com/ViniciusVRodrigues/folga/issues/23
Cartão: FOLGA-11

## Por quê
Duas personas (uma leiga, uma dev que joga) usaram o app e travaram nos mesmos pontos: o mapa mostrava o que pesa mas não apagava, as telas ficavam velhas depois de limpar, a confirmação pedia cliques demais e "espaço liberado" contava o que só tinha ido para a Lixeira.

## O que muda
- "Ler em segundos": a unidade inteira é lida pela tabela de arquivos do NTFS, com permissão do Windows, também no meio da leitura comum.
- Arquivos e pastas podem ser marcados e apagados no mapa e em "Arquivos grandes", com mouse ou teclado.
- Um destino só na confirmação, sempre começando pela Lixeira.
- O resultado separa o liberado do que está na Lixeira; um comando que não tirou nada aparece como falha.
- Exclusão em paralelo; ao terminar, o que saiu some das telas sem medir tudo de novo.

## Decisões
- **O servidor segue sem elevação.** Só o leitor sobe, não grava arquivo e devolve o resultado por um canal nomeado de uso único.
- **O cliente continua sem mandar caminhos.** O servidor dá um ID a cada arquivo que mostra; só esses IDs valem.
- **O que a pessoa escolhe no mapa só vai para a Lixeira.** Pastas do Windows, de programas, de outras contas e as que contêm algo protegido não têm checkbox.
- **"Entendo o que vou perder" só quando não há volta:** item que não se refaz e será apagado de vez.

## Fora do escopo
- Apagar arquivos quaisquer como administrador.
