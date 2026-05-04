// worker/worker.js — worker de disparos para dispops
'use strict'

const { Worker }   = require('bullmq')
const TelegramBot  = require('node-telegram-bot-api')
const { makeRedis, redis } = require('../shared/redis')
const db           = require('../shared/supabase')
const log          = require('../shared/log')

const WORKER_NAME        = process.env.WORKER_NAME        || 'dispops-worker'
const WORKER_CONCURRENCY = parseInt(process.env.WORKER_CONCURRENCY || '50')
const DEFAULT_TOKEN      = process.env.TELEGRAM_BOT_TOKEN || ''
const CRON_INTERVAL_MS   = parseInt(process.env.CRON_INTERVAL_MS   || '15000')
const API_INTERNAL_URL   = process.env.API_INTERNAL_URL   || 'http://dispops-api:3000'

// Intervalo de polling enquanto a campanha está pausada (ms)
const PAUSE_POLL_MS = parseInt(process.env.PAUSE_RECHECK_MS || '3000')

// Tempo máximo que um agendamento pode ficar em 'fetching_leads' antes de
// ser considerado travado e reprocessado (ms). Default: 5 minutos.
const STUCK_FETCHING_MS = parseInt(process.env.STUCK_FETCHING_MS || String(5 * 60 * 1000))

log.boot('WORKER', `${WORKER_NAME} iniciando`, {
  concurrency: WORKER_CONCURRENCY,
  cron:        CRON_INTERVAL_MS / 1000 + 's',
})

// ── AIMD ──────────────────────────────────────────────────────────────────────

const AIMD_MIN            = 1
const AIMD_MAX            = 28
const AIMD_STEP           = 1
const AIMD_FACTOR         = 0.5
const AIMD_INCREASE_EVERY = 20

function rlKey(tokenKey, field) {
  return `dispops:rl:${tokenKey}:${field}`
}

async function getRate(tokenKey) {
  const v = await redis.get(rlKey(tokenKey, 'rate'))
  return v ? parseFloat(v) : 10
}

async function setRate(tokenKey, rate) {
  const clamped = Math.max(AIMD_MIN, Math.min(AIMD_MAX, rate))
  const delayMs = Math.ceil(1000 / clamped)
  await redis.set(rlKey(tokenKey, 'rate'),     clamped.toFixed(2), 'EX', 3600)
  await redis.set(rlKey(tokenKey, 'delay_ms'), delayMs,            'EX', 3600)
  return { rate: clamped, delayMs }
}

async function onSuccess(tokenKey) {
  const streak = await redis.incr(rlKey(tokenKey, 'ok_streak'))
  await redis.expire(rlKey(tokenKey, 'ok_streak'), 3600)
  if (streak % AIMD_INCREASE_EVERY === 0) {
    const cur = await getRate(tokenKey)
    if (cur < AIMD_MAX) {
      const { rate } = await setRate(tokenKey, cur + AIMD_STEP)
      log.rate('WORKER', 'AIMD ↑ aumento de taxa', {
        token: '…' + tokenKey.slice(-6),
        de:    cur.toFixed(1) + 'msg/s',
        para:  rate.toFixed(1) + 'msg/s',
        streak,
      })
    }
  }
}

async function on429(tokenKey, retryAfterSec) {
  const cur = await getRate(tokenKey)
  const { rate } = await setRate(tokenKey, cur * AIMD_FACTOR)
  await redis.set(rlKey(tokenKey, 'throttle'), '1', 'EX', retryAfterSec + 3)
  await redis.set(rlKey(tokenKey, 'ok_streak'), '0', 'EX', 3600)
  log.warn('WORKER', 'AIMD ↓ rate limit 429 detectado', {
    token:  '…' + tokenKey.slice(-6),
    de:     cur.toFixed(1) + 'msg/s',
    para:   rate.toFixed(1) + 'msg/s',
    pausa:  retryAfterSec + 's',
  })
}

async function isThrottled(tokenKey) {
  return (await redis.exists(rlKey(tokenKey, 'throttle'))) === 1
}

