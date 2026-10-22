# Tarefa: implementar "Apagar mensagens de um disparo" no Disparos Experts

Você vai trabalhar numa versão **anterior** do Disparos Experts, que ainda não tem esse
recurso. O Disparos Experts é um sistema de disparo em massa pelo Telegram, com estas partes:

- **API**: Express, em `api/server.js`
- **Worker**: BullMQ + node-telegram-bot-api, em `worker/worker.js`
- **Banco**: Supabase/Postgres, com as funções em `shared/supabase.js` e as tabelas `dex_*`
- **Fila e contadores**: Redis
- **Frontend**: React/Vite, em `frontend/src`

## Objetivo

No histórico de **Disparos** e de **Agendamentos**, cada campanha finalizada
com menos de 47h ganha um botão de lixeira. Ele apaga do Telegram **todas as
mensagens que aquela campanha entregou**. Enquanto apaga, a tela mostra o
progresso ("Apagando... 42%"). Quando termina, fica um registro permanente na
linha ("Apagadas 22/10/2026", e no tooltip: quantas, falhas e quem apagou).

## Antes de escrever código

1. Leia `api/server.js`, `worker/worker.js`, `shared/supabase.js`,
   `frontend/src/lib/api.js`, `frontend/src/pages/Campaigns.jsx`,
   `frontend/src/pages/Scheduled.jsx` e `db/schema.sql`.
2. Os nomes abaixo são os da versão nova. Na sua versão, ache os
   equivalentes e **adapte**, sem duplicar nada:
   - `sendTelegram`: função que chama `bot.sendMessage`, `bot.sendPhoto` etc.
   - o handler do `new Worker('dispops', ...)`
   - `incCampaign`: incrementa os contadores de enviados e falhas
   - `logCampaignEndIfDone`: roda uma vez quando a campanha termina
   - rate-limit por token: `isThrottled`, `waitForSlot`, `onSuccess`, `on429`, `rlKey`
   - `getBot(token)`, `DEFAULT_TOKEN`, `WORKER_NAME`, `log`
   - na API: `queue`, `redis`, `requireAuth`, `campaignLimiter`,
     `requestTimeout`, `TIMEOUT_ACTION_MS`, `getOperator`, `db.getCampaign`
   - o cron diário de purge, que só roda com `CRON_ENABLED=true`
3. **Prefixos:** todas as tabelas deste sistema usam o prefixo `dex_`
   (`dex_campaigns`, `dex_scheduled` etc.), e o código abaixo já usa esse
   prefixo. Confira os nomes reais no `db/schema.sql` antes de criar a
   migration. Já a fila BullMQ (`'dispops'`) e as chaves do Redis
   (`dispops:campaign:...`, `dispops:delete:...`) aparecem com o nome da
   versão nova: troque `dispops` pelo nome da fila e pelo prefixo de chave
   que a sua versão já usa (veja como estão as chaves de
   `:counters`/`:blocked_users` da campanha). Use o mesmo prefixo em
   todos os lugares, no worker e na API.
4. Se algum desses não existir, crie o mínimo necessário ou simplifique
   (por exemplo, sem rate-limiter compartilhado, use um atraso fixo entre
   chamadas). Diga isso no resumo final.
5. **Não altere o comportamento do envio.** O registro do `message_id` é
   best-effort: um erro nele nunca pode virar falha de envio.

## Regras do Telegram que definem o desenho

- `deleteMessage(chat_id, message_id)` exige o `message_id` exato.
  Hoje esse valor é descartado no envio, então é preciso passar a guardá-lo.
- Só o **mesmo bot** que enviou pode apagar.
- O prazo é de até **48h** depois do envio. Usamos **47h** de margem.
- Erro 429 (too many requests) traz `retry_after` e deve reagendar o job,
  não contar como falha.

---

## Passo 1: Banco (migration)

Crie `db/migrations/XXXX_sent_messages.sql` (use o próximo número livre),
aplique as mesmas mudanças em `db/schema.sql` e rode no Supabase:

```sql
alter table public.dex_campaigns add column if not exists messages_deleted_at          timestamptz;
alter table public.dex_campaigns add column if not exists messages_deleted_count       integer;
alter table public.dex_campaigns add column if not exists messages_delete_failed_count integer;
alter table public.dex_campaigns add column if not exists messages_deleted_by          text;

create table if not exists public.dex_sent_messages (
  id          uuid default gen_random_uuid() primary key,
  campaign_id text not null references dex_campaigns(id) on delete cascade,
  chat_id     text not null,
  message_id  bigint not null,
  created_at  timestamptz default now() not null
);
create index if not exists idx_dex_sent_messages_campaign_id on public.dex_sent_messages (campaign_id);
create index if not exists idx_dex_sent_messages_created_at  on public.dex_sent_messages (created_at);
```

