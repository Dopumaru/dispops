// api/server.js — API principal do Disparos Operações
'use strict'

// ── Validação de variáveis de ambiente obrigatórias ───────────────────────────
const REQUIRED_ENV = ['ADMIN_PASSWORD', 'INTERNAL_KEY']
for (const key of REQUIRED_ENV) {
  if (!process.env[key]) {
    console.error(`❌ Variável de ambiente obrigatória não definida: ${key}`)
    process.exit(1)
  }
}

const express      = require('express')
const multer       = require('multer')
const cookieParser = require('cookie-parser')
const crypto       = require('crypto')
const path         = require('path')
const rateLimit    = require('express-rate-limit')
const { parse }    = require('csv-parse/sync')
const { Queue }    = require('bullmq')
const { redis, makeRedis } = require('../shared/redis')
const db           = require('../shared/supabase')
const TelegramBot  = require('node-telegram-bot-api')
const fetch        = require('node-fetch')
const log          = require('../shared/log')

const app  = express()
const PORT = parseInt(process.env.PORT || '3000')

const ADMIN_PASSWORD  = process.env.ADMIN_PASSWORD
const INTERNAL_KEY    = process.env.INTERNAL_KEY
const SESSION_TTL_SEC = parseInt(process.env.SESSION_TTL_SEC || '86400')
const SCHEDULE_LIMIT  = parseInt(process.env.SCHEDULE_LIMIT  || '20')
const GOOGLE_SHEETS_API_KEY = process.env.GOOGLE_SHEETS_API_KEY || ''
const IS_PRODUCTION   = process.env.NODE_ENV === 'production'

// ── Fila BullMQ ───────────────────────────────────────────────────────────────
const queue = new Queue('dispops', {
  connection: makeRedis(),
  defaultJobOptions: {
    removeOnComplete: { count: 100 },
    removeOnFail:     { count: 200 },
    attempts: 3,
    backoff: { type: 'exponential', delay: 3000 },
  },
})

// ── Middlewares ───────────────────────────────────────────────────────────────
app.use(express.json({ limit: '50mb' }))
app.use(express.urlencoded({ extended: true, limit: '50mb' }))
app.use(cookieParser())

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
})

// ── Rate limiting ──────────────────────────────────────────────────────────────
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { ok: false, error: 'Muitas tentativas. Tente novamente em 15 minutos.' },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
})

// ── Auth middleware ────────────────────────────────────────────────────────────
async function requireAuth(req, res, next) {
  const token = req.cookies?.session || req.headers?.['x-session-token']
  if (!token) return res.status(401).json({ ok: false, error: 'Não autenticado' })
  const valid = await redis.get(`dispops:session:${token}`)
  if (!valid) return res.status(401).json({ ok: false, error: 'Sessão inválida ou expirada' })
  next()
}

function requireInternal(req, res, next) {
  const key = req.headers['x-internal-key']
  if (key !== INTERNAL_KEY) return res.status(403).json({ ok: false, error: 'Proibido' })
  next()
}

// ── Utilitários ───────────────────────────────────────────────────────────────
function parseButtons(raw) {
  if (!raw) return []
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!Array.isArray(v)) return []
    return v.map(b => ({
      text:  String(b?.text  || '').trim(),
      type:  String(b?.type  || '').toLowerCase(),
      value: String(b?.value || '').trim(),
    })).filter(b => b.text && b.value && (b.type === 'url' || b.type === 'start')).slice(0, 4)
  } catch { return [] }
}

/**
 * Nomes de coluna reconhecidos como chat_id do Telegram — em ordem de prioridade.
 * A busca é case-insensitive e ignora espaços extras.
 */
const CHAT_ID_COLUMN_CANDIDATES = [
  'id', 'chat_id', 'user_id', 'telegram_id', 'chatid', 'userid',
  'telegramid', 'tg_id', 'tgid', 'contact_id', 'subscriber_id',
]

/**
 * Detecta automaticamente qual coluna do CSV contém o chat_id do Telegram.
 *
 * Estratégia (em ordem):
 *   1. Verifica se alguma coluna tem nome reconhecido (CHAT_ID_COLUMN_CANDIDATES).
 *   2. Se não encontrar pelo nome, percorre TODAS as colunas em ordem e retorna
 *      a primeira cujos valores sejam todos numéricos (≥ 6 dígitos) — heurística
 *      segura para IDs do Telegram.
 *
 * @param {string[]} headers   — nomes das colunas do CSV
 * @param {Object[]} records   — linhas já parseadas (máx. 20 para a heurística)
 * @returns {string|null}      — nome da coluna detectada ou null se não encontrar
 */