async function waitForSlot(tokenKey) {
  const raw = await redis.get(rlKey(tokenKey, 'delay_ms'))
  const delayMs = raw ? parseInt(raw) : 100
  if (delayMs <= 0) return
  await new Promise(r => setTimeout(r, delayMs))
}

// ── Bot cache ──────────────────────────────────────────────────────────────────

const botCache         = new Map()
const botUsernameCache = new Map()

function getBot(token) {
  const t = token || DEFAULT_TOKEN
  if (!t) throw new Error('botToken ausente')
  if (!botCache.has(t)) botCache.set(t, new TelegramBot(t, { polling: false }))
  return botCache.get(t)
}

async function getBotUsername(bot, tokenKey) {
  if (botUsernameCache.has(tokenKey)) return botUsernameCache.get(tokenKey)
  try {
    const me = await bot.getMe()
    const username = me?.username || ''
    botUsernameCache.set(tokenKey, username)
    return username
  } catch { return '' }
}

// ── Reply markup ───────────────────────────────────────────────────────────────

function normalizeButtons(raw) {
  if (!raw) return []
  const arr = Array.isArray(raw) ? raw : (typeof raw === 'string' ? JSON.parse(raw) : [])
  return arr
    .filter(b => b && b.text && b.value && (b.type === 'url' || b.type === 'start'))
    .slice(0, 4)
}

async function buildReplyMarkup(bot, tokenKey, buttons) {
  const btns = normalizeButtons(buttons)
  if (!btns.length) return null
  const username = await getBotUsername(bot, tokenKey)
  const row = []
  for (const b of btns) {
    if (b.type === 'url') {
      row.push({ text: b.text, url: b.value })
    } else if (b.type === 'start') {
      if (!username) continue
      row.push({ text: b.text, url: `https://t.me/${username}?start=${encodeURIComponent(b.value)}` })
    }
  }
  if (!row.length) return null
  return { inline_keyboard: row.map(btn => [btn]) }
}

// ── Cancelamento e Pausa ──────────────────────────────────────────────────────

async function isCampaignCanceled(campaignId) {
  if (!campaignId) return false
  return (await redis.exists(`dispops:campaign:${campaignId}:canceled`)) === 1
}

async function isCampaignPaused(campaignId) {
  if (!campaignId) return false
  return (await redis.exists(`dispops:campaign:${campaignId}:paused`)) === 1
}

/**
 * Bloqueia a execução do job fazendo polling no Redis enquanto a campanha
 * estiver pausada. Ao retomar, o job continua normalmente sem ser reagendado.
 * Isso evita completamente o erro "Missing lock" do BullMQ que ocorre quando
 * se usa moveToDelayed() dentro do processor.
 */
async function waitWhilePaused(campaignId) {
  if (!await isCampaignPaused(campaignId)) return

  log.info('WORKER', 'Campanha pausada — aguardando retomada', {
    campaign: campaignId.slice(0, 8) + '…',
    poll:     PAUSE_POLL_MS / 1000 + 's',
  })

  while (true) {
    await new Promise(r => setTimeout(r, PAUSE_POLL_MS))

    // Se foi cancelada enquanto pausada, sai do loop
    if (await isCampaignCanceled(campaignId)) return

    // Saiu da pausa: continua processando
    if (!await isCampaignPaused(campaignId)) {
      log.info('WORKER', 'Campanha retomada — continuando envio', {
        campaign: campaignId.slice(0, 8) + '…',
      })
      return
    }
  }
}

// ── Contadores ────────────────────────────────────────────────────────────────

async function incCampaign(campaignId, field) {
  if (!campaignId) return
  await redis.hincrby(`dispops:campaign:${campaignId}:counters`, field, 1)
}

async function getCounters(campaignId) {
  const raw = await redis.hgetall(`dispops:campaign:${campaignId}:counters`)
  return {
    sent:     parseInt(raw?.sent     || 0),
    failed:   parseInt(raw?.failed   || 0),
    canceled: parseInt(raw?.canceled || 0),
  }
}

// ── Parse mode ────────────────────────────────────────────────────────────────

