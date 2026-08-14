# Runbook — agendamentos recorrentes que somem ou aparecem "parados"

Registro dos padrões de log encontrados durante a investigação de 2026-07-28/29,
quando várias séries recorrentes pararam de gerar a próxima ocorrência. Cada
sintoma abaixo já apareceu de verdade em produção e já tem fix — isto aqui é
pra reconhecer rápido se algum deles (ou um parecido) voltar a acontecer.

## Onde olhar primeiro

- **Agendamentos → aba Saúde**: lista toda série recorrente com o status calculado
  (`ativa` / `parada` / `cancelada` / `encerrada`). Uma série "parada" é sempre
  algo a investigar — nunca é esperado.
- **Logs do worker**: procure pelas mensagens exatas listadas abaixo.

## Sintomas conhecidos

### "Todas as séries aparecem paradas de uma vez"

Se **todas** (ou quase todas) as séries recorrentes viram "parada" ao mesmo
tempo, é sinal de um bug na própria consulta de saúde, não nas séries em si —
a aba "Ativos" (calendário) continua mostrando as próximas ocorrências
normalmente porque usa uma consulta diferente.

- **Causa já corrigida**: corte de linhas do Postgrest (`getScheduleSeriesHealth`
  buscava o histórico inteiro sem `.limit()` — séries de meses somam facilmente
  milhares de linhas). Fix definitivo: a função hoje agrega via RPC
  (`get_schedule_series_latest`) direto no Postgres, sem trazer o histórico
  pro Node — imune a esse corte independente do volume.
- **Se voltar a acontecer**: confira se a função `get_schedule_series_latest`
  ainda existe no banco (`select * from pg_proc where proname =
  'get_schedule_series_latest'`). Se sumiu ou foi alterada, o código cai num
  fallback client-side com `limit(5000)` — ainda sujeito a corte se o volume
  passar disso.

### "⚠️ rescheduleIfRecurring: limite de N atingido" nos logs do worker

Uma série terminou normalmente mas não gerou a próxima ocorrência, e esse log
aparece toda vez que qualquer série tenta reagendar.

- **Causa já corrigida**: `rescheduleIfRecurring` lia a env var `SCHEDULE_LIMIT`
  — a mesma usada em `api/server.js` pra capar quantos agendamentos um humano
  pode **criar manualmente**. Assim que o total de agendamentos ativos
  (recorrentes + avulsos) cruzava esse teto, todo reagendamento automático
  parava, já que é uma checagem 1-pra-1 que nunca deveria estar sujeita a um
  limite de criação manual.
- **Se voltar a acontecer**: confira se algum código novo reintroduziu uma
  checagem de limite em `rescheduleIfRecurring` ou `rescheduleFromCanceled` em
  `shared/supabase.js` — essas duas funções não devem ter nenhum teto.

### Série grande (base de milhares de leads) para no meio e não reagenda

- **Causa já corrigida**: `recoverZombieCampaigns` (roda no boot do worker e a
  cada 15min, fecha campanhas cuja fila do BullMQ sumiu) finalizava a campanha
  direto, sem passar pelo caminho normal de reagendamento
  (`rescheduleAfterCampaignEnd`). Bases grandes demoram mais, então cruzam mais
  fácil com a janela de checagem de zumbi.
- **Se voltar a acontecer**: procure `"Campanha zumbi detectada no boot"` nos
  logs perto do horário do incidente — se aparecer, confirma esse caminho.
  Confira também se o Redis (separado dos workers/API) ficou fora do ar ou foi
  reiniciado nesse intervalo — os jobs do BullMQ (delayed) vivem lá, e sem eles
  persistidos uma campanha genuinamente ativa pode ser confundida com zumbi.

### Série de base grande aparece "parada" por alguns segundos/minutos assim
### que termina, e depois volta sozinha pra "ativa" sem ninguém mexer

