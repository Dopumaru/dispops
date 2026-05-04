// worker/worker.js — worker de disparos para dispops
'use strict'

const { Worker }   = require('bullmq')
const TelegramBot  = require('node-telegram-bot-api')
const { makeRedis, redis, releaseBotLock } = require('../shared/redis')
const db           = require('../shared/supabase')
const log          = require('../shared/log')

const WORKER_NAME        = process.env.WORKER_NAME        || 'dispops-worker'
const WORKER_CONCURRENCY = parseInt(process.env.WORKER_CONCURRENCY || '50')
const DEFAULT_TOKEN      = process.env.TELEGRAM_BOT_TOKEN || ''
const CRON_INTERVAL_MS   = parseInt(process.env.CRON_INTERVAL_MS   || '15000')
const API_INTERNAL_URL   = process.env.API_INTERNAL_URL   || 'http://dispops-api:3000'

// Delay de recheck quando a campanha está pausada (ms)
const PAUSE_RECHECK_MS = parseInt(process.env.PAUSE_RECHECK_MS || '5000')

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

/**
 * Verifica se a campanha está pausada.
 * Retorna true se a flag 'paused' existir no Redis.
 */
async function isCampaignPaused(campaignId) {
  if (!campaignId) return false
  return (await redis.exists(`dispops:campaign:${campaignId}:paused`)) === 1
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
//
// JS não suporta flag 'x' (verbose) nem regex literais multilinha.
// Usamos new RegExp() com array de strings para manter legibilidade.
//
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
//
// Loga o progresso nos marcos: 10%, 25%, 50%, 75%, 90%.
// Usa Redis NX para garantir que cada marco seja logado apenas uma vez,
// mesmo com múltiplos workers processando jobs em paralelo.
//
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

async function logCampaignEndIfDone(campaignId, botToken, startedAt) {
  if (!campaignId) return
  const doneKey = `dispops:campaign:${campaignId}:done`
  const already = await redis.set(doneKey, '1', 'NX', 'EX', 120)
  if (already !== 'OK') return

  // Se a campanha está pausada não finalizamos — ainda há trabalho pendente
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

  // ── Libera o bot lock para que outro disparo possa usar o bot ─────────────
  if (botToken) {
    await releaseBotLock(botToken, campaignId).catch(e =>
      log.error('WORKER', 'releaseBotLock falhou', { id: campaignId.slice(0, 8) + '…', erro: e.message })
    )
    log.info('WORKER', 'Bot lock liberado', {
      id:    campaignId.slice(0, 8) + '…',
      token: '…' + botToken.slice(-6),
    })
  }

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

    // ── Pausa: reagenda o job para daqui a PAUSE_RECHECK_MS ─────────────────
    // O job não é descartado nem contado — simplesmente volta para a fila
    // atrasado. Assim, ao retomar, todos os jobs pendentes são processados
    // normalmente sem precisar reenfileirar nada.
    if (await isCampaignPaused(campaignId)) {
      log.info('WORKER', 'Campanha pausada — reagendando job', {
        job:      job.id,
        campaign: campaignId.slice(0, 8) + '…',
        recheck:  Math.round(PAUSE_RECHECK_MS / 1000) + 's',
      })
      await job.moveToDelayed(Date.now() + PAUSE_RECHECK_MS, job.token)
      return { ok: false, paused: true }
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

    // Loga início da campanha apenas no primeiro job processado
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
      // Passa o botToken para que o lock seja liberado ao término da campanha
      await logCampaignEndIfDone(campaignId, tokenKey, data.startedAt)
    }
  },
  {
    connection:  makeRedis(),
    concurrency: WORKER_CONCURRENCY,
    stalledInterval: 30_000,
    maxStalledCount: 3,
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

// ── Inicia CRON ───────────────────────────────────────────────────────────────

setTimeout(runScheduledCampaigns, 5000)
setInterval(runScheduledCampaigns, CRON_INTERVAL_MS)

log.info('WORKER', 'CRON de agendamentos ativo', { intervalo: CRON_INTERVAL_MS / 1000 + 's' })
