# Proposal: painel de saúde do PC ao longo do tempo

Issue: https://github.com/ViniciusVRodrigues/folga/issues/9
Cartão: FOLGA-7

## Por quê
O `folga auto` já grava a cada execução o espaço livre, o disco do Docker, o tamanho das pastas e o que saiu. Tudo fica em arquivos que ninguém abre. Falta uma tela que responda: o disco está melhorando ou piorando, quem está enchendo e a rotina está ajudando?

## O que muda
- **Tela "Saúde"**, só de leitura: disco livre, disco do Docker e memória ao longo do tempo, com a meta e o nível crítico da configuração.
- **O que mais cresceu** entre duas medições de pastas (`tamanhos.csv`).
- **O que a rotina liberou** (`acoes.jsonl`), com o que foi removido de verdade separado do que só foi simulado.
- **Memória no histórico:** o `folga auto` passa a gravar a memória livre e a total em cada execução. As linhas antigas, sem essas colunas, continuam valendo.

## Fora do escopo
- O estado da memória agora e os processos (FOLGA-4), e a inicialização (FOLGA-6).
- Rodar a rotina, ligar `remover` ou editar a configuração pela tela.
- Podar o histórico antigo.
