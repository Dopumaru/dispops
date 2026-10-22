# Apagar disparos (apagar mensagens enviadas por uma campanha)

Tudo o que é necessário para o botão **"Apagar mensagens"** funcionar, extraído
do código atual — serve tanto pra entender/manter o recurso aqui quanto pra
reimplementá-lo em outro projeto. Cada trecho aponta o arquivo de origem.

> Escopo: vale para **disparos para contatos individuais** (campanhas em
> `dops_campaigns`, incluindo as disparadas por Agendamentos). Disparo para
> **grupos** (`shared/groupSend.js`) **não** grava `message_id`, então não
> tem como apagar por esse recurso.

---

## 1. Como funciona, em uma frase

O Telegram só apaga uma mensagem se você informar o `chat_id` **e** o
`message_id` exatos, só pelo mesmo bot que enviou e só até **48h** depois do
envio. Então: no envio guardamos `(chat_id, message_id)` de cada mensagem
entregue; ao clicar em apagar, enfileiramos um job `deleteMessage` por
mensagem, respeitando o rate-limit do bot, e no final gravamos um resumo
permanente no histórico.

```
ENVIO (worker)                                   APAGAR (api + worker)
──────────────                                   ─────────────────────
bot.send*  → message_id                          POST /api/campaigns/:id/delete-messages
  │                                                │ valida: existe, ≤47h, status final, não iniciado
  ▼                                                │ getSentMessages(id)  ← dops_sent_messages
redis RPUSH dispops:campaign:<id>:sent_messages    │ enqueueDeleteMessages → BullMQ jobs 'delete_message'
  │  (ANTES do incCampaign)                        │ redis dispops:delete:<id>:total / :by
  ▼                                                ▼
fim da campanha (logCampaignEndIfDone)           worker handleDeleteMessageJob
  │ LRANGE + insertSentMessages em lotes de 500    │ throttle/slot do bot → bot.deleteMessage
  ▼                                                │ HINCRBY :counters deleted|failed
dops_sent_messages                                 ▼
                                                 finalizeDeleteRunIfDone (lock NX)
                                                   │ markMessagesDeleted → dops_campaigns.messages_deleted_*
                                                   │ deleteSentMessagesForCampaign
                                                   ▼
                                                 front faz polling GET /delete-status a cada 1,5s
```

---

## 2. Banco (Supabase / Postgres) — `db/schema.sql`

```sql
-- Colunas de resumo na campanha (respaldo permanente no histórico)
alter table public.dops_campaigns add column if not exists messages_deleted_at          timestamptz;
alter table public.dops_campaigns add column if not exists messages_deleted_count       integer;
alter table public.dops_campaigns add column if not exists messages_delete_failed_count integer;
alter table public.dops_campaigns add column if not exists messages_deleted_by          text;

-- Um registro por mensagem entregue
create table if not exists public.dops_sent_messages (
  id          uuid default gen_random_uuid() not null,
  campaign_id text not null,
  chat_id     text not null,
  message_id  bigint not null,
  created_at  timestamp with time zone default now() not null
);
alter table public.dops_sent_messages add constraint dops_sent_messages_pkey primary key (id);
alter table public.dops_sent_messages add constraint dops_sent_messages_campaign_id_fkey
  foreign key (campaign_id) references dops_campaigns(id) on delete cascade;
create index if not exists idx_dops_sent_messages_campaign_id on public.dops_sent_messages using btree (campaign_id);
create index if not exists idx_dops_sent_messages_created_at  on public.dops_sent_messages using btree (created_at);
```

Se a tabela/colunas não existirem, todas as funções abaixo degradam em
silêncio (`isMissingSchemaError` → códigos `42P01`/`42703`): o envio continua
normal, só o apagar fica indisponível.

---

## 3. Camada de dados — `shared/supabase.js`

