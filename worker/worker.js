// worker/worker.js — worker de disparos para dispops
//
// Processo separado da API. O deploy sobe vários workers consumindo a MESMA
// fila BullMQ para escalar a concorrência, mas apenas UM pode rodar com
// CRON_ENABLED=true: os crons daqui não são idempotentes entre instâncias, e
// dois workers cronando ao mesmo tempo geram agendamento duplicado.
//
// Seções (cabeçalhos "// ── Nome ──"):
//   Envio    → AIMD (rate-limit adaptativo), cache de bot, reply markup,
//              tipos de mídia, envio ao Telegram, erros fatais
//   Ciclo    → contadores, progresso por milestone, log de início e finalização
//   Worker   → o processador de job propriamente dito
//   CRONs    → agendamentos, purge de dados antigos, avanço de teste A/B
//   Recovery → no boot, fecha campanhas cuja fila desapareceu ("zumbis")
//
// Pontos delicados, todos já responsáveis por incidente real:
//
//   - A finalização de campanha é quem libera a trava do bot e cria a próxima
//     ocorrência de uma série recorrente. Se ela não roda até o fim, a série
//     trava e o bot fica preso. Ver docs/runbook-agendamentos.md.
//
//   - O recovery de zumbi já finalizou campanha viva por engano quando o Redis
//     reiniciou e os jobs delayed sumiram. Mexer ali pede cuidado redobrado.
//
//   - O estado do AIMD é por token de bot, compartilhado entre campanhas. Uma
//     campanha que leva 429 derruba a velocidade de todas as outras daquele bot.
'use strict'

// ── Validação de variáveis obrigatórias no boot ──────────────────────────────
const REQUIRED_ENV = ['INTERNAL_KEY', 'API_INTERNAL_URL', 'REDIS_PASSWORD']
for (const key of REQUIRED_ENV) {
  if (!process.env[key]) {
    console.error(`❌ Variável de ambiente obrigatória não definida: ${key}`)
    process.exit(1)
  }
}

const { Worker, Queue: BullQueue } = require('bullmq')
const TelegramBot  = require('node-telegram-bot-api')
const { makeRedis, redis, releaseBotLock } = require('../shared/redis')
const db           = require('../shared/supabase')
const log          = require('../shared/log')
const crypto       = require('crypto')
const { withDisclaimer } = require('../shared/betCompliance')
const { sendToGroups } = require('../shared/groupSend')

// ── Configuração ──────────────────────────────────────────────────────────────

const WORKER_NAME        = process.env.WORKER_NAME        || `dispops-worker-${process.pid}`
const WORKER_CONCURRENCY = parseInt(process.env.WORKER_CONCURRENCY || '30')
const DEFAULT_TOKEN      = process.env.TELEGRAM_BOT_TOKEN || ''
const CRON_INTERVAL_MS   = parseInt(process.env.CRON_INTERVAL_MS   || '15000')
const API_INTERNAL_URL   = process.env.API_INTERNAL_URL   // obrigatório — validado no boot
const INTERNAL_KEY       = process.env.INTERNAL_KEY       // obrigatório — validado no boot
// URL pública (acessível pela internet) usada para montar o link de rastreamento
// de cliques nos botões. Opcional — se não configurada, o rastreamento fica
// automaticamente desligado e os botões saem com a URL original, sem quebrar nada.
const PUBLIC_BASE_URL    = (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '')

// Assina o link de rastreamento com o INTERNAL_KEY (segredo compartilhado com a API)
// pra que a rota /r/:campaignId/:contactId só aceite redirecionar links que o próprio
// worker gerou — evita que a rota pública vire um open redirect pra qualquer URL.
function signTrackingUrl(campaignId, contactId, target) {
  return crypto.createHmac('sha256', INTERNAL_KEY)
    .update(`${campaignId}:${contactId}:${target}`)
    .digest('hex')
    .slice(0, 16)
}

const PAUSE_POLL_MS      = parseInt(process.env.PAUSE_RECHECK_MS   || '3000')
const STUCK_FETCHING_MS  = parseInt(process.env.STUCK_FETCHING_MS  || String(5 * 60 * 1000))

// Timeout máximo de pausa: se a campanha não for retomada/cancelada nesse prazo,
// o worker sai do loop e o job é relançado como erro — evita slot de concorrência preso.
// Configurável via PAUSE_MAX_WAIT_MS (padrão: 10 minutos).
const PAUSE_MAX_WAIT_MS = parseInt(process.env.PAUSE_MAX_WAIT_MS || String(10 * 60 * 1000))

// Retenção de campanhas antigas: padrão 30 dias, configurável via env
const CAMPAIGN_RETENTION_DAYS = parseInt(process.env.CAMPAIGN_RETENTION_DAYS || '30')

// dops_sent_messages só serve pra viabilizar o botão "Apagar mensagens", que
// o Telegram já recusa depois de 48h — não faz sentido reter esses registros
// pelos mesmos 30 dias das campanhas. Retenção própria e bem mais curta
// (default 3 dias, uma folga sobre a janela de 48h) evita a tabela crescer
// à toa. Ver também a limpeza imediata em finalizeDeleteRunIfDone, que apaga
// os registros de uma campanha assim que o apagamento termina (o resumo já
// fica salvo em dops_campaigns.messages_deleted_*, então o detalhe por
// mensagem deixa de servir pra qualquer coisa nesse momento).
const SENT_MESSAGES_RETENTION_DAYS = parseInt(process.env.SENT_MESSAGES_RETENTION_DAYS || '3')

// Alertas de moderação já resolvidos (banido/timeout/dispensado) — um por
// mensagem detectada, não por pessoa, então acumula rápido num grupo grande
// e movimentado sem retenção própria. Mesmo padrão de 30 dias das
// campanhas por padrão; alerta PENDENTE nunca é apagado aqui, não importa
// a idade (ver purgeOldModFlags em shared/supabase.js).
const MOD_FLAGS_RETENTION_DAYS = parseInt(process.env.MOD_FLAGS_RETENTION_DAYS || '30')

// CRON de purge roda uma vez por dia (24h em ms)
const PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000

const CRON_ENABLED = (process.env.CRON_ENABLED ?? 'true') === 'true'

log.boot('WORKER', `${WORKER_NAME} iniciando`, {
  concurrency: WORKER_CONCURRENCY,
  cron:        CRON_ENABLED ? CRON_INTERVAL_MS / 1000 + 's' : 'DESATIVADO',
})

// ── Fila compartilhada (para leitura de contagens) ────────────────────────────
const sharedQueue = new BullQueue('dispops', { connection: makeRedis() })

// ── AIMD ────────────────────────────────────────────────────────────────────

const AIMD_MIN            = 1
const AIMD_MAX            = 30
const AIMD_STEP           = 1
const AIMD_FACTOR         = 0.5
const AIMD_INCREASE_EVERY = 10

// Debounce de log 429: só loga 1x a cada 10s por token para evitar spam
// com concorrência alta (30 workers recebendo 429 ao mesmo tempo)
const _429LoggedAt    = new Map()
const _429_DEBOUNCE_MS = 10_000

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
  await redis.set(rlKey(tokenKey, 'rate'),     clamped.toFixed(2), 'EX', 86400)
  await redis.set(rlKey(tokenKey, 'delay_ms'), delayMs,            'EX', 86400)
  return { rate: clamped, delayMs }
}

async function onSuccess(tokenKey) {
  const streak = await redis.incr(rlKey(tokenKey, 'ok_streak'))
  await redis.expire(rlKey(tokenKey, 'ok_streak'), 3600)
  if (streak % AIMD_INCREASE_EVERY === 0) {
    const cur = await getRate(tokenKey)
    if (cur < AIMD_MAX) {
      const { rate } = await setRate(tokenKey, cur + AIMD_STEP)
      // Debounce: só loga se nenhum worker logou nos últimos 10s para este token
      const aimdLogKey = `dispops:rl:${tokenKey}:aimd_logged`
      const logged = await redis.set(aimdLogKey, WORKER_NAME, 'NX', 'EX', 10)
      if (logged === 'OK') {
        log.rate('WORKER', 'AIMD ↑ taxa', {
          token: '…' + tokenKey.slice(-6),
          de:    cur.toFixed(1) + 'msg/s',
          para:  rate.toFixed(1) + 'msg/s',
        })
      }
    }
  }
}