function detectChatIdColumn(headers, records) {
  // 1. Busca por nome conhecido (case-insensitive, sem espaços)
  const normalize = s => String(s).toLowerCase().replace(/\s+/g, '')
  for (const candidate of CHAT_ID_COLUMN_CANDIDATES) {
    const match = headers.find(h => normalize(h) === candidate)
    if (match) return match
  }

  // 2. Heurística: primeira coluna onde ≥ 80% dos valores são IDs numéricos válidos
  const sample = records.slice(0, 20)
  for (const col of headers) {
    const values = sample.map(r => String(r[col] || '').trim()).filter(Boolean)
    if (!values.length) continue
    const numericCount = values.filter(v => /^\d{6,}$/.test(v)).length
    if (numericCount / values.length >= 0.8) return col
  }

  return null
}

/**
 * Parseia um buffer CSV e retorna array de leads normalizados.
 *
 * - Aceita qualquer quantidade de colunas extras sem falhar.
 * - Detecta automaticamente a coluna de chat_id (ver detectChatIdColumn).
 * - Campos reconhecidos: id, first_name, name, tag — os demais são mantidos intactos.
 * - Linhas onde o id não for numérico puro são descartadas silenciosamente.
 *
 * @param {Buffer}  buffer        — conteúdo do arquivo CSV
 * @param {string}  [chatIdHint]  — nome da coluna a priorizar (opcional, ex: passado pelo frontend)
 * @returns {{ id, first_name, name, tag, ...extras }[]}
 */
function parseLeadsCsv(buffer, chatIdHint) {
  const text    = buffer.toString('utf-8')
  const records = parse(text, { columns: true, skip_empty_lines: true, trim: true })

  if (!records.length) return []

  const headers   = Object.keys(records[0])
  const normalize = s => String(s).toLowerCase().replace(/\s+/g, '')

  // Resolve a coluna de ID: hint explícito > detecção automática
  let idCol = null
  if (chatIdHint) {
    idCol = headers.find(h => normalize(h) === normalize(chatIdHint)) || null
  }
  if (!idCol) {
    idCol = detectChatIdColumn(headers, records)
  }

  if (!idCol) {
    log.warn('CSV', 'Nenhuma coluna de chat_id detectada', { colunas: headers.join(', ') })
    return []
  }

  // Resolve colunas de metadados (case-insensitive)
  const findCol = (...names) => headers.find(h => names.includes(normalize(h))) || null
  const nameCol      = findCol('first_name', 'firstname')
  const altNameCol   = findCol('name')
  const tagCol       = findCol('tag')

  log.info('CSV', 'Colunas detectadas', {
    id:         idCol,
    first_name: nameCol      || '—',
    name:       altNameCol   || '—',
    tag:        tagCol       || '—',
    extras:     headers.filter(h => ![idCol, nameCol, altNameCol, tagCol].includes(h)).join(', ') || '—',
  })

  return records
    .map(r => {
      const rawId = String(r[idCol] || '').trim()
      if (!rawId || !/^\d+$/.test(rawId)) return null

      // Copia todas as colunas do CSV intactas (não falha com colunas desconhecidas)
      const lead = { ...r }

      // Normaliza os campos conhecidos com nomes canônicos
      lead.id         = rawId
      lead.first_name = nameCol    ? String(r[nameCol]    || '').trim() : (lead.first_name || '')
      lead.name       = altNameCol ? String(r[altNameCol] || '').trim() : (lead.name       || lead.first_name || '')
      lead.tag        = tagCol     ? String(r[tagCol]     || '').trim() : (lead.tag        || '')

      return lead
    })
    .filter(Boolean)
}

function getAutoRps(fileType) {
  const t = String(fileType || 'text').toLowerCase()
  return t === 'text' ? (1600 / 60) : (900 / 60)
}

function formatEta(seconds) {
  if (!seconds || seconds <= 0) return 'concluído'
  if (seconds < 60)  return `${seconds}s`
  if (seconds < 3600) {
    const m = Math.floor(seconds / 60)
    const s = seconds % 60
    return s > 0 ? `${m}m ${s}s` : `${m}m`
  }
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  return m > 0 ? `${h}h ${m}m` : `${h}h`
}

async function calcEta(tokenKey, total, done, initialRps) {
  const remaining = Math.max(0, total - done)
  if (remaining === 0) return { estimatedSeconds: 0, estimatedFinishAt: null, currentRate: 0 }
  const aimdRaw = await redis.get(`dispops:rl:${tokenKey}:rate`).catch(() => null)
  const currentRate = aimdRaw ? parseFloat(aimdRaw) : (initialRps || 10)
  const estimatedSeconds  = Math.ceil(remaining / currentRate)
  const estimatedFinishAt = Date.now() + estimatedSeconds * 1000
  return { estimatedSeconds, estimatedFinishAt, currentRate }
}