| Função | Quem chama | O que faz |
|---|---|---|
| `insertSentMessages(campaignId, entries)` | worker, fim da campanha | insere `[{chatId, messageId}]` em `dops_sent_messages` |
| `getSentMessages(campaignId)` | API, ao clicar apagar | lista `chat_id, message_id` da campanha (`.limit(200000)` pra fugir do corte padrão do PostgREST) |
| `markMessagesDeleted(campaignId, {deletedCount, failedCount, deletedBy})` | worker, ao terminar | grava `messages_deleted_*` em `dops_campaigns` |
| `deleteSentMessagesForCampaign(campaignId)` | worker, ao terminar | limpa os registros por mensagem (o resumo já ficou salvo) |
| `purgeOldSentMessages(retentionDays)` | cron diário | apaga registros com mais de `SENT_MESSAGES_RETENTION_DAYS` (padrão 3) |
| `getCampaignsSummaryByIds(ids)` | `GET /api/scheduled/history` | traz status/created_at/`messages_deleted_*` pra tela de Agendamentos |

```js
function isMissingSchemaError(error) {
  return error && (error.code === "42P01" || error.code === "42703");
}

async function insertSentMessages(campaignId, entries) {
  if (!enabled() || !entries?.length) return 0;
  const rows = entries.map(e => ({
    campaign_id: campaignId,
    chat_id:     String(e.chatId),
    message_id:  e.messageId,
  }));
  const { data, error } = await db().from("dops_sent_messages").insert(rows).select("id");
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ insertSentMessages:", error.message);
    return 0;
  }
  return (data || []).length;
}

async function getSentMessages(campaignId) {
  if (!enabled()) return [];
  const { data, error } = await db()
    .from("dops_sent_messages")
    .select("id, chat_id, message_id")
    .eq("campaign_id", campaignId)
    .limit(200000);
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ getSentMessages:", error.message);
    return [];
  }
  return data || [];
}

async function deleteSentMessagesForCampaign(campaignId) {
  if (!enabled()) return 0;
  const { data, error } = await db()
    .from("dops_sent_messages").delete().eq("campaign_id", campaignId).select("id");
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ deleteSentMessagesForCampaign:", error.message);
    return 0;
  }
  return (data || []).length;
}

async function markMessagesDeleted(campaignId, { deletedCount, failedCount, deletedBy } = {}) {
  if (!enabled()) return;
  const { error } = await db()
    .from("dops_campaigns")
    .update({
      messages_deleted_at:          new Date().toISOString(),
      messages_deleted_count:       deletedCount ?? 0,
      messages_delete_failed_count: failedCount ?? 0,
      messages_deleted_by:          deletedBy || null,
    })
    .eq("id", campaignId);
  if (error && !isMissingSchemaError(error)) console.error("❌ markMessagesDeleted:", error.message);
}

async function purgeOldSentMessages(retentionDays = 30) {
  if (!enabled()) return 0;
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db()
    .from("dops_sent_messages").delete().lt("created_at", cutoff).select("id");
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ purgeOldSentMessages:", error.message);
    return 0;
  }
  return (data || []).length;
}
```

---

## 4. Worker — `worker/worker.js`

### 4.1 Capturar o `message_id` no envio (`sendTelegram`)

Cada `bot.send*` (node-telegram-bot-api) devolve a mensagem criada; o retorno
que antes era descartado agora é guardado:

```js
let sentMsg
switch (fileType) {
  case 'text':  sentMsg = await bot.sendMessage(chatId, textToSend, baseOpts); break
  case 'photo': sentMsg = await bot.sendPhoto(chatId, fileUrl, mediaOpts);    break
  // ... video, audio, voice, document, animation, video_note
}
return { ok: true, messageId: sentMsg?.message_id ?? null }
```

O modo "só verificar bloqueio" (`probeOnly`, usa `sendChatAction`) devolve
`messageId: null` — não há mensagem pra apagar.

### 4.2 Acumular no Redis durante o disparo (job handler)