async function on429(tokenKey, retryAfterSec) {
  const cur = await getRate(tokenKey)
  const { rate } = await setRate(tokenKey, cur * AIMD_FACTOR)
  await redis.set(rlKey(tokenKey, 'throttle'), '1', 'EX', retryAfterSec + 3)
  await redis.set(rlKey(tokenKey, 'ok_streak'), '0', 'EX', 3600)

  // Debounce: evita spam de log quando múltiplos workers recebem 429 simultaneamente
  const now  = Date.now()
  const last = _429LoggedAt.get(tokenKey) || 0
  if (now - last >= _429_DEBOUNCE_MS) {
    _429LoggedAt.set(tokenKey, now)
    log.warn('WORKER', 'AIMD ↓ rate limit 429 detectado', {
      token:  '…' + tokenKey.slice(-6),
      de:     cur.toFixed(1) + 'msg/s',
      para:   rate.toFixed(1) + 'msg/s',
      pausa:  retryAfterSec + 's',
    })
  }
}

async function isThrottled(tokenKey) {
  return (await redis.exists(rlKey(tokenKey, 'throttle'))) === 1
}

// Token bucket distribuído no Redis.
// Garante que no máximo `effectiveRps` mensagens sejam enviadas por segundo
// globalmente, independente de quantos workers/slots estão rodando em paralelo.
// Cada slot tenta reservar um token na janela de 1s atual.
// Se a janela estiver cheia, aguarda até a próxima janela com jitter para
// evitar thundering herd (todos acordando ao mesmo tempo).
async function waitForSlot(tokenKey, maxRps) {
  const aimdRaw = await redis.get(rlKey(tokenKey, 'rate'))
  const aimdRps = aimdRaw ? parseFloat(aimdRaw) : 10

  // Taxa efetiva = menor entre AIMD atual e cap configurado pelo usuário
  const effectiveRps = maxRps && maxRps > 0
    ? Math.min(aimdRps, maxRps)
    : aimdRps

  if (effectiveRps <= 0) return

  const MAX_WAIT_MS = 10_000 // 10s limite absoluto por slot
  const started     = Date.now()

  // Tenta reservar token na janela atual
  const windowKey = rlKey(tokenKey, `bucket:${Math.floor(Date.now() / 1000)}`)
  const count     = await redis.incr(windowKey)
  if (count === 1) await redis.expire(windowKey, 2)

  if (count <= Math.ceil(effectiveRps)) {
    // Token reservado — pode enviar agora
    return { delayed: false }
  }

  // Janela cheia — retorna sinal para o job se re-enfileirar
  // Isso libera o slot imediatamente em vez de bloquear esperando
  return { delayed: true }
}

// ── Bot cache ──────────────────────────────────────────────────────────────────

const botCache         = new Map()
const botUsernameCache = new Map()
const botDomainCache   = new Map()

function getBot(token) {
  const t = token || DEFAULT_TOKEN
  if (!t) throw new Error('botToken ausente')
  if (!botCache.has(t)) botCache.set(t, new TelegramBot(t, { polling: false }))
  return botCache.get(t)
}

// Domínio de rastreamento próprio do bot (opcional) — cada bot pode ter o seu
// (ex: pra não expor relação entre bots diferentes no link do Telegram). Cai
// no PUBLIC_BASE_URL global se o bot não tiver um configurado.
async function getBotTrackingDomain(tokenKey) {
  if (botDomainCache.has(tokenKey)) return botDomainCache.get(tokenKey)
  let domain = PUBLIC_BASE_URL
  try {
    const dbBot = await db.getBotByToken(tokenKey)
    if (dbBot?.tracking_domain) domain = dbBot.tracking_domain.replace(/\/+$/, '')
  } catch { /* mantém o fallback global */ }
  botDomainCache.set(tokenKey, domain)
  return domain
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

async function buildReplyMarkup(bot, tokenKey, buttons, botUsername = null, campaignId = null, chatId = null, trackClicks = false) {
  const btns = normalizeButtons(buttons)
  if (!btns.length) return null
  // Usa username do job data primeiro — evita chamada à API do Telegram
  const username = botUsername || await getBotUsername(bot, tokenKey)
  // Domínio próprio do bot, se configurado, senão o PUBLIC_BASE_URL global.
  const baseUrl = trackClicks ? await getBotTrackingDomain(tokenKey) : ''
  // Só rastreia se a campanha pediu (trackClicks) E há uma URL base configurada.
  // Sem isso, comportamento idêntico ao de sempre — link original, sem hop nenhum.
  const canTrack = trackClicks && !!baseUrl && !!campaignId && !!chatId
  const row = []
  for (const b of btns) {
    if (b.type === 'url') {
      const url = canTrack
        ? `${baseUrl}/r/${campaignId}/${chatId}?to=${encodeURIComponent(b.value)}&btn=${encodeURIComponent(b.text || '')}&sig=${signTrackingUrl(campaignId, chatId, b.value)}`
        : b.value
      row.push({ text: b.text, url })
    } else if (b.type === 'start') {
      if (!username) continue
      row.push({ text: b.text, url: `https://t.me/${username}?start=${encodeURIComponent(b.value)}` })
    }
  }
  if (!row.length) return null
  return { inline_keyboard: row.map(btn => [btn]) }
}

// ── Cancelamento e Pausa ──────────────────────────────────────────────────────────

async function isCampaignCanceled(campaignId) {
  if (!campaignId) return false
  return (await redis.exists(`dispops:campaign:${campaignId}:canceled`)) === 1
}

async function isCampaignPaused(campaignId) {
  if (!campaignId) return false
  return (await redis.exists(`dispops:campaign:${campaignId}:paused`)) === 1
}

/**
 * Aguarda enquanto a campanha estiver pausada.
 * Sai imediatamente se: campanha cancelada, retomada, ou PAUSE_MAX_WAIT_MS atingido.
 * O timeout evita que um slot de concorrência fique preso indefinidamente caso
 * a chave Redis expire sem um resume/cancel explícito (ex: falha de rede, restart).
 * Quando o timeout estoura, lança um erro para que o BullMQ reencaminhe o job.
 */
async function waitWhilePaused(campaignId) {
  if (!await isCampaignPaused(campaignId)) return

  log.info('WORKER', 'Campanha pausada — aguardando retomada', {
    worker:   WORKER_NAME,
    campaign: campaignId.slice(0, 8) + '…',
    poll:     PAUSE_POLL_MS / 1000 + 's',
    timeout:  PAUSE_MAX_WAIT_MS / 1000 + 's',
  })

  const deadline = Date.now() + PAUSE_MAX_WAIT_MS

  while (true) {
    if (await isCampaignCanceled(campaignId)) {
      log.info('WORKER', 'Campanha cancelada durante pausa — abortando job', {
        worker:   WORKER_NAME,
        campaign: campaignId.slice(0, 8) + '…',
      })
      return
    }

    if (!await isCampaignPaused(campaignId)) {
      log.info('WORKER', 'Campanha retomada — continuando envio', {
        worker:   WORKER_NAME,
        campaign: campaignId.slice(0, 8) + '…',
      })
      return
    }

    if (Date.now() >= deadline) {
      log.warn('WORKER', 'Timeout de pausa atingido — relançando job', {
        worker:   WORKER_NAME,
        campaign: campaignId.slice(0, 8) + '…',
        timeout:  PAUSE_MAX_WAIT_MS / 1000 + 's',
      })
      throw Object.assign(
        new Error(`Pausa excedeu o limite de ${PAUSE_MAX_WAIT_MS / 1000}s — job relançado`),
        { _pauseTimeout: true }
      )
    }

    await new Promise(r => setTimeout(r, PAUSE_POLL_MS))
  }
}

// ── Contadores ────────────────────────────────────────────────────────────────────

async function incCampaign(campaignId, field) {
  if (!campaignId) return
  const key = `dispops:campaign:${campaignId}:counters`
  await redis.hincrby(key, field, 1)
  await redis.expire(key, 86400 * 7)
}

async function getCounters(campaignId) {
  const raw = await redis.hgetall(`dispops:campaign:${campaignId}:counters`)
  return {
    sent:     parseInt(raw?.sent     || 0),
    failed:   parseInt(raw?.failed   || 0),
    canceled: parseInt(raw?.canceled || 0),
  }
}

// ── Parse mode ───────────────────────────────────────────────────────────────────

function resolveParseMode(payload, text, caption) {
  if (payload.parseMode) return payload.parseMode
  const content = text || caption || ''
  if (/<[bius]>|<\/[bius]>|<code>|<a\s/i.test(content)) return 'HTML'
  if (/\*\*|__| \[.+\]\(/.test(content)) return 'Markdown'
  return undefined
}

// ── Erros fatais do Telegram ──────────────────────────────────────────────────────────

// Erros que indicam especificamente que o USUÁRIO bloqueou o bot ou desativou a conta
// (subconjunto de FATAL_REGEX — usado para marcar status='bloqueado' no dops_contacts)
const BLOCKED_USER_REGEX = new RegExp(
  [
    'blocked\\s+by\\s+the\\s+user',
    'user\\s+is\\s+deactivated',
    'bot\\s+was\\s+blocked',
  ].join('|'),
  'i'
)

function isBlockedUserError(err) {
  const msg  = err?.message || ''
  const desc = err?.response?.body?.description || err?.response?.description || ''
  return BLOCKED_USER_REGEX.test(msg) || BLOCKED_USER_REGEX.test(desc)
}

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
    "can't\\s+initiate\\s+conversation",
    'cannot\\s+initiate\\s+conversation',
    'user\\s+not\\s+found',
    'bot\\s+was\\s+blocked',
    'Forbidden:',
    'USER_BOT_TO_BOT_DISABLED',
    'bot_to_bot',
    "can't\\s+parse\\s+entities",
    'Unsupported\\s+start\\s+tag',
  ].join('|'),
  'i'
)

