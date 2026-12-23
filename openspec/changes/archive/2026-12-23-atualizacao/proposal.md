# Proposal: atualização automática

Issue: https://github.com/ViniciusVRodrigues/folga/issues/18
Cartão: FOLGA-9

## Por quê
A pessoa pediu que o folga se atualize sozinho. Hoje ele só muda com `git pull` à mão, e a tarefa agendada fica presa na versão antiga.

## O que muda
- Ao abrir (`npm start`) e antes de cada `folga auto`, busca a `main` no GitHub e avança se der.
- Só em pasta clonada, na `main` e sem mudanças; nunca força nem descarta nada.
- Confere se a versão nova abre; se não abrir, volta à anterior e não insiste nela.
- `--sem-atualizar` pula a atualização.

## Decisões
- **Git, e não download próprio:** a origem é o repositório que a pessoa clonou, por HTTPS, sem peça nova.
- **Primeira chamada de rede do app:** exceção única na spec de segurança. Não envia dados do PC.
- **Confiança:** quem publica na `main` passa a rodar código neste PC. Por isso nada além da `main` do `origin` é aceito, e hooks do git e scripts de instalação do npm não rodam.

## Fora do escopo
- Atualizar quem instalou por `npx` (o npm já cuida) e atualizar com a tela aberta.