```js
// IMPORTANTE: precisa rodar ANTES de incCampaign — com concurrency > 1 o
// incCampaign de um job pode fechar a campanha e outro job ler/limpar essa
// lista; se o rpush ainda não tivesse rodado, a mensagem ficaria de fora.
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

### 4.3 Descarregar pro Supabase no fim da campanha (`logCampaignEndIfDone`)

```js
try {
  const sentMsgKey = `dispops:campaign:${campaignId}:sent_messages`
  const rawEntries = await redis.lrange(sentMsgKey, 0, -1)
  if (rawEntries.length > 0) {
    const entries = rawEntries
      .map(s => { try { return JSON.parse(s) } catch { return null } })
      .filter(Boolean)
    const CHUNK = 500
    for (let i = 0; i < entries.length; i += CHUNK) {
      await db.insertSentMessages(campaignId, entries.slice(i, i + CHUNK)).catch(() => 0)
    }
  }
  await redis.del(sentMsgKey)
} catch (e) {
  log.error('WORKER', 'Erro ao processar sent_messages', { erro: e.message })
}
```

### 4.4 Job `delete_message`

Mesma fila BullMQ (`dispops`) do envio; o handler principal desvia logo no
começo:

```js
const worker = new Worker('dispops', async (job) => {
  if (job.name === 'delete_message') return await handleDeleteMessageJob(job)
  // ... fluxo normal de envio
})
```

Reaproveita o **mesmo rate-limiter por token** do envio (`isThrottled`,
`waitForSlot`, `onSuccess`, `on429`, `rlKey`) — o limite do Telegram é por
bot, então apagar e enviar pelo mesmo bot disputam o mesmo orçamento.

```js
async function handleDeleteMessageJob(job) {
  const { requestId, chatId, messageId, botToken } = job.data
  const tokenKey = botToken || DEFAULT_TOKEN || ''

  if (await isThrottled(tokenKey)) {
    const ttl     = await redis.pttl(rlKey(tokenKey, 'throttle'))
    const delayMs = ttl > 0 ? ttl + 500 : 30_000
    await job.moveToDelayed(Date.now() + delayMs + Math.floor(Math.random() * 5000), job.token)
    return { ok: false, throttled: true }
  }

  const slot = await waitForSlot(tokenKey, null)
  if (slot?.delayed) {
    const msUntilNext = 1000 - (Date.now() % 1000)
    await job.moveToDelayed(Date.now() + msUntilNext + Math.floor(Math.random() * 500), job.token)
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
    const is429 = err?.response?.statusCode === 429 || /too many requests/i.test(msg)
    if (is429) {
      const retryAfterSec = err?.response?.body?.parameters?.retry_after
        ?? err?.response?.parameters?.retry_after ?? 30
      await on429(tokenKey, retryAfterSec)
      await job.moveToDelayed(Date.now() + (retryAfterSec + 3) * 1000 + Math.floor(Math.random() * 10000), job.token)
      return { ok: false, throttled: true }
    }
    // Falha permanente só dessa mensagem (já apagada, >48h, chat sumiu...)
    await redis.hincrby(`dispops:delete:${requestId}:counters`, 'failed', 1)
    await finalizeDeleteRunIfDone(requestId)
    return { ok: false, error: msg }
  }
}
```

### 4.5 Finalização (uma vez só, com lock)

```js
async function finalizeDeleteRunIfDone(requestId) {
  try {
    const total = await redis.get(`dispops:delete:${requestId}:total`)
    if (!total) return
    const counters = await redis.hgetall(`dispops:delete:${requestId}:counters`)
    const deleted  = parseInt(counters?.deleted || 0)
    const failed   = parseInt(counters?.failed  || 0)
    if (deleted + failed < parseInt(total)) return

    const acquired = await redis.set(`dispops:delete:${requestId}:persisted`, WORKER_NAME, 'NX', 'EX', 3600)
    if (acquired !== 'OK') return

    const deletedBy = await redis.get(`dispops:delete:${requestId}:by`).catch(() => null)
    await db.markMessagesDeleted(requestId, { deletedCount: deleted, failedCount: failed, deletedBy })
    await db.deleteSentMessagesForCampaign(requestId).catch(() => {})
  } catch (e) {
    log.error('WORKER', 'Erro ao finalizar apagamento de mensagens', { erro: e.message })
  }
}
```

### 4.6 Cron de limpeza

No purge diário (só no worker com `CRON_ENABLED=true`):

```js
const SENT_MESSAGES_RETENTION_DAYS = parseInt(process.env.SENT_MESSAGES_RETENTION_DAYS || '3')
// ...
await db.purgeOldSentMessages(SENT_MESSAGES_RETENTION_DAYS)
```

---

## 5. API — `api/server.js`

### 5.1 Enfileirar

```js
const ENQUEUE_CHUNK = parseInt(process.env.ENQUEUE_CHUNK || '10000')

