# Runbook — incidentes de infraestrutura e conhecimento operacional

Registro do que foi investigado/resolvido em incidentes reais de produção
(2026-08) que não deixam rastro nenhum no código — só em quem estava presente
na hora. Objetivo: um dev novo (ou você mesmo, meses depois) reconhecer rápido
o padrão em vez de redescobrir tudo do zero.

## "Dispatch bloqueado — bot já em uso" repetindo sem parar

Sintoma: o mesmo `schedule=...` aparece nos logs da API a cada ~30s (intervalo
do cron), sempre bloqueado pelo mesmo `owner=...` (campanha), e nenhum disparo
real está rodando.

- **Causa**: cada bot tem um lock no Redis (`dispops:bot-lock:<token>`) que é
  liberado quando a campanha dona é confirmada como
  `completed`/`canceled`/`failed` (ver `/internal/schedule-dispatch` em
  `api/server.js`). Se o worker que segurava esse lock morrer/travar no meio
  de um envio (queda de conexão com o banco, crash, restart do container), a
  campanha nunca chega a um desses três status e o lock fica órfão.
- **Quanto tempo dura sozinho**: o lock tem TTL de **12 horas**
  (`BOT_LOCK_TTL` em `shared/redis.js`), então ele expira por conta própria.
  Não fica preso para sempre. Mas 12 horas de disparos bloqueados costuma ser
  inaceitável na prática, então normalmente se libera à mão.
- **Como resolver**: painel → **Bots** → bot aparece com "🔒 Lock ativo" →
  botão **"Liberar lock"** (`POST /api/bots/:id/release-lock`). Depois, vale
  conferir a campanha `owner` no Histórico/Disparos — se estiver "em
  andamento" sem atividade real, cancelar pra manter o histórico consistente.
- **Quando desconfiar disso**: geralmente aparece logo depois de um incidente
  de banco/rede (ver seção abaixo) — o worker perdeu a conexão no pior
  momento possível.

## "JWT issued at future" em massa, em mais de um sistema ao mesmo tempo

Sintoma: erros de autenticação (`{"ok": false, "error": "JWT issued at
future"}`) em várias rotas diferentes, de repente, sem nenhum deploy recente.

- **Não é clock skew do seu servidor** — pelo menos não assuma isso de cara.
  Em agosto/2026 isso foi causado por um bug real do próprio Supabase
  (PostgREST 14.17), reconhecido publicamente e corrigido via rollout
  regional. Se **mais de um sistema/projeto** apresentar o mesmo erro ao
  mesmo tempo, é o sinal mais forte de que é algo do lado da plataforma, não
  do seu código.
- **Primeiro passo, sempre**: checar https://status.supabase.com antes de
  sair debugando localmente — economiza horas.
- **Fix quando confirmado como incidente de plataforma**: Supabase Dashboard
  → **Settings → General → "Restart project"** no projeto afetado. Se
  persistir depois do restart, abrir chamado com o suporte do Supabase — não
  tem workaround de código, a rejeição acontece antes da requisição chegar na
  aplicação.
- **Depois de um restart do projeto**, é normal ver por alguns minutos:
  `Could not query the database for the schema cache. Retrying` (PostgREST
  reconstruindo cache) e picos de `upstream request timeout` / `statement
  timeout` (Postgres ainda estabilizando conexões). Some sozinho — se não
  sumir em poucos minutos, reinicie também os serviços do dispops no
  EasyPanel (`dispops-api`, `dispops-worker*`), que podem estar segurando
  conexões antigas do pooler de antes do restart.

## O banco é compartilhado com outro sistema (não é só do dispops)

O projeto Supabase (`HUB TELEGRAM`, ref `ogjfkasgohesgqneoogn`) hospeda tanto
o dispops quanto o outro sistema de disparo do usuário (`fila-disparos` /
`api-disparos`, rodando num servidor EasyPanel separado). A tabela
`ht_contacts` (e suas variantes de query) **não pertence ao dispops** — não
existe nenhuma referência a ela em `shared/supabase.js` nem em `api/server.js`.

- **Por que isso importa**: ao investigar performance/CPU/disk do banco, uma
  fatia real da carga (girando em torno de ¼ a ⅓ do tempo de query, medido em
  agosto/2026) vem do outro sistema, não do dispops. Não assuma que 100% de
  um pico é "culpa" do código daqui.
- **Nunca alterar schema/índices de tabelas que não começam com `dops_`**
  sem consultar quem mantém o outro sistema — mudanças ali não têm como ser
  validadas a partir deste repositório.

## Onde olhar performance de banco no Supabase

Não fica dentro do menu "Database" do dashboard — são ícones separados na
barra lateral fina:

- **Observability → Database**: CPU, memória, IOPS, conexões ativas, em
  tempo real — primeiro lugar pra confirmar se um upgrade de tier realmente
  ajudou (compare o gráfico antes/depois).
- **Advisors → Query Performance**: lista as queries mais lentas/mais
  chamadas com tempo médio — é aqui que se acha o gargalo de verdade, não
  adivinhando.
- **Advisors → Performance**: sugestões automáticas de índice faltando.
- **Observability → Database → Disk Usage → Large Objects**: quais tabelas
  pesam mais em disco.

**Lição aprendida (agosto/2026)**: nem toda query lenta se resolve com
índice. Investigamos `list_contact_statuses` (média de 1,5s, pico de 43s) —
já existia índice em `workspace_id`, mesmo assim o Postgres escolhia
`Seq Scan`. Motivo: o workspace testado tinha ~metade das linhas da tabela
inteira — quando a consulta precisa ler uma fração grande da tabela, seq scan
paralelo é genuinamente mais rápido que ir linha por linha via índice. Sempre
confirmar com `EXPLAIN ANALYZE` antes de assumir "falta índice".

