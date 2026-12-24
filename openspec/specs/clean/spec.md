# clean Specification

## Purpose
TBD - created by archiving change mvp-folga. Update Purpose after archive.
## Requirements
### Requirement: Limpeza confirmada, Lixeira para o que não se refaz
A limpeza SHALL acontecer só por `POST /api/clean`, depois da confirmação na UI. O modo padrão da API SHALL ser a Lixeira; a tela SHALL pedir `delete` para o que se refaz sozinho e não é de projeto em uso, salvo se a pessoa escolher a Lixeira. O modo `delete` SHALL ser aceito só para itens `regenerable`. Antes de limpar, o servidor SHALL marcar `permanent: true` nos itens que o Windows apagaria de vez (Lixeira desligada ou item acima da cota).

#### Scenario: Item de teste vai para a Lixeira
- **WHEN** um item de teste é limpo no modo `trash`
- **THEN** ele some do lugar e aparece na Lixeira

#### Scenario: Falha não vira exclusão definitiva
- **WHEN** o envio à Lixeira falha (caminho fundo demais, arquivo em uso)
- **THEN** o item termina `failed` com o motivo, e nada é apagado de vez

#### Scenario: delete em item não regenerável
- **WHEN** o corpo pede `mode: "delete"` para um item de Downloads
- **THEN** a resposta é 400

### Requirement: Resumo final
Ao fim, o job SHALL informar o total liberado, quanto foi para a Lixeira, quanto foi apagado de vez, cada item com falha e o motivo, e o novo espaço livre da unidade. A tela SHALL mostrar o que está na Lixeira separado do que foi liberado. Um comando que não tirou nada SHALL terminar como `failed`.

#### Scenario: Concluído com falha parcial
- **WHEN** um item está em uso e outro é limpo
- **THEN** o resumo lista o primeiro como `failed` (`in-use`) e soma só o segundo em `freed`

### Requirement: Escolher no mapa
Arquivos e pastas mostrados no mapa e em "Arquivos grandes" SHALL poder ser limpos pelo ID que o servidor lhes deu, e só para a Lixeira. Pastas do Windows, de programas, de outras contas, dados do próprio Windows na conta, caminhos de rede (não têm Lixeira) e qualquer pasta que contenha algo protegido SHALL vir com `locked: true`, sem checkbox, e a limpeza delas SHALL ser recusada.

#### Scenario: Apagar pelo mapa
- **WHEN** a pessoa marca uma pasta no mapa e confirma
- **THEN** ela vai para a Lixeira e o mapa aparece sem ela, sem nova varredura

#### Scenario: Apagar de vez
- **WHEN** o corpo pede `mode: "delete"` para um arquivo do mapa
- **THEN** a resposta é 400

#### Scenario: Outro nome para a mesma pasta
- **WHEN** a varredura começa num nome curto (`PROGRA~1`), num atalho, num `subst` ou em `\\localhost\C$` que leva a uma pasta protegida
- **THEN** o que há nela vem com `locked: true` e a limpeza é recusada

#### Scenario: Pasta marcada com algo de dentro
- **WHEN** uma pasta e um arquivo dentro dela estão marcados
- **THEN** o total conta a pasta uma vez e só ela é enviada

### Requirement: Telas em dia depois de limpar
Ao terminar, o servidor SHALL tirar do catálogo e do mapa o que saiu do disco e medir de novo em segundo plano.

#### Scenario: Voltar à lista
- **WHEN** a limpeza termina e a pessoa abre a categoria
- **THEN** os itens limpos não estão mais lá

### Requirement: Projeto em uso não sai sem um sim à parte
O app SHALL tratar como em uso o projeto com sessão do Claude Code aberta, programa rodando com um caminho dele, outra pasta do repositório ligada a ele por link, ou mexido nos últimos 3 dias. Vale para as pastas de projeto da lista e para o que se escolhe no mapa e em "Arquivos grandes". O servidor SHALL conferir de novo na hora de limpar.

#### Scenario: Marcar tudo
- **WHEN** a pessoa usa o botão de limpar do resumo, "Marcar os N itens", Ctrl+A ou Shift+clique
- **THEN** o que está em uso fica de fora, com o selo "Em uso"

#### Scenario: Botão do resumo
- **WHEN** um projeto foi mexido nos últimos 30 dias
- **THEN** as pastas dele não entram no botão de limpar do resumo

#### Scenario: Marcado um a um
- **WHEN** a pessoa marca um item em uso e abre a confirmação
- **THEN** ele aparece separado, com o motivo, e só sai se a pessoa marcar também a caixa dele

#### Scenario: Pedido sem a confirmação
- **WHEN** o pedido de limpeza traz um item em uso sem a confirmação dele
- **THEN** o servidor não o apaga e diz o motivo; os outros itens seguem

### Requirement: O git decide o que é artefato
O nome da pasta (`build`, `dist`, `node_modules`...) SHALL NOT bastar para chamá-la de lixo. O app SHALL perguntar ao git antes de oferecer e de novo antes de apagar, nas telas e no modo automático.

#### Scenario: Pasta versionada
- **WHEN** a pasta tem algum arquivo versionado, ou o git não responde
- **THEN** ela não entra na lista de limpeza, e o servidor não a apaga nem com a confirmação à parte

#### Scenario: Nem versionada nem ignorada
- **WHEN** a pasta tem arquivo que o git não versiona nem ignora, ou se chama `build`, `dist`, `bin`, `obj` ou `target` e está fora de um repositório
- **THEN** ela conta como algo que não se refaz: fica fora de qualquer marcação em lote, só vai para a Lixeira e pede a confirmação à parte

#### Scenario: Escolhida no mapa
- **WHEN** a pessoa marca no mapa ou em "Arquivos grandes" algo que o git versiona ou desconhece
- **THEN** o item aparece com o motivo e só sai, para a Lixeira, com a confirmação à parte

### Requirement: Registro do que saiu
O app SHALL escrever em `%LOCALAPPDATA%\folga\limpezas.jsonl`, antes e depois de cada item limpo pela tela, a hora, os caminhos, o destino e o resultado. O arquivo fica só neste PC.

#### Scenario: Saber o que aconteceu
- **WHEN** uma pasta some depois de uma limpeza
- **THEN** o registro diz a que horas saiu e se foi para a Lixeira ou apagada de vez

### Requirement: Consultar o registro
O comando `folga limpezas` SHALL listar, só lendo `limpezas.jsonl` e `limpezas.jsonl.anterior`, as limpezas mais recentes primeiro (padrão 20; `--ultimas N` com N inteiro >= 1, senão sai com código 1 e mensagem em stderr). Cada limpeza mostra data e hora locais, item, tamanho, destino e caminhos; resultado diferente de `done` aparece como `falhou` com o motivo; `vai apagar` sem `feito` do mesmo item aparece como `interrompida`; linhas inválidas são ignoradas. Sem registro: `nenhuma limpeza registrada`, código 0. Não grava, não abre servidor nem navegador, não atualiza e não usa a rede.

#### Scenario: Ver o que saiu
- **WHEN** a pessoa roda `folga limpezas`
- **THEN** vê cada limpeza uma vez, com `vai apagar` e `feito` unidos
