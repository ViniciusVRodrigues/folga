# Design: painel-saude

## Contrato
`GET /api/health?days=7|30|0&from=<data>&to=<data>` (`days` padrão 30; 0 = tudo). O cliente nunca manda caminho: os locais vêm de `loadConfig()` (`dados` e `historico`). `from` e `to` têm de ser datas de medições que existem no período; senão, 400 `BAD_REQUEST`.

```js
{
  state: 'off' | 'invalid' | 'empty' | 'ok',
  message,                       // só em 'invalid'
  config: { metaLivreGB, criticoGB, dockerAvisoGB, unidade, remover, measures },   // em 'empty' e 'ok'
  points: [{ at: '2026-12-01 08:00', freeGB, dockerGB, memFreeGB, memTotalGB, mode }],  // null = não registrado
  total,                         // pontos no histórico inteiro, fora do filtro
  growth: { dates: [], from, to, items: [{ path, before, after, delta }] },  // before null = pasta nova; máx. 6
  actions: {
    removed: { bytes, count }, trash: { bytes, count }, docker: { bytes, count },
    unsized,                     // ações feitas sem tamanho registrado
    byType: [{ type, bytes, count }],
    simulated: null | { at, bytes, count, unsized, byType },
  },
  skipped,                       // linhas ruins puladas
}
```
`off`, `invalid` e `empty` são respostas 200: são estados da tela, não erros.

## Decisões
- **Colunas por posição.** `historico.csv` ganha `mem_livre_gb,mem_total_gb` no fim. O cabeçalho de um arquivo antigo não é reescrito, e a leitura vai pela posição: linha com 5 campos é antiga e fica com a memória nula. Quem já lê o arquivo pelas 5 primeiras colunas não muda.
- **Linha ruim é pulada e contada**, uma a uma. Arquivo que não abre vale como vazio.
- **Simulação só da última execução simulada.** Cada simulação repete os mesmos itens, porque nada saiu. Somar as execuções contaria o mesmo lixo várias vezes.
- **O que "liberou" se divide em três.** Removido do disco; mandado para a Lixeira (só devolve ao esvaziar); e liberado dentro do Docker (o disco virtual não encolhe até compactar). Somar os três prometeria espaço que o Windows não vê. O tamanho do Docker sai do texto `Total reclaimed space` ou `Total:` que a própria rotina registra.
- **Remoção parcial** entra na contagem sem tamanho: o registro guarda o tamanho de antes, não o que saiu.
- **Pasta nova** só conta como crescimento se a pasta de cima já era medida na primeira data. Senão, incluir uma pasta em `medir` faria tudo o que há nela parecer crescimento.
- **Leitura em fluxo** do `tamanhos.csv`, que é o arquivo que mais cresce (uma linha por pasta por execução): só as datas e as linhas das duas medições ficam na memória.

## Riscos
- Privacidade: os caminhos aparecem só na tela local, atrás do token. Nada sai do PC.
- Segurança: a rota só lê e não aceita caminho.