## Build quebra com "undefined variable 'npm-9_x'" (Nixpacks)

Sintoma: o deploy no EasyPanel falha na etapa `nix-env` com
`error: undefined variable 'npm-9_x'`, antes de qualquer código rodar. Pode
atingir só um serviço e não outro no mesmo commit.

- **Causa**: até 09/2026 o build era feito pelo **Nixpacks**, que gera sozinho
  a lista de pacotes de sistema a partir do `engines.node` do `package.json`.
  Ele passou a incluir um pacote `npm-9_x` que não existe no snapshot de
  nixpkgs usado. É bug da ferramenta de build, não do nosso código — a falha
  acontece na instalação de pacotes, antes do JS.
- **Por que atingia um serviço e não outro**: quem tinha a camada Docker do
  `nix-env` **em cache** de um build anterior não re-executava o passo e subia;
  quem reconstruía do zero falhava. Ou seja, era latente nos dois — só não
  aparecia enquanto o cache durava.
- **O que NÃO resolve**: mexer no `nixpacks.toml`. O provider de Node do
  Nixpacks sempre injeta o pacote de npm, e a lista do `nixpacks.toml` é
  **somada** à gerada, não substitui — o `npm-9_x` continua lá (chegamos a ver
  a lista duplicada: `nodejs_20, npm-9_x, nodejs_20, ffmpeg, ffmpeg`).
- **Correção (18/09/2026)**: a raiz do repositório **já tinha um `Dockerfile`**
  pronto pra esse problema (imagem oficial `node:20-slim`, que traz npm
  embutido — o `npm-9_x` simplesmente não existe nesse caminho). O que faltava
  não era código, era **mudar o método de build no EasyPanel**: em cada serviço
  (`dispops-api`, `dispops-worker`, `dispops-worker-2`, `dispops-worker-3`),
  **Fonte / Build → método de build = Dockerfile** (em vez de Nixpacks).
  Enquanto o método ficar em Nixpacks, o Dockerfile é ignorado e o build
  continua quebrando.
- **Qual processo cada serviço roda** (detalhe crítico): no modo Dockerfile o
  EasyPanel **não tem campo de "comando de início"** — ele só aparece no
  Nixpacks. E o Docker **ignora o Procfile**. Então a seleção do processo é
  feita por variável de ambiente: o `CMD` do Dockerfile é
  `sh -c 'exec node ${APP_ENTRY:-api/server.js}'`. A API não seta nada (default
  = `api/server.js`); cada worker define **`APP_ENTRY=worker/worker.js`** na
  aba **Ambiente**. Se um worker subir sem essa env, ele roda a API caladamente
  (build passa, container sobe, mas não processa a fila) — sinal disso no log:
  aparece a API escutando em porta em vez dos ticks de `CRON`/conexão Redis.
- **Detalhes do Dockerfile** (para não regredir ao editá-lo):
  - Instala **`tesseract-ocr` + `tesseract-ocr-por`** — a moderação de grupos
    lê texto dentro de imagens via OCR chamando o binário `tesseract`
    (`shared/moderation.js`). Não usa `ffmpeg` (o Nixpacks instalava por
    padrão, mas nenhuma linha do código chama ffmpeg).
  - Recebe o build-arg **`GIT_SHA`** e o repassa ao build do frontend, que
    embute o commit no rodapé da sidebar. Sem isso, o rodapé cai no fallback
    `dev`.
  - Roda **`npm run build` dentro de `frontend/`**, porque a API serve
    `frontend/dist` como estático e esse diretório não é versionado no git.

## Configuração do Redis se perde depois de um restart

Sintoma: alguém ajusta o Redis com `redis-cli config set ...`, confirma que
funcionou, e semanas depois a configuração está no valor antigo de novo.

- **Causa**: o container do `redis-dispops` sobe a partir da imagem `redis:7`
  sem nenhum `redis.conf`. O `config set` altera só a memória do processo, e
  `config rewrite` (que gravaria em disco) falha com `ERR The server is
  running without a config file`. Qualquer restart volta ao padrão.
- **Onde configurar de verdade**: EasyPanel → serviço `redis-dispops` →
  **Avançado** → campo **Comando**. A imagem oficial prefixa `redis-server`
  sozinha quando o primeiro argumento começa com `-`, então basta a lista de
  flags.
- **Cuidado ao editar esse campo**: ele substitui o comando inteiro. Se a
  senha estiver ali via `--requirepass`, apagá-la sobe o Redis **sem
  autenticação**. Sempre reescreva o comando completo, com a senha, e depois
  confirme que `redis-cli` sem `-a` é recusado.
- **Salvar reinicia o container**, então faça fora de janela de disparo.
- **Não confundir com "Recursos"**: aquela aba define limite de cgroup do
  Docker — ao estourar, o container é morto pelo OOM killer. O `maxmemory` do
  Redis é mais suave: ele recusa escrita e o erro aparece na aplicação. Os
  dois coexistem, com o limite do Docker acima do `maxmemory`.
- **Valores atuais e o raciocínio por trás**: `docs/capacidade.md`.

## Referências rápidas

- **Projeto Supabase**: `ogjfkasgohesgqneoogn` ("HUB TELEGRAM" / DigoChat)
- **Serviços EasyPanel do dispops**: `dispops-api`, `dispops-worker`,
  `dispops-worker-2`, `dispops-worker-3`, `redis-dispops`
- **Runbook de agendamentos "parados"**: ver `docs/runbook-agendamentos.md`
  (problema diferente, não confundir os dois)