> Confira o tipo de `dex_campaigns.id` na sua versão. A FK precisa do mesmo
> tipo. Se `id` for `uuid`, troque `campaign_id text` por `campaign_id uuid`.

## Passo 2: `shared/supabase.js`

Adicione as funções abaixo e exporte todas. Se a tabela ou as colunas ainda não
existirem (erro `42P01` ou `42703`), elas devem degradar em silêncio.

```js
function isMissingSchemaError(error) {
  return error && (error.code === "42P01" || error.code === "42703");
}

// Guarda (chatId, message_id) de cada mensagem entregue — só isso permite apagar depois.
async function insertSentMessages(campaignId, entries) {
  if (!enabled() || !entries?.length) return 0;
  const rows = entries.map(e => ({ campaign_id: campaignId, chat_id: String(e.chatId), message_id: e.messageId }));
  const { data, error } = await db().from("dex_sent_messages").insert(rows).select("id");
  if (error) { if (!isMissingSchemaError(error)) console.error("❌ insertSentMessages:", error.message); return 0; }
  return (data || []).length;
}

async function getSentMessages(campaignId) {
  if (!enabled()) return [];
  const { data, error } = await db().from("dex_sent_messages")
    .select("id, chat_id, message_id").eq("campaign_id", campaignId)
    .limit(200000); // evita o corte padrão de 1000 linhas do PostgREST
  if (error) { if (!isMissingSchemaError(error)) console.error("❌ getSentMessages:", error.message); return []; }
  return data || [];
}

async function deleteSentMessagesForCampaign(campaignId) {
  if (!enabled()) return 0;
  const { data, error } = await db().from("dex_sent_messages").delete().eq("campaign_id", campaignId).select("id");
  if (error) { if (!isMissingSchemaError(error)) console.error("❌ deleteSentMessagesForCampaign:", error.message); return 0; }
  return (data || []).length;
}

// Resumo permanente no histórico (sobrevive a reload, aparece pra todo mundo).
async function markMessagesDeleted(campaignId, { deletedCount, failedCount, deletedBy } = {}) {
  if (!enabled()) return;
  const { error } = await db().from("dex_campaigns").update({
    messages_deleted_at:          new Date().toISOString(),
    messages_deleted_count:       deletedCount ?? 0,
    messages_delete_failed_count: failedCount ?? 0,
    messages_deleted_by:          deletedBy || null,
  }).eq("id", campaignId);
  if (error && !isMissingSchemaError(error)) console.error("❌ markMessagesDeleted:", error.message);
}

async function purgeOldSentMessages(retentionDays = 3) {
  if (!enabled()) return 0;
  const cutoff = new Date(Date.now() - retentionDays * 86400000).toISOString();
  const { data, error } = await db().from("dex_sent_messages").delete().lt("created_at", cutoff).select("id");
  if (error) { if (!isMissingSchemaError(error)) console.error("❌ purgeOldSentMessages:", error.message); return 0; }
  return (data || []).length;
}

// Pra tela de Agendamentos: status/created_at reais e o resumo vivem em dex_campaigns.
async function getCampaignsSummaryByIds(ids) {
  if (!enabled() || !ids?.length) return {};
  const query = (cols) => db().from("dex_campaigns").select(cols).in("id", ids);
  let { data, error } = await query("id, status, created_at, messages_deleted_at, messages_deleted_count, messages_delete_failed_count, messages_deleted_by");
  if (error?.code === "42703") ({ data, error } = await query("id, status, created_at"));
  if (error) { console.error("❌ getCampaignsSummaryByIds:", error.message); return {}; }
  const result = {};
  for (const row of data || []) result[row.id] = row;
  return result;
}
```

Se `isMissingSchemaError` já existir, reaproveite a que existe.

## Passo 3: Worker, capturar o `message_id`

Na função que envia (`sendTelegram`), **guarde o retorno** de cada `bot.send*`
(hoje ele é descartado) e devolva o `message_id`:

```js
let sentMsg
switch (fileType) {
  case 'text':       sentMsg = await bot.sendMessage(chatId, textToSend, baseOpts); break
  case 'photo':      sentMsg = await bot.sendPhoto(chatId, fileUrl, mediaOpts); break
  case 'video':      sentMsg = await bot.sendVideo(chatId, fileUrl, mediaOpts); break
  case 'audio':      sentMsg = await bot.sendAudio(chatId, fileUrl, mediaOpts); break
  case 'voice':      sentMsg = await bot.sendVoice(chatId, fileUrl, mediaOpts); break
  case 'document':   sentMsg = await bot.sendDocument(chatId, fileUrl, mediaOpts); break
  case 'animation':  sentMsg = await bot.sendAnimation(chatId, fileUrl, mediaOpts); break
  case 'video_note': sentMsg = await bot.sendVideoNote(chatId, fileUrl, /* opts existentes */); break
  default:           sentMsg = await bot.sendMessage(chatId, textToSend, baseOpts)
}
return { ok: true, messageId: sentMsg?.message_id ?? null }
```

Mantenha os argumentos e opções que já existem. Só acrescente a captura.
Retornos antecipados (por exemplo, um modo que só verifica bloqueio sem
enviar mensagem) devem devolver `messageId: null`.

## Passo 4: Worker, acumular no Redis durante o disparo

No handler do job, logo depois de um envio com sucesso e **ANTES de
`incCampaign(campaignId, 'sent')`**:

```js
// Precisa vir ANTES do incCampaign: com concurrency > 1, o incCampaign de um
// job pode fechar a campanha e outro job ler/limpar esta lista antes do rpush.
if (r?.messageId) {
  try {
    await redis.rpush(
      `dispops:campaign:${campaignId}:sent_messages`,
      JSON.stringify({ chatId: data.chatId, messageId: r.messageId })
    )
  } catch (e) {
    log.error('WORKER', 'Erro ao guardar message_id (não afeta o envio, já entregue)', { erro: e.message })
  }
}
await incCampaign(campaignId, 'sent')
```

## Passo 5: Worker, gravar no Supabase quando a campanha termina

Dentro de `logCampaignEndIfDone` (ou equivalente), depois que status e duração
já foram calculados, em `try/catch` próprio:

```js
try {
  const sentMsgKey = `dispops:campaign:${campaignId}:sent_messages`
  const rawEntries = await redis.lrange(sentMsgKey, 0, -1)
  if (rawEntries.length > 0) {
    const entries = rawEntries.map(s => { try { return JSON.parse(s) } catch { return null } }).filter(Boolean)
    for (let i = 0; i < entries.length; i += 500) {
      await db.insertSentMessages(campaignId, entries.slice(i, i + 500)).catch(() => 0)
    }
  }
  await redis.del(sentMsgKey)
} catch (e) {
  log.error('WORKER', 'Erro ao processar sent_messages', { erro: e.message })
}
```

## Passo 6: Worker, job `delete_message`

Ele usa a **mesma fila** `dispops`. No começo do handler do Worker:

```js
if (job.name === 'delete_message') return await handleDeleteMessageJob(job)
```

E adicione estas duas funções. Elas usam o **mesmo rate-limit por token** do
envio, porque o limite do Telegram vale por bot, e apagar e enviar pelo mesmo
bot disputam o mesmo orçamento:

```js
async function finalizeDeleteRunIfDone(requestId) {
  try {
    const total = await redis.get(`dispops:delete:${requestId}:total`)
    if (!total) return
    const counters = await redis.hgetall(`dispops:delete:${requestId}:counters`)
    const deleted  = parseInt(counters?.deleted || 0)
    const failed   = parseInt(counters?.failed  || 0)
    if (deleted + failed < parseInt(total)) return

    // Lock: só um worker grava o resumo
    const acquired = await redis.set(`dispops:delete:${requestId}:persisted`, WORKER_NAME, 'NX', 'EX', 3600)
    if (acquired !== 'OK') return

    const deletedBy = await redis.get(`dispops:delete:${requestId}:by`).catch(() => null)
    await db.markMessagesDeleted(requestId, { deletedCount: deleted, failedCount: failed, deletedBy })
    await db.deleteSentMessagesForCampaign(requestId).catch(() => {})
    log.info('WORKER', 'Apagamento de mensagens concluído', { id: requestId.slice(0, 8) + '…', apagadas: deleted, falhas: failed })
  } catch (e) {
    log.error('WORKER', 'Erro ao finalizar apagamento de mensagens', { erro: e.message })
  }
}

async function handleDeleteMessageJob(job) {
  const { requestId, chatId, messageId, botToken } = job.data
  const tokenKey = botToken || DEFAULT_TOKEN || ''

  if (await isThrottled(tokenKey)) {
    const ttl = await redis.pttl(rlKey(tokenKey, 'throttle'))
    await job.moveToDelayed(Date.now() + (ttl > 0 ? ttl + 500 : 30_000) + Math.floor(Math.random() * 5000), job.token)
    return { ok: false, throttled: true }
  }
  const slot = await waitForSlot(tokenKey, null)
  if (slot?.delayed) {
    await job.moveToDelayed(Date.now() + (1000 - (Date.now() % 1000)) + Math.floor(Math.random() * 500), job.token)
    return { ok: false, rateDelayed: true }
  }

  const bot = getBot(botToken)
  try {
    await bot.deleteMessage(chatId, messageId)
    await onSuccess(tokenKey)
    await redis.hincrby(`dispops:delete:${requestId}:counters`, 'deleted', 1)
    await finalizeDeleteRunIfDone(requestId)
    return { ok: true }
  } catch (err) {
    const msg = err?.message || String(err)
    if (err?.response?.statusCode === 429 || /too many requests/i.test(msg)) {
      const retryAfterSec = err?.response?.body?.parameters?.retry_after ?? err?.response?.parameters?.retry_after ?? 30
      await on429(tokenKey, retryAfterSec)
      await job.moveToDelayed(Date.now() + (retryAfterSec + 3) * 1000 + Math.floor(Math.random() * 10000), job.token)
      return { ok: false, throttled: true }
    }
    // Falha permanente só desta mensagem (já apagada, >48h, chat sumiu) — não trava as outras
    await redis.hincrby(`dispops:delete:${requestId}:counters`, 'failed', 1)
    await finalizeDeleteRunIfDone(requestId)
    return { ok: false, error: msg }
  }
}
```

> Importante: `job.moveToDelayed(..., job.token)` só funciona se o handler
> retornar logo depois, como acima. Confira se o padrão bate com o que o
> handler de envio já faz na sua versão do BullMQ.

## Passo 7: Worker, purge no cron diário

Junto dos outros purges:

```js
const SENT_MESSAGES_RETENTION_DAYS = parseInt(process.env.SENT_MESSAGES_RETENTION_DAYS || '3')
// ...
const n = await db.purgeOldSentMessages(SENT_MESSAGES_RETENTION_DAYS)
if (n > 0) log.info('CRON', `🧹 Purge: ${n} registro(s) de mensagem enviada removido(s)`)
```

Adicione `SENT_MESSAGES_RETENTION_DAYS=3` ao `env.example`.

## Passo 8: API (`api/server.js`)

```js
const DELETE_MESSAGES_WINDOW_MS = 47 * 60 * 60 * 1000 // 48h do Telegram com 1h de margem

async function enqueueDeleteMessages({ requestId, botToken, entries, deletedBy }) {
  let queued = 0
  for (let offset = 0; offset < entries.length; offset += ENQUEUE_CHUNK) { // use o ENQUEUE_CHUNK existente, ou 10000
    const chunk = entries.slice(offset, offset + ENQUEUE_CHUNK)
    const jobs = chunk.map((e, j) => ({
      name: 'delete_message',
      data: { requestId, botToken, chatId: e.chat_id, messageId: e.message_id },
      opts: { jobId: `del_${requestId}_${offset + j}` }, // determinístico → idempotente
    }))
    await queue.addBulk(jobs)
    queued += jobs.length
    await new Promise(resolve => setImmediate(resolve))
  }
  await redis.set(`dispops:delete:${requestId}:total`, String(queued), 'EX', 7 * 86400)
  if (deletedBy) await redis.set(`dispops:delete:${requestId}:by`, deletedBy, 'EX', 7 * 86400)
  return queued
}

app.post('/api/campaigns/:id/delete-messages', requireAuth, campaignLimiter, requestTimeout(TIMEOUT_ACTION_MS), async (req, res) => {
  try {
    const id = req.params.id
    const c = await db.getCampaign(id)
    if (!c) return res.status(404).json({ ok: false, error: 'Campanha não encontrada' })
    if (Date.now() - new Date(c.created_at).getTime() > DELETE_MESSAGES_WINDOW_MS)
      return res.status(400).json({ ok: false, error: 'O Telegram só permite apagar mensagens enviadas há menos de 48h — essa campanha já passou desse prazo.' })
    if (!['completed', 'canceled', 'failed'].includes(c.status))
      return res.status(400).json({ ok: false, error: 'Só é possível apagar mensagens de uma campanha já finalizada.' })

    // Idempotente: clicar de novo não reenfileira nem zera contadores
    const existingTotal = await redis.get(`dispops:delete:${id}:total`)
    if (existingTotal) return res.json({ ok: true, total: parseInt(existingTotal), alreadyStarted: true })

    const entries = await db.getSentMessages(id)
    if (!entries.length)
      return res.status(400).json({ ok: false, error: 'Nenhuma mensagem registrada pra essa campanha (ou o recurso ainda não estava disponível quando ela rodou).' })

    const queued = await enqueueDeleteMessages({ requestId: id, botToken: c.bot_token, entries, deletedBy: getOperator(req) })
    return res.json({ ok: true, total: queued })
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.get('/api/campaigns/:id/delete-status', requireAuth, async (req, res) => {
  try {
    const id = req.params.id
    const [total, counters] = await Promise.all([
      redis.get(`dispops:delete:${id}:total`),
      redis.hgetall(`dispops:delete:${id}:counters`),
    ])
    if (!total) return res.json({ ok: true, active: false })
    const deleted = parseInt(counters?.deleted || 0)
    const failed  = parseInt(counters?.failed  || 0)
    const totalN  = parseInt(total)
    const done    = deleted + failed
    return res.json({ ok: true, active: done < totalN, total: totalN, deleted, failed, done,
      progress: totalN > 0 ? Math.round((done / totalN) * 100) : 0 })
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message })
  }
})
```