Sintoma: um disparo de base grande (dezenas/centenas de milhares de leads)
termina, a série aparece "parada" na aba Saúde, e algum tempo depois (sem
nenhuma ação manual) já está "ativa" de novo com a próxima ocorrência criada.
Não é um bug de reagendamento de verdade — a série sempre reagendou sozinha,
só demorou.

- **Causa já corrigida (2026-08)**: `finalizeScheduled` (`shared/supabase.js`)
  marca o status da ocorrência como "done" (uma UPDATE rápida) e, na sequência,
  **esperava** `deleteLeadsBatches` apagar os leads consumidos dessa ocorrência
  em `dops_scheduled_leads` antes de retornar. Pra uma base grande, essa
  exclusão sozinha pode levar segundos a minutos. Como `rescheduleAfterCampaignEnd`
  (`worker/worker.js`) só cria a PRÓXIMA ocorrência da série depois que
  `finalizeScheduled` retorna, a série ficava esse tempo todo sem nenhuma
  ocorrência ativa — e a aba Saúde não atualiza sozinha (só busca de novo
  quando alguém entra/reentra na aba), então quem conferisse bem nessa janela
  via um falso "parada".
- **Fix**: `deleteLeadsBatches` deixou de ser `await`ado dentro de
  `finalizeScheduled` — dispara e segue, sem bloquear o retorno. A limpeza
  ainda acontece normalmente, só não atrasa mais a criação da próxima
  ocorrência.
- **Se voltar a acontecer**: confira se algum `await` na frente de
  `deleteLeadsBatches(...)` foi reintroduzido em `finalizeScheduled` (tem dois
  pontos de chamada ali — caminho normal por `campaign_id` e o fallback por
  `bot_id`). Teste de regressão: `tests/schedule-recovery.test.js`, describe
  `"finalizeScheduled — não espera a limpeza de dops_scheduled_leads
  terminar"`.

### "⚠️ finalizeScheduled fallback usado" nos logs, e a série errada foi
### finalizada/reagendada

Sintoma mais sutil: uma série específica fica travada em `running` pra sempre
(aparece como "parada" na Saúde, mesmo sem ter terminado de verdade), enquanto
**outra** série ganha uma recorrência que não devia.

- **Contexto em que aparece**: várias séries de bots diferentes disparando
  quase no mesmo instante (ex.: múltiplos agendamentos configurados pro mesmo
  horário).
- **Causa já corrigida**: `finalizeScheduled` não achava a linha por
  `campaign_id` exato (motivo raiz ainda não confirmado — ver log de
  diagnóstico abaixo) e caía num fallback que pegava "a linha `running`/
  `fetching_leads` mais recentemente atualizada em todo o banco", sem filtrar
  por bot. Hoje o fallback filtra pelo `bot_id` da campanha (via
  `dops_campaigns`) — como só existe uma campanha rodando por bot por vez
  (trava de lock), isso sempre acerta a linha certa.
- **Log de diagnóstico a observar**: se aparecer `"finalizeScheduled:
  agendamento ... tem campaign_id=... mas status inesperado (...)"`, ele mostra
  o status real da linha no momento da falha — é a pista mais direta pra
  finalmente achar por que a busca por `campaign_id` não bateu em primeiro
  lugar (ainda em aberto).

## Ferramentas de recuperação manual

- **Botão "Reagendar agora"** (aba Saúde): religa uma série "parada" criando a
  próxima ocorrência a partir da última linha da família.
- **Botão "Descartar"** / **"Descartar todas as paradas"** (aba Saúde): marca
  a última ocorrência como cancelada, tira a série da lista de alerta sem
  precisar reagendar — útil quando a série não deve mais voltar.

## Testes de regressão

Os cenários acima estão cobertos em `tests/schedule-recovery.test.js` — rodam
junto com `npm test`. Qualquer mudança em `getScheduleSeriesHealth`,
`rescheduleIfRecurring`, `rescheduleFromCanceled` ou `finalizeScheduled` em
`shared/supabase.js` deveria manter esses testes passando.