function isFatalTelegramError(err) {
  const msg  = err?.message || ''
  const desc = err?.response?.body?.description || err?.response?.description || ''
  return FATAL_REGEX.test(msg) || FATAL_REGEX.test(desc)
}

// ── Tipos de mídia ──────────────────────────────────────────────────────────────────

const MEDIA_CAPS = {
  text:       { caption: false, markup: true,  fileReq: false },
  photo:      { caption: true,  markup: true,  fileReq: true  },
  video:      { caption: true,  markup: true,  fileReq: true  },
  audio:      { caption: true,  markup: true,  fileReq: true  },
  voice:      { caption: true,  markup: true,  fileReq: true  },
  document:   { caption: true,  markup: true,  fileReq: true  },
  animation:  { caption: true,  markup: true,  fileReq: true  },
  video_note: { caption: false, markup: true,  fileReq: true  },
}

// withDisclaimer (advertência obrigatória, Portaria SPA/MF nº 1.964/2026) vem
// de shared/betCompliance — anexada automaticamente a TODA mensagem enviada,
// seja disparo imediato, agendado, sequência ou teste A/B: este é o único
// ponto real de saída pro Telegram (sendTelegram), então cobre todos os
// caminhos sem precisar duplicar em cada rota.
let warnedVideoNoteOnce = false