function resolveParseMode(payload, text, caption) {
  if (payload.parseMode) return payload.parseMode
  const content = text || caption || ''
  if (/<[bius]>|<\/[bius]>|<code>|<a\s/i.test(content)) return 'HTML'
  if (/\*\*|__| \[.+\]\(/.test(content)) return 'Markdown'
  return undefined
}

// ── Erros fatais do Telegram ──────────────────────────────────────────────────

const FATAL_REGEX = new RegExp(
  [
    'blocked\\s+by\\s+the\\s+user',
    'user\\s+is\\s+deactivated',
    'bot\\s+was\\s+kicked',
    "can't\\s+send\\s+messages\\s+to\\s+bots",
    'not\\s+a\\s+member',
    'have\\s+no\\s+rights',
    'chat\\s+not\\s+found',
    'PEER_ID_INVALID',
    'kicked\\s+from',
    'group\\s+chat\\s+was\\s+upgraded',
    'wrong\\s+file\\s+identifier',
    'wrong\\s+type\\s+of\\s+the\\s+web\\s+page',
    'failed\\s+to\\s+get\\s+HTTP\\s+URL',
    'URL\\s+host\\s+is\\s+inaccessible',
  ].join('|'),
  'i'
)

function isFatalTelegramError(err) {
  const msg  = err?.message || ''
  const desc = err?.response?.body?.description || err?.response?.description || ''
  return FATAL_REGEX.test(msg) || FATAL_REGEX.test(desc)
}

// ── Tipos de mídia ────────────────────────────────────────────────────────────

const MEDIA_CAPS = {
  text:       { caption: false, markup: true,  fileReq: false },
  photo:      { caption: true,  markup: true,  fileReq: true  },
  video:      { caption: true,  markup: true,  fileReq: true  },
  audio:      { caption: true,  markup: true,  fileReq: true  },
  voice:      { caption: true,  markup: true,  fileReq: true  },
  document:   { caption: true,  markup: true,  fileReq: true  },
  animation:  { caption: true,  markup: true,  fileReq: true  },
  video_note: { caption: false, markup: false, fileReq: true  },
}

// ── Envio Telegram ────────────────────────────────────────────────────────────

async function sendTelegram(bot, tokenKey, payload) {
  if (await isCampaignCanceled(payload.campaignId)) return { ok: true, canceled: true }

  const chatId    = payload.chatId
  const text      = payload.text
  const caption   = payload.caption
  const fileType  = String(payload.fileType || '').toLowerCase()
  const fileUrl   = String(payload.fileUrl  || '').trim()
  const parseMode = resolveParseMode(payload, text, caption)

  if (!chatId) throw new Error('chatId ausente')

  const caps = MEDIA_CAPS[fileType] || MEDIA_CAPS.text

  if (caps.fileReq && !fileUrl) {
    throw Object.assign(
      new Error(`fileUrl ausente para fileType="${fileType}"`),
      { _forceFatal: true }
    )
  }

  const reply_markup = caps.markup
    ? await buildReplyMarkup(bot, tokenKey, payload.buttons)
    : null

  const baseOpts = {}
  if (parseMode)    baseOpts.parse_mode   = parseMode
  if (reply_markup) baseOpts.reply_markup = reply_markup

  const captionText = caption || text || ''
  const mediaOpts   = caps.caption
    ? { caption: captionText, ...baseOpts }
    : { ...baseOpts }

  switch (fileType) {
    case 'text':
      await bot.sendMessage(chatId, text || '', baseOpts)
      break
    case 'photo':
      await bot.sendPhoto(chatId, fileUrl, mediaOpts)
      break
    case 'video':
      await bot.sendVideo(chatId, fileUrl, mediaOpts)
      break
    case 'audio':
      await bot.sendAudio(chatId, fileUrl, mediaOpts)
      break
    case 'voice':
      await bot.sendVoice(chatId, fileUrl, mediaOpts)
      break
    case 'document':
      await bot.sendDocument(chatId, fileUrl, mediaOpts)
      break
    case 'animation':
      await bot.sendDocument(chatId, fileUrl, { ...mediaOpts, disable_content_type_detection: false })
      break
    case 'video_note':
      await bot.sendVideoNote(chatId, fileUrl)
      break
    default:
      log.warn('WORKER', `Tipo de mídia desconhecido: "${fileType}" — enviando como texto`)
      await bot.sendMessage(chatId, text || '', baseOpts)
  }

  return { ok: true }
}

// ── Progresso de campanha (milestones) ───────────────────────────────────────

async function logCampaignProgress(campaignId) {
  if (!campaignId) return
  try {
    const metaRaw = await redis.get(`dispops:campaign:${campaignId}:eta_meta`)
    if (!metaRaw) return
    const meta  = JSON.parse(metaRaw)
    const total = meta.total || 0
    if (!total) return

    const { sent, failed } = await getCounters(campaignId)
    const done = sent + failed
    const pct  = Math.round((done / total) * 100)

    for (const milestone of [10, 25, 50, 75, 90]) {
      if (pct >= milestone) {
        const mKey = `dispops:campaign:${campaignId}:mile:${milestone}`
        const set  = await redis.set(mKey, '1', 'NX', 'EX', 86400)
        if (set === 'OK') {
          const rateRaw = meta.tokenKey
            ? await redis.get(`dispops:rl:${meta.tokenKey}:rate`).catch(() => null)
            : null
          const rate = rateRaw
            ? parseFloat(rateRaw).toFixed(1) + 'msg/s'
            : (meta.rps || '?') + 'msg/s'
          log.campaign('WORKER', `Progresso ${milestone}%`, {
            id:     campaignId.slice(0, 8) + '…',
            done:   `${done}/${total}`,
            sent,
            falhas: failed,
            rate,
          })
        }
      }
    }
  } catch { /* não bloqueia o job */ }
}

// ── Log início de campanha (apenas uma vez por campanha) ─────────────────────

async function logCampaignStart(campaignId) {
  if (!campaignId) return
  try {
    const key = `dispops:campaign:${campaignId}:started_log`
    const set = await redis.set(key, '1', 'NX', 'EX', 86400)
    if (set === 'OK') {
      const metaRaw = await redis.get(`dispops:campaign:${campaignId}:eta_meta`)
      const meta    = metaRaw ? JSON.parse(metaRaw) : {}
      log.campaign('WORKER', 'Campanha iniciada', {
        id:    campaignId.slice(0, 8) + '…',
        leads: meta.total || '?',
        rate:  (meta.rps || '?') + 'msg/s',
      })
    }
  } catch { /* não bloqueia */ }
}

// ── Log fim de campanha ───────────────────────────────────────────────────────

async function logCampaignEndIfDone(campaignId, startedAt) {
  if (!campaignId) return
  const doneKey = `dispops:campaign:${campaignId}:done`
  const already = await redis.set(doneKey, '1', 'NX', 'EX', 120)
  if (already !== 'OK') return

  if (await isCampaignPaused(campaignId)) {
    await redis.del(doneKey)
    return
  }

  const remaining = await redis.llen(`dispops:campaign:${campaignId}:queue`)
  if (remaining > 0) {
    await redis.del(doneKey)
    return
  }

  const { sent, failed, canceled } = await getCounters(campaignId)
  const status      = canceled > 0 && sent === 0 ? 'canceled' : 'completed'
  const durationSec = startedAt ? Math.round((Date.now() - startedAt) / 1000) : 0

  const dur = durationSec < 60
    ? durationSec + 's'
    : Math.floor(durationSec / 60) + 'm ' + (durationSec % 60) + 's'

  const total      = sent + failed + canceled
  const successPct = total > 0 ? Math.round((sent / total) * 100) : 0

  if (status === 'completed') {
    log.ok('WORKER', 'Campanha concluída', {
      id:        campaignId.slice(0, 8) + '…',
      enviados:  sent,
      falhas:    failed,
      sucesso:   successPct + '%',
      duracao:   dur,
    })
  } else {
    log.warn('WORKER', 'Campanha cancelada', {
      id:       campaignId.slice(0, 8) + '…',
      enviados: sent,
      falhas:   failed,
      duracao:  dur,
    })
  }

  await db.finalizeCampaign(campaignId, { sent, failed, canceled, status, durationSec })
  await db.finalizeScheduled(campaignId, status).catch(e =>
    log.error('WORKER', 'finalizeScheduled falhou', { id: campaignId.slice(0, 8) + '…', erro: e.message })
  )

  const lockKey = `dispops:reschedule_lock:${campaignId}`
  const lock    = await redis.set(lockKey, WORKER_NAME, 'NX', 'EX', 60).catch(() => null)
  if (lock === 'OK') {
    await db.rescheduleIfRecurring(campaignId).catch(() => {})
  }

  await redis.del(`dispops:campaign:${campaignId}:counters`)
}

// ── Worker principal ──────────────────────────────────────────────────────────

const worker = new Worker(
  'dispops',
  async (job) => {
    const data       = job.data
    const campaignId = data.campaignId
    const tokenKey   = data.botToken || DEFAULT_TOKEN || ''

    if (await isCampaignCanceled(campaignId)) {
      await incCampaign(campaignId, 'canceled')
      return { ok: true, canceled: true }
    }

    // ── Pausa: bloqueia o job com sleep-loop até retomar ────────────────────
    // Não usa moveToDelayed() pois isso causa "Missing lock" no BullMQ.
    // O job fica segurando o lock e fazendo polling leve no Redis.
    await waitWhilePaused(campaignId)

    // Após sair da pausa, re-checa cancelamento
    if (await isCampaignCanceled(campaignId)) {
      await incCampaign(campaignId, 'canceled')
      return { ok: true, canceled: true }
    }

    if (await isThrottled(tokenKey)) {
      const ttl     = await redis.pttl(rlKey(tokenKey, 'throttle'))
      const delayMs = ttl > 0 ? ttl + 500 : 30_000
      log.warn('WORKER', 'Token throttled — reagendando job', {
        job:   job.id,
        token: '…' + tokenKey.slice(-6),
        delay: Math.round(delayMs / 1000) + 's',
      })
      await job.moveToDelayed(Date.now() + delayMs, job.token)
      return { ok: false, throttled: true }
    }

    await waitForSlot(tokenKey)

    await logCampaignStart(campaignId)

    const bot = getBot(data.botToken)

    try {
      const r = await sendTelegram(bot, tokenKey, data)

      if (r?.canceled) {
        await incCampaign(campaignId, 'canceled')
        return r
      }

      await incCampaign(campaignId, 'sent')
      await onSuccess(tokenKey)
      await logCampaignProgress(campaignId)
      return r

    } catch (err) {
      const msg = err?.message || String(err)

      // ── 1) Rate limit 429 ─────────────────────────────────────────────────
      const is429 =
        err?.response?.statusCode === 429 ||
        /too many requests/i.test(msg)

      if (is429) {
        const retryAfterSec = err?.response?.body?.parameters?.retry_after
          ?? err?.response?.parameters?.retry_after
          ?? 30
        await on429(tokenKey, retryAfterSec)
        const delayMs = (retryAfterSec + 3) * 1000
        await job.moveToDelayed(Date.now() + delayMs, job.token)
        return { ok: false, throttled: true }
      }

      // ── 2) Erro fatal (bloqueio, conta desativada, etc.) ──────────────────
      if (err._forceFatal || isFatalTelegramError(err)) {
        log.info('WORKER', 'Erro fatal — lead ignorado', {
          chatId: data.chatId,
          motivo: msg.slice(0, 80),
        })
        await redis.rpush(`dispops:campaign:${campaignId}:failures`, String(data.chatId))
        await incCampaign(campaignId, 'failed')
        return { ok: false, fatal: true, error: msg }
      }

      // ── 3) Erro inesperado — backoff exponencial via BullMQ ───────────────
      log.error('WORKER', 'Erro inesperado no job', {
        job:    job.id,
        chatId: data.chatId,
        erro:   msg.slice(0, 100),
        tentativa: job.attemptsMade + 1,
      })
      throw err

    } finally {
      await logCampaignEndIfDone(campaignId, data.startedAt)
    }
  },
  {
    connection:  makeRedis(),
    concurrency: WORKER_CONCURRENCY,
    // ── Resiliência a crash: jobs travados (stalled) são retentados ──────────
    // Se o worker morrer no meio de um job, o BullMQ detecta o job como
    // "stalled" após stalledInterval ms e o move de volta para a fila.
    // maxStalledCount define quantas vezes um job pode ser retentado antes
    // de ser marcado como failed definitivamente.
    stalledInterval: 30_000,   // checa jobs travados a cada 30s
    maxStalledCount: 3,        // até 3 retentativas antes de falhar
    settings: {
      backoffStrategy: (attemptsMade, _type, err) => {
        if (err?.retryAfter) return err.retryAfter
        return Math.min(1000 * Math.pow(2, attemptsMade), 30_000)
      },
    },
  }
)

worker.on('failed', (job, err) => {
  log.error('WORKER', 'Job falhou definitivamente', {
    job:  job?.id,
    erro: err?.message?.slice(0, 100),
    tentativas: job?.attemptsMade,
  })
})

worker.on('error', err => {
  log.error('WORKER', 'Erro interno do worker BullMQ', { erro: err.message })
})

// ── CRON: processa agendamentos ───────────────────────────────────────────────

async function runScheduledCampaigns() {
  try {
    const pending = await db.getPendingScheduled()
    if (!pending.length) return

    log.info('CRON', `${pending.length} agendamento(s) pendente(s)`, {
      ids: pending.map(s => s.id.slice(0, 8) + '…').join(', '),
    })

    await Promise.all(pending.map(sc => processSingleScheduled(sc).catch(e => {
      log.error('CRON', 'Erro ao processar agendamento', {
        id:   sc.id.slice(0, 8) + '…',
        erro: e.message,
      })
    })))
  } catch (e) {
    log.error('CRON', 'runScheduledCampaigns falhou', { erro: e.message })
  }
}

// ── CRON: recupera agendamentos travados em 'fetching_leads' ─────────────────
// Se o worker morreu exatamente enquanto buscava leads, o agendamento fica
// preso em 'fetching_leads' para sempre. Esta rotina detecta isso e retorna
// o status para 'pending' para que o CRON normal o reprocesse.
async function recoverStuckFetchingLeads() {
  try {
    const stuck = await db.getStuckFetchingLeads(STUCK_FETCHING_MS)
    if (!stuck.length) return
    log.warn('CRON', `${stuck.length} agendamento(s) travado(s) em fetching_leads — recuperando`, {
      ids: stuck.map(s => s.id.slice(0, 8) + '…').join(', '),
    })
    await Promise.all(stuck.map(sc => db.updateScheduledStatus(sc.id, 'pending')))
  } catch (e) {
    log.error('CRON', 'recoverStuckFetchingLeads falhou', { erro: e.message })
  }
}

async function processSingleScheduled(sc) {
  if (sc.delay_minutes > 0) {
    const delayedAt = new Date(sc.scheduled_at).getTime() + sc.delay_minutes * 60000
    if (Date.now() < delayedAt) return
  }

  const effectiveMessage = sc.message_override || sc.message || ''
  const campaignId = require('crypto').randomBytes(10).toString('hex')

  log.campaign('CRON', 'Disparando agendamento', {
    schedule: sc.id.slice(0, 8) + '…',
    label:    sc.label || '(sem label)',
    bot:      sc.bot_username ? '@' + sc.bot_username : '…',
  })

  await db.updateScheduledStatus(sc.id, 'fetching_leads', { campaign_id: campaignId })

  try {
    const jitterMs = Math.floor(Math.random() * 2000)
    const body = JSON.stringify({
      scheduleId:    sc.id,
      campaignId,
      botToken:      sc.bot_token,
      ratePerSecond: sc.rate_per_sec || 10,
      message:       effectiveMessage,
      fileUrl:       sc.file_url,
      fileType:      sc.file_type,
      caption:       sc.caption,
      buttons:       sc.buttons,
      parseMode:     sc.parse_mode,
      jitterMs,
    })

    const res = await fetch(`${API_INTERNAL_URL}/internal/schedule-dispatch`, {
      method:  'POST',
      headers: {
        'Content-Type':   'application/json',
        'x-internal-key': process.env.INTERNAL_KEY || 'dispops-internal',
      },
      body,
    })

    if (!res.ok) {
      const txt = await res.text().catch(() => '')
      throw new Error(`dispatch falhou: ${res.status} ${txt}`)
    }

    const result = await res.json().catch(() => ({}))
    log.ok('CRON', 'Agendamento despachado', {
      schedule:  sc.id.slice(0, 8) + '…',
      campaign:  campaignId.slice(0, 8) + '…',
      leads:     result.total || '?',
      eta:       result.eta?.formatted || '?',
    })

  } catch (e) {
    log.error('CRON', 'processSingleScheduled falhou', {
      id:   sc.id.slice(0, 8) + '…',
      erro: e.message,
    })
    await db.updateScheduledStatus(sc.id, 'failed')
  }
}

// ── Recovery no boot: campanhas zumbi ─────────────────────────────────────────
// Se o processo foi morto enquanto havia campanhas 'running' no banco,
// elas ficam com status incorreto. No boot, verificamos quantos jobs
// ainda existem na fila BullMQ para cada campanha ativa. Se não houver
// nenhum job restante, a campanha é finalizada com os contadores atuais.
async function recoverZombieCampaigns() {
  try {
    const active = await db.getActiveCampaigns()
    const running = active.filter(c => c.status === 'running')
    if (!running.length) return

    const { Queue: BullQueue } = require('bullmq')
    const q = new BullQueue('dispops', { connection: makeRedis() })

    for (const c of running) {
      try {
        // Conta jobs ainda pendentes/ativos para esta campanha
        // Usa o prefixo do jobId que é `{campaignId}:{chatId}:{index}`
        const [waiting, active_jobs, delayed] = await Promise.all([
          q.getWaitingCount(),
          q.getActiveCount(),
          q.getDelayedCount(),
        ])
        const totalQueued = waiting + active_jobs + delayed

        // Se não há jobs na fila E a campanha está 'running' há mais de 5 min,
        // considera que foi um crash — finaliza com os dados que temos no Redis
        const ageMs = Date.now() - new Date(c.updated_at || c.created_at).getTime()
        if (totalQueued === 0 && ageMs > 5 * 60 * 1000) {
          const { sent, failed, canceled } = await getCounters(c.id)
          const status = canceled > 0 && sent === 0 ? 'canceled' : 'completed'
          log.warn('WORKER', 'Campanha zumbi detectada no boot — finalizando', {
            id:      c.id.slice(0, 8) + '…',
            status,
            sent, failed, canceled,
          })
          await db.finalizeCampaign(c.id, { sent, failed, canceled, status, durationSec: 0 })
          await db.finalizeScheduled(c.id, status).catch(() => {})
        }
      } catch (e) {
        log.error('WORKER', 'recoverZombieCampaigns: erro ao checar campanha', {
          id:   c.id.slice(0, 8) + '…',
          erro: e.message,
        })
      }
    }

    await q.close()
  } catch (e) {
    log.error('WORKER', 'recoverZombieCampaigns falhou', { erro: e.message })
  }
}

// ── Inicia CRON ───────────────────────────────────────────────────────────────

// Recovery no boot (aguarda 10s para o Redis estar pronto)
setTimeout(async () => {
  await recoverZombieCampaigns()
  await recoverStuckFetchingLeads()
  await runScheduledCampaigns()
}, 10_000)

setInterval(runScheduledCampaigns, CRON_INTERVAL_MS)

// Recovery de fetching_leads travado roda a cada 2x o intervalo do CRON
setInterval(recoverStuckFetchingLeads, CRON_INTERVAL_MS * 2)

log.info('WORKER', 'CRON de agendamentos ativo', { intervalo: CRON_INTERVAL_MS / 1000 + 's' })
