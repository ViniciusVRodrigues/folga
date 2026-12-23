# UX: tela Saúde

Pergunta que a tela responde: o disco está melhorando ou piorando, quem está enchendo e a rotina está ajudando? Segue a skill `tela-enxuta` e o `design-visual.md`.

## Ordem
1. Título e período (7 dias, 30 dias, tudo), que fica na URL (`#/health/7`).
2. A frase-resposta, com a data real do primeiro registro. Só vira aviso com ícone abaixo do nível crítico.
3. Disco livre: o gráfico dominante, com meta e crítico.
4. O que mais cresceu: duas datas e até 6 pastas, com a diferença em destaque e o tamanho de agora.
5. O que a rotina liberou: uma lista com o que saiu do disco, foi para a Lixeira e foi liberado dentro do Docker, sem somar os três. A simulação vem em outra frase, com "nada foi apagado".
6. Docker e memória em uso, lado a lado quando cabem. O que o PC não tem ou ainda não registrou não aparece.

## Gráfico (uma função para os três)
- Um eixo Y por gráfico, a partir de 0; eixo X proporcional ao tempo.
- Linha de 2 px; ponto só no valor lido e em ponto isolado.
- Buraco de mais de 36 h que ocupe mais de 8 px vira um traço claro, para a tendência continuar legível.
- Referências com rótulo e número, por traço e não só por cor.
- A leitura fica numa linha fixa no topo do cartão, sem balão: mouse e teclado (setas, PageUp/PageDown, Home/End, Esc) levam ao mesmo valor.
- `role="slider"` com `aria-valuetext`; tabela equivalente em `<details>`, montada ao abrir.

## Estados
Desligada, configuração com erro e sem histórico trocam a tela toda e escondem o período. Um ponto só, período vazio, sem medição de pastas e sem ações afetam só a própria seção.
