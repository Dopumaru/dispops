# Runbook — incidentes de infraestrutura e conhecimento operacional

Registro do que foi investigado/resolvido em incidentes reais de produção
(2026-08) que não deixam rastro nenhum no código — só em quem estava presente
na hora. Objetivo: um dev novo (ou você mesmo, meses depois) reconhecer rápido
o padrão em vez de redescobrir tudo do zero.

## ⚠️ Pendência de segurança em aberto

**Ainda não confirmado se foi aplicado**: revogar os privilégios de `anon` e
`authenticated` em todas as tabelas `dops_*` no Supabase. Hoje (ou até a
confirmação em contrário) essas roles têm CRUD completo — e a chave `anon` é
pública por natureza (vai embutida no frontend). Isso expõe token de bot
(`dops_bots.token`) e dados de contato a qualquer um que inspecione as
requisições do navegador.

**Antes de dar acesso a um novo dev ou publicar qualquer coisa nova**, rodar
no SQL Editor do Supabase e confirmar que só `service_role` tem acesso:

```sql
select grantee, table_name, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and table_name like 'dops_%'
  and grantee in ('anon', 'authenticated');
```

Se retornar linhas, ainda precisa do `REVOKE ALL ... FROM anon, authenticated`
em cada tabela.

## "Dispatch bloqueado — bot já em uso" repetindo sem parar

Sintoma: o mesmo `schedule=...` aparece nos logs da API a cada ~30s (intervalo
do cron), sempre bloqueado pelo mesmo `owner=...` (campanha), e nenhum disparo
real está rodando.

- **Causa**: cada bot tem um lock no Redis (`dispops:bot-lock:<token>`) que só
  é liberado automaticamente quando a campanha dona é confirmada como
  `completed`/`canceled`/`failed` (ver `/internal/schedule-dispatch` em
  `api/server.js`). Se o worker que segurava esse lock morrer/travar no meio
  de um envio (queda de conexão com o banco, crash, restart do container), a
  campanha nunca chega a um desses três status — e o lock fica órfão pra
  sempre, bloqueando qualquer disparo novo desse bot.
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

## Referências rápidas

- **Projeto Supabase**: `ogjfkasgohesgqneoogn` ("HUB TELEGRAM" / DigoChat)
- **Serviços EasyPanel do dispops**: `dispops-api`, `dispops-worker`,
  `dispops-worker-2`, `dispops-worker-3`, `redis-dispops`
- **Runbook de agendamentos "parados"**: ver `docs/runbook-agendamentos.md`
  (problema diferente, não confundir os dois)