async function fetchSheetsLeads(sheetsUrl, tagFilter = '') {
  if (!GOOGLE_SHEETS_API_KEY) throw new Error('GOOGLE_SHEETS_API_KEY não configurada')
  const match = sheetsUrl.match(/\/d\/([\w-]+)/)
  if (!match) throw new Error('URL do Google Sheets inválida')
  const sheetId = match[1]
  const apiUrl = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/A:Z?key=${GOOGLE_SHEETS_API_KEY}`
  const r = await fetch(apiUrl)
  const data = await r.json()
  if (!r.ok) throw new Error(data?.error?.message || 'Erro ao acessar Google Sheets')
  const [headers, ...rows] = data.values || []
  if (!headers) return []
  let leads = rows
    .map(row => {
      const obj = {}
      headers.forEach((h, i) => { obj[h.trim()] = (row[i] || '').trim() })
      return obj
    })
    .filter(r => r.user_id && /^\d+$/.test(r.user_id))
    .map(r => ({ id: r.user_id, first_name: r.first_name || '', tag: r.tag || '' }))
  if (tagFilter) leads = leads.filter(l => l.tag === tagFilter)
  return leads
}

/**
 * Enfileira jobs de uma campanha com jobId baseado em campaignId+chatId.
 *
 * O jobId usa APENAS campaignId:chatId (sem índice), garantindo que um mesmo
 * lead nunca seja reenfileirado duas vezes na mesma campanha — mesmo após
 * crash + recovery do worker. O BullMQ silenciosamente ignora addBulk para
 * jobIds já existentes na fila.
 */
async function enqueueCampaign({ campaignId, leads, botToken, ratePerSecond,
  message, fileUrl, fileType, caption, buttons, parseMode, jitterMs = 0 }) {

  const rps = Math.min(ratePerSecond || getAutoRps(fileType), 27)
  const delayBetween = Math.round(1000 / rps)

  const jobs = leads.map((lead, i) => {
    const text = message ? message.replace(/\{first_name\}/gi, lead.first_name || '')
                                   .replace(/\{name\}/gi, lead.name || lead.first_name || '')
                                   .replace(/\{tag\}/gi, lead.tag || '') : ''
    return {
      name: 'send',
      data: {
        campaignId, chatId: lead.id, botToken, text,
        caption: caption || undefined, fileUrl: fileUrl || undefined,
        fileType: fileType || undefined, buttons: buttons || [],
        parseMode: parseMode || undefined, startedAt: Date.now(),
      },
      // jobId baseado em campaignId+chatId — idempotente, sem o índice i.
      // Isso garante que reenfileirar após crash não duplica envios.
      opts: { delay: jitterMs + i * delayBetween, jobId: `${campaignId}:${lead.id}` },
    }
  })

  await queue.addBulk(jobs)

  const estimatedSeconds  = Math.ceil(leads.length / rps)
  const estimatedFinishAt = Date.now() + jitterMs + estimatedSeconds * 1000

  await redis.set(
    `dispops:campaign:${campaignId}:eta_meta`,
    JSON.stringify({ total: leads.length, rps, startedAt: Date.now(), tokenKey: botToken || '' }),
    'EX', 86400
  )

  return { queued: jobs.length, estimatedSeconds, estimatedFinishAt, currentRate: rps }
}

// ── Crash recovery na inicialização ──────────────────────────────────────────
//
// Se a API reinicia com campanhas marcadas como 'running' no Supabase mas sem
// jobs ativos na fila BullMQ (crash antes de concluir), marcamos como
// 'interrupted' para que o operador possa inspecionar ou reativar.
// Campanhas pausadas são mantidas no estado 'paused' intactas.
//
async function recoverInterruptedCampaigns() {
  try {
    const active = await db.getActiveCampaigns().catch(() => [])
    if (!active.length) return

    const waiting  = await queue.getWaiting(0, -1).catch(() => [])
    const delayed  = await queue.getDelayed(0, -1).catch(() => [])
    const active_q = await queue.getActive(0, -1).catch(() => [])

    const inQueue = new Set([
      ...waiting,
      ...delayed,
      ...active_q,
    ].map(j => j?.data?.campaignId).filter(Boolean))

    for (const c of active) {
      // Campanhas pausadas: mantém o estado — os workers estão em sleep-loop
      if (c.status === 'paused') continue

      // Campanha running mas sem nenhum job na fila → crash sem finalizar
      if (!inQueue.has(c.id)) {
        log.warn('API', 'Campanha interrompida detectada no boot — marcando como interrupted', {
          id: c.id.slice(0, 8) + '…',
        })
        await db.finalizeCampaign(c.id, {
          sent:        c.sent        || 0,
          failed:      c.failed      || 0,
          canceled:    c.canceled    || 0,
          status:      'interrupted',
          durationSec: 0,
        }).catch(e => log.error('API', 'recoverInterruptedCampaigns: finalizeCampaign falhou', { erro: e.message }))
      }
    }
  } catch (e) {
    log.error('API', 'recoverInterruptedCampaigns falhou', { erro: e.message })
  }
}

// ── Auth ──────────────────────────────────────────────────────────────────────
app.post('/api/auth/login', loginLimiter, async (req, res) => {
  const { password } = req.body
  const ip = req.ip || req.headers['x-forwarded-for'] || '?'
  if (password !== ADMIN_PASSWORD) {
    log.warn('API', 'Login inválido', { ip })
    return res.status(401).json({ ok: false, error: 'Senha incorreta' })
  }
  const token = crypto.randomBytes(32).toString('hex')
  await redis.set(`dispops:session:${token}`, '1', 'EX', SESSION_TTL_SEC)
  res.cookie('session', token, {
    httpOnly: true,
    secure:   IS_PRODUCTION,
    maxAge:   SESSION_TTL_SEC * 1000,
    sameSite: 'lax',
  })
  log.ok('API', 'Login realizado', { ip })
  return res.json({ ok: true, token })
})

app.post('/api/auth/logout', async (req, res) => {
  const token = req.cookies?.session
  if (token) await redis.del(`dispops:session:${token}`)
  res.clearCookie('session')
  return res.json({ ok: true })
})

app.get('/api/auth/check', requireAuth, (req, res) => res.json({ ok: true }))

// ── Bots ───────────────────────────────────────────────────────────────────────
app.get('/api/bots', requireAuth, async (req, res) => {
  try {
    const bots = await db.listBots()
    return res.json({ ok: true, bots })
  } catch (e) {
    log.error('API', 'GET /api/bots', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/bots', requireAuth, async (req, res) => {
  try {
    const { token, name } = req.body
    if (!token) return res.status(400).json({ ok: false, error: 'token obrigatório' })
    const bot = new TelegramBot(token, { polling: false })
    const me  = await bot.getMe().catch(() => null)
    if (!me) {
      log.warn('API', 'Bot com token inválido rejeitado')
      return res.status(400).json({ ok: false, error: 'Token inválido' })
    }
    const created = await db.createBot({ name: name || me.first_name || me.username, token, username: me.username || '' })
    log.ok('API', 'Bot cadastrado', { nome: created.name, username: '@' + (me.username || '?') })
    return res.json({ ok: true, bot: created })
  } catch (e) {
    log.error('API', 'POST /api/bots', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.delete('/api/bots/:id', requireAuth, async (req, res) => {
  try {
    await db.deleteBot(req.params.id)
    log.ok('API', 'Bot removido', { id: req.params.id })
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'DELETE /api/bots/:id', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Disparo imediato ───────────────────────────────────────────────────────────
//
// Aceita leads de duas fontes:
//   1. CSV  — campo multipart 'csv' (comportamento original)
//   2. Sheets — leadsSource=sheets + sheetsUrl (+ sheetsTag opcional)
//
app.post('/api/campaigns', requireAuth, upload.single('csv'), async (req, res) => {
  try {
    const { botId, message, caption, fileUrl, fileType, parseMode,
            leadsSource, sheetsUrl, sheetsTag, chatIdColumn } = req.body
    const buttons = parseButtons(req.body.buttons)
    if (!botId) return res.status(400).json({ ok: false, error: 'botId obrigatório' })
    const bot = await db.getBot(botId)
    if (!bot) return res.status(400).json({ ok: false, error: 'Bot não encontrado' })

    let leads = []
    const source = leadsSource || (req.file ? 'csv' : 'sheets')

    if (source === 'sheets') {
      if (!sheetsUrl) return res.status(400).json({ ok: false, error: 'sheetsUrl obrigatório quando leadsSource=sheets' })
      leads = await fetchSheetsLeads(sheetsUrl, sheetsTag || '')
    } else {
      // CSV (padrão) — passa hint opcional de coluna
      if (req.file)          leads = parseLeadsCsv(req.file.buffer, chatIdColumn || undefined)
      else if (req.body.leads) leads = JSON.parse(req.body.leads)
    }

    if (!leads.length) return res.status(400).json({ ok: false, error: 'Nenhum lead válido encontrado' })

    const campaignId = crypto.randomBytes(10).toString('hex')
    const ratePerSec = getAutoRps(fileType)

    await db.createCampaign({
      id: campaignId, botId: bot.id, botToken: bot.token,
      type: fileType || 'text', message: message || '', caption: caption || null,
      fileUrl: fileUrl || null, fileType: fileType || null, buttons,
      parseMode: parseMode || null, leadsSource: source, leadsCount: leads.length, ratePerSec,
    })

    const { queued, estimatedSeconds, estimatedFinishAt, currentRate } =
      await enqueueCampaign({
        campaignId, leads, botToken: bot.token, ratePerSecond: ratePerSec,
        message: message || '', fileUrl: fileUrl || null, fileType: fileType || null,
        caption: caption || null, buttons, parseMode: parseMode || null,
      })

    log.campaign('API', 'Campanha criada', {
      id:     campaignId.slice(0, 8) + '…',
      bot:    '@' + (bot.username || bot.name),
      leads:  queued,
      fonte:  source,
      tipo:   fileType || 'text',
      rate:   currentRate.toFixed(1) + 'msg/s',
      eta:    formatEta(estimatedSeconds),
    })

    return res.json({
      ok: true, campaignId, total: leads.length,
      eta: { estimatedSeconds, estimatedFinishAt, currentRate, formatted: formatEta(estimatedSeconds) },
    })
  } catch (e) {
    log.error('API', 'POST /api/campaigns', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.get('/api/campaigns', requireAuth, async (req, res) => {
  try {
    const active  = await db.getActiveCampaigns()
    const history = await db.getCampaignHistory(50)
    return res.json({ ok: true, active, history })
  } catch (e) {
    log.error('API', 'GET /api/campaigns', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.get('/api/campaigns/:id/status', requireAuth, async (req, res) => {
  try {
    const c = await db.getCampaign(req.params.id)
    if (!c) return res.status(404).json({ ok: false, error: 'Não encontrado' })
    const raw  = await redis.hgetall(`dispops:campaign:${req.params.id}:counters`)
    const sent     = parseInt(raw?.sent     || c.sent     || 0)
    const failed   = parseInt(raw?.failed   || c.failed   || 0)
    const canceled = parseInt(raw?.canceled || c.canceled || 0)
    const done     = sent + failed + canceled
    const total    = c.leads_count || 0
    const tokenKey = c.bot_token || ''
    const eta = c.status === 'running'
      ? await calcEta(tokenKey, total, done, c.rate_per_sec)
      : { estimatedSeconds: 0, estimatedFinishAt: null, currentRate: c.rate_per_sec || 0 }
    return res.json({
      ok: true, status: c.status, total, sent, failed, canceled,
      progress: total > 0 ? Math.round((done / total) * 100) : 0,
      eta: {
        estimatedSeconds:  eta.estimatedSeconds,
        estimatedFinishAt: eta.estimatedFinishAt,
        currentRate:       parseFloat(eta.currentRate.toFixed(2)),
        formatted:         formatEta(eta.estimatedSeconds),
      },
    })
  } catch (e) {
    log.error('API', 'GET /api/campaigns/:id/status', { id: req.params.id, erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/campaigns/:id/cancel', requireAuth, async (req, res) => {
  try {
    const id = req.params.id
    await redis.set(`dispops:campaign:${id}:canceled`, '1', 'EX', 7200)
    // Remove flag de pausa caso estivesse pausada
    await redis.del(`dispops:campaign:${id}:paused`)
    await db.finalizeCampaign(id, { sent: 0, failed: 0, canceled: 0, status: 'canceled', durationSec: 0 })
    log.warn('API', 'Campanha cancelada manualmente', { id: id.slice(0, 8) + '…' })
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'POST /api/campaigns/:id/cancel', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Pausa / Retomada de campanha ──────────────────────────────────────────────

app.post('/api/campaigns/:id/pause', requireAuth, async (req, res) => {
  try {
    const id = req.params.id
    const c  = await db.getCampaign(id)
    if (!c)                   return res.status(404).json({ ok: false, error: 'Campanha não encontrada' })
    if (c.status !== 'running') return res.status(400).json({ ok: false, error: `Campanha não está em andamento (status: ${c.status})` })

    await redis.set(`dispops:campaign:${id}:paused`, '1', 'EX', 86400)
    await db.pauseCampaign(id)

    log.warn('API', 'Campanha pausada', { id: id.slice(0, 8) + '…' })
    return res.json({ ok: true, status: 'paused' })
  } catch (e) {
    log.error('API', 'POST /api/campaigns/:id/pause', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/campaigns/:id/resume', requireAuth, async (req, res) => {
  try {
    const id = req.params.id
    const c  = await db.getCampaign(id)
    if (!c)                   return res.status(404).json({ ok: false, error: 'Campanha não encontrada' })
    if (c.status !== 'paused') return res.status(400).json({ ok: false, error: `Campanha não está pausada (status: ${c.status})` })

    await redis.del(`dispops:campaign:${id}:paused`)
    await db.resumeCampaign(id)

    const raw      = await redis.hgetall(`dispops:campaign:${id}:counters`)
    const sent     = parseInt(raw?.sent     || c.sent     || 0)
    const failed   = parseInt(raw?.failed   || c.failed   || 0)
    const canceled = parseInt(raw?.canceled || c.canceled || 0)
    const done     = sent + failed + canceled
    const total    = c.leads_count || 0
    const eta      = await calcEta(c.bot_token || '', total, done, c.rate_per_sec)

    log.ok('API', 'Campanha retomada', { id: id.slice(0, 8) + '…' })
    return res.json({
      ok: true, status: 'running',
      eta: {
        estimatedSeconds:  eta.estimatedSeconds,
        estimatedFinishAt: eta.estimatedFinishAt,
        currentRate:       parseFloat(eta.currentRate.toFixed(2)),
        formatted:         formatEta(eta.estimatedSeconds),
      },
    })
  } catch (e) {
    log.error('API', 'POST /api/campaigns/:id/resume', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Admin: drain da fila ───────────────────────────────────────────────────────
//
// Limpa TODOS os jobs da fila BullMQ (waiting, delayed, active, failed,
// completed) e todas as flags dispops:* do Redis — equivalente ao comando
// redis-cli --scan --pattern 'bull:dispops:*' | xargs redis-cli DEL
// mas acessível via HTTP sem precisar de acesso ao servidor.
//
// ⚠️  Operação destrutiva e irreversível. Use apenas para emergências.
//     Campanhas running devem ser canceladas antes, ou serão marcadas como
//     interrupted pelo crash-recovery no próximo boot.
//
app.post('/api/admin/queue/drain', requireAuth, async (req, res) => {
  try {
    // 1. Drena os estados padrão do BullMQ
    await Promise.allSettled([
      queue.drain(),             // remove waiting + delayed
      queue.clean(0, 999999, 'active'),
      queue.clean(0, 999999, 'failed'),
      queue.clean(0, 999999, 'completed'),
      queue.clean(0, 999999, 'wait'),
      queue.clean(0, 999999, 'delayed'),
      queue.clean(0, 999999, 'paused'),
    ])

    // 2. Apaga as chaves bull:dispops:* diretamente no Redis
    //    (BullMQ às vezes deixa metadados órfãos)
    const bullKeys = await redis.keys('bull:dispops:*')
    if (bullKeys.length) await redis.del(...bullKeys)

    // 3. Apaga flags de campanha (paused / canceled / eta_meta / counters)
    const campaignKeys = await redis.keys('dispops:campaign:*')
    if (campaignKeys.length) await redis.del(...campaignKeys)

    log.warn('API', '🚨 Fila drenada via endpoint admin', {
      bullKeys:     bullKeys.length,
      campaignKeys: campaignKeys.length,
    })

    return res.json({
      ok: true,
      removed: { bullKeys: bullKeys.length, campaignKeys: campaignKeys.length },
      message: 'Fila e flags de campanha removidas com sucesso.',
    })
  } catch (e) {
    log.error('API', 'POST /api/admin/queue/drain', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Agendamentos ───────────────────────────────────────────────────────────────
app.get('/api/scheduled', requireAuth, async (req, res) => {
  try { return res.json({ ok: true, scheduled: await db.getScheduledList() }) }
  catch (e) {
    log.error('API', 'GET /api/scheduled', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.get('/api/scheduled/history', requireAuth, async (req, res) => {
  try {
    const limit = Math.min(100, parseInt(req.query.limit) || 50)
    return res.json({ ok: true, history: await db.getScheduledHistory(limit) })
  } catch (e) {
    log.error('API', 'GET /api/scheduled/history', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.get('/api/scheduled/estimate', requireAuth, async (req, res) => {
  try {
    const leads    = parseInt(req.query.leads    || 0)
    const fileType = req.query.fileType || 'text'
    const botToken = req.query.botToken || ''
    if (!leads || leads <= 0)
      return res.status(400).json({ ok: false, error: 'leads deve ser > 0' })
    const aimdRaw = botToken
      ? await redis.get(`dispops:rl:${botToken}:rate`).catch(() => null)
      : null
    const rate = aimdRaw ? parseFloat(aimdRaw) : getAutoRps(fileType)
    const estimatedSeconds  = Math.ceil(leads / rate)
    const estimatedFinishAt = Date.now() + estimatedSeconds * 1000
    return res.json({
      ok: true, leads,
      eta: {
        estimatedSeconds, estimatedFinishAt,
        currentRate: parseFloat(rate.toFixed(2)),
        formatted:   formatEta(estimatedSeconds),
      },
    })
  } catch (e) {
    log.error('API', 'GET /api/scheduled/estimate', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/scheduled', requireAuth, upload.single('csv'), async (req, res) => {
  try {
    const {
      botId, label, type, message, caption, fileUrl, fileType,
      parseMode, scheduledAt, isRecurring, recurrenceType,
      recurrenceTime, recurrenceEndDate, leadsSource, tagFilter, sheetsUrl, sheetsTag,
      chatIdColumn,
    } = req.body
    const buttons      = parseButtons(req.body.buttons)
    const recDays      = req.body.recurrenceDays ? JSON.parse(req.body.recurrenceDays) : []
    const delayMinutes = parseInt(req.body.delayMinutes || 0)

    if (!botId || !scheduledAt)
      return res.status(400).json({ ok: false, error: 'botId e scheduledAt obrigatórios' })

    const bot = await db.getBot(botId)
    if (!bot) return res.status(400).json({ ok: false, error: 'Bot não encontrado' })

    const activeCount = await db.countActiveSchedules()
    if (activeCount >= SCHEDULE_LIMIT)
      return res.status(400).json({ ok: false, error: `Limite de ${SCHEDULE_LIMIT} agendamentos ativos atingido` })

    const ratePerSec = getAutoRps(fileType || type)

    let leadsJson = null, leadsCount = 0
    if (req.file) {
      leadsJson  = parseLeadsCsv(req.file.buffer, chatIdColumn || undefined)
      leadsCount = leadsJson.length
    }

    const sc = await db.createScheduled({
      bot_id: bot.id, bot_token: bot.token, bot_username: bot.username,
      label: label || '', type: type || 'text', message: message || '',
      caption: caption || null, file_url: fileUrl || null, file_type: fileType || null,
      buttons, parse_mode: parseMode || null,
      leads_source: leadsSource || (req.file ? 'csv' : 'sheets'),
      tag_filter: tagFilter || null, sheets_url: sheetsUrl || null, sheets_tag: sheetsTag || null,
      leads_count: leadsCount, rate_per_sec: ratePerSec, status: 'pending',
      scheduled_at: new Date(scheduledAt).toISOString(), delay_minutes: delayMinutes,
      is_recurring: isRecurring === 'true' || isRecurring === true,
      recurrence_type: recurrenceType || null, recurrence_time: recurrenceTime || null,
      recurrence_days: recDays.length ? recDays : null, recurrence_end_date: recurrenceEndDate || null,
    })

    if (leadsJson?.length > 0) {
      const CHUNK = 5000
      for (let i = 0; i < leadsJson.length; i += CHUNK)
        await db.saveLeadsBatch(sc.id, leadsJson.slice(i, i + CHUNK), Math.floor(i / CHUNK))
    }

    const estimatedSeconds  = leadsCount > 0 ? Math.ceil(leadsCount / ratePerSec) : null
    const estimatedFinishAt = estimatedSeconds
      ? new Date(scheduledAt).getTime() + estimatedSeconds * 1000
      : null

    log.campaign('API', 'Agendamento criado', {
      id:          sc.id.slice(0, 8) + '…',
      label:       label || '(sem label)',
      bot:         '@' + (bot.username || bot.name),
      leads:       leadsCount || (sheetsUrl ? 'sheets' : '?'),
      horario:     new Date(scheduledAt).toLocaleString('pt-BR', { hour12: false }),
      recorrente:  isRecurring === 'true' || isRecurring === true ? recurrenceType || 'sim' : 'não',
    })

    return res.json({
      ok: true, scheduled: sc,
      eta: estimatedSeconds ? {
        estimatedSeconds, estimatedFinishAt,
        currentRate: parseFloat(ratePerSec.toFixed(2)),
        formatted:   formatEta(estimatedSeconds),
      } : null,
    })
  } catch (e) {
    log.error('API', 'POST /api/scheduled', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.patch('/api/scheduled/:id', requireAuth, async (req, res) => {
  try {
    await db.updateScheduledOccurrence(req.params.id, req.body)
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'PATCH /api/scheduled/:id', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/scheduled/:id/cancel', requireAuth, async (req, res) => {
  try {
    await db.cancelScheduled(req.params.id)
    log.warn('API', 'Agendamento cancelado', { id: req.params.id.slice(0, 8) + '…' })
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'POST /api/scheduled/:id/cancel', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/scheduled/:id/cancel-series', requireAuth, async (req, res) => {
  try {
    await db.cancelScheduledSeries(req.params.id)
    log.warn('API', 'Série de agendamento cancelada', { id: req.params.id.slice(0, 8) + '…' })
    return res.json({ ok: true })
  }
  catch (e) {
    log.error('API', 'POST /api/scheduled/:id/cancel-series', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Google Sheets leads ────────────────────────────────────────────────────────
app.get('/api/sheets-leads', requireAuth, async (req, res) => {
  try {
    const { url, tag } = req.query
    if (!url) return res.status(400).json({ ok: false, error: 'url obrigatória' })
    const leads = await fetchSheetsLeads(url, tag || '')
    log.info('API', 'Sheets carregado', { leads: leads.length, tag: tag || '—' })
    return res.json({ ok: true, leads, total: leads.length })
  } catch (e) {
    log.error('API', 'GET /api/sheets-leads', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Dashboard ──────────────────────────────────────────────────────────────────
app.get('/api/dashboard', requireAuth, async (req, res) => {
  try { return res.json({ ok: true, ...(await db.getDashboardStats()) }) }
  catch (e) {
    log.error('API', 'GET /api/dashboard', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Interno: worker → api ─────────────────────────────────────────────────────
app.post('/internal/schedule-dispatch', requireInternal, async (req, res) => {
  try {
    const { scheduleId, campaignId, botToken,
      message, fileUrl, fileType, caption, buttons, parseMode, jitterMs } = req.body

    const sc = await db.getScheduledById(scheduleId)
    if (!sc) return res.status(404).json({ ok: false, error: 'Agendamento não encontrado' })

    await db.updateScheduledStatus(scheduleId, 'running', { campaign_id: campaignId })

    let leads = []
    if (sc.leads_source === 'csv' || sc.leads_source === 'csv_inline') {
      leads = await db.loadLeadsBatches(scheduleId) || []
    } else if (sc.leads_source === 'sheets' && sc.sheets_url) {
      const tag = sc.sheets_tag || sc.tag_filter || ''
      leads = await fetchSheetsLeads(sc.sheets_url, tag).catch(e => {
        log.error('API', 'Erro ao buscar leads do Sheets', { erro: e.message })
        return []
      })
    }

    if (!leads.length) {
      log.warn('API', 'Dispatch sem leads — agendamento marcado como falhou', { schedule: scheduleId.slice(0, 8) + '…' })
      await db.updateScheduledStatus(scheduleId, 'failed')
      return res.status(400).json({ ok: false, error: 'Nenhum lead disponível' })
    }

    await db.updateScheduledStatus(scheduleId, 'running', { leads_count: leads.length })

    const effectiveRps = sc.rate_per_sec || getAutoRps(sc.file_type)

    const { queued, estimatedSeconds, estimatedFinishAt, currentRate } =
      await enqueueCampaign({
        campaignId, leads,
        botToken:      botToken   || sc.bot_token,
        ratePerSecond: effectiveRps,
        message:       sc.message_override || message || sc.message || '',
        fileUrl:       fileUrl   || sc.file_url   || null,
        fileType:      fileType  || sc.file_type  || null,
        caption:       caption   || sc.caption    || null,
        buttons:       buttons   || sc.buttons    || [],
        parseMode:     parseMode || sc.parse_mode || null,
        jitterMs:      jitterMs  || 0,
      })

    log.campaign('API', 'Dispatch interno executado', {
      schedule:  scheduleId.slice(0, 8)  + '…',
      campaign:  campaignId.slice(0, 8)  + '…',
      leads:     queued,
      rate:      currentRate.toFixed(1)  + 'msg/s',
      eta:       formatEta(estimatedSeconds),
    })

    return res.json({
      ok: true, campaignId, total: leads.length,
      eta: { estimatedSeconds, estimatedFinishAt, currentRate, formatted: formatEta(estimatedSeconds) },
    })
  } catch (e) {
    log.error('API', '/internal/schedule-dispatch', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Health ─────────────────────────────────────────────────────────────────────
app.get('/health', (req, res) => res.json({ ok: true, service: 'dispops-api' }))

// ── Static ─────────────────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, '../frontend/dist')))
app.get('*', (req, res) => res.sendFile(path.join(__dirname, '../frontend/dist/index.html')))

app.listen(PORT, async () => {
  log.boot('API', `dispops-api rodando`, { porta: PORT, env: process.env.NODE_ENV || 'development' })
  // Aguarda 3s para o BullMQ conectar antes de checar campanhas órfãs
  setTimeout(recoverInterruptedCampaigns, 3000)
})