function escapeHtmlEntities(s) {
  return (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// ── Envio Telegram ────────────────────────────────────────────────────────────────

async function sendTelegram(bot, tokenKey, payload) {
  if (await isCampaignCanceled(payload.campaignId)) return { ok: true, canceled: true }

  const chatId    = payload.chatId
  if (!chatId) throw new Error('chatId ausente')

  // Verificação de bloqueio (ver "Só verificar" em Campanhas, disparado com
  // contactStatuses=['bloqueado']) — não entrega NENHUM conteúdo pro contato,
  // só confirma se ele ainda tem o bot bloqueado. sendChatAction ("digitando...")
  // é a ação mais leve da API do Telegram que ainda gera o mesmo erro de
  // "blocked by the user" que um sendMessage geraria, sem criar mensagem
  // nenhuma no histórico da conversa nem precisar de conteúdo/advertência —
  // não tem o que anexar numa mensagem que nunca existiu. O restante do fluxo
  // (detecção de bloqueio, atualização de status) é idêntico ao de um envio
  // normal, só o que sai pro Telegram que muda.
  if (payload.probeOnly) {
    await bot.sendChatAction(chatId, 'typing')
    return { ok: true, messageId: null }
  }

  const text      = payload.text
  const caption   = payload.caption
  const fileType  = String(payload.fileType || '').toLowerCase()
  const fileUrl   = String(payload.fileUrl  || '').trim()
  const parseMode = resolveParseMode(payload, text, caption)

  const caps = MEDIA_CAPS[fileType] || MEDIA_CAPS.text

  if (caps.fileReq && !fileUrl) {
    throw Object.assign(
      new Error(`fileUrl ausente para fileType="${fileType}"`),
      { _forceFatal: true }
    )
  }

  const reply_markup = caps.markup
    ? await buildReplyMarkup(bot, tokenKey, payload.buttons, payload.botUsername || null, payload.campaignId, chatId, !!payload.trackClicks)
    : null

  const baseOpts = {}
  if (parseMode)    baseOpts.parse_mode   = parseMode
  if (reply_markup) baseOpts.reply_markup = reply_markup

  // Anexa a advertência obrigatória à mensagem que efetivamente sai — texto
  // puro na sendMessage, e no caption pra tipos de mídia que suportam. Vídeo
  // circular (video_note) não tem NENHUM campo de texto/legenda no Telegram —
  // não tem como anexar nada ali, então só registramos o aviso.
  //
  // Ela vai sempre em <i>, o que exige parse_mode HTML. Se a mensagem
  // original NÃO ia como HTML (parseMode null/Markdown), os valores de lead
  // ({first_name} etc.) foram substituídos SEM escapar (enqueueCampaign em
  // api/server.js só escapa quando pm === 'HTML') — um nome de lead com "&"
  // ou "<" quebraria o parse do Telegram se a gente forçasse HTML por cima
  // sem tratar isso. Por isso escapamos o texto base primeiro nesse caso, e
  // só então anexamos a tag.
  const wasHtml = parseMode === 'HTML'
  const escapeIfNeeded = wasHtml ? (s) => s : escapeHtmlEntities
  const textToSend  = withDisclaimer(escapeIfNeeded(text))
  const captionText = withDisclaimer(escapeIfNeeded(caption || text || ''))

  // Não afeta video_note (não manda texto/legenda algum, ver MEDIA_CAPS).
  if (fileType !== 'video_note') baseOpts.parse_mode = 'HTML'

  const mediaOpts = caps.caption
    ? { caption: captionText, ...baseOpts }
    : { ...baseOpts }

  if (fileType === 'video_note' && !warnedVideoNoteOnce) {
    warnedVideoNoteOnce = true
    log.warn('WORKER', 'Conformidade: vídeo circular não suporta legenda — advertência obrigatória não pôde ser anexada a esse tipo de mídia', {})
  }

  // Captura o retorno de cada bot.send* — cada um traz message_id, usado só
  // pra permitir apagar a mensagem depois (ver recordSentMessage no chamador).
  // Não muda nenhum comportamento de envio existente: são as mesmas chamadas
  // de sempre, só que agora guardamos o valor que já vinha sendo descartado.
  let sentMsg
  switch (fileType) {
    case 'text':
      sentMsg = await bot.sendMessage(chatId, textToSend, baseOpts)
      break
    case 'photo':
      sentMsg = await bot.sendPhoto(chatId, fileUrl, mediaOpts)
      break
    case 'video':
      sentMsg = await bot.sendVideo(chatId, fileUrl, mediaOpts)
      break
    case 'audio':
      sentMsg = await bot.sendAudio(chatId, fileUrl, mediaOpts)
      break
    case 'voice':
      sentMsg = await bot.sendVoice(chatId, fileUrl, mediaOpts)
      break
    case 'document':
      sentMsg = await bot.sendDocument(chatId, fileUrl, mediaOpts)
      break
    case 'animation':
      sentMsg = await bot.sendAnimation(chatId, fileUrl, mediaOpts)
      break
    case 'video_note':
      sentMsg = await bot.sendVideoNote(chatId, fileUrl, reply_markup ? { reply_markup } : {})
      break
    default:
      log.warn('WORKER', `Tipo de mídia desconhecido: "${fileType}" — enviando como texto`)
      sentMsg = await bot.sendMessage(chatId, textToSend, baseOpts)
  }

  return { ok: true, messageId: sentMsg?.message_id ?? null }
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

// ── Log início de campanha ─────────────────────────────────────────────────────────────

async function logCampaignStart(campaignId) {
  if (!campaignId) return
  try {
    const key = `dispops:campaign:${campaignId}:started_log`
    const set = await redis.set(key, '1', 'NX', 'EX', 86400)
    if (set === 'OK') {
      // Salva o timestamp real de início (primeiro job processado) para cálculo de duração
      await redis.set(`dispops:campaign:${campaignId}:real_start`, Date.now(), 'EX', 86400)
      const metaRaw = await redis.get(`dispops:campaign:${campaignId}:eta_meta`)
      const meta    = metaRaw ? JSON.parse(metaRaw) : {}
      log.campaign('WORKER', 'Campanha iniciada', {
        id:     campaignId.slice(0, 8) + '…',
        leads:  meta.total || '?',
        rate:   (meta.rps || '?') + 'msg/s',
        maxRps: meta.maxRps ? meta.maxRps + 'msg/s (cap)' : 'sem cap',
        worker: WORKER_NAME,
      })
    }
  } catch { /* não bloqueia */ }
}

// ── Log/finalização fim de campanha ───────────────────────────────────────────────

async function logCampaignEndIfDone(campaignId, startedAt, jobBotToken) {
  if (!campaignId) return
  const doneKey = `dispops:campaign:${campaignId}:done`
  const already = await redis.set(doneKey, WORKER_NAME, 'NX', 'EX', 120)
  if (already !== 'OK') return

  if (await isCampaignPaused(campaignId)) {
    await redis.del(doneKey)
    return
  }

  // Verifica se todos os jobs foram processados usando os contadores Redis
  try {
    const metaRaw = await redis.get(`dispops:campaign:${campaignId}:eta_meta`)

    // Se eta_meta não existe ainda, a campanha ainda está sendo enfileirada — aguarda
    if (!metaRaw) {
      await redis.del(doneKey)
      return
    }

    const meta  = JSON.parse(metaRaw)
    const total = meta.total || 0

    if (total > 0) {
      const { sent, failed, canceled } = await getCounters(campaignId)
      const done = sent + failed + canceled
      if (done < total) {
        await redis.del(doneKey)
        return
      }
    }
  } catch (e) {
    log.error('WORKER', 'logCampaignEndIfDone: erro ao checar contadores', { erro: e.message })
    await redis.del(doneKey)
    return
  }

  const { sent, failed, canceled } = await getCounters(campaignId)
  const status = canceled > 0 && sent === 0 ? 'canceled' : 'completed'
  // Usa o timestamp real de início (salvo quando o primeiro job foi processado)
  // em vez do startedAt do job (que é o momento do enfileiramento)
  const realStartRaw = await redis.get(`dispops:campaign:${campaignId}:real_start`).catch(() => null)
  const realStart    = realStartRaw ? parseInt(realStartRaw) : (startedAt || Date.now())
  const durationSec  = Math.round((Date.now() - realStart) / 1000)

  const dur = durationSec < 60
    ? durationSec + 's'
    : Math.floor(durationSec / 60) + 'm ' + (durationSec % 60) + 's'

  const total      = sent + failed + canceled
  const successPct = total > 0 ? Math.round((sent / total) * 100) : 0

  // Marca como 'bloqueado' no dops_contacts todos os leads que bloquearam o bot
  // ou desativaram a conta durante esta campanha — evita que sejam disparados
  // novamente em campanhas futuras. Processado em lote ao final para não
  // sobrecarregar o Supabase durante o dispatch.
  try {
    const blockedKey = `dispops:campaign:${campaignId}:blocked_users`
    const blockedIds = await redis.smembers(blockedKey)
    if (blockedIds.length > 0) {
      const bot = jobBotToken ? await db.getBotByToken(jobBotToken) : null
      if (bot?.workspace_id) {
        const rows = blockedIds
          .filter(id => /^\d+$/.test(id))
          .map(id => ({
            user_id:      parseInt(id),
            workspace_id: parseInt(bot.workspace_id),
            status:       'bloqueado',
          }))
        const CHUNK = 500
        for (let i = 0; i < rows.length; i += CHUNK) {
          await db.upsertContacts(rows.slice(i, i + CHUNK)).catch(e =>
            log.error('WORKER', 'Erro ao marcar contatos bloqueados', { erro: e.message })
          )
        }
        log.info('WORKER', 'Contatos marcados como bloqueados', {
          id:         campaignId.slice(0, 8) + '…',
          quantidade: rows.length,
        })
      }
      await redis.del(blockedKey)
    }
  } catch (e) {
    log.error('WORKER', 'Erro ao processar blocked_users', { erro: e.message })
  }

  // Reengajamento: contatos que estavam 'bloqueado' e receberam mensagem com
  // sucesso nesta campanha voltam para 'frio' — sinal de que voltaram a
  // interagir com o bot.
  try {
    const reengageFlagKey = `dispops:campaign:${campaignId}:reengage`
    const reengagedKey    = `dispops:campaign:${campaignId}:reengaged_users`
    const reengagedIds    = await redis.smembers(reengagedKey)
    if (reengagedIds.length > 0) {
      const bot = jobBotToken ? await db.getBotByToken(jobBotToken) : null
      if (bot?.workspace_id) {
        const validIds = reengagedIds.filter(id => /^\d+$/.test(id))
        const restored = await db.restoreContactsFromBlocked(validIds, bot.workspace_id).catch(e => {
          log.error('WORKER', 'Erro ao reverter contatos reengajados', { erro: e.message })
          return 0
        })
        log.info('WORKER', 'Contatos reengajados (bloqueado → status anterior)', {
          id:         campaignId.slice(0, 8) + '…',
          quantidade: restored,
        })
      }
      await redis.del(reengagedKey)
    }
    await redis.del(reengageFlagKey)
  } catch (e) {
    log.error('WORKER', 'Erro ao processar reengaged_users', { erro: e.message })
  }

  // Sincroniza os (chatId, message_id) acumulados durante o disparo pro
  // Supabase, em lote — permite apagar as mensagens dessa campanha depois
  // (até a janela de 48h da API do Telegram). Mesmo padrão de blocked/
  // reengaged_users acima: lê tudo do Redis, grava em chunks, limpa a chave.
  // Se der qualquer erro (inclusive tabela ainda não migrada), só loga —
  // nunca deve afetar o status/duração da campanha já calculados acima.
  try {
    const sentMsgKey = `dispops:campaign:${campaignId}:sent_messages`
    const rawEntries = await redis.lrange(sentMsgKey, 0, -1)
    if (rawEntries.length > 0) {
      const entries = rawEntries
        .map(s => { try { return JSON.parse(s) } catch { return null } })
        .filter(Boolean)
      const CHUNK = 500
      let inserted = 0
      for (let i = 0; i < entries.length; i += CHUNK) {
        const n = await db.insertSentMessages(campaignId, entries.slice(i, i + CHUNK)).catch(e => {
          log.error('WORKER', 'Erro ao gravar sent_messages', { erro: e.message })
          return 0
        })
        inserted += n
      }
      log.info('WORKER', 'Mensagens enviadas registradas (permite apagar depois)', {
        id: campaignId.slice(0, 8) + '…', quantidade: inserted,
      })
    }
    await redis.del(sentMsgKey)
  } catch (e) {
    log.error('WORKER', 'Erro ao processar sent_messages', { erro: e.message })
  }

  if (status === 'completed') {
    log.ok('WORKER', 'Campanha concluída', {
      id:        campaignId.slice(0, 8) + '…',
      enviados:  sent,
      falhas:    failed,
      sucesso:   successPct + '%',
      duracao:   dur,
      worker:    WORKER_NAME,
    })
  } else {
    log.warn('WORKER', 'Campanha cancelada', {
      id:       campaignId.slice(0, 8) + '…',
      enviados: sent,
      falhas:   failed,
      duracao:  dur,
      worker:   WORKER_NAME,
    })
  }

  await db.finalizeCampaign(campaignId, { sent, failed, canceled, status, durationSec })
  await db.finalizeScheduled(campaignId, status).catch(e =>
    log.error('WORKER', 'finalizeScheduled falhou', { id: campaignId.slice(0, 8) + '…', erro: e.message })
  )

  // Libera o bot lock — usa token do job se disponível, senão busca do Supabase
  let tokenToRelease = jobBotToken || DEFAULT_TOKEN
  if (!tokenToRelease) {
    try {
      const camp = await db.getCampaign(campaignId)
      tokenToRelease = camp?.bot_token || ''
    } catch {}
  }
  if (tokenToRelease) {
    await releaseBotLock(tokenToRelease, campaignId).catch(e =>
      log.error('WORKER', 'releaseBotLock falhou na finalização', { erro: e.message })
    )
  } else {
    log.warn('WORKER', 'releaseBotLock ignorado — token ausente', { id: campaignId.slice(0, 8) + '…' })
  }

  await rescheduleAfterCampaignEnd(campaignId, status)

  await redis.del(`dispops:campaign:${campaignId}:counters`)
}

// Chamada em toda finalização de campanha (conclusão normal em
// logCampaignEndIfDone e recuperação de campanha zumbi no boot em
// recoverZombieCampaigns) — garante que uma série recorrente sempre ganha
// sua próxima ocorrência, não importa por qual caminho a campanha terminou.
async function rescheduleAfterCampaignEnd(campaignId, status) {
  const lockKey = `dispops:reschedule_lock:${campaignId}`
  const lock    = await redis.set(lockKey, WORKER_NAME, 'NX', 'EX', 60).catch(() => null)
  if (lock !== 'OK') return

  const rescheduled = await db.rescheduleIfRecurring(campaignId).catch(e => {
    log.error('WORKER', 'rescheduleIfRecurring falhou', { campaign: campaignId.slice(0, 8) + '…', erro: e.message })
    return null
  })

  // FIX: se a campanha foi cancelada mid-dispatch (usuário cancelou o envio em andamento,
  // ou o worker reiniciou no meio de um disparo grande e a campanha virou zumbi),
  // rescheduleIfRecurring pula por causa do status 'canceled' — mas a série deve continuar.
  // Usamos rescheduleFromCanceled como fallback para garantir a próxima ocorrência.
  if (!rescheduled && status === 'canceled') {
    try {
      const sc = await db.getScheduledByCampaignId(campaignId)
      if (sc && sc.is_recurring) {
        await db.rescheduleFromCanceled(sc).catch(e =>
          log.warn('WORKER', 'rescheduleFromCanceled falhou', { campaign: campaignId.slice(0, 8) + '…', erro: e.message })
        )
      }
    } catch (e) {
      log.error('WORKER', 'Erro ao buscar agendamento para reagendar', { campaign: campaignId.slice(0, 8) + '…', erro: e.message })
    }
  }
}

// ── Worker principal ──────────────────────────────────────────────────────────────

// Job de apagar uma mensagem já enviada (botão "Apagar mensagens dessa
// campanha" no histórico). Reaproveita o MESMO rate limiter por token do
// envio normal (waitForSlot/onSuccess/on429/isThrottled são só funções do
// tokenKey, sem nenhum estado de campanha) — importante porque o limite é
// da API do Telegram por bot, não por fila, então uma campanha nova
// disparando no mesmo bot enquanto mensagens antigas ainda estão sendo
// apagadas precisa competir pelo mesmo orçamento de requisições.
// Deliberadamente SEM nenhuma lógica de campanha (sem incCampaign, sem
// logCampaignProgress, sem blocked/reengage) — é um job completamente à
// parte do pipeline de envio.
// Verifica se o apagamento de mensagens dessa campanha terminou (todos os
// jobs já contaram como apagado ou falho) e, se sim, grava o resultado final
// no histórico — uma vez só, protegido por lock no Redis (mesmo padrão do
// doneKey em logCampaignEndIfDone). É esse registro permanente no Supabase,
// não o progresso em memória do navegador de quem clicou, que dá respaldo
// visual de que a campanha foi apagada — sobrevive a reload e aparece pra
// qualquer usuário que abra a tela depois.
async function finalizeDeleteRunIfDone(requestId) {
  try {
    const total = await redis.get(`dispops:delete:${requestId}:total`)
    if (!total) return
    const totalN    = parseInt(total)
    const counters  = await redis.hgetall(`dispops:delete:${requestId}:counters`)
    const deleted   = parseInt(counters?.deleted || 0)
    const failed    = parseInt(counters?.failed  || 0)
    if (deleted + failed < totalN) return

    const lockKey  = `dispops:delete:${requestId}:persisted`
    const acquired = await redis.set(lockKey, WORKER_NAME, 'NX', 'EX', 3600)
    if (acquired !== 'OK') return

    const deletedBy = await redis.get(`dispops:delete:${requestId}:by`).catch(() => null)
    await db.markMessagesDeleted(requestId, { deletedCount: deleted, failedCount: failed, deletedBy })
    log.info('WORKER', 'Apagamento de mensagens concluído e registrado no histórico', {
      id: requestId.slice(0, 8) + '…', apagadas: deleted, falhas: failed,
    })

    // O resumo acima já cobre tudo que o histórico precisa mostrar — o
    // detalhe por (chat_id, message_id) não serve mais pra nada depois
    // disso, então limpa já em vez de esperar a purge diária.
    await db.deleteSentMessagesForCampaign(requestId).catch(e =>
      log.error('WORKER', 'Erro ao limpar sent_messages pós-apagamento', { erro: e.message })
    )
  } catch (e) {
    log.error('WORKER', 'Erro ao finalizar apagamento de mensagens', { erro: e.message })
  }
}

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
        ?? err?.response?.parameters?.retry_after
        ?? 30
      await on429(tokenKey, retryAfterSec)
      const delayMs = (retryAfterSec + 3) * 1000 + Math.floor(Math.random() * 10000)
      await job.moveToDelayed(Date.now() + delayMs, job.token)
      return { ok: false, throttled: true }
    }
    // Falha permanente pra essa mensagem específica (já apagada, mais de 48h,
    // chat não encontrado etc.) — não bloqueia as outras, só conta como
    // "não foi possível apagar essa".
    await redis.hincrby(`dispops:delete:${requestId}:counters`, 'failed', 1)
    await finalizeDeleteRunIfDone(requestId)
    return { ok: false, error: msg }
  }
}

