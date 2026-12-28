# folga

Dê folga ao seu disco. O **folga** é um app local para Windows que mostra o que pesa no disco e ajuda a liberar espaço com segurança: arquivos temporários, caches de shader da placa de vídeo, caches de navegador e de apps, lixo de desenvolvimento (`node_modules`, `dist`, `target`, caches de npm/pip/NuGet…), jogos parados e arquivos grandes.

- **Roda só no seu PC.** O servidor escuta apenas em `127.0.0.1`, protegido por um token aleatório. Sem telemetria: a única chamada de rede é a que busca atualizações no GitHub.
- **Nada apaga sozinho, salvo o modo automático que você liga.** Na tela, você marca o que quer limpar e confirma. Por padrão, o que se refaz sozinho (caches, `node_modules` sem uso) é apagado de vez, porque a Lixeira é bem mais lenta e só devolve o espaço quando é esvaziada; na confirmação dá para trocar para a Lixeira. Todo o resto, e o que é de projeto em uso, vai sempre para a Lixeira.
- **Apague direto do mapa.** Marque arquivos e pastas em "O que pesa" ou em "Arquivos grandes" (Shift+clique, Ctrl+A, Delete, botão direito). Eles vão para a Lixeira.
- **Leitura rápida opcional.** "Ler em segundos" pede permissão ao Windows para um leitor, que só lê, percorrer a tabela de arquivos do disco.
- **Explica cada item:** o que é, quanto ocupa, o risco e o que acontece depois de limpar.
- **Caches de navegadores e apps, e do Windows.** Chrome, Edge, Brave, Vivaldi, Chromium, Opera e Firefox (só cache, nunca cookies, senhas ou histórico), apps com Chromium embutido (Cursor, GitHub Desktop e outros), cache da Otimização de Entrega e downloads do Windows Update (o app para e religa o Windows Update, como a Microsoft documenta).
- **Pastas do sistema são protegidas.** O app nunca roda como administrador. Itens que exigem administrador passam pelo UAC do Windows com um script fixo que você vê antes.

> Status: MVP em construção (v0.1). Só Windows por enquanto.

## Requisitos
- Windows 10 ou 11
- Node.js 20 ou mais novo

## Como rodar
```bash
npx folga
```
Ou, a partir do código:
```bash
git clone https://github.com/ViniciusVRodrigues/folga.git
cd folga
npm install
npm start
```
O navegador abre sozinho em `http://127.0.0.1:<porta>`. Para escolher a porta: `npm start -- --port 4711`. Para não abrir o navegador: `--no-open`.

**Atualiza sozinho.** Clonado com o git, o folga busca a versão nova da `main` antes de cada limpeza automática e também depois de abrir; neste caso, ela entra na próxima abertura. Se você mudou algo na pasta ou está em outra branch, ele não mexe em nada. Se a versão nova não abrir, volta à anterior. Para pular: `--sem-atualizar`.

**Lê o disco inteiro uma vez.** Depois disso, o folga usa o diário de mudanças do Windows para reler só as pastas que mudaram. O índice fica em `%LOCALAPPDATA%\folga\cache` e não sai do seu PC; pode apagar, ele se refaz.

**Consultar o que saiu.** `folga limpezas` mostra no terminal as limpezas mais recentes (data, item, tamanho, destino e caminhos); `--ultimas N` muda as 20 padrão. Só lê o registro `%LOCALAPPDATA%\folga\limpezas.jsonl` (e o `.anterior`).

## Modo automático (opcional)
`folga auto` roda sem tela, para uma tarefa agendada, e mantém uma meta de espaço livre no disco do sistema.

**Liga de propósito.** Sem o arquivo `%APPDATA%\folga\auto.json`, ele não faz nada. Com o arquivo, só simula até você pôr `"remover": true`.

**O que ele limpa:**
- **Worktrees git**, só quando todas as regras valem:
  - o status está limpo (arquivo versionado que só falta na pasta não conta, porque o git o tem);
  - tudo o que o worktree tem já está na branch principal, inclusive por merge squash;
  - está parado há `diasParado` dias;
  - nenhum programa está com arquivo aberto ou diretório atual dentro dele;
  - nenhum arquivo ignorado é daqueles que não se refazem (`.env`, chaves, gravações);
  - nenhum outro worktree aponta para dentro dele com junção.

  A remoção é `git worktree remove` sem `--force`, e a branch fica. HEAD solto com commit fora de qualquer branch ganha antes a branch `guarda/<pasta>`.
- **Lixo que se refaz sozinho:**
  - itens parados no Temp;
  - caches de ferramentas de teste;
  - `docker image/builder/volume prune`, que por padrão nunca toca em volume nomeado (o `volume prune` só roda no Docker Engine 23 ou mais novo).

  Com `"docker"` na configuração, a limpeza do Docker vai além:
  - `"imagens": "sem-uso"` tira toda imagem sem contêiner, também as que têm nome, e todo o cache de build (o que tem mais de 24 h);
  - `"volumes": [{ "padrao": "teste-*_*", "dias": 7 }]` tira volumes nomeados desse padrão quando foram criados há mais de `dias` dias e nenhum contêiner os usa; contêiner parado há mais de `dias` dias que prende o volume sai junto, inteiro (com os outros volumes dele presos só a ele ficando soltos);
  - `"proteger"` lista nomes de volume e contêiner que nunca saem. Volume de contêiner rodando nunca sai.