- Se `getOperator` não existir, crie uma função que lê o header
  `x-operator-name` (trim, no máximo 60 caracteres, ou `null`).
- A listagem do histórico de Disparos precisa devolver as colunas
  `messages_deleted_*`. Se ela faz `select('*')` em `dex_campaigns`, isso já
  acontece.
- **Histórico de Agendamentos** (`GET /api/scheduled/history`): antes do
  `res.json`, enriqueça cada item que tem `campaign_id`:

```js
const ids = history.filter(s => s.campaign_id).map(s => s.campaign_id)
if (ids.length) {
  const summaries = await db.getCampaignsSummaryByIds(ids)
  for (const s of history) {
    const c = s.campaign_id && summaries[s.campaign_id]
    if (c) {
      s.campaign_status              = c.status
      s.campaign_created_at          = c.created_at
      s.messages_deleted_at          = c.messages_deleted_at
      s.messages_deleted_count       = c.messages_deleted_count
      s.messages_delete_failed_count = c.messages_delete_failed_count
      s.messages_deleted_by          = c.messages_deleted_by
    }
  }
}
```

## Passo 9: Frontend

**`frontend/src/lib/api.js`**:

```js
deleteMessages:          (id) => req('POST', `/api/campaigns/${id}/delete-messages`),
getDeleteMessagesStatus: (id) => req('GET',  `/api/campaigns/${id}/delete-status`),
```

**`frontend/src/pages/Campaigns.jsx`**:

```jsx
export const DELETE_MESSAGES_WINDOW_MS = 47 * 60 * 60 * 1000

// dentro do componente
const [deleteMsgState, setDeleteMsgState] = useState({}) // campaignId -> { total, deleted, failed, done, progress }
const deleteMsgTimers = useRef({})

function pollDeleteStatus(id) {
  clearTimeout(deleteMsgTimers.current[id])
  deleteMsgTimers.current[id] = setTimeout(async () => {
    try {
      const s = await api.getDeleteMessagesStatus(id)
      if (!s.active && s.done === undefined) return
      setDeleteMsgState(prev => ({ ...prev, [id]: { total: s.total, deleted: s.deleted, failed: s.failed, done: s.done, progress: s.progress } }))
      if (s.active) pollDeleteStatus(id)
      else toast(`Apagamento concluído — ${s.deleted} apagada(s)${s.failed ? `, ${s.failed} falha(s)` : ''}`, s.failed ? 'warn' : 'ok')
    } catch { pollDeleteStatus(id) }
  }, 1500)
}

async function deleteMessages(c) {
  if (deleteMsgState[c.id]) return
  if (!window.confirm('Apagar todas as mensagens enviadas nessa campanha? Essa ação usa o bot do Telegram para apagar cada mensagem e não pode ser desfeita.')) return
  try {
    const d = await api.deleteMessages(c.id)
    setDeleteMsgState(prev => ({ ...prev, [c.id]: { total: d.total, deleted: 0, failed: 0, done: 0, progress: 0 } }))
    pollDeleteStatus(c.id)
  } catch (e) { toast(e.message, 'err') }
}

useEffect(() => {
  const timers = deleteMsgTimers.current
  return () => { Object.values(timers).forEach(clearTimeout) }
}, [])
```