async function enqueueDeleteMessages({ requestId, botToken, entries, deletedBy }) {
  let queued = 0
  for (let offset = 0; offset < entries.length; offset += ENQUEUE_CHUNK) {
    const chunk = entries.slice(offset, offset + ENQUEUE_CHUNK)
    const jobs = chunk.map((e, j) => ({
      name: 'delete_message',
      data: { requestId, botToken, chatId: e.chat_id, messageId: e.message_id },
      opts: { jobId: `del_${requestId}_${offset + j}` },   // determinístico → idempotente
    }))
    await queue.addBulk(jobs)
    queued += jobs.length
    await new Promise(resolve => setImmediate(resolve))
  }
  await redis.set(`dispops:delete:${requestId}:total`, String(queued), 'EX', 7 * 86400)
  if (deletedBy) await redis.set(`dispops:delete:${requestId}:by`, deletedBy, 'EX', 7 * 86400)
  return queued
}
```

### 5.2 Rotas

```js
const DELETE_MESSAGES_WINDOW_MS = 47 * 60 * 60 * 1000 // 48h do Telegram com 1h de margem

app.post('/api/campaigns/:id/delete-messages', requireAuth, campaignLimiter, requestTimeout(TIMEOUT_ACTION_MS), async (req, res) => {
  const id = req.params.id
  const c = await db.getCampaign(id)
  if (!c) return res.status(404).json({ ok: false, error: 'Campanha não encontrada' })
  if (Date.now() - new Date(c.created_at).getTime() > DELETE_MESSAGES_WINDOW_MS)
    return res.status(400).json({ ok: false, error: 'O Telegram só permite apagar mensagens enviadas há menos de 48h — essa campanha já passou desse prazo.' })
  if (!['completed', 'canceled', 'failed'].includes(c.status))
    return res.status(400).json({ ok: false, error: 'Só é possível apagar mensagens de uma campanha já finalizada.' })

  // Idempotente: se já começou, devolve o total existente sem reenfileirar
  const existingTotal = await redis.get(`dispops:delete:${id}:total`)
  if (existingTotal) return res.json({ ok: true, total: parseInt(existingTotal), alreadyStarted: true })

  const entries = await db.getSentMessages(id)
  if (!entries.length)
    return res.status(400).json({ ok: false, error: 'Nenhuma mensagem registrada pra essa campanha (ou o recurso ainda não estava disponível quando ela rodou).' })

  const queued = await enqueueDeleteMessages({ requestId: id, botToken: c.bot_token, entries, deletedBy: getOperator(req) })
  return res.json({ ok: true, total: queued })
})

app.get('/api/campaigns/:id/delete-status', requireAuth, async (req, res) => {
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
  return res.json({
    ok: true, active: done < totalN, total: totalN, deleted, failed, done,
    progress: totalN > 0 ? Math.round((done / totalN) * 100) : 0,
  })
})
```

`getOperator(req)` lê o header `x-operator-name` (nome informado em
Configurações) só pra registrar "apagado por Fulano".

Em `GET /api/scheduled/history` os campos da campanha vêm prefixados
(`campaign_status`, `campaign_created_at`) + `messages_deleted_*`, via
`getCampaignsSummaryByIds`, pra o botão aparecer também em Agendamentos.

---

## 6. Frontend

### 6.1 Cliente — `frontend/src/lib/api.js`

```js
deleteMessages:          (id) => req('POST', `/api/campaigns/${id}/delete-messages`),
getDeleteMessagesStatus: (id) => req('GET',  `/api/campaigns/${id}/delete-status`),
```

### 6.2 Tela — `frontend/src/pages/Campaigns.jsx` (e igual em `Scheduled.jsx`)

```jsx
export const DELETE_MESSAGES_WINDOW_MS = 47 * 60 * 60 * 1000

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