- **Instaladores e artefatos de build** (`artefatos`), somando as pastas de cada regra. Arquivo mexido na última hora (build em andamento) fica e não conta. Dos outros, ficam os `manter` mais novos, e os demais com mais de `dias` dias vão para a Lixeira (`"acao": "lixeira"`) ou só entram no aviso (`"avisar"`). A Lixeira só devolve o espaço quando é esvaziada.

  Abaixo da meta, entram também o cache do npm, os caches antigos do Gradle e os dumps de travamento.

**Quando ele avisa.** Só quando a decisão é sua:
- o espaço continua crítico depois da limpeza;
- o disco perdeu mais de 20 GB em 24 h;
- um worktree ficou só por arquivo que não se refaz;
- o disco do Docker está grande;
- há instaladores antigos.

O mesmo aviso não se repete em 24 h.

**Não atrapalha quem está usando o PC.** Roda na prioridade mais baixa e não começa se houve teclado ou mouse nos últimos `"ociosoMin"` minutos (10), se a CPU passa de `"cpuMax"` % (50) ou se há menos de `"ramLivreGB"` GB de RAM livre (4). Abaixo de `"criticoGB"`, a CPU ocupada deixa de adiar. Abaixo de `"emergenciaGB"` (10), nada adia nem interrompe: com o disco quase zerado, os outros programas já estão falhando. Se a pessoa volta no meio, para no próximo passo e deixa o resto para depois. Com `"intervaloHoras"`, espera esse tempo depois de uma rodada completa; abaixo de `"criticoGB"`, no máximo 2 horas. Use `--agora` para rodar assim mesmo.

**Registro.** Fica em `%LOCALAPPDATA%\folga\auto`:
- `acoes.jsonl`, com tudo o que saiu;
- `relatorio.md`, com a última execução;
- `historico.csv`, com o espaço livre, o disco do Docker e a memória por execução;
- `tamanhos.csv`, com o tamanho de cada subpasta das pastas em `"medir"`. O relatório mostra o que mais cresceu desde a execução anterior.

Exemplo de `auto.json`:
```json
{
  "raizes": ["C:\\code"],
  "excluir": [],
  "metaLivreGB": 80,
  "criticoGB": 30,
  "diasParado": 3,
  "intervaloHoras": 12,
  "remover": false,
  "artefatos": [{ "pastas": ["C:\\code\\app\\instaladores"], "extensao": "msi", "manter": 3, "dias": 14, "acao": "avisar" }],
  "medir": ["C:\\code"],
  "docker": { "imagens": "soltas", "volumes": [], "proteger": [] }
}
```

Para simular uma vez, sem apagar nada, mesmo com `remover`:
```bash
node bin/folga.js auto --simular --agora
```

Para agendar, sem administrador, tente de hora em hora, com `"intervaloHoras": 12` na configuração: ele só roda quando o PC está parado. No comando abaixo, troque o caminho do `node` e do folga:
```powershell
$a = New-ScheduledTaskAction -Execute "C:\Program Files\nodejs\node.exe" -Argument '"C:\code\folga\bin\folga.js" auto'
$t = @((New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Hours 1)), (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME))
Register-ScheduledTask -TaskName "folga auto" -Action $a -Trigger $t -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries)
```
Compactar o disco virtual do Docker/WSL pede administrador, e o folga nunca roda elevado: ele só avisa.

## Memória
A tela **Memória** mostra o que segura a memória do PC e o que dá para aliviar:
- **Memória reservada (commit) e RAM**, com o limite e os programas que mais reservam.
- **Servidores de desenvolvimento abertos** (Node, Vite, Java, Python e outros que escutam uma porta), com pasta, porta e há quanto tempo estão abertos. Você encerra um a um, com confirmação. Processos do sistema, do Claude, do Docker e do próprio folga nunca são oferecidos, e um servidor aberto por uma sessão do Claude ainda ativa aparece travado.
- **WSL e Docker e arquivo de paginação:** teto, uso e recomendação, só como orientação. O folga mostra os passos e o texto para copiar, e nunca altera o `.wslconfig` nem a paginação.

## Saúde
A tela **Saúde** lê os registros do modo automático e mostra como o PC vem mudando. Ela não altera nada.
- **Disco livre, disco do Docker e memória ao longo do tempo**, com a meta e o nível crítico da sua configuração.
- **O que mais cresceu** entre duas medições de pastas. Precisa de `"medir"` na configuração.
- **O que a rotina liberou:** o que saiu do disco, o que foi para a Lixeira e o que foi liberado dentro do Docker. O que foi só simulado aparece à parte.

## Inicialização
A tela **Inicialização** mostra o que abre com o Windows e o que fica em segundo plano: programas, pasta Inicializar, aplicativos da Store, tarefas agendadas no logon e serviços que não são da Microsoft. Cada item diz o que é, de quem é, quanta memória usa agora e o que muda ao desligar.

- **Você desliga e religa um item por vez,** sempre com confirmação. É o mesmo interruptor do Gerenciador de Tarefas: nada é apagado, o programa aberto não fecha e a mudança vale a partir da próxima entrada no Windows.
- **Só o que é seu muda pelo app.** Itens de todos os usuários, tarefas e serviços vêm com os passos para fazer no Windows.
- **Antivírus e outras proteções** nunca são sugeridos para desligar.

Abra o folga por um terminal comum. Dentro de um aplicativo empacotado (MSIX), o Windows guarda as mudanças do registro numa cópia só daquele aplicativo, e o item continua como estava.

## Testes
```bash
npm test
```

## Licença
[MIT](LICENSE)
