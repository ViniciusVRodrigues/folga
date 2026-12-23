# clean Specification

## Purpose
TBD - created by archiving change mvp-folga. Update Purpose after archive.
## Requirements
### Requirement: Limpeza confirmada, Lixeira por padrão
A limpeza SHALL acontecer só por `POST /api/clean`, depois da confirmação na UI. O modo padrão SHALL ser a Lixeira. O modo `delete` SHALL ser aceito só para itens `regenerable`. Antes de limpar, o servidor SHALL marcar `permanent: true` nos itens que o Windows apagaria de vez (Lixeira desligada ou item acima da cota).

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