Na linha do histórico, três estados possíveis:

```jsx
const delState         = deleteMsgState[c.id]      // progresso ao vivo (só nesta aba)
const persistedDeleted = c.messages_deleted_at     // resumo permanente (Supabase)
const canDelete = ['completed', 'canceled', 'failed'].includes(c.status)
  && (Date.now() - new Date(c.created_at).getTime()) < DELETE_MESSAGES_WINDOW_MS

{delState ? (
  <span>{delState.progress < 100 ? `Apagando... ${delState.progress}%` : `Concluído — ${delState.deleted}/${delState.total}`}</span>
) : persistedDeleted ? (
  <span title={`${c.messages_deleted_count ?? 0} apagada(s) — por ${c.messages_deleted_by}`}>
    <Trash2 size={11} /> Apagadas {new Date(persistedDeleted).toLocaleDateString('pt-BR')}
  </span>
) : canDelete && (
  <button className="btn btn-ghost btn-sm" title="Apagar mensagens enviadas nessa campanha" onClick={() => deleteMessages(c)}>
    <Trash2 size={12} />
  </button>
)}
```

Em `Scheduled.jsx` é a mesma coisa usando `s.campaign_id`,
`s.campaign_status` e `s.campaign_created_at`.

---

## 7. Chaves do Redis

| Chave | Tipo | Vida | Uso |
|---|---|---|---|
| `dispops:campaign:<id>:sent_messages` | list | até o fim da campanha | `{chatId, messageId}` acumulados durante o envio |
| `dispops:delete:<id>:total` | string | 7 dias | total enfileirado; também trava contra reenfileirar |
| `dispops:delete:<id>:counters` | hash (`deleted`, `failed`) | — | progresso |
| `dispops:delete:<id>:by` | string | 7 dias | operador que clicou |
| `dispops:delete:<id>:persisted` | string (lock NX) | 1h | garante que o resumo seja gravado uma vez só |

## 8. Variáveis de ambiente

| Variável | Padrão | Efeito |
|---|---|---|
| `SENT_MESSAGES_RETENTION_DAYS` | `3` | quantos dias `dops_sent_messages` guarda registros não apagados |
| `ENQUEUE_CHUNK` | `10000` | tamanho do lote do `addBulk` ao enfileirar |
| `CRON_ENABLED` | — | só o worker com `true` roda o purge |

---

## 9. Regras e armadilhas (não quebrar)

1. **Janela de 48h do Telegram.** Usamos 47h no back e no front. Depois disso
   o botão some e a rota recusa.
2. **Só o mesmo bot apaga.** O job usa `c.bot_token` da própria campanha.
3. **`rpush` antes de `incCampaign`.** Senão, com concorrência > 1, mensagens
   podem ficar fora do lote gravado.
4. **Gravar `message_id` é best-effort.** Erro ao guardar nunca pode virar
   falha de envio.
5. **Idempotência.** `jobId` determinístico (`del_<id>_<n>`) + checagem de
   `dispops:delete:<id>:total` na rota. Apertar duas vezes não duplica nada.
6. **429 reagenda, outros erros contam como `failed`.** Uma mensagem que não
   apaga (já apagada, chat inexistente) não trava as outras.
7. **Só campanha finalizada** (`completed`/`canceled`/`failed`), porque as
   mensagens só vão pro Supabase no fim da campanha.
8. **Campanhas que rodaram antes da tabela existir** não têm registros → a
   rota responde "Nenhuma mensagem registrada".
9. **Disparo para grupos não é coberto** (não grava `message_id`).

## 10. Testes

`tests/sent-messages.test.js` cobre `insertSentMessages`, `getSentMessages`,
`markMessagesDeleted`, `deleteSentMessagesForCampaign`,
`purgeOldSentMessages`, `getCampaignsSummaryByIds` e a degradação quando a tabela não existe. Rodar com
`npm test`.
