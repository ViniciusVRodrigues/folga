# Design: inicialização

## Fontes
Cada fonte é um script fixo em `src/startup/win/`, lido em paralelo. A que falha entra em `failed` e não derruba as outras.

| Fonte | De onde | Ligado quando | Muda pelo app |
|---|---|---|---|
| `run` | Run do usuário, da máquina e de 32 bits; pastas Inicializar | `StartupApproved\{Run,Run32,StartupFolder}`: bit 0 do primeiro byte é 0, ou o valor não existe | só as do usuário |
| `store` | manifesto de cada pacote com `StartupTask` | `State` em `AppModel\SystemAppData\<família>\<tarefa>`: 2 ou 4 | sim, salvo 3 e 4 (política) |
| `tasks` | Agendador, gatilho de logon ou de partida, fora de `\Microsoft` | tarefa habilitada | não: passos |
| `services` | início automático, editor diferente da Microsoft | sempre | não: passos |

`State` segue o enum público [StartupTaskState](https://learn.microsoft.com/en-us/uwp/api/windows.applicationmodel.startuptaskstate). O formato de `StartupApproved` não tem documentação oficial: 02 e 06 são ligado, como descrito em [Windows Incident Response](https://windowsir.blogspot.com/2022/07/startupapprovedrun-pt-ii.html); o 03 com a data em FILETIME foi conferido contra valores gravados pelo próprio Windows.

## Gravação
- O cliente manda `{ id, enabled }`. O ID é um hash da origem com o comando: se o comando muda, o ID deixa de existir (409).
- O servidor relê a fonte, acha o ID e confere se o item pode mudar. O script de gravação compara de novo comando e estado com o que foi lido, grava e relê.
- Só `StartupApproved` e `State` são gravados; a chave Run e os atalhos nunca. Ao mudar, vira só o bit 0: a variante 06/07 do Windows é preservada.
- Os parâmetros vão ao PowerShell em base64, como dados. O registro é acessado por .NET, porque nomes de valor podem ter barra ou curinga.

## Peso
Memória própria (a mesma coluna do Gerenciador de Tarefas) somada dos processos cujo executável está na pasta do programa. Sem medida para item que só chama um script (`powershell`, `wscript`, `node`): o número seria do hospedeiro. Itens do mesmo programa mostram o mesmo número; por isso a tela não soma nada.

## Conselho
`src/startup/known.js` classifica em `optional`, `yours`, `keep` e `security`. Segurança vence todas: lista de fabricantes, mais o que estiver na pasta de um antivírus registrado na Central de Segurança. Desconhecido é sempre "você decide".

## Limites
- Um programa empacotado (MSIX) grava em HKCU numa cópia privada. Se o folga for aberto de dentro de um deles, o Windows não vê a mudança. Aberto de um terminal comum, vê: conferido com uma chave de teste lida pelo WMI, que roda fora do processo.
- O serviço de um programa pode aparecer sem fabricante quando o arquivo não traz essa informação.

## Tela
Item do menu lateral. Dois filtros na URL (`#/startup` e `#/startup/off`), grupos pelo conselho, seis itens por grupo com "Mostrar mais". Usa o cabeçalho e a lista da tela Memória. O item alterado fica no lugar até trocar o filtro ou atualizar.