const worker = new Worker(
  'dispops',
  async (job) => {
    if (job.name === 'delete_message') return await handleDeleteMessageJob(job)

    const data       = job.data
    const campaignId = data.campaignId
    const tokenKey   = data.botToken || DEFAULT_TOKEN || ''
    const maxRps     = data.maxRps || null

    if (await isCampaignCanceled(campaignId)) {
      await incCampaign(campaignId, 'canceled')
      return { ok: true, canceled: true }
    }

    await waitWhilePaused(campaignId)

    if (await isCampaignCanceled(campaignId)) {
      await incCampaign(campaignId, 'canceled')
      return { ok: true, canceled: true }
    }

    if (await isThrottled(tokenKey)) {
      const ttl     = await redis.pttl(rlKey(tokenKey, 'throttle'))
      const delayMs = ttl > 0 ? ttl + 500 : 30_000
      // Jitter para distribuir os retornos dos jobs throttled
      const throttleJitter = Math.floor(Math.random() * 5000)
      log.warn('WORKER', 'Token throttled — reagendando job', {
        job:   job.id,
        token: '…' + tokenKey.slice(-6),
        delay: Math.round((delayMs + throttleJitter) / 1000) + 's',
      })
      await job.moveToDelayed(Date.now() + delayMs + throttleJitter, job.token)
      return { ok: false, throttled: true }
    }

    const slot = await waitForSlot(tokenKey, maxRps)
    if (slot?.delayed) {
      // Janela cheia — re-enfileira com delay curto + jitter, libera o slot
      const msUntilNext = 1000 - (Date.now() % 1000)
      const jitter = Math.floor(Math.random() * 500)
      await job.moveToDelayed(Date.now() + msUntilNext + jitter, job.token)
      return { ok: false, rateDelayed: true }
    }
    await logCampaignStart(campaignId)

    const bot = getBot(data.botToken)

    try {
      const r = await sendTelegram(bot, tokenKey, data)

      if (r?.canceled) {
        await incCampaign(campaignId, 'canceled')
        return r
      }

      // Guarda (chatId, message_id) pra permitir apagar a mensagem depois —
      // ver botão "Apagar mensagens" no histórico. Só acumula em Redis (mesmo
      // padrão de :blocked_users/:reengaged_users), sincroniza pro Supabase
      // em lote na finalização. Isolado de propósito com .catch() próprio:
      // uma falha aqui NUNCA pode ser confundida com falha de envio — a
      // mensagem já foi entregue, só a marcação de "pode apagar" é best-effort.
      // IMPORTANTE: precisa rodar ANTES de incCampaign — com concurrency > 1,
      // o incCampaign de UM job pode fazer o contador bater o total e outro
      // job (já terminado) disparar logCampaignEndIfDone concorrentemente,
      // que lê e limpa essa lista do Redis. Se o rpush deste job ainda não
      // tivesse rodado nesse instante, essa mensagem ficaria de fora do lote
      // gravado no Supabase — apagável apenas via reenvio, não pelo botão.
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
      await onSuccess(tokenKey)
      await logCampaignProgress(campaignId)

      // Reengajamento: se esta campanha dispara só para 'bloqueado' e o envio
      // teve sucesso, o lead voltou a receber mensagens — acumula para
      // reverter o status para 'frio' em lote ao final da campanha.
      const isReengage = await redis.get(`dispops:campaign:${campaignId}:reengage`)
      if (isReengage) {
        await redis.sadd(`dispops:campaign:${campaignId}:reengaged_users`, String(data.chatId))
      }

      return r

    } catch (err) {
      const msg = err?.message || String(err)

      const is429 =
        err?.response?.statusCode === 429 ||
        /too many requests/i.test(msg)

      if (is429) {
        const retryAfterSec = err?.response?.body?.parameters?.retry_after
          ?? err?.response?.parameters?.retry_after
          ?? 30
        await on429(tokenKey, retryAfterSec)
        // Jitter aleatório (0-10s) para evitar que todos os slots voltem ao mesmo tempo
        const jitter  = Math.floor(Math.random() * 10000)
        const delayMs = (retryAfterSec + 3) * 1000 + jitter
        await job.moveToDelayed(Date.now() + delayMs, job.token)
        return { ok: false, throttled: true }
      }

      if (err?._forceFatal || isFatalTelegramError(err)) {
        // Se o usuário bloqueou o bot ou desativou a conta, acumula separadamente
        // para atualizar o status no dops_contacts ao final da campanha (evita
        // que esses leads continuem sendo disparados em campanhas futuras)
        if (isBlockedUserError(err)) {
          await redis.sadd(`dispops:campaign:${campaignId}:blocked_users`, String(data.chatId))
        }
        await incCampaign(campaignId, 'failed')
        // Conta falhas fatais só para logar em lote a cada 500 (evita spam de log).
        // É um contador com TTL, não uma lista: até 09/2026 isto era um RPUSH de
        // todos os chatId numa chave `:failures` que nunca era lida de volta (só
        // LLEN, para contar) nem apagada no fim da campanha — uma lista por
        // campanha acumulando em RAM no Redis para sempre. Chave nova de
        // propósito: INCR numa chave que já existe como lista daria WRONGTYPE.
        const failKey   = `dispops:campaign:${campaignId}:fatal_count`
        const failCount = await redis.incr(failKey)
        if (failCount === 1) await redis.expire(failKey, 86400 * 7)
        const batchKey  = `dispops:campaign:${campaignId}:fatal_batch_log`
        const nextBatch = Math.floor(failCount / 500) * 500
        if (nextBatch > 0) {
          const logged = await redis.set(batchKey + ':' + nextBatch, '1', 'NX', 'EX', 86400)
          if (logged === 'OK') {
            log.warn('WORKER', `${nextBatch} leads ignorados (erros fatais)`, {
              id:     campaignId.slice(0, 8) + '…',
              motivo: msg.slice(0, 60),
            })
          }
        }
        return { ok: false, fatal: true, error: msg }
      }

      log.error('WORKER', 'Erro inesperado no job', {
        job:       job.id,
        chatId:    data.chatId,
        erro:      msg.slice(0, 100),
        tentativa: job.attemptsMade + 1,
        worker:    WORKER_NAME,
      })
      throw err

    } finally {
      // Passa data.botToken diretamente — evita query ao Supabase no caminho crítico
      await logCampaignEndIfDone(campaignId, data.startedAt, data.botToken)
    }
  },
  {
    connection:      makeRedis(),
    concurrency:     WORKER_CONCURRENCY,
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

worker.on('failed', async (job, err) => {
  const msg = err?.message || ''
  const is429   = /too many requests/i.test(msg) || err?.response?.statusCode === 429
  const isFatal = isFatalTelegramError(err) || err?._forceFatal

  if (!is429 && !isFatal) {
    // Erro inesperado que esgotou retentativas — incrementa failed e verifica conclusão
    const campaignId = job?.data?.campaignId
    if (campaignId) {
      await incCampaign(campaignId, 'failed').catch(() => {})
      await logCampaignEndIfDone(campaignId, job?.data?.startedAt, job?.data?.botToken).catch(() => {})
    }
    log.error('WORKER', 'Job falhou definitivamente', {
      job:        job?.id,
      erro:       msg.slice(0, 100),
      tentativas: job?.attemptsMade,
      worker:     WORKER_NAME,
    })
  }
})

worker.on('error', err => {
  // 'Missing lock for job' é ruído interno do BullMQ quando um job é movido
  // para delayed/finished por outro processo com concorrência alta — não é erro real
  if (/Missing lock for job/i.test(err?.message || '')) return
  log.error('WORKER', 'Erro interno do worker BullMQ', { erro: err.message, worker: WORKER_NAME })
})

// ── Rede de segurança contra crash ───────────────────────────────────────────────────────
// Evita que um erro assíncrono não tratado derrube o processo (e as campanhas em andamento)
// sem deixar rastro nos logs.
process.on('unhandledRejection', (reason) => {
  log.error('WORKER', 'unhandledRejection', { erro: reason instanceof Error ? reason.stack : String(reason), worker: WORKER_NAME })
})
process.on('uncaughtException', (err) => {
  log.error('WORKER', 'uncaughtException', { erro: err.stack || String(err), worker: WORKER_NAME })
})

// ── CRON: agendamentos ──────────────────────────────────────────────────────────────

const CRON_LOCK_KEY = 'dispops:cron:lock'
const CRON_LOCK_TTL = Math.ceil(CRON_INTERVAL_MS / 1000) + 5

async function acquireCronLock() {
  const result = await redis.set(CRON_LOCK_KEY, WORKER_NAME, 'NX', 'EX', CRON_LOCK_TTL)
  return result === 'OK'
}

async function runScheduledCampaigns() {
  const acquired = await acquireCronLock()
  if (!acquired) return

  try {
    const pending = await db.getPendingScheduled()
    if (!pending.length) return

    log.info('CRON', `${pending.length} agendamento(s) pendente(s)`, {
      ids:    pending.map(s => s.id.slice(0, 8) + '…').join(', '),
      worker: WORKER_NAME,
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

// ── CRON: purge de campanhas antigas ────────────────────────────────────────────

const PURGE_LOCK_KEY = 'dispops:cron:purge_lock'
const PURGE_LOCK_TTL = 25 * 60 * 60 // 25h em segundos

async function runCampaignPurge() {
  const lock = await redis.set(PURGE_LOCK_KEY, WORKER_NAME, 'NX', 'EX', PURGE_LOCK_TTL)
  if (lock !== 'OK') return

  try {
    const deleted = await db.purgeOldCampaigns(CAMPAIGN_RETENTION_DAYS)
    if (deleted > 0) {
      log.info('CRON', `🧹 Purge: ${deleted} campanha(s) com mais de ${CAMPAIGN_RETENTION_DAYS} dias removida(s)`, {
        worker:    WORKER_NAME,
        retencao:  CAMPAIGN_RETENTION_DAYS + ' dias',
      })
    }
    const deletedClicks = await db.purgeOldClicks(CAMPAIGN_RETENTION_DAYS)
    if (deletedClicks > 0) {
      log.info('CRON', `🧹 Purge: ${deletedClicks} clique(s) com mais de ${CAMPAIGN_RETENTION_DAYS} dias removido(s)`, {
        worker:    WORKER_NAME,
        retencao:  CAMPAIGN_RETENTION_DAYS + ' dias',
      })
    }
    const deletedScheduled = await db.purgeOldScheduled(CAMPAIGN_RETENTION_DAYS)
    if (deletedScheduled > 0) {
      log.info('CRON', `🧹 Purge: ${deletedScheduled} agendamento(s) encerrado(s) com mais de ${CAMPAIGN_RETENTION_DAYS} dias removido(s)`, {
        worker:    WORKER_NAME,
        retencao:  CAMPAIGN_RETENTION_DAYS + ' dias',
      })
    }
    const deletedSentMessages = await db.purgeOldSentMessages(SENT_MESSAGES_RETENTION_DAYS)
    if (deletedSentMessages > 0) {
      log.info('CRON', `🧹 Purge: ${deletedSentMessages} registro(s) de mensagem enviada com mais de ${SENT_MESSAGES_RETENTION_DAYS} dia(s) removido(s)`, {
        worker:    WORKER_NAME,
        retencao:  SENT_MESSAGES_RETENTION_DAYS + ' dia(s)',
      })
    }
    // Consolida os banimentos no resumo diário permanente ANTES do purge apagar
    // as flags antigas. Janela curta (14d) << retenção (30d), então cada dia é
    // gravado no resumo enquanto suas flags ainda existem; dias já consolidados
    // não são tocados e sobrevivem ao purge. Ver rollupModBanSummary.
    const resumoBanimentos = await db.rollupModBanSummary(14)
    if (resumoBanimentos > 0) {
      log.info('CRON', `🧮 Resumo de banimentos consolidado: ${resumoBanimentos} linha(s) (dia/motivo/origem)`, {
        worker: WORKER_NAME,
      })
    }
    const deletedModFlags = await db.purgeOldModFlags(MOD_FLAGS_RETENTION_DAYS)
    if (deletedModFlags > 0) {
      log.info('CRON', `🧹 Purge: ${deletedModFlags} alerta(s) de moderação já resolvido(s) com mais de ${MOD_FLAGS_RETENTION_DAYS} dias removido(s)`, {
        worker:    WORKER_NAME,
        retencao:  MOD_FLAGS_RETENTION_DAYS + ' dias',
      })
    }
  } catch (e) {
    log.error('CRON', 'runCampaignPurge falhou', { erro: e.message })
    await redis.del(PURGE_LOCK_KEY).catch(() => {})
  }
}

async function processSingleScheduled(sc) {
  // delay_minutes (positivo = atraso, negativo = adiantamento) já filtrado em getPendingScheduled

  const effectiveMessage = sc.message_override || sc.message || ''
  const campaignId = crypto.randomBytes(10).toString('hex')

  log.campaign('CRON', 'Disparando agendamento', {
    schedule: sc.id.slice(0, 8) + '…',
    campaign: campaignId.slice(0, 8) + '…',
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

    // Timeout de 30s para o dispatch interno — evita que o slot do CRON fique pendurado
    const res = await fetch(`${API_INTERNAL_URL}/internal/schedule-dispatch`, {
      method:  'POST',
      headers: {
        'Content-Type':   'application/json',
        'x-internal-key': INTERNAL_KEY,
      },
      body,
      signal: AbortSignal.timeout(120_000), // 2min — bases grandes com 40k+ contatos precisam de mais tempo
    })

    if (res.status === 409) {
      // Bot ainda ocupado com outra campanha (ex.: dois agendamentos pro mesmo
      // bot marcados perto o suficiente pra um ainda estar rodando quando o
      // outro vence). Isso não é uma falha real — só significa "ainda não é a
      // vez desse agendamento". Volta pra 'pending' (sem mexer em scheduled_at)
      // em vez de marcar como falhou: o próximo tick do CRON, ~15s depois,
      // tenta de novo, e assim por diante até o bot ficar livre. Sem isso, o
      // segundo agendamento simplesmente morria toda vez que colidia com o
      // primeiro ainda em andamento.
      const txt = await res.text().catch(() => '')
      log.warn('CRON', 'Bot ocupado com outra campanha — agendamento volta pra fila, tenta de novo em breve', {
        schedule: sc.id.slice(0, 8) + '…',
        campaign: campaignId.slice(0, 8) + '…',
        detalhe:  txt,
      })
      await db.updateScheduledStatus(sc.id, 'pending', { campaign_id: null })
      return
    }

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
      schedule: sc.id.slice(0, 8) + '…',
      campaign: campaignId.slice(0, 8) + '…',
      erro: e.message,
    })
    await db.updateScheduledStatus(sc.id, 'failed')

    // Se o disparo nem chegou a sair (bot ocupado, timeout, planilha lenta,
    // qualquer instabilidade pontual), a série recorrente morria em silêncio
    // aqui — só os dois outros caminhos (conclusão normal em finalizeCampaign
    // e cancelamento manual) criavam a próxima ocorrência. Reaproveita a mesma
    // lógica do cancelamento (já trata dedup e fim de série) pra uma falha
    // isolada não derrubar a recorrência inteira.
    if (sc.is_recurring) {
      const next = await db.rescheduleFromCanceled(sc).catch(err => {
        log.error('CRON', 'reschedule após falha de disparo não funcionou', {
          schedule: sc.id.slice(0, 8) + '…', campaign: campaignId.slice(0, 8) + '…', erro: err.message,
        })
        return null
      })
      if (next) {
        log.ok('CRON', 'Próxima ocorrência criada após falha de disparo — série recorrente preservada', {
          schedule: sc.id.slice(0, 8) + '…', campaign: campaignId.slice(0, 8) + '…',
          id: next.id?.slice(0, 8) + '…', scheduled_at: next.scheduled_at,
        })
      }
    }
  }
}

// ── Recovery no boot ──────────────────────────────────────────────────────────────

async function recoverZombieCampaigns() {
  if (!CRON_ENABLED) return
  try {
    const active  = await db.getActiveCampaigns()
    const running = active.filter(c => c.status === 'running')
    if (!running.length) return

    // Garante fechamento da fila mesmo em caso de erro
    const q = new BullQueue('dispops', { connection: makeRedis() })
    try {
      for (const c of running) {
        try {
          const jobs = await q.getJobs(['waiting', 'active', 'delayed'])
          const pendingForCampaign = jobs.filter(j => j?.data?.campaignId === c.id).length
          const ageMs = Date.now() - new Date(c.updated_at || c.created_at).getTime()

          if (pendingForCampaign === 0 && ageMs > 5 * 60 * 1000) {
            const { sent, failed, canceled } = await getCounters(c.id)
            const status = canceled > 0 && sent === 0 ? 'canceled' : 'completed'
            log.warn('WORKER', 'Campanha zumbi detectada no boot — finalizando', {
              campaign: c.id.slice(0, 8) + '…', status, sent, failed, canceled,
            })
            await db.finalizeCampaign(c.id, { sent, failed, canceled, status, durationSec: 0 })
            await db.finalizeScheduled(c.id, status).catch(() => {})
            // Usa bot_token da campanha (vem do Supabase no boot — aceitável neste contexto)
            if (c.bot_token) await releaseBotLock(c.bot_token, c.id).catch(() => {})
            // FIX: campanha zumbi era finalizada aqui sem nunca passar pelo caminho normal
            // de reagendamento (logCampaignEndIfDone) — uma série recorrente cujo disparo
            // caía bem no meio de um restart do worker (bases grandes demoram mais e têm
            // mais chance de cruzar com um deploy) morria em silêncio. Reaproveita a mesma
            // lógica usada na conclusão normal.
            await rescheduleAfterCampaignEnd(c.id, status).catch(e =>
              log.error('WORKER', 'rescheduleAfterCampaignEnd falhou (zumbi)', { campaign: c.id.slice(0, 8) + '…', erro: e.message })
            )
          }
        } catch (e) {
          log.error('WORKER', 'recoverZombieCampaigns: erro ao checar campanha', {
            id: c.id.slice(0, 8) + '…', erro: e.message,
          })
        }
      }
    } finally {
      await q.close()
    }
  } catch (e) {
    log.error('WORKER', 'recoverZombieCampaigns falhou', { erro: e.message })
  }
}

// ── CRON: avança testes A/B (variante seguinte quando a atual termina) ─────────

async function advanceAbTests() {
  try {
    const running = await db.getRunningAbTests()
    if (!running.length) return

    await Promise.all(running.map(async test => {
      try {
        const res = await fetch(`${API_INTERNAL_URL}/internal/ab-test-advance`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json', 'x-internal-key': INTERNAL_KEY },
          body:    JSON.stringify({ abTestId: test.id }),
          signal:  AbortSignal.timeout(30_000),
        })
        if (!res.ok) {
          const txt = await res.text().catch(() => '')
          log.error('CRON', 'ab-test-advance falhou', { teste: test.id.slice(0, 8) + '…', status: res.status, txt })
          return
        }
        const result = await res.json().catch(() => ({}))
        if (result.advanced) {
          log.ok('CRON', 'Teste A/B avançou de variante', { teste: test.id.slice(0, 8) + '…', variante: result.variant })
        } else if (result.completed) {
          log.info('CRON', 'Teste A/B concluído', { teste: test.id.slice(0, 8) + '…' })
        }
      } catch (e) {
        log.error('CRON', 'Erro ao avançar teste A/B', { teste: test.id.slice(0, 8) + '…', erro: e.message })
      }
    }))
  } catch (e) {
    log.error('CRON', 'advanceAbTests falhou', { erro: e.message })
  }
}

// Processa disparos pra grupos agendados pra um horário já vencido — ver
// shared/groupSend.js. Bloco isolado: não usa BullMQ, não toca no bot-lock
// nem no limitador de taxa das campanhas, sem estado no Redis. Volume baixo
// o bastante (grupos cadastrados, não uma base de leads) pra rodar direto
// aqui no tick do CRON sem fila própria.
async function runGroupSends() {
  try {
    const pending = await db.getPendingGroupSends()
    if (!pending.length) return

    for (const gs of pending) {
      try {
        const bot = await db.getBot(gs.bot_id)
        if (!bot) {
          await db.updateGroupSendResult(gs.id, { status: 'failed', sentCount: 0, failedCount: 0 })
          if (gs.is_recurring) await db.createNextGroupSendOccurrence(gs)
          continue
        }
        const groups = await db.getGroupsByIds(gs.group_ids || [])
        if (!groups.length) {
          await db.updateGroupSendResult(gs.id, { status: 'failed', sentCount: 0, failedCount: 0 })
          if (gs.is_recurring) await db.createNextGroupSendOccurrence(gs)
          continue
        }
        const { sentCount, failedCount } = await sendToGroups(bot.token, groups, {
          message: gs.message, fileUrl: gs.file_url, fileType: gs.file_type,
          caption: gs.caption, buttons: gs.buttons,
        })
        await db.updateGroupSendResult(gs.id, {
          status: failedCount > 0 && sentCount === 0 ? 'failed' : 'completed',
          sentCount, failedCount,
        })
        log.ok('CRON', 'Disparo agendado pra grupos concluído', {
          id: gs.id.slice(0, 8) + '…', enviados: sentCount, falhas: failedCount,
        })
        // Série recorrente continua mesmo se essa ocorrência falhou — mesmo
        // comportamento do disparo individual (ver runScheduledCampaigns).
        if (gs.is_recurring) {
          const next = await db.createNextGroupSendOccurrence(gs)
          if (next) log.ok('CRON', 'Próxima ocorrência de disparo recorrente pra grupos criada', { id: next.id.slice(0, 8) + '…', quando: next.scheduled_at })
        }
      } catch (e) {
        log.error('CRON', 'Erro ao processar disparo agendado pra grupos', { id: gs.id.slice(0, 8) + '…', erro: e.message })
      }
    }
  } catch (e) {
    log.error('CRON', 'runGroupSends falhou', { erro: e.message })
  }
}

// ── Inicia CRON ───────────────────────────────────────────────────────────────────

if (CRON_ENABLED) {
  setTimeout(async () => {
    await recoverZombieCampaigns()
    await recoverStuckFetchingLeads()
    await runScheduledCampaigns()
    await runCampaignPurge()
    await advanceAbTests()
    await runGroupSends()
  }, 10_000)

  setInterval(runScheduledCampaigns, CRON_INTERVAL_MS)
  setInterval(recoverStuckFetchingLeads, CRON_INTERVAL_MS * 2)
  setInterval(runCampaignPurge, PURGE_INTERVAL_MS)
  setInterval(advanceAbTests, CRON_INTERVAL_MS)
  setInterval(runGroupSends, CRON_INTERVAL_MS)
  // FIX: roda periodicamente para finalizar campanhas que ficaram presas
  // após o boot (race condition entre workers ou falha de rede)
  setInterval(recoverZombieCampaigns, 15 * 60 * 1000)

  log.info('WORKER', 'CRON de agendamentos ativo', {
    intervalo:      CRON_INTERVAL_MS / 1000 + 's',
    purge:          CAMPAIGN_RETENTION_DAYS + ' dias de retenção',
    purgeModeracao: MOD_FLAGS_RETENTION_DAYS + ' dias de retenção',
    worker:         WORKER_NAME,
  })
} else {
  log.info('WORKER', 'CRON desativado neste worker (CRON_ENABLED=false)', {
    worker: WORKER_NAME,
  })
}