Na coluna de ações de cada linha do histórico (ícone `Trash2` do
`lucide-react`):

```jsx
{(() => {
  const delState = deleteMsgState[c.id]
  const persistedDeleted = c.messages_deleted_at
  const canDelete = ['completed', 'canceled', 'failed'].includes(c.status)
    && (Date.now() - new Date(c.created_at).getTime()) < DELETE_MESSAGES_WINDOW_MS
  return delState ? (
    <span style={{ fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap' }}>
      {delState.progress < 100 ? `Apagando... ${delState.progress}%` : `Concluído — ${delState.deleted}/${delState.total}${delState.failed ? ` (${delState.failed} falhas)` : ''}`}
    </span>
  ) : persistedDeleted ? (
    <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap' }}
      title={`${c.messages_deleted_count ?? 0} mensagem(ns) apagada(s)${c.messages_delete_failed_count ? `, ${c.messages_delete_failed_count} falha(s)` : ''}${c.messages_deleted_by ? ` — por ${c.messages_deleted_by}` : ''}`}>
      <Trash2 size={11} /> Apagadas {new Date(persistedDeleted).toLocaleDateString('pt-BR')}
    </span>
  ) : canDelete && (
    <button className="btn btn-ghost btn-sm" title="Apagar mensagens enviadas nessa campanha" onClick={() => deleteMessages(c)}>
      <Trash2 size={12} />
    </button>
  )
})()}
```

**`frontend/src/pages/Scheduled.jsx`**: mesma lógica, importando
`DELETE_MESSAGES_WINDOW_MS` de `./Campaigns`, com estas diferenças:

- use `s.campaign_id` como chave, em vez de `c.id`
- use `s.campaign_status` e `s.campaign_created_at` no `canDelete`, que também
  exige `s.campaign_id`
- texto do confirm: "Apagar todas as mensagens enviadas nesse disparo? ..."

Siga o estilo de botões, classes e toasts que já existe nessas telas.

## Passo 10: Testes

Crie `tests/sent-messages.test.js` (vitest) com um cliente Supabase falso em
memória. Cubra:

- `insertSentMessages` + `getSentMessages`: grava e lê só a campanha pedida;
  lista vazia não faz nada
- `deleteSentMessagesForCampaign`: remove só a campanha indicada
- `purgeOldSentMessages`: remove só os registros mais antigos que a retenção
- `markMessagesDeleted`: grava data, contadores e quem apagou
- `getCampaignsSummaryByIds`
- todas as funções acima com a tabela inexistente (erro `42P01`): não
  quebram e retornam vazio ou 0

Rode `npm test` e o build do frontend. Os dois precisam passar.

## Critérios de aceite

1. Um disparo novo gera registros em `dex_sent_messages`, um por mensagem
   entregue, depois que a campanha termina.
2. O botão aparece só em campanha finalizada (`completed`, `canceled` ou
   `failed`) com menos de 47h, e não aparece em campanha que já foi apagada.
3. Clicar mostra "Apagando... X%" e as mensagens somem do Telegram dos contatos.
4. Ao terminar: toast com o resultado, a linha passa a mostrar "Apagadas
   dd/mm/aaaa" mesmo depois de recarregar a página, e os registros da campanha
   somem de `dex_sent_messages`.
5. Clicar duas vezes, ou em duas abas, não duplica jobs nem zera o progresso.
6. Um 429 do Telegram reagenda o job em vez de contar como falha.
7. Funciona também pela tela de Agendamentos.
8. O envio de campanhas continua idêntico. Se a migration não tiver rodado,
   nada quebra, só o recurso fica indisponível.

## Fora do escopo

- **Disparo para grupos** (`shared/groupSend.js`): não mexa.
- **Campanhas antigas**: as que rodaram antes desta mudança não têm registros.
  Para elas, a mensagem "Nenhuma mensagem registrada" é o comportamento
  esperado.

## Entrega

Ao terminar, mande um resumo com três itens:

- arquivos alterados
- adaptações feitas em relação aos nomes acima
- resultado dos testes e do build
