// api/server.js — API principal do Disparos Operações
'use strict'

// ── Validação de variáveis de ambiente obrigatórias ─────────────────────────────────────
const REQUIRED_ENV = ['ADMIN_PASSWORD', 'INTERNAL_KEY', 'REDIS_PASSWORD']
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
const { redis, makeRedis, acquireBotLock, getBotLockOwner, releaseBotLock } = require('../shared/redis')
const db           = require('../shared/supabase')
const { sendToGroups } = require('../shared/groupSend')
const { matchBannedWord, isExactBannedWordMatch, isWholeWordMatch, normalizeText, escapeHtml, formatUserLink, buildAggregatedAlertText, generateWebhookSecret, banUser, timeoutUser, extractTextFromImage, buildMessageLink, deleteMessage, isGroupAdminOrOwner, detectChatMemberAction, messageHasLink, buildFlagKeyboard, buildConfirmKeyboard, buildTimeoutDurationKeyboard, parseCallbackData } = require('../shared/moderation')
const TelegramBot  = require('node-telegram-bot-api')
const fetch        = require('node-fetch')
const log          = require('../shared/log')
const { validateTelegramHtml } = require('../shared/htmlValidator')
const { checkBetCompliance } = require('../shared/betCompliance')
const { timingSafeEqualStr } = require('../shared/security')
const createTemplatesRouter = require('./routes/templates')
const createLinksRouter = require('./routes/links')
const createPingpongRouter = require('./routes/pingpong')
const createDodgeRouter = require('./routes/dodge')
const createOsuRouter = require('./routes/osu')
const createSinucaRouter = require('./routes/sinuca')

const app  = express()
const PORT = parseInt(process.env.PORT || '3000')

const ADMIN_PASSWORD  = process.env.ADMIN_PASSWORD
// Senha separada e OPCIONAL pra uma sessão restrita só à moderação de
// grupos (ver requireModAuth) — não entra em REQUIRED_ENV de propósito,
// então continua funcionando normalmente pra quem não configurar isso; só
// fica indisponível o login de moderação até alguém definir essa variável.
const MOD_ADMIN_PASSWORD = process.env.MOD_ADMIN_PASSWORD
const INTERNAL_KEY    = process.env.INTERNAL_KEY
// Domínio público desta própria API — usado só pro webhook de moderação
// (POST /webhook/moderation/:id) registrar sua própria URL no Telegram via
// setWebHook. Mesma variável já usada em worker.js pros links de clique.
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '')
const SESSION_TTL_SEC = parseInt(process.env.SESSION_TTL_SEC || '86400')
const SCHEDULE_LIMIT  = parseInt(process.env.SCHEDULE_LIMIT  || '20')
// Mesma env que o worker usa no purge — mantida em sincronia pra que o aviso de
// retenção exibido na interface reflita o valor real, não um número fixo.
const CAMPAIGN_RETENTION_DAYS = parseInt(process.env.CAMPAIGN_RETENTION_DAYS || '30')
// Domínios dos operadores autorizados, pra checagem de conformidade dos botões.
// Vazio = checagem de domínio desligada (sem allowlist não dá pra afirmar nada).
const BET_ALLOWED_DOMAINS = (process.env.BET_ALLOWED_DOMAINS || '')
  .split(',').map(s => s.trim()).filter(Boolean)

// Registra apontamentos de conformidade sem impedir o envio — a decisão é de
// quem opera; aqui só deixamos rastro de que a peça saiu com apontamento.
function logBetCompliance(origem, texto, buttons, extra = {}) {
  try {
    const findings = checkBetCompliance(texto, buttons, { allowedDomains: BET_ALLOWED_DOMAINS })
    if (findings.length === 0) return findings
    log.warn('API', `Conformidade: peça enviada com ${findings.length} apontamento(s)`, {
      origem,
      ...extra,
      apontamentos: findings.map(f => `[${f.severidade}] ${f.motivo}`).join(' · '),
    })
    return findings
  } catch (e) {
    // Checagem é best-effort: uma falha aqui nunca pode derrubar o disparo.
    log.warn('API', 'Conformidade: checagem falhou', { erro: e.message })
    return []
  }
}
const GOOGLE_SHEETS_API_KEY = process.env.GOOGLE_SHEETS_API_KEY || ''
const IS_PRODUCTION   = process.env.NODE_ENV === 'production'

// Limite máximo de leads por CSV. Configura via CSV_LEADS_LIMIT (padrão 500k).
const CSV_LEADS_LIMIT = parseInt(process.env.CSV_LEADS_LIMIT || '500000')

// Timeout do fetch ao Google Sheets API. Configura via SHEETS_FETCH_TIMEOUT_MS.
const SHEETS_FETCH_TIMEOUT_MS = parseInt(process.env.SHEETS_FETCH_TIMEOUT_MS || '60000')

// Timeouts de resposta HTTP por tipo de rota. Configuráveis via env.
// Rotas com Sheets recebem margem extra (90s) pois já têm 60s de fetch interno.
const TIMEOUT_CAMPAIGN_MS = parseInt(process.env.TIMEOUT_CAMPAIGN_MS || '30000')  // POST /api/campaigns (CSV)
const TIMEOUT_SHEETS_MS   = parseInt(process.env.TIMEOUT_SHEETS_MS   || '90000')  // POST /api/campaigns|scheduled (Sheets)
const TIMEOUT_SCHEDULED_MS = parseInt(process.env.TIMEOUT_SCHEDULED_MS || '30000') // POST /api/scheduled
const TIMEOUT_ACTION_MS   = parseInt(process.env.TIMEOUT_ACTION_MS   || '10000')  // cancel/pause/resume

// Timeout para upload de listas grandes (200k+ leads). Configura via TIMEOUT_LIST_UPLOAD_MS.
const TIMEOUT_LIST_UPLOAD_MS = parseInt(process.env.TIMEOUT_LIST_UPLOAD_MS || '300000') // 5 min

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

// ── Middlewares ───────────────────────────────────────────────────────────────────
app.set('trust proxy', 1) // EasyPanel usa proxy reverso
app.use(express.json({
  limit: '50mb',
  // Captura o body bruto para diagnóstico quando o JSON falhar
  verify: (req, res, buf) => { req.rawBody = buf.toString('utf8') }
}))
app.use(express.urlencoded({ extended: true, limit: '50mb' }))
app.use(cookieParser())

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
})

// ── Redirecionamento rastreável de botões (opcional, por campanha) ───────────────
// Pública e sem auth — é clicada pela própria pessoa que recebeu a mensagem no Telegram.
// Grava o clique (fire-and-forget, nunca bloqueia o redirect) e manda na hora pro link real.
app.get('/r/:campaignId/:contactId', (req, res) => {
  const { campaignId, contactId } = req.params
  const to = req.query.to
  if (!to) return res.status(400).send('missing "to" param')

  let target
  try { target = decodeURIComponent(to) } catch { target = to }

  // Só aceita http(s) — evita virar redirecionador aberto pra esquemas arbitrários
  if (!/^https?:\/\//i.test(target)) return res.status(400).send('invalid target')

  // Se o link veio com assinatura (gerada pelo worker com o INTERNAL_KEY), valida que
  // bate — impede que alguém monte manualmente um link "/r/x/y?to=qualquer-coisa" usando
  // o domínio do dispops como redirecionador aberto pra outro site.
  // Links enviados antes dessa proteção existir (sem "sig") continuam funcionando —
  // não quebra mensagens já entregues no histórico do Telegram.
  const sig = req.query.sig
  if (sig) {
    const expected = crypto.createHmac('sha256', INTERNAL_KEY)
      .update(`${campaignId}:${contactId}:${target}`)
      .digest('hex')
      .slice(0, 16)
    const sigBuf = Buffer.from(String(sig))
    const expBuf = Buffer.from(expected)
    const valid = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf)
    if (!valid) return res.status(400).send('invalid signature')
  }

  db.recordClick({ campaignId, contactId, url: target, buttonLabel: req.query.btn || null }).catch(() => {})
  return res.redirect(302, target)
})

// ── Rate limiting ───────────────────────────────────────────────────────────────
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { ok: false, error: 'Muitas tentativas. Tente novamente em 15 minutos.' },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
})

// Limita rotas de escrita pesada a 10 req/min por sessão autenticada.
// Configura via CAMPAIGN_RATE_LIMIT e CAMPAIGN_RATE_WINDOW_MS.
const CAMPAIGN_RATE_LIMIT     = parseInt(process.env.CAMPAIGN_RATE_LIMIT     || '10')
const CAMPAIGN_RATE_WINDOW_MS = parseInt(process.env.CAMPAIGN_RATE_WINDOW_MS || '60000')

const campaignLimiter = rateLimit({
  windowMs: CAMPAIGN_RATE_WINDOW_MS,
  max: CAMPAIGN_RATE_LIMIT,
  keyGenerator: (req) =>
    req.cookies?.session || req.headers?.['x-session-token'] || req.ip,
  message: {
    ok: false,
    error: `Muitas requisições. Aguarde ${Math.round(CAMPAIGN_RATE_WINDOW_MS / 60000)} minuto(s) e tente novamente.`,
  },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  handler: (req, res, next, options) => {
    log.warn('API', 'Rate limit atingido', {
      rota:  req.path,
      chave: req.cookies?.session
        ? req.cookies.session.slice(0, 8) + '…'
        : (req.ip || '?'),
    })
    res.status(429).json(options.message)
  },
})

// ── Timeout de resposta HTTP ────────────────────────────────────────────────────────
/**
 * Middleware de timeout por requisição.
 * Se a rota não responder dentro de `ms` milissegundos, devolve 503 ao cliente.
 * Nota: encerra apenas a resposta HTTP — processamento em background (BullMQ)
 * continua normalmente. Use para proteger o frontend de requisições travadas.
 */
function requestTimeout(ms) {
  return (req, res, next) => {
    const timer = setTimeout(() => {
      if (res.headersSent) return
      log.warn('API', 'Timeout de resposta HTTP', {
        rota:    req.path,
        metodo:  req.method,
        limitMs: ms,
      })
      res.status(503).json({
        ok:    false,
        error: `O servidor demorou mais de ${Math.round(ms / 1000)}s para responder. Tente novamente.`,
      })
    }, ms)

    // Esse timeout só encerra a RESPOSTA — a rota continua processando em
    // background e pode terminar (sucesso ou erro) bem depois disso, tentando
    // mandar sua própria resposta pro cliente. Como o timeout já mandou uma,
    // essa segunda chamada a res.json() faria o Express lançar
    // ERR_HTTP_HEADERS_SENT (headers já enviados), inclusive dentro de um
    // catch, virando unhandledRejection sem derrubar a rota de verdade nem
    // avisar quem chamou. Troca res.json por uma versão que vira no-op
    // depois que a resposta já foi enviada, pra rota terminar seu
    // processamento em paz sem crashar tentando responder duas vezes.
    const originalJson = res.json.bind(res)
    res.json = (body) => {
      if (res.headersSent) return res
      return originalJson(body)
    }

    // Limpa o timer assim que a resposta for enviada (sucesso ou erro)
    res.on('finish', () => clearTimeout(timer))
    res.on('close',  () => clearTimeout(timer))
    next()
  }
}

// ── Auth middleware ───────────────────────────────────────────────────────────────────
// O valor gravado em dispops:session:<token> agora carrega um papel, não só
// "autenticado sim/não" — 'admin' (sessão completa, senha principal) ou
// 'moderation' (sessão restrita, ver MOD_ADMIN_PASSWORD/POST /api/auth/
// mod-login). Sessão criada antes dessa mudança guarda o valor antigo ('1'),
// que continua tratado como acesso completo (só 'moderation' é especial) —
// nada quebra pra quem já estava logado no deploy dessa mudança.
async function requireAuth(req, res, next) {
  const token = req.cookies?.session || req.headers?.['x-session-token']
  if (!token) return res.status(401).json({ ok: false, error: 'Não autenticado' })
  const role = await redis.get(`dispops:session:${token}`)
  if (!role) return res.status(401).json({ ok: false, error: 'Sessão inválida ou expirada' })
  // Sessão de moderação NUNCA acessa rotas fora de Grupos/Moderação — é
  // exatamente o limite que essa sessão restrita existe pra garantir.
  if (role === 'moderation') return res.status(403).json({ ok: false, error: 'Essa sessão só tem acesso à moderação de grupos' })
  next()
}

// Rotas de moderação aceitam TANTO sessão completa (admin, mesma senha de
// sempre) QUANTO a sessão restrita — só essas rotas específicas (ver
// /api/moderation/* e /api/auth/mod-check abaixo) ficam acessíveis pra quem
// entrou com MOD_ADMIN_PASSWORD.
async function requireModAuth(req, res, next) {
  const token = req.cookies?.session || req.headers?.['x-session-token']
  if (!token) return res.status(401).json({ ok: false, error: 'Não autenticado' })
  const role = await redis.get(`dispops:session:${token}`)
  if (!role) return res.status(401).json({ ok: false, error: 'Sessão inválida ou expirada' })
  next()
}

function requireInternal(req, res, next) {
  const key = req.headers['x-internal-key']
  if (typeof key !== 'string' || !timingSafeEqualStr(key, INTERNAL_KEY)) {
    return res.status(403).json({ ok: false, error: 'Proibido' })
  }
  next()
}

// Nome de quem está operando o sistema, informado voluntariamente em Configurações
// (não é autenticação — a senha continua única e compartilhada). Usado só para
// mostrar "criado/cancelado/pausado por Fulano" no histórico.
function getOperator(req) {
  const raw = req.headers['x-operator-name']
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim().slice(0, 60)
  return trimmed || null
}

// ── Utilitários ───────────────────────────────────────────────────────────────────────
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
 * Faz parse do CSV e retorna os leads válidos.
 * Aceita apenas a coluna `user_id` como identificador do lead.
 * Lança erro se o número de linhas ultrapassar CSV_LEADS_LIMIT para
 * evitar que o parse síncrono bloqueie o event loop com arquivos gigantes.
 *
 * FIX: retorna apenas { id, first_name, tag } — não espalha todos os campos
 * do CSV no objeto do lead para evitar vazar dados sensíveis no payload dos jobs.
 */
/**
 * Detecta o delimitador do CSV automaticamente.
 * Suporta vírgula (padrão internacional) e ponto e vírgula (padrão Excel BR).
 */
function detectDelimiter(text) {
  const firstLine = text.slice(0, text.indexOf('\n') > 0 ? text.indexOf('\n') : 500)
  const semicolons = (firstLine.match(/;/g) || []).length
  const commas     = (firstLine.match(/,/g) || []).length
  return semicolons > commas ? ';' : ','
}

/**
 * Normaliza os campos de um registro CSV para os nomes canônicos.
 * Aliases aceitos para ID:   user_id, id, chat_id, telegram_id, userid, chatid
 * Aliases aceitos para nome: first_name, name, nome
 * Aliases aceitos para tag:  tag
 */
function normalizeRecord(record) {
  const ID_ALIASES   = ['user_id', 'id', 'chat_id', 'telegram_id', 'userid', 'chatid']
  const NAME_ALIASES = ['first_name', 'name', 'nome']
  const TAG_ALIASES  = ['tag']

  const norm = {}
  for (const [k, v] of Object.entries(record)) {
    norm[k.toLowerCase().trim().replace(/^\uFEFF/, '')] = v
  }

  const findAlias = (aliases) => {
    for (const a of aliases) {
      if (norm[a] !== undefined) return norm[a]
    }
    return ''
  }

  return {
    user_id:    String(findAlias(ID_ALIASES)).trim(),
    first_name: String(findAlias(NAME_ALIASES)).trim(),
    tag:        String(findAlias(TAG_ALIASES)).trim(),
  }
}

function parseLeadsCsv(buffer) {
  const text = buffer.toString('utf-8').replace(/^\uFEFF/, '') // strip BOM

  const lineCount = (text.match(/\n/g) || []).length
  if (lineCount > CSV_LEADS_LIMIT) {
    throw Object.assign(
      new Error(`CSV com ${lineCount.toLocaleString('pt-BR')} linhas ultrapassa o limite de ${CSV_LEADS_LIMIT.toLocaleString('pt-BR')} leads por disparo.`),
      { statusCode: 413 }
    )
  }

  const delimiter = detectDelimiter(text)
  const records   = parse(text, { columns: true, skip_empty_lines: true, trim: true, delimiter })

  return records
    .map(normalizeRecord)
    .filter(r => r.user_id && /^\d+$/.test(r.user_id))
    .map(r => ({
      id:         r.user_id,
      first_name: r.first_name || '',
      tag:        r.tag        || '',
    }))
}

/**
 * Faz parse do CSV para listas persistidas.
 * Aceita user_id (e aliases), first_name (e aliases) como colunas.
 * Suporta vírgula e ponto e vírgula como delimitador automaticamente.
 */
function parseListCsv(buffer) {
  const text = buffer.toString('utf-8').replace(/^\uFEFF/, '') // strip BOM
  const lineCount = (text.match(/\n/g) || []).length
  if (lineCount > CSV_LEADS_LIMIT) {
    throw Object.assign(
      new Error(`CSV com ${lineCount.toLocaleString('pt-BR')} linhas ultrapassa o limite de ${CSV_LEADS_LIMIT.toLocaleString('pt-BR')}.`),
      { statusCode: 413 }
    )
  }
  const delimiter = detectDelimiter(text)
  const records   = parse(text, { columns: true, skip_empty_lines: true, trim: true, delimiter })
  return records
    .map(normalizeRecord)
    .filter(r => r.user_id && /^\d+$/.test(r.user_id))
    .map(r => ({
      user_id:    r.user_id,
      first_name: r.first_name || '',
    }))
}

function getAutoRps(fileType) {
  const t = String(fileType || 'text').toLowerCase()
  return t === 'text' ? (1600 / 60) : (900 / 60)
}

// Limites por tipo de mídia — espelha o SpeedSlider do frontend
const RPS_LIMITS = {
  text:       { min: 5,  max: 28 },
  photo:      { min: 3,  max: 15 },
  video:      { min: 2,  max: 15 },
  audio:      { min: 2,  max: 15 },
  voice:      { min: 2,  max: 15 },
  document:   { min: 2,  max: 15 },
  animation:  { min: 2,  max: 15 },
  video_note: { min: 1,  max: 15 },
}

function resolveRps(ratePerSecond, fileType) {
  const t      = String(fileType || 'text').toLowerCase()
  const limits = RPS_LIMITS[t] || RPS_LIMITS.text
  const parsed = parseFloat(ratePerSecond)
  if (!parsed || isNaN(parsed)) return limits.max
  return Math.max(limits.min, Math.min(limits.max, parsed))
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

/**
 * Busca leads do Google Sheets com timeout configurável (SHEETS_FETCH_TIMEOUT_MS).
 * Sem timeout o fetch pode ficar pendurado indefinidamente e travar o worker/dispatch.
 */
async function fetchSheetsLeads(sheetsUrl, tagFilter = '') {
  if (!GOOGLE_SHEETS_API_KEY) throw new Error('GOOGLE_SHEETS_API_KEY não configurada')
  const match = sheetsUrl.match(/\/d\/([\w-]+)/)
  if (!match) throw new Error('URL do Google Sheets inválida')
  const sheetId = match[1]
  const apiUrl = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/A:Z?key=${GOOGLE_SHEETS_API_KEY}`

  let r
  try {
    r = await fetch(apiUrl, { signal: AbortSignal.timeout(SHEETS_FETCH_TIMEOUT_MS) })
  } catch (err) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      throw new Error(`Timeout ao acessar Google Sheets após ${SHEETS_FETCH_TIMEOUT_MS / 1000}s. Verifique a URL ou tente novamente.`)
    }
    throw err
  }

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

// Tamanho de cada chunk do addBulk. 10k jobs por chamada Redis mantém
// uso de memória estável mesmo em bases de 500k+ leads.
const ENQUEUE_CHUNK = parseInt(process.env.ENQUEUE_CHUNK || '10000')

async function enqueueCampaign({ campaignId, leads, botToken, botUsername = null, ratePerSecond,
  message, fileUrl, fileType, caption, buttons, parseMode, jitterMs = 0,
  steps = null, trackClicks = false, probeOnly = false }) {

  // Normaliza para formato de steps — compatibilidade total com campanhas simples
  const effectiveSteps = (steps && steps.length > 0)
    ? steps
    : [{ message: message || '', fileUrl: fileUrl || null, fileType: fileType || null,
         caption: caption || null, buttons: buttons || [], parseMode: parseMode || null, delay: 0 }]

  const rps = resolveRps(ratePerSecond, effectiveSteps[0]?.fileType || fileType)
  const delayBetween = Math.round(1000 / rps)

  // Calcula delays cumulativos por etapa (ms)
  // step.delay = segundos a aguardar ANTES desta etapa (relativo à etapa anterior)
  // Ex: steps com delay [0, 5, 8] → cumulativeDelays [0, 5000, 13000]
  const cumulativeDelays = []
  let cum = 0
  for (const step of effectiveSteps) {
    cum += (step.delay || 0) * 1000   // soma ANTES de registrar
    cumulativeDelays.push(cum)
  }

  const isMultiStep = effectiveSteps.length > 1

  let queued = 0
  for (let offset = 0; offset < leads.length; offset += ENQUEUE_CHUNK) {
    const chunk = leads.slice(offset, offset + ENQUEUE_CHUNK)
    const jobs  = []

    for (let j = 0; j < chunk.length; j++) {
      const lead      = chunk[j]
      const i         = offset + j
      const baseDelay = jitterMs + i * delayBetween

      for (let stepIdx = 0; stepIdx < effectiveSteps.length; stepIdx++) {
        const step = effectiveSteps[stepIdx]
        const pm   = step.parseMode || null

        const escHtml = pm === 'HTML'
          ? (s) => (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
          : (s) => s || ''

        const firstName = escHtml(lead.first_name)
        const name      = escHtml(lead.name || lead.first_name)
        const tag       = escHtml(lead.tag)

        const text = step.message
          ? step.message
              .replace(/\{first_name\}/gi, firstName)
              .replace(/\{name\}/gi,       name)
              .replace(/\{tag\}/gi,        tag)
          : ''

        jobs.push({
          name: 'send',
          data: {
            campaignId, chatId: lead.id, botToken, text,
            botUsername: botUsername || null,
            caption:   step.caption   || undefined,
            fileUrl:   step.fileUrl   || undefined,
            fileType:  step.fileType  || undefined,
            buttons:   step.buttons   || [],
            parseMode: pm             || undefined,
            trackClicks: !!trackClicks,
            probeOnly: !!probeOnly,
            startedAt: Date.now(),
            maxRps:    rps,
          },
          opts: {
            delay: baseDelay + cumulativeDelays[stepIdx],
            // Single-step: formato original com ":" (compatibilidade com campanhas em voo)
            // Multi-step: usa "_" pois BullMQ rejeita ":" em custom IDs em versões recentes
            jobId: isMultiStep
              ? `${campaignId}_${lead.id}_${stepIdx}_${i}`
              : `${campaignId}:${lead.id}:${i}`,
          },
        })
      }
    }

    await queue.addBulk(jobs)
    queued += jobs.length
    log.info('API', 'Lote enfileirado', {
      campanha:  campaignId.slice(0, 8) + '…',
      lote:      `${offset + 1}–${offset + chunk.length}`,
      total:     leads.length,
      etapas:    effectiveSteps.length,
    })

    // Libera o event loop entre chunks — evita que o enqueue de campanhas
    // grandes (100k+ leads) bloqueie outras requisições (polling de status, etc.)
    await new Promise(resolve => setImmediate(resolve))
  }

  // ETA correto para sequências:
  // tempo total = (N leads / rps) + soma dos delays entre etapas
  // Ex: 50k leads, 28 msg/s, delays [0,5,8] → 50000/28 + 13 ≈ 1799s
  const totalStepDelaySec = effectiveSteps.length > 1
    ? effectiveSteps.slice(1).reduce((acc, s) => acc + (s.delay || 0), 0)
    : 0
  const estimatedSeconds  = Math.ceil(leads.length / rps) + totalStepDelaySec
  const estimatedFinishAt = Date.now() + jitterMs + estimatedSeconds * 1000
  const totalJobs         = leads.length * effectiveSteps.length

  await redis.set(
    `dispops:campaign:${campaignId}:eta_meta`,
    JSON.stringify({ total: totalJobs, rps, maxRps: rps, startedAt: Date.now(), tokenKey: botToken || '' }),
    'EX', 86400
  )

  return { queued, estimatedSeconds, estimatedFinishAt, currentRate: rps }
}

// Enfileira um job de apagar por mensagem — mesmo padrão de chunk do
// enqueueCampaign (addBulk em lotes, libera o event loop entre eles), mas
// sem nenhum dos campos de campanha (sem message/fileType/etc, sem steps):
// é só "apague esse chat_id/message_id nesse bot". requestId é o próprio
// campaignId, usado pra acumular deleted/failed em dispops:delete:<id>:counters.
async function enqueueDeleteMessages({ requestId, botToken, entries, deletedBy }) {
  let queued = 0
  for (let offset = 0; offset < entries.length; offset += ENQUEUE_CHUNK) {
    const chunk = entries.slice(offset, offset + ENQUEUE_CHUNK)
    const jobs = chunk.map((e, j) => ({
      name: 'delete_message',
      data: { requestId, botToken, chatId: e.chat_id, messageId: e.message_id },
      opts: { jobId: `del_${requestId}_${offset + j}` },
    }))
    await queue.addBulk(jobs)
    queued += jobs.length
    await new Promise(resolve => setImmediate(resolve))
  }
  await redis.set(`dispops:delete:${requestId}:total`, String(queued), 'EX', 7 * 86400)
  // Lido pelo worker só na finalização (quando grava messages_deleted_by no
  // histórico) — não afeta em nada o processamento dos jobs de apagar.
  if (deletedBy) await redis.set(`dispops:delete:${requestId}:by`, deletedBy, 'EX', 7 * 86400)
  return queued
}

function buildPreviewPayload(record) {
  const buttons = (() => {
    try {
      const raw = record.buttons
      if (!raw) return []
      return typeof raw === 'string' ? JSON.parse(raw) : raw
    } catch { return [] }
  })()
  return {
    fileType:  record.file_type  || 'text',
    fileUrl:   record.file_url   || null,
    message:   record.message    || '',
    caption:   record.caption    || null,
    parseMode: record.parse_mode || null,
    buttons,
  }
}

// ── Lê contadores reais do Redis para uma campanha ────────────────────────────────────────
async function readCampaignCounters(campaignId) {
  const raw = await redis.hgetall(`dispops:campaign:${campaignId}:counters`)
  return {
    sent:     parseInt(raw?.sent     || 0),
    failed:   parseInt(raw?.failed   || 0),
    canceled: parseInt(raw?.canceled || 0),
  }
}


// Parseia contactStatuses do form/body — aceita JSON array ou string legada
function parseContactStatuses(raw) {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.length > 0) return parsed
    return null
  } catch {
    return typeof raw === 'string' && raw.trim() ? [raw.trim()] : null
  }
}

// Detecta se os statuses de contato representam um disparo de reengajamento
// (dispara só para 'bloqueado' — usado tanto para marcar a flag do worker
// quanto para excluir a campanha das métricas de saúde/sucesso).
// FormData sempre manda strings — "false" não pode virar truthy só por não ser vazio.
// Aceita boolean real (JSON) ou string 'true'/'1' (multipart/FormData).
function isTruthy(v) {
  return v === true || v === 'true' || v === '1'
}

function isReengageStatuses(contactStatuses) {
  if (!contactStatuses || contactStatuses.length !== 1) return false
  return contactStatuses[0].toLowerCase().trim() === 'bloqueado'
}

// Marca no Redis que esta campanha é de reengajamento (disparo só para 'bloqueado').
// O worker usa essa flag para, em caso de envio bem-sucedido, voltar o status
// do contato para 'frio' — sinal de que ele voltou a receber mensagens do bot.
async function markReengageIfApplicable(campaignId, contactStatuses) {
  if (!isReengageStatuses(contactStatuses)) return
  await redis.set(`dispops:campaign:${campaignId}:reengage`, '1', 'EX', 86400)
}

// ── Auth ──────────────────────────────────────────────────────────────────────────────
app.post('/api/auth/login', loginLimiter, async (req, res) => {
  const { password } = req.body
  const ip = req.ip || req.headers['x-forwarded-for'] || '?'
  if (password !== ADMIN_PASSWORD) {
    log.warn('API', 'Login inválido', { ip })
    return res.status(401).json({ ok: false, error: 'Senha incorreta' })
  }
  const token = crypto.randomBytes(32).toString('hex')
  await redis.set(`dispops:session:${token}`, 'admin', 'EX', SESSION_TTL_SEC)
  res.cookie('session', token, {
    httpOnly: true,
    secure:   IS_PRODUCTION,
    maxAge:   SESSION_TTL_SEC * 1000,
    sameSite: 'strict',
  })
  log.ok('API', 'Login realizado', { ip })
  return res.json({ ok: true, token })
})

// Login separado pra visão restrita de moderação de grupos (ver
// requireModAuth) — mesma proteção de força bruta do login principal, cookie
// com o mesmo nome (só uma sessão de cada vez por navegador, igual o login
// normal), mas o valor gravado na sessão ('moderation') é o que faz
// requireAuth recusar essa sessão em qualquer rota fora de Grupos/Moderação.
app.post('/api/auth/mod-login', loginLimiter, async (req, res) => {
  const { password } = req.body
  const ip = req.ip || req.headers['x-forwarded-for'] || '?'
  if (!MOD_ADMIN_PASSWORD) {
    return res.status(500).json({ ok: false, error: 'Login de moderação não configurado nesse servidor.' })
  }
  if (password !== MOD_ADMIN_PASSWORD) {
    log.warn('API', 'Login de moderação inválido', { ip })
    return res.status(401).json({ ok: false, error: 'Senha incorreta' })
  }
  const token = crypto.randomBytes(32).toString('hex')
  await redis.set(`dispops:session:${token}`, 'moderation', 'EX', SESSION_TTL_SEC)
  res.cookie('session', token, {
    httpOnly: true,
    secure:   IS_PRODUCTION,
    maxAge:   SESSION_TTL_SEC * 1000,
    sameSite: 'strict',
  })
  log.ok('API', 'Login de moderação realizado', { ip })
  return res.json({ ok: true, token })
})

app.post('/api/auth/logout', async (req, res) => {
  const token = req.cookies?.session
  if (token) await redis.del(`dispops:session:${token}`)
  res.clearCookie('session')
  return res.json({ ok: true })
})

app.get('/api/auth/check', requireAuth, (req, res) => res.json({ ok: true }))
app.get('/api/auth/mod-check', requireModAuth, (req, res) => res.json({ ok: true }))

// ── Bots ──────────────────────────────────────────────────────────────────────────────
app.get('/api/bots', requireAuth, async (req, res) => {
  try {
    const bots = await db.listBots()
    const botsWithLock = await Promise.all(bots.map(async b => {
      const lockOwner = await getBotLockOwner(b.token)
      return { ...b, locked: !!lockOwner, lockOwner: lockOwner || null }
    }))
    return res.json({ ok: true, bots: botsWithLock })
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

// GET /api/bots/:id/photo — foto de perfil do bot
app.get('/api/bots/:id/photo', requireAuth, async (req, res) => {
  try {
    const bot = await db.getBot(req.params.id)
    if (!bot) return res.json({ ok: true, url: null })
    const tgRes  = await fetch(`https://api.telegram.org/bot${bot.token}/getUserProfilePhotos?user_id=${bot.token.split(':')[0]}&limit=1`)
    const tgData = await tgRes.json()
    if (!tgData.ok || !tgData.result?.photos?.length) return res.json({ ok: true, url: null })
    const fileId   = tgData.result.photos[0][0].file_id
    const fileRes  = await fetch(`https://api.telegram.org/bot${bot.token}/getFile?file_id=${fileId}`)
    const fileData = await fileRes.json()
    if (!fileData.ok) return res.json({ ok: true, url: null })
    return res.json({ ok: true, url: `https://api.telegram.org/file/bot${bot.token}/${fileData.result.file_path}` })
  } catch { return res.json({ ok: true, url: null }) }
})

// GET /api/bots/:id/file-url?file_id=XXX — resolve URL pública de um arquivo pelo file_id
app.get('/api/bots/:id/file-url', requireAuth, async (req, res) => {
  try {
    const { file_id } = req.query
    if (!file_id) return res.status(400).json({ ok: false, error: 'file_id obrigatório' })

    const bot = await db.getBot(req.params.id)
    if (!bot) return res.status(404).json({ ok: false, error: 'Bot não encontrado' })

    // Chama getFile do Telegram para obter o file_path
    const tgRes = await fetch(
      `https://api.telegram.org/bot${bot.token}/getFile?file_id=${encodeURIComponent(file_id)}`
    )
    const tgData = await tgRes.json()

    if (!tgData.ok) {
      return res.status(400).json({ ok: false, error: tgData.description || 'Telegram: arquivo não encontrado' })
    }

    const fileUrl = `https://api.telegram.org/file/bot${bot.token}/${tgData.result.file_path}`
    return res.json({ ok: true, url: fileUrl, file_path: tgData.result.file_path })
  } catch (e) {
    log.error('API', 'GET /api/bots/:id/file-url', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// GET /api/bots/workspaces — lista workspace_ids distintos que existem em dops_contacts
app.get('/api/bots/workspaces', requireAuth, async (req, res) => {
  try {
    const workspaces = await db.listWorkspaces()
    return res.json({ ok: true, workspaces })
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.patch('/api/bots/:id', requireAuth, async (req, res) => {
  try {
    const { name, workspace_id } = req.body
    const bot = await db.updateBot(req.params.id, { name, workspace_id, color: req.body.color, ai_persona: req.body.ai_persona, ai_knowledge: req.body.ai_knowledge, ai_max_paragraphs: req.body.ai_max_paragraphs, tracking_domain: req.body.tracking_domain })
    return res.json({ ok: true, bot })
  } catch (e) {
    log.error('API', 'PATCH /api/bots/:id', { erro: e.message })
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

// ── Verificação de saúde do bot — detecta token revogado/bloqueado ANTES de
// começar um disparo, em vez de só descobrir no meio do envio ─────────────
app.get('/api/bots/:id/health', requireAuth, async (req, res) => {
  try {
    const bot = await db.getBot(req.params.id)
    if (!bot) return res.status(404).json({ ok: false, error: 'Bot não encontrado' })
    const tgBot = new TelegramBot(bot.token, { polling: false })
    try {
      const me = await tgBot.getMe()
      return res.json({ ok: true, healthy: true, username: me.username })
    } catch (err) {
      const statusCode  = err?.response?.statusCode || null
      const description = err?.response?.body?.description || err.message
      log.warn('API', 'Bot com problema de saúde detectado', { bot: bot.name, statusCode, description })
      return res.json({ ok: true, healthy: false, statusCode, reason: description })
    }
  } catch (e) {
    log.error('API', 'GET /api/bots/:id/health', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Liberar lock preso de um bot (emergência) ─────────────────────────────────────────────
app.post('/api/bots/:id/release-lock', requireAuth, async (req, res) => {
  try {
    const bot = await db.getBot(req.params.id)
    if (!bot) return res.status(404).json({ ok: false, error: 'Bot não encontrado' })
    const lockKey = `dispops:bot-lock:${bot.token}`
    const owner   = await redis.get(lockKey)
    await redis.del(lockKey)
    log.warn('API', '🔓 Lock de bot liberado manualmente', {
      bot:      '@' + (bot.username || bot.name),
      campaign: owner ? owner.slice(0, 8) + '…' : '(nenhum)',
    })
    return res.json({ ok: true, released: true, wasLockedBy: owner || null })
  } catch (e) {
    log.error('API', 'POST /api/bots/:id/release-lock', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Planilhas cadastradas ───────────────────────────────────────────────────────────────
app.get('/api/sheets', requireAuth, async (req, res) => {
  try {
    const sheets = await db.listSheets()
    return res.json({ ok: true, sheets })
  } catch (e) {
    log.error('API', 'GET /api/sheets', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/sheets', requireAuth, async (req, res) => {
  try {
    const { name, url, tag_filter } = req.body
    if (!name || !url)
      return res.status(400).json({ ok: false, error: 'name e url obrigatórios' })
    if (!url.includes('docs.google.com/spreadsheets'))
      return res.status(400).json({ ok: false, error: 'URL deve ser de uma planilha Google Sheets' })
    const sheet = await db.createSheet({ name, url, tag_filter: tag_filter || null })
    log.ok('API', 'Planilha cadastrada', { nome: sheet.name })
    return res.json({ ok: true, sheet })
  } catch (e) {
    log.error('API', 'POST /api/sheets', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.delete('/api/sheets/:id', requireAuth, async (req, res) => {
  try {
    await db.deleteSheet(req.params.id)
    log.ok('API', 'Planilha removida', { id: req.params.id })
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'DELETE /api/sheets/:id', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Disparo imediato ──────────────────────────────────────────────────────────────────
// Timeout dinâmico: Sheets recebe 90s (inclui os 60s do fetch interno),
// CSV recebe 30s (parse + enfileiramento).
app.post('/api/campaigns', requireAuth, campaignLimiter, (req, res, next) => {
  const isSheets = (req.body?.leadsSource === 'sheets') || (!req.headers['content-type']?.includes('multipart') && !req.body?.leads)
  requestTimeout(isSheets ? TIMEOUT_SHEETS_MS : TIMEOUT_CAMPAIGN_MS)(req, res, next)
}, upload.single('csv'), async (req, res) => {
  try {
    const { botId, message, caption, fileUrl, fileType, parseMode,
            leadsSource, sheetsUrl, sheetsTag, templateId } = req.body
    // "Só verificar" (ver Campanhas → atalho de reengajamento) — não entrega
    // NENHUM conteúdo pro contato, só confirma se ele ainda tem o bot
    // bloqueado (ver sendTelegram em worker.js, que troca o envio real por
    // um sendChatAction quando isso está ligado). Por não entregar nada, não
    // faz sentido exigir mensagem/mídia nem rodar a checagem de compliance
    // publicitário — não existe conteúdo publicitário nenhum sendo enviado.
    const probeOnly = isTruthy(req.body.probeOnly)
    const buttons = probeOnly ? [] : parseButtons(req.body.buttons)
    if (!botId) return res.status(400).json({ ok: false, error: 'botId obrigatório' })
    const bot = await db.getBot(botId)
    if (!bot) return res.status(400).json({ ok: false, error: 'Bot não encontrado' })

    const lockOwner = await getBotLockOwner(bot.token)
    if (lockOwner) {
      const ownerCampaign = await db.getCampaign(lockOwner)
      const ownerFinished = ownerCampaign && ['completed', 'canceled', 'failed'].includes(ownerCampaign.status)
      if (ownerFinished) {
        await releaseBotLock(bot.token, lockOwner)
        log.warn('API', 'Lock órfão liberado automaticamente (campanha)', {
          bot:    '@' + (bot.username || bot.name),
          owner:  lockOwner.slice(0, 8) + '…',
          status: ownerCampaign.status,
        })
      } else {
        log.warn('API', 'Campanha bloqueada — bot já em uso', {
          bot:   '@' + (bot.username || bot.name),
          owner: lockOwner.slice(0, 8) + '…',
        })
        return res.status(409).json({
          ok:    false,
          error: `Bot @${bot.username || bot.name} já está sendo usado pela campanha ${lockOwner.slice(0, 8)}…. Aguarde ela terminar ou cancele-a antes de iniciar outra.`,
          conflictCampaignId: lockOwner,
        })
      }
    }

    let leads = []
    const source = leadsSource || (req.file ? 'csv' : 'sheets')

    if (source === 'sheets') {
      if (!sheetsUrl) return res.status(400).json({ ok: false, error: 'sheetsUrl obrigatório quando leadsSource=sheets' })
      leads = await fetchSheetsLeads(sheetsUrl, sheetsTag || '')
    } else if (source === 'list') {
      const listId = req.body.listId
      if (!listId) return res.status(400).json({ ok: false, error: 'listId obrigatório quando leadsSource=list' })
      const list = await db.getList(listId)
      if (!list) return res.status(400).json({ ok: false, error: 'Lista não encontrada' })
      // loadListLeads já retorna { id, first_name } — não remapear com l.user_id (seria undefined)
      leads = await db.loadListLeads(listId)
    } else if (source === 'contacts') {
      // Disparo via tabela dops_contacts — filtra pelo workspace_id do bot
      if (!bot.workspace_id)
        return res.status(400).json({ ok: false, error: 'Bot não tem workspace_id vinculado. Edite o bot e defina o workspace.' })
      const contactStatuses = parseContactStatuses(req.body.contactStatuses || req.body.contactStatus)
      leads = await db.loadContactLeads(bot.workspace_id, contactStatuses)
      if (!leads.length)
        return res.status(400).json({ ok: false, error: `Nenhum contato${contactStatuses ? ` com status [${contactStatuses.join(', ')}]` : ''} encontrado para este workspace.` })
    } else {
      if (req.file)            leads = parseLeadsCsv(req.file.buffer)
      else if (req.body.leads) leads = JSON.parse(req.body.leads)
    }

    if (!leads.length) return res.status(400).json({ ok: false, error: 'Nenhum lead válido encontrado' })

    const campaignId = crypto.randomUUID()
    const ratePerSec = resolveRps(req.body.ratePerSecond, fileType)

    const acquired = await acquireBotLock(bot.token, campaignId)
    if (!acquired) {
      const owner = await getBotLockOwner(bot.token)
      return res.status(409).json({
        ok:    false,
        error: `Bot @${bot.username || bot.name} acabou de ser bloqueado pela campanha ${(owner || '?').slice(0, 8)}….`,
        conflictCampaignId: owner,
      })
    }

    // ── Valida HTML antes de enfileirar ──────────────────────────────────────
    // Pulado no modo "só verificar" — não existe mensagem nenhuma pra validar
    // ou checar compliance, o envio real nem chega a acontecer.
    if (!probeOnly) {
      const _htmlCampaign = validateTelegramHtml(message || caption || '')
      if (!_htmlCampaign.ok)
        return res.status(400).json({ ok: false, error: `HTML inválido na mensagem: ${_htmlCampaign.error}` })

      // Conformidade publicitária: apenas registra: diferente do HTML inválido
      // (que quebraria o envio no Telegram), aqui o disparo segue normalmente.
      logBetCompliance('campanha', message || caption || '', buttons, { bot: '@' + (bot.username || bot.name) })
    }

    await db.createCampaign({
      id: campaignId, botId: bot.id, botToken: bot.token,
      type: fileType || 'text', message: probeOnly ? '' : (message || ''), caption: caption || null,
      fileUrl: fileUrl || null, fileType: fileType || null, buttons,
      parseMode: parseMode || null, leadsSource: source, leadsCount: leads.length, ratePerSec,
      // "Só verificar" nunca entrega nada — falha de quem continua bloqueado é
      // sempre esperada, então entra na mesma exclusão de métricas que já
      // existe pra reengajamento normal (ver isReengage em createCampaign).
      isReengage: probeOnly || (source === 'contacts' && isReengageStatuses(parseContactStatuses(req.body.contactStatuses || req.body.contactStatus))),
      trackClicks: isTruthy(req.body.trackClicks),
      createdBy: getOperator(req),
      templateId: templateId || null,
    })

    if (source === 'contacts') {
      await markReengageIfApplicable(campaignId, parseContactStatuses(req.body.contactStatuses || req.body.contactStatus))
    }
    // Mesmo raciocínio do isReengage acima — força a flag de reengajamento no
    // Redis (usada pelo worker pra reverter o status de quem respondeu) mesmo
    // que o filtro de status não seja exatamente ['bloqueado'] sozinho.
    if (probeOnly) await redis.set(`dispops:campaign:${campaignId}:reengage`, '1', 'EX', 86400)

    const { queued, estimatedSeconds, estimatedFinishAt, currentRate } =
      await enqueueCampaign({
        campaignId, leads, botToken: bot.token, botUsername: bot.username || bot.name || null, ratePerSecond: ratePerSec,
        message: probeOnly ? '' : (message || ''), fileUrl: probeOnly ? null : (fileUrl || null), fileType: probeOnly ? 'text' : (fileType || null),
        caption: caption || null, buttons, parseMode: parseMode || null,
        trackClicks: isTruthy(req.body.trackClicks),
        probeOnly,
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
    const status = e.statusCode || 500
    log.error('API', 'POST /api/campaigns', { erro: e.message })
    return res.status(status).json({ ok: false, error: e.message })
  }
})

// Embaralha (Fisher-Yates) — usado pra dividir a base entre variantes do teste A/B
function shuffleArray(arr) {
  const a = arr.slice()
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

// Divide um array em N partes o mais equilibradas possível
function splitEvenly(arr, parts) {
  const result = []
  const base = Math.floor(arr.length / parts)
  let extra = arr.length % parts
  let idx = 0
  for (let i = 0; i < parts; i++) {
    const size = base + (extra > 0 ? 1 : 0)
    if (extra > 0) extra--
    result.push(arr.slice(idx, idx + size))
    idx += size
  }
  return result
}

const VARIANT_LABELS = ['A', 'B', 'C', 'D', 'E', 'F']

// ── Teste A/B de copy ────────────────────────────────────────────────────────
// Variantes rodam SEQUENCIALMENTE no mesmo bot — a primeira é enfileirada aqui
// como uma campanha normal (mesma trava de bot, mesmo pipeline). As demais
// ficam guardadas e o cron em worker.js as inicia assim que a anterior termina.
app.post('/api/campaigns/ab-test', requireAuth, campaignLimiter, requestTimeout(TIMEOUT_CAMPAIGN_MS), upload.single('csv'), async (req, res) => {
  try {
    const { botId, leadsSource, sheetsUrl, sheetsTag, label } = req.body
    if (!botId) return res.status(400).json({ ok: false, error: 'botId obrigatório' })
    const bot = await db.getBot(botId)
    if (!bot) return res.status(400).json({ ok: false, error: 'Bot não encontrado' })

    let variants
    try { variants = JSON.parse(req.body.variants || '[]') } catch { variants = [] }
    if (!Array.isArray(variants) || variants.length < 2)
      return res.status(400).json({ ok: false, error: 'Informe pelo menos 2 variantes para o teste A/B' })
    if (variants.length > VARIANT_LABELS.length)
      return res.status(400).json({ ok: false, error: `Máximo de ${VARIANT_LABELS.length} variantes` })

    // Valida HTML de cada variante antes de mexer em qualquer coisa
    for (const v of variants) {
      const check = validateTelegramHtml(v.message || v.caption || '')
      if (!check.ok) return res.status(400).json({ ok: false, error: `HTML inválido em uma variante: ${check.error}` })
    }

    const lockOwner = await getBotLockOwner(bot.token)
    if (lockOwner) {
      const ownerCampaign = await db.getCampaign(lockOwner)
      const ownerFinished = ownerCampaign && ['completed', 'canceled', 'failed'].includes(ownerCampaign.status)
      if (ownerFinished) {
        await releaseBotLock(bot.token, lockOwner)
      } else {
        return res.status(409).json({
          ok: false,
          error: `Bot @${bot.username || bot.name} já está sendo usado pela campanha ${lockOwner.slice(0, 8)}…. Aguarde ela terminar ou cancele-a antes de iniciar um teste A/B.`,
          conflictCampaignId: lockOwner,
        })
      }
    }

    // Resolve os leads (mesma lógica do disparo normal)
    let leads = []
    const source = leadsSource || (req.file ? 'csv' : 'sheets')
    if (source === 'sheets') {
      if (!sheetsUrl) return res.status(400).json({ ok: false, error: 'sheetsUrl obrigatório quando leadsSource=sheets' })
      leads = await fetchSheetsLeads(sheetsUrl, sheetsTag || '')
    } else if (source === 'list') {
      const listId = req.body.listId
      if (!listId) return res.status(400).json({ ok: false, error: 'listId obrigatório quando leadsSource=list' })
      const list = await db.getList(listId)
      if (!list) return res.status(400).json({ ok: false, error: 'Lista não encontrada' })
      leads = await db.loadListLeads(listId)
    } else if (source === 'contacts') {
      if (!bot.workspace_id)
        return res.status(400).json({ ok: false, error: 'Bot não tem workspace_id vinculado. Edite o bot e defina o workspace.' })
      const contactStatuses = parseContactStatuses(req.body.contactStatuses || req.body.contactStatus)
      leads = await db.loadContactLeads(bot.workspace_id, contactStatuses)
      if (!leads.length)
        return res.status(400).json({ ok: false, error: `Nenhum contato${contactStatuses ? ` com status [${contactStatuses.join(', ')}]` : ''} encontrado para este workspace.` })
    } else {
      if (req.file)            leads = parseLeadsCsv(req.file.buffer)
      else if (req.body.leads) leads = JSON.parse(req.body.leads)
    }
    if (!leads.length) return res.status(400).json({ ok: false, error: 'Nenhum lead válido encontrado' })
    if (leads.length < variants.length)
      return res.status(400).json({ ok: false, error: `Poucos leads (${leads.length}) para dividir entre ${variants.length} variantes` })

    // Embaralha e divide igualmente entre as variantes
    const groups = splitEvenly(shuffleArray(leads), variants.length)
    const ratePerSec = resolveRps(req.body.ratePerSecond, variants[0]?.fileType)
    const abTestId = crypto.randomUUID()

    const variantsMeta = variants.map((v, i) => ({
      variant:   VARIANT_LABELS[i],
      message:   v.message   || '',
      caption:   v.caption   || null,
      fileUrl:   v.fileUrl   || null,
      fileType:  v.fileType  || null,
      buttons:   Array.isArray(v.buttons) ? v.buttons : [],
      parseMode: v.parseMode || null,
      leadsCount: groups[i].length,
    }))

    await db.createAbTest({ id: abTestId, botId: bot.id, label: label || null, variants: variantsMeta, ratePerSec })

    // Guarda os leads das variantes seguintes — só a primeira começa agora
    for (let i = 1; i < variantsMeta.length; i++) {
      await db.storeAbTestVariantLeads(abTestId, variantsMeta[i].variant, groups[i])
    }

    // Inicia a variante A imediatamente — é uma campanha normal, com o vínculo ao teste
    const first = variantsMeta[0]
    const campaignId = crypto.randomUUID()
    const acquired = await acquireBotLock(bot.token, campaignId)
    if (!acquired) {
      return res.status(409).json({ ok: false, error: `Bot @${bot.username || bot.name} acabou de ser bloqueado por outra campanha.` })
    }

    await db.createCampaign({
      id: campaignId, botId: bot.id, botToken: bot.token,
      type: first.fileType || 'text', message: first.message, caption: first.caption,
      fileUrl: first.fileUrl, fileType: first.fileType, buttons: first.buttons,
      parseMode: first.parseMode, leadsSource: source, leadsCount: groups[0].length, ratePerSec,
      trackClicks: true,
      createdBy: getOperator(req),
    })

    const { queued } = await enqueueCampaign({
      campaignId, leads: groups[0], botToken: bot.token, botUsername: bot.username || bot.name || null,
      ratePerSecond: ratePerSec, message: first.message, fileUrl: first.fileUrl, fileType: first.fileType,
      caption: first.caption, buttons: first.buttons, parseMode: first.parseMode, trackClicks: true,
    })

    // Vincula a campanha real ao teste (ab_test_id/ab_variant não fazem parte
    // do createCampaign padrão — update direto e leve, só nesses 2 campos)
    await db.linkCampaignToAbTest(campaignId, abTestId, first.variant)

    log.campaign('API', 'Teste A/B iniciado', {
      teste: abTestId.slice(0, 8) + '…', bot: '@' + (bot.username || bot.name),
      variantes: variants.length, leadsPorVariante: groups.map(g => g.length).join('/'),
    })

    return res.json({ ok: true, abTestId, firstCampaignId: campaignId, variants: variantsMeta, queued })
  } catch (e) {
    log.error('API', 'POST /api/campaigns/ab-test', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.get('/api/ab-tests', requireAuth, async (req, res) => {
  try {
    const limit = Math.min(100, parseInt(req.query.limit) || 30)
    return res.json({ ok: true, tests: await db.listAbTests(limit) })
  } catch (e) {
    log.error('API', 'GET /api/ab-tests', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.get('/api/ab-tests/:id', requireAuth, async (req, res) => {
  try {
    const detail = await db.getAbTestDetail(req.params.id)
    if (!detail) return res.status(404).json({ ok: false, error: 'Teste não encontrado' })
    return res.json({ ok: true, test: detail })
  } catch (e) {
    log.error('API', 'GET /api/ab-tests/:id', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.get('/api/campaigns', requireAuth, async (req, res) => {
  try {
    const active  = await db.getActiveCampaigns()
    const history = await db.getCampaignHistory(50)

    // Auto-fix: campanhas em 'running' cujos contadores indicam conclusão.
    // As leituras no Redis são independentes entre si — buscar em paralelo em vez de
    // uma de cada vez evita que o tempo de resposta cresça a cada campanha ativa.
    const runningCampaigns = active.filter(c => c.status === 'running')
    const runningCounters = await Promise.all(
      runningCampaigns.map(c => redis.hgetall(`dispops:campaign:${c.id}:counters`).catch(() => null))
    )
    runningCampaigns.forEach((c, i) => {
      const raw = runningCounters[i]
      const sent     = parseInt(raw?.sent     || c.sent     || 0)
      const failed   = parseInt(raw?.failed   || c.failed   || 0)
      const canceled = parseInt(raw?.canceled || c.canceled || 0)
      const done  = sent + failed + canceled
      const total = c.leads_count || 0

      // Considera concluída se: contadores batem com total OU redis não existe mais E tem contadores no banco
      const redisGone     = !raw || Object.keys(raw).length === 0
      const bankDone      = redisGone && (c.sent + c.failed + c.canceled) >= total && total > 0
      const countersDone  = total > 0 && done >= total

      if (countersDone || bankDone) {
        const durationSec = c.created_at
          ? Math.round((Date.now() - new Date(c.created_at).getTime()) / 1000)
          : 0
        db.finalizeCampaign(c.id, { sent, failed, canceled, status: 'completed', durationSec }).catch(() => {})
        db.finalizeScheduled(c.id, 'completed').catch(() => {})
        if (c.bot_token) releaseBotLock(c.bot_token, c.id).catch(() => {})
        c.status = 'completed'
      }
    })

    // Anexa contagem de cliques só para campanhas com rastreamento ligado —
    // uma query leve extra, sem impacto pras demais (maioria não tem a flag).
    const trackedIds = history.filter(c => c.track_clicks).map(c => c.id)
    if (trackedIds.length > 0) {
      const clickCounts = await db.getClickCounts(trackedIds)
      for (const c of history) {
        if (c.track_clicks) {
          c.click_count  = clickCounts[c.id]?.total  || 0
          c.click_unique = clickCounts[c.id]?.unique || 0
        }
      }
    }

    return res.json({
      ok: true,
      active: active.filter(c => c.status === 'running' || c.status === 'paused'),
      history,
      retentionDays: CAMPAIGN_RETENTION_DAYS,
    })
  } catch (e) {
    log.error('API', 'GET /api/campaigns', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// Quebra de cliques por botão — buscada sob demanda (só quando a pessoa abre o detalhe),
// não em toda listagem de histórico.
app.get('/api/campaigns/:id/clicks', requireAuth, async (req, res) => {
  try {
    const { byButton, total, unique } = await db.getClickBreakdown(req.params.id)
    return res.json({ ok: true, breakdown: byButton, total, unique })
  } catch (e) {
    log.error('API', 'GET /api/campaigns/:id/clicks', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// Cria uma lista nova a partir dos contatos que clicaram numa campanha
// (opcionalmente filtrando por um botão específico).
app.post('/api/campaigns/:id/clicks/create-list', requireAuth, async (req, res) => {
  try {
    const { name, buttonLabel } = req.body
    if (!name || !name.trim()) return res.status(400).json({ ok: false, error: 'Nome da lista obrigatório' })

    const campaign = await db.getCampaign(req.params.id)
    const { list, count } = await db.createListFromClicks({
      campaignId: req.params.id,
      buttonLabel: buttonLabel || null,
      name: name.trim(),
      botId: campaign?.bot_id || null,
    })

    if (!list) return res.status(400).json({ ok: false, error: 'Nenhum contato clicou ainda — nada pra colocar na lista' })

    log.ok('API', 'Lista criada a partir de cliques', { lista: list.id, campanha: req.params.id.slice(0, 8) + '…', total: count })
    return res.json({ ok: true, list, count })
  } catch (e) {
    log.error('API', 'POST /api/campaigns/:id/clicks/create-list', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// Extraído de GET /api/campaigns/:id/status pra ser reaproveitado também pelo
// SSE de /api/campaigns/:id/events — mesma lógica, duas formas de entrega
// (poll sob demanda vs. stream empurrado), sem duplicar a computação em si.
async function computeCampaignStatus(campaignId) {
  // getCampaign (Supabase) e hgetall (Redis) são independentes — busca em
  // paralelo em vez de em série, essa rota é chamada a cada poucos segundos
  // por campanha ativa e cada ida a mais em série soma no tempo de resposta.
  const [c, raw] = await Promise.all([
    db.getCampaign(campaignId),
    redis.hgetall(`dispops:campaign:${campaignId}:counters`),
  ])
  if (!c) return null
  const sent     = parseInt(raw?.sent     || c.sent     || 0)
  const failed   = parseInt(raw?.failed   || c.failed   || 0)
  const canceled = parseInt(raw?.canceled || c.canceled || 0)
  const done     = sent + failed + canceled
  const total    = c.leads_count || 0
  const tokenKey = c.bot_token || ''
  // Se todos os leads foram processados mas o banco ainda mostra 'running',
  // considera como 'completed' (finalizeCampaign pode ter falhado silenciosamente)
  const derivedStatus = (c.status === 'running' && total > 0 && done >= total)
    ? 'completed'
    : c.status
  // Se derivado como completed, tenta corrigir o banco em background
  if (derivedStatus === 'completed' && c.status === 'running') {
    // Calcula duração real baseada no created_at da campanha
    const durationSec = c.created_at
      ? Math.round((Date.now() - new Date(c.created_at).getTime()) / 1000)
      : 0
    db.finalizeCampaign(campaignId, {
      sent, failed, canceled, status: 'completed', durationSec
    }).catch(() => {})
    // Corrige também o dops_scheduled caso o finalizeScheduled tenha falhado
    db.finalizeScheduled(campaignId, 'completed').catch(() => {})
    if (c.bot_token) releaseBotLock(c.bot_token, campaignId).catch(() => {})
  }
  const eta = derivedStatus === 'running'
    ? await calcEta(tokenKey, total, done, c.rate_per_sec)
    : { estimatedSeconds: 0, estimatedFinishAt: null, currentRate: c.rate_per_sec || 0 }
  return {
    ok: true, status: derivedStatus, total, sent, failed, canceled,
    progress: total > 0 ? Math.round((done / total) * 100) : 0,
    eta: {
      estimatedSeconds:  eta.estimatedSeconds,
      estimatedFinishAt: eta.estimatedFinishAt,
      currentRate:       parseFloat(eta.currentRate.toFixed(2)),
      formatted:         formatEta(eta.estimatedSeconds),
    },
  }
}

app.get('/api/campaigns/:id/status', requireAuth, async (req, res) => {
  try {
    const result = await computeCampaignStatus(req.params.id)
    if (!result) return res.status(404).json({ ok: false, error: 'Não encontrado' })
    return res.json(result)
  } catch (e) {
    log.error('API', 'GET /api/campaigns/:id/status', { id: req.params.id, erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// Stream ao vivo do progresso de uma campanha (SSE) — substitui o polling de
// 5s do card "Campanhas em andamento" do Dashboard por atualização empurrada
// a cada 2s, sem esperar o próximo ciclo de poll do cliente. Fecha sozinho
// quando a campanha termina (status final) ou depois de um teto de segurança,
// pra nunca deixar uma conexão pendurada indefinidamente.
const SSE_MAX_DURATION_MS = 2 * 60 * 60 * 1000 // 2h — muito acima de qualquer campanha real
app.get('/api/campaigns/:id/events', requireAuth, async (req, res) => {
  const campaignId = req.params.id
  res.writeHead(200, {
    'Content-Type':      'text/event-stream',
    'Cache-Control':     'no-cache',
    'Connection':        'keep-alive',
    'X-Accel-Buffering': 'no', // evita buffering em proxies (nginx) na frente da API
  })

  let closed = false
  const startedAt = Date.now()

  function send(data) {
    if (closed) return
    res.write(`data: ${JSON.stringify(data)}\n\n`)
  }

  async function tick() {
    if (closed) return
    try {
      const result = await computeCampaignStatus(campaignId)
      if (!result) { send({ ok: false, error: 'Não encontrado' }); stop(); return }
      send(result)
      const isTerminal = !['running', 'pending'].includes(result.status)
      if (isTerminal || Date.now() - startedAt > SSE_MAX_DURATION_MS) stop()
    } catch (e) {
      log.error('API', 'SSE /api/campaigns/:id/events', { id: campaignId.slice(0, 8) + '…', erro: e.message })
      stop()
    }
  }

  function stop() {
    if (closed) return
    closed = true
    clearInterval(timer)
    res.end()
  }

  const timer = setInterval(tick, 2000)
  req.on('close', stop)
  tick() // primeira atualização imediata, não espera 2s
})

app.get('/api/campaigns/:id/preview', requireAuth, async (req, res) => {
  try {
    const c = await db.getCampaign(req.params.id)
    if (!c) return res.status(404).json({ ok: false, error: 'Campanha não encontrada' })
    return res.json({ ok: true, preview: buildPreviewPayload(c) })
  } catch (e) {
    log.error('API', 'GET /api/campaigns/:id/preview', { id: req.params.id, erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// Recria a próxima ocorrência de uma série recorrente depois que a campanha
// dela foi cancelada FORA do caminho normal do worker (cancelamento manual
// de um disparo em andamento, ou o auto-fix de agendamento preso em
// "running" logo abaixo) — mesma lógica que rescheduleAfterCampaignEnd já
// faz em worker/worker.js pro caminho automático, só orquestrada aqui porque
// API e worker são processos separados (ambas reaproveitam as mesmas duas
// funções de shared/supabase.js, nada duplicado). Trava por Redis evita
// reagendar duas vezes se, por exemplo, o cancelamento manual e o auto-fix
// tentarem resolver a mesma campanha quase ao mesmo tempo.
async function rescheduleAfterManualCancel(campaignId) {
  const lockKey = `dispops:reschedule_lock:${campaignId}`
  const lock = await redis.set(lockKey, 'api', 'NX', 'EX', 60).catch(() => null)
  if (lock !== 'OK') return
  const rescheduled = await db.rescheduleIfRecurring(campaignId).catch(e => {
    log.error('API', 'rescheduleIfRecurring falhou (cancelamento manual)', { campaign: campaignId.slice(0, 8) + '…', erro: e.message })
    return null
  })
  if (!rescheduled) {
    const sc = await db.getScheduledByCampaignId(campaignId).catch(() => null)
    if (sc && sc.is_recurring) {
      await db.rescheduleFromCanceled(sc).catch(e =>
        log.warn('API', 'rescheduleFromCanceled falhou (cancelamento manual)', { campaign: campaignId.slice(0, 8) + '…', erro: e.message })
      )
    }
  }
}

// ── Cancelar campanha ───────────────────────────────────────────────────────────────────
app.post('/api/campaigns/:id/cancel', requireAuth, campaignLimiter, requestTimeout(TIMEOUT_ACTION_MS), async (req, res) => {
  try {
    const id = req.params.id
    // Default true: preserva o comportamento já esperado em qualquer outro
    // cancelamento do sistema (ver /api/scheduled/:id/cancel) — cancelar o
    // disparo atual não deveria, por padrão, matar a série inteira. O
    // operador pode desmarcar explicitamente pra parar a série de vez.
    const continueSeries = req.body?.continueSeries !== false
    await redis.set(`dispops:campaign:${id}:canceled`, '1', 'EX', 7200)
    await redis.del(`dispops:campaign:${id}:paused`)
    const { sent, failed, canceled } = await readCampaignCounters(id)
    const c = await db.getCampaign(id)
    const durationSec = c?.created_at
      ? Math.round((Date.now() - new Date(c.created_at).getTime()) / 1000)
      : 0
    await db.finalizeCampaign(id, { sent, failed, canceled, status: 'canceled', durationSec, canceledBy: getOperator(req) })
    if (c?.bot_token) await releaseBotLock(c.bot_token, id)

    // FIX: cancelar uma campanha EM ANDAMENTO nunca fechava o agendamento
    // associado (ficava preso em "running"/"fetching_leads" pra sempre, sem
    // aparecer nem como "parada" na Saúde) nem criava a próxima ocorrência
    // da série — só a conclusão normal detectada pelo worker fazia isso.
    // Fecha o agendamento sempre; cria a próxima ocorrência só se o operador
    // não pediu explicitamente pra parar a série (continueSeries).
    await db.finalizeScheduled(id, 'canceled').catch(e =>
      log.error('API', 'finalizeScheduled falhou ao cancelar campanha em andamento', { erro: e.message })
    )
    if (continueSeries) {
      await rescheduleAfterManualCancel(id).catch(e =>
        log.error('API', 'Erro ao tentar reagendar após cancelamento manual', { erro: e.message })
      )
    }

    log.warn('API', 'Campanha cancelada manualmente', {
      id:      id.slice(0, 8) + '…',
      enviados: sent,
      falhas:   failed,
      continuaSerie: continueSeries,
    })
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'POST /api/campaigns/:id/cancel', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// A API do Telegram só deixa um bot apagar mensagens que ele mesmo enviou
// até 48h depois do envio — usa 47h de margem pra nunca mandar um job que a
// própria API vai recusar por estar bem em cima da hora.
const DELETE_MESSAGES_WINDOW_MS = 47 * 60 * 60 * 1000

// ── Apagar mensagens de uma campanha ──────────────────────────────────────────────────────────
app.post('/api/campaigns/:id/delete-messages', requireAuth, campaignLimiter, requestTimeout(TIMEOUT_ACTION_MS), async (req, res) => {
  try {
    const id = req.params.id
    const c = await db.getCampaign(id)
    if (!c) return res.status(404).json({ ok: false, error: 'Campanha não encontrada' })

    const ageMs = Date.now() - new Date(c.created_at).getTime()
    if (ageMs > DELETE_MESSAGES_WINDOW_MS) {
      return res.status(400).json({ ok: false, error: 'O Telegram só permite apagar mensagens enviadas há menos de 48h — essa campanha já passou desse prazo.' })
    }
    if (!['completed', 'canceled', 'failed'].includes(c.status)) {
      return res.status(400).json({ ok: false, error: 'Só é possível apagar mensagens de uma campanha já finalizada.' })
    }

    // Idempotente: se já existe uma execução (em andamento ou concluída) pra essa
    // campanha, não reenfileira — os jobs usam jobId determinístico por campanha,
    // então um reenfileiramento não reprocessaria nada, só apagaria os contadores
    // reais e deixaria o front travado em "Apagando..." pra sempre.
    const existingTotal = await redis.get(`dispops:delete:${id}:total`)
    if (existingTotal) {
      return res.json({ ok: true, total: parseInt(existingTotal), alreadyStarted: true })
    }

    const entries = await db.getSentMessages(id)
    if (!entries.length) {
      return res.status(400).json({ ok: false, error: 'Nenhuma mensagem registrada pra essa campanha (ou o recurso ainda não estava disponível quando ela rodou).' })
    }

    const queued = await enqueueDeleteMessages({ requestId: id, botToken: c.bot_token, entries, deletedBy: getOperator(req) })

    log.warn('API', 'Apagamento de mensagens iniciado', {
      campanha: id.slice(0, 8) + '…',
      total:    queued,
      por:      getOperator(req) || '—',
    })

    return res.json({ ok: true, total: queued })
  } catch (e) {
    log.error('API', 'POST /api/campaigns/:id/delete-messages', { erro: e.message })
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
    return res.json({
      ok: true, active: done < totalN,
      total: totalN, deleted, failed, done,
      progress: totalN > 0 ? Math.round((done / totalN) * 100) : 0,
    })
  } catch (e) {
    log.error('API', 'GET /api/campaigns/:id/delete-status', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Pausa / Retomada de campanha ──────────────────────────────────────────────────────────────
app.post('/api/campaigns/:id/pause', requireAuth, campaignLimiter, requestTimeout(TIMEOUT_ACTION_MS), async (req, res) => {
  try {
    const id = req.params.id
    const c  = await db.getCampaign(id)
    if (!c)                     return res.status(404).json({ ok: false, error: 'Campanha não encontrada' })
    if (c.status !== 'running') return res.status(400).json({ ok: false, error: `Campanha não está em andamento (status: ${c.status})` })
    await redis.set(`dispops:campaign:${id}:paused`, '1', 'EX', 86400)
    await db.pauseCampaign(id, getOperator(req))
    log.warn('API', 'Campanha pausada', { id: id.slice(0, 8) + '…' })
    return res.json({ ok: true, status: 'paused' })
  } catch (e) {
    log.error('API', 'POST /api/campaigns/:id/pause', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/campaigns/:id/resume', requireAuth, campaignLimiter, requestTimeout(TIMEOUT_ACTION_MS), async (req, res) => {
  try {
    const id = req.params.id
    const c  = await db.getCampaign(id)
    if (!c)                    return res.status(404).json({ ok: false, error: 'Campanha não encontrada' })
    if (c.status !== 'paused') return res.status(400).json({ ok: false, error: `Campanha não está pausada (status: ${c.status})` })
    await redis.del(`dispops:campaign:${id}:paused`)
    await db.resumeCampaign(id)
    const raw      = await redis.hgetall(`dispops:campaign:${id}:counters`)
    const sent     = parseInt(raw?.sent     || c.sent     || 0)
    const failed   = parseInt(raw?.failed   || c.failed   || 0)
    const canceled = parseInt(raw?.canceled || c.canceled || 0)
    const eta      = await calcEta(c.bot_token || '', c.leads_count || 0, sent + failed + canceled, c.rate_per_sec)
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

// ── Agendamentos ────────────────────────────────────────────────────────────────────────
app.get('/api/scheduled', requireAuth, async (req, res) => {
  try {
    const list = await db.getScheduledList()

    // Auto-fix: agendamentos em 'running' cuja campanha já foi concluída
    // Detecta e finaliza em background sem bloquear a resposta
    const running = list.filter(s => s.status === 'running' && s.campaign_id)
    if (running.length > 0) {
      Promise.all(running.map(async s => {
        try {
          const campaign = await db.getCampaign(s.campaign_id)
          if (campaign && ['completed', 'canceled', 'failed'].includes(campaign.status)) {
            await db.finalizeScheduled(s.campaign_id, campaign.status)
            if (campaign.bot_token) await releaseBotLock(campaign.bot_token, s.campaign_id).catch(() => {})
            // FIX: agendamento preso em "running" (ex: campanha cancelada
            // manualmente antes de rescheduleAfterManualCancel existir) tinha só
            // o status corrigido aqui — a série recorrente continuava sem a
            // próxima ocorrência, silenciosamente. Tenta reagendar também;
            // seguro de rodar de novo em qualquer série já em dia (não duplica,
            // ver rescheduleIfRecurring/rescheduleFromCanceled).
            if (s.is_recurring) await rescheduleAfterManualCancel(s.campaign_id).catch(() => {})
          }
        } catch {}
      })).catch(() => {})
    }

    return res.json({ ok: true, scheduled: list })
  }
  catch (e) {
    log.error('API', 'GET /api/scheduled', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.get('/api/scheduled/history', requireAuth, async (req, res) => {
  try {
    const limit = Math.min(100, parseInt(req.query.limit) || 50)
    const history = await db.getScheduledHistory(limit)

    // Mesma lógica de Disparos: só busca cliques pra quem tem rastreamento ligado,
    // usando o campaign_id vinculado a cada execução do agendamento.
    const trackedCampaignIds = history.filter(s => s.track_clicks && s.campaign_id).map(s => s.campaign_id)
    if (trackedCampaignIds.length > 0) {
      const clickCounts = await db.getClickCounts(trackedCampaignIds)
      for (const s of history) {
        if (s.track_clicks && s.campaign_id) {
          s.click_count  = clickCounts[s.campaign_id]?.total  || 0
          s.click_unique = clickCounts[s.campaign_id]?.unique || 0
        }
      }
    }

    // Pro botão "Apagar mensagens" também aparecer aqui: status/created_at reais
    // e o indicador de já-apagada vivem em dops_campaigns, não em dops_scheduled
    // (nomes prefixados com campaign_ pra não colidir com o status/created_at
    // do próprio agendamento, já usados pelo StatusBadge da tela).
    const allCampaignIds = history.filter(s => s.campaign_id).map(s => s.campaign_id)
    if (allCampaignIds.length > 0) {
      const summaries = await db.getCampaignsSummaryByIds(allCampaignIds)
      for (const s of history) {
        const c = s.campaign_id && summaries[s.campaign_id]
        if (c) {
          s.campaign_status               = c.status
          s.campaign_created_at           = c.created_at
          s.messages_deleted_at           = c.messages_deleted_at
          s.messages_deleted_count        = c.messages_deleted_count
          s.messages_delete_failed_count  = c.messages_delete_failed_count
          s.messages_deleted_by           = c.messages_deleted_by
        }
      }
    }

    return res.json({ ok: true, history })
  } catch (e) {
    log.error('API', 'GET /api/scheduled/history', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// Saúde das séries recorrentes — agrupa por família e aponta quais pararam
// sem motivo esperado (nem fim de recorrência, nem cancelamento). Usado pela
// página de saúde e pelo badge de alerta na barra lateral.
app.get('/api/scheduled/health', requireAuth, async (req, res) => {
  try {
    const series = await db.getScheduleSeriesHealth()
    return res.json({ ok: true, series })
  } catch (e) {
    log.error('API', 'GET /api/scheduled/health', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// Botão "Reagendar agora" da página de Saúde — religa manualmente uma série
// marcada como "parada", criando a próxima ocorrência a partir da última.
app.post('/api/scheduled/health/:familyId/resume', requireAuth, async (req, res) => {
  try {
    const result = await db.resumeScheduleSeries(req.params.familyId)
    if (!result.ok) return res.status(400).json(result)
    return res.json(result)
  } catch (e) {
    log.error('API', 'POST /api/scheduled/health/:familyId/resume', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// Botão "Descartar" da página de Saúde — marca a última ocorrência de uma
// série "parada" como cancelada, tirando ela da lista de alerta.
app.post('/api/scheduled/health/:familyId/dismiss', requireAuth, async (req, res) => {
  try {
    const result = await db.dismissScheduleSeries(req.params.familyId, getOperator(req))
    if (!result.ok) return res.status(400).json(result)
    return res.json(result)
  } catch (e) {
    log.error('API', 'POST /api/scheduled/health/:familyId/dismiss', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// Botão "Descartar todas as paradas" — descarta em lote pra não precisar
// clicar série por série quando há muitas acumuladas.
app.post('/api/scheduled/health/dismiss-all', requireAuth, async (req, res) => {
  try {
    const result = await db.dismissAllStoppedSeries(getOperator(req))
    if (!result.ok) return res.status(400).json(result)
    return res.json(result)
  } catch (e) {
    log.error('API', 'POST /api/scheduled/health/dismiss-all', { erro: e.message })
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

app.get('/api/scheduled/:id/preview', requireAuth, async (req, res) => {
  try {
    const sc = await db.getScheduledById(req.params.id)
    if (!sc) return res.status(404).json({ ok: false, error: 'Agendamento não encontrado' })
    const record = sc.message_override ? { ...sc, message: sc.message_override } : sc
    return res.json({ ok: true, preview: buildPreviewPayload(record) })
  } catch (e) {
    log.error('API', 'GET /api/scheduled/:id/preview', { id: req.params.id, erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/scheduled', requireAuth, campaignLimiter, requestTimeout(TIMEOUT_SCHEDULED_MS), upload.single('csv'), async (req, res) => {
  try {
    const {
      botId, label, type, message, caption, fileUrl, fileType,
      parseMode, scheduledAt, isRecurring, recurrenceType,
      recurrenceTime, recurrenceEndDate, leadsSource, tagFilter, sheetsUrl, sheetsTag,
      templateId,
    } = req.body
    const buttons      = parseButtons(req.body.buttons)
    const recDays      = req.body.recurrenceDays ? JSON.parse(req.body.recurrenceDays) : []
    const delayMinutes = parseInt(req.body.delayMinutes || 0)

    if (!botId || !scheduledAt)
      return res.status(400).json({ ok: false, error: 'botId e scheduledAt obrigatórios' })

    if ((isRecurring === 'true' || isRecurring === true) && !recurrenceTime)
      return res.status(400).json({ ok: false, error: 'recurrenceTime obrigatório para agendamentos recorrentes' })

    const bot = await db.getBot(botId)
    if (!bot) return res.status(400).json({ ok: false, error: 'Bot não encontrado' })

    // Nota: NÃO verificamos o bot lock aqui — agendamentos futuros podem ser criados
    // mesmo que o bot esteja disparando agora. O lock é verificado no momento do
    // disparo real em /internal/schedule-dispatch.
    // Aproveitamos para liberar locks órfãos silenciosamente se encontrarmos.
    const lockOwner = await getBotLockOwner(bot.token)
    if (lockOwner) {
      const ownerCampaign = await db.getCampaign(lockOwner)
      const ownerFinished = ownerCampaign && ['completed', 'canceled', 'failed'].includes(ownerCampaign.status)
      if (ownerFinished) {
        await releaseBotLock(bot.token, lockOwner)
        log.warn('API', 'Lock órfão liberado automaticamente (agendamento)', {
          bot:    '@' + (bot.username || bot.name),
          owner:  lockOwner.slice(0, 8) + '…',
          status: ownerCampaign.status,
        })
      }
      // Bot com campanha ativa: não bloqueia o agendamento futuro, apenas loga
      else {
        log.info('API', 'Bot com campanha ativa — agendamento futuro permitido', {
          bot:   '@' + (bot.username || bot.name),
          owner: lockOwner.slice(0, 8) + '…',
        })
      }
    }

    const activeCount = await db.countActiveSchedules()
    if (activeCount >= SCHEDULE_LIMIT)
      return res.status(400).json({ ok: false, error: `Limite de ${SCHEDULE_LIMIT} agendamentos ativos atingido` })

    // FIX: o frontend envia o campo como `type` no FormData (não `fileType`)
    // então usamos fileType || type para garantir que o valor seja salvo corretamente
    const resolvedFileType = fileType || type || null
    const ratePerSec = resolveRps(req.body.ratePerSecond, resolvedFileType)

    let leadsJson = null, leadsCount = 0
    const source = leadsSource || (req.file ? 'csv' : 'sheets')
    const contactStatuses = parseContactStatuses(req.body.contactStatuses || req.body.contactStatus)

    if (source === 'contacts') {
      // Agendamento via dops_contacts — filtra pelo workspace_id do bot
      if (!bot.workspace_id)
        return res.status(400).json({ ok: false, error: 'Bot não tem workspace_id vinculado. Edite o bot e defina o workspace.' })
      const previewLeads = await db.loadContactLeads(bot.workspace_id, contactStatuses)
      leadsCount = previewLeads.length
    } else if (source === 'list') {
      // Agendamento via lista persistida — não salva em dops_scheduled_leads
      const listId = req.body.listId
      if (!listId) return res.status(400).json({ ok: false, error: 'listId obrigatório quando leadsSource=list' })
      const list = await db.getList(listId)
      if (!list) return res.status(400).json({ ok: false, error: 'Lista não encontrada' })
      leadsCount = list.leads_count || 0
    } else if (req.file) {
      leadsJson  = parseLeadsCsv(req.file.buffer)
      leadsCount = leadsJson.length
    }

    // ── Valida HTML antes de salvar agendamento ───────────────────────────────
    const _htmlScheduled = validateTelegramHtml(message || caption || '')
    if (!_htmlScheduled.ok)
      return res.status(400).json({ ok: false, error: `HTML inválido na mensagem: ${_htmlScheduled.error}` })

    // Mesma checagem do disparo imediato — registra, não impede o agendamento.
    logBetCompliance('agendamento', message || caption || '', buttons, { label: label || '(sem nome)' })

    const sc = await db.createScheduled({
      bot_id: bot.id, bot_token: bot.token, bot_username: bot.username,
      label: label || '', type: resolvedFileType || 'text', message: message || '',
      caption: caption || null, file_url: fileUrl || null, file_type: resolvedFileType || null,
      buttons, parse_mode: parseMode || null,
      leads_source: source,
      tag_filter: tagFilter || null, sheets_url: sheetsUrl || null, sheets_tag: sheetsTag || null,
      list_id: source === 'list' ? (req.body.listId || null) : null,
      contact_status: source === 'contacts' ? (contactStatuses ? JSON.stringify(contactStatuses) : null) : null,
      leads_count: leadsCount, rate_per_sec: ratePerSec, status: 'pending',
      scheduled_at: new Date(scheduledAt).toISOString(), delay_minutes: delayMinutes,
      is_recurring: isRecurring === 'true' || isRecurring === true,
      recurrence_type: recurrenceType || null, recurrence_time: recurrenceTime || null,
      recurrence_days: recDays.length ? recDays : null, recurrence_end_date: recurrenceEndDate || null,
      track_clicks: isTruthy(req.body.trackClicks),
      created_by: getOperator(req),
      template_id: templateId || null,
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
      tipo:        resolvedFileType || 'text',
    })

    // Retorna apenas campos essenciais — não serializa sc completo
    // (pode conter leads_json grande que causa falha de serialização ou timeout)
    return res.json({
      ok: true,
      scheduledId:  sc.id,
      label:        sc.label,
      scheduled_at: sc.scheduled_at,
      leads_count:  sc.leads_count,
      eta: estimatedSeconds ? {
        estimatedSeconds, estimatedFinishAt,
        currentRate: parseFloat(ratePerSec.toFixed(2)),
        formatted:   formatEta(estimatedSeconds),
      } : null,
    })
  } catch (e) {
    const status = e.statusCode || 500
    log.error('API', 'POST /api/scheduled', { erro: e.message })
    return res.status(status).json({ ok: false, error: e.message })
  }
})

const ALLOWED_SCHEDULE_PATCH_FIELDS = new Set([
  'label',
  'message',
  'message_override',
  'buttons',
  'scheduled_at',
  'recurrence_end_date',
  'recurrence_time',
  'recurrence_days',
  'delay_minutes',
  'status',
])

function sanitizeSchedulePatch(body) {
  const updates = {}
  if (!body || typeof body !== 'object') return updates

  for (const [key, value] of Object.entries(body)) {
    if (!ALLOWED_SCHEDULE_PATCH_FIELDS.has(key)) continue

    switch (key) {
      case 'label':
      case 'message_override':
        if (typeof value === 'string') updates[key] = value
        break
      // 'message' do frontend é salvo como 'message_override' no banco
      case 'message':
        if (typeof value === 'string') updates['message_override'] = value
        break
      case 'buttons': {
        // Aceita string JSON ou array — normaliza para array de objetos válidos
        try {
          const arr = typeof value === 'string' ? JSON.parse(value) : value
          if (Array.isArray(arr)) {
            updates[key] = arr
              .filter(b => b && typeof b === 'object' && b.text && b.value)
              .slice(0, 4)
          }
        } catch { /* ignora buttons malformados */ }
        break
      }
      case 'scheduled_at':
      case 'recurrence_end_date':
        if (value) {
          const d = new Date(value)
          if (!isNaN(d.getTime())) updates[key] = d.toISOString()
        }
        break
      case 'recurrence_time':
        if (typeof value === 'string') updates[key] = value
        break
      case 'recurrence_days':
        if (Array.isArray(value)) {
          const days = value
            .map(v => parseInt(v))
            .filter(v => Number.isInteger(v) && v >= 0 && v <= 6)
          if (days.length) updates[key] = days
        }
        break
      case 'delay_minutes': {
        const mins = parseInt(value)
        if (!isNaN(mins) && mins >= -10080) updates[key] = mins
        break
      }
      case 'status': {
        const allowedStatus = new Set(['pending', 'skipped', 'done'])
        if (typeof value === 'string' && allowedStatus.has(value)) updates[key] = value
        break
      }
      default:
        break
    }
  }

  return updates
}

app.patch('/api/scheduled/:id', requireAuth, async (req, res) => {
  try {
    const updates = sanitizeSchedulePatch(req.body)
    if (!Object.keys(updates).length)
      return res.status(400).json({ ok: false, error: 'Nenhum campo válido para atualização' })

    await db.updateScheduledOccurrence(req.params.id, updates)
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'PATCH /api/scheduled/:id', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/scheduled/:id/cancel', requireAuth, campaignLimiter, requestTimeout(TIMEOUT_ACTION_MS), async (req, res) => {
  try {
    const sc = await db.getScheduled(req.params.id)
    await db.cancelScheduled(req.params.id, getOperator(req))
    log.warn('API', 'Agendamento cancelado', { id: req.params.id.slice(0, 8) + '…' })

    // Se era recorrente e era o único pending da série, cria a próxima ocorrência
    // para que a série continue no calendário
    if (sc?.is_recurring && sc.status === 'pending') {
      log.ok('API', 'Cancelando ocorrência recorrente — criando próxima', {
        id: req.params.id.slice(0,8) + '…',
        scheduled_at: sc.scheduled_at,
        recurrence_type: sc.recurrence_type,
        recurring_parent_id: sc.recurring_parent_id,
      })
      const next = await db.rescheduleFromCanceled(sc).catch(e => {
        log.warn('API', 'rescheduleFromCanceled falhou', { erro: e.message })
        return null
      })
      if (next) log.ok('API', 'Próxima ocorrência criada', { id: next.id?.slice(0,8) + '…', scheduled_at: next.scheduled_at })
    }

    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'POST /api/scheduled/:id/cancel', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/scheduled/:id/cancel-series', requireAuth, campaignLimiter, requestTimeout(TIMEOUT_ACTION_MS), async (req, res) => {
  try {
    await db.cancelScheduledSeries(req.params.id, getOperator(req))
    log.warn('API', 'Série de agendamento cancelada', { id: req.params.id.slice(0, 8) + '…' })
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'POST /api/scheduled/:id/cancel-series', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Google Sheets leads ─────────────────────────────────────────────────────────────────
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

// ── Dashboard ──────────────────────────────────────────────────────────────────────────────
// ── Vertex AI (usa créditos do Google Cloud, se configurado) ──────────────────
const { GoogleAuth } = require('google-auth-library')
const GCP_PROJECT  = process.env.GOOGLE_CLOUD_PROJECT || ''
const GCP_LOCATION = process.env.GOOGLE_CLOUD_LOCATION || 'us-central1'
const GCP_SA_JSON   = process.env.GOOGLE_SERVICE_ACCOUNT_JSON || ''
const USE_VERTEX    = !!(GCP_PROJECT && GCP_SA_JSON)

let vertexAuthClient = null
function getVertexAuth() {
  if (!vertexAuthClient) {
    vertexAuthClient = new GoogleAuth({
      credentials: JSON.parse(GCP_SA_JSON),
      scopes: ['https://www.googleapis.com/auth/cloud-platform'],
    })
  }
  return vertexAuthClient
}

async function vertexGenerateContent(model, body) {
  const auth = getVertexAuth()
  const client = await auth.getClient()
  const token = (await client.getAccessToken()).token
  // Modelos Gemini atuais usam location=global e host sem prefixo de região
  const url = `https://aiplatform.googleapis.com/v1/projects/${GCP_PROJECT}/locations/global/publishers/google/models/${model}:generateContent`
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  })
  const data = await r.json()
  return { ok: r.ok, data }
}

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || ''
const GEMINI_MODEL   = 'gemini-3.6-flash'
const GEMINI_IMAGE_MODEL = 'gemini-3.1-flash-image'

// Sem teto diário: o antigo limite fixo vinha da cota do free tier do AI
// Studio, que deixou de existir quando o projeto passou a ter billing. Hoje o
// padrão é o Vertex (créditos do Google Cloud), que não tem cota diária fixa —
// então só contamos quantas gerações houve no dia, sem fingir um limite.
app.get('/api/generate-image/usage', requireAuth, async (req, res) => {
  try {
    const key = `dispops:gemini_image_usage:${new Date().toISOString().slice(0, 10)}`
    const used = parseInt(await redis.get(key)) || 0
    return res.json({ ok: true, used })
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/generate-image', requireAuth, upload.single('referenceImage'), async (req, res) => {
  try {
    if (!GEMINI_API_KEY && !USE_VERTEX) return res.status(500).json({ ok: false, error: 'Nenhuma credencial de IA configurada (GEMINI_API_KEY ou Vertex AI)' })
    const { prompt } = req.body
    if (!prompt || !prompt.trim()) return res.status(400).json({ ok: false, error: 'prompt obrigatório' })

    const usageKey = `dispops:gemini_image_usage:${new Date().toISOString().slice(0, 10)}`

    const parts = [{ text: prompt.trim() }]
    if (req.file) {
      parts.push({
        inline_data: {
          mime_type: req.file.mimetype,
          data: req.file.buffer.toString('base64'),
        },
      })
    }

    const imgRequestBody = {
      contents: [{ role: 'user', parts }],
      generationConfig: { responseModalities: ['IMAGE', 'TEXT'] },
    }

    let r, data
    if (USE_VERTEX) {
      const res = await vertexGenerateContent(GEMINI_IMAGE_MODEL, imgRequestBody)
      r = { ok: res.ok }; data = res.data
    } else {
      const httpRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_IMAGE_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(imgRequestBody),
          signal: AbortSignal.timeout(30_000),
        }
      )
      r = httpRes; data = await httpRes.json()
    }
    if (!r.ok) {
      log.error('API', 'generate-image Gemini erro', { erro: data?.error?.message || 'erro desconhecido' })
      return res.status(502).json({ ok: false, error: data?.error?.message || 'Erro ao gerar imagem' })
    }

    const imgPart = (data?.candidates?.[0]?.content?.parts || []).find(p => p.inlineData || p.inline_data)
    const inline  = imgPart?.inlineData || imgPart?.inline_data
    if (!inline?.data) return res.status(502).json({ ok: false, error: 'IA não retornou imagem' })

    const used = await redis.incr(usageKey)
    await redis.expire(usageKey, 172800)

    return res.json({ ok: true, imageBase64: inline.data, mimeType: inline.mimeType || inline.mime_type || 'image/png', usage: { used } })
  } catch (e) {
    log.error('API', 'POST /api/generate-image', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// Sem teto diário — mesma razão do /api/generate-image/usage acima.
app.get('/api/generate-copy/usage', requireAuth, async (req, res) => {
  try {
    const key = `dispops:gemini_usage:${new Date().toISOString().slice(0, 10)}`
    const used = parseInt(await redis.get(key)) || 0
    return res.json({ ok: true, used })
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/generate-copy', requireAuth, async (req, res) => {
  try {
    if (!GEMINI_API_KEY && !USE_VERTEX) return res.status(500).json({ ok: false, error: 'Nenhuma credencial de IA configurada (GEMINI_API_KEY ou Vertex AI)' })
    const { prompt, botId } = req.body
    if (!prompt || !prompt.trim()) return res.status(400).json({ ok: false, error: 'prompt obrigatório' })

    const usageKey = `dispops:gemini_usage:${new Date().toISOString().slice(0, 10)}`

    let persona = ''
    if (botId) {
      const bot = await db.getBot(botId)
      if (bot?.ai_persona)   persona += `\nPersona/tom obrigatório para este bot: ${bot.ai_persona}`
      if (bot?.ai_knowledge) persona += `\nBase de conhecimento (use SOMENTE se o pedido exigir citar algum desses fatos — NÃO precisa mencionar tudo, escolha só o que for relevante para este prompt específico): ${bot.ai_knowledge}`
      if (bot?.ai_max_paragraphs) persona += `\nLimite rígido: no máximo ${bot.ai_max_paragraphs} parágrafo(s) curto(s) no texto — não ultrapasse isso de forma alguma.`
    }

    // Cache curto pra prompt idêntico (mesmo texto + mesma persona do bot) —
    // comum o usuário clicar "Gerar" de novo sem mudar nada, ou testar o mesmo
    // pedido em abas diferentes. Evita gastar crédito de IA de novo à toa.
    // Só existe pra copy: imagem já varia por natureza a cada geração.
    const COPY_CACHE_TTL_SEC = 15 * 60
    const cacheKey = `dispops:gemini_copy_cache:${crypto.createHash('sha256').update(`${persona}::${prompt.trim()}`).digest('hex')}`
    const cachedRaw = await redis.get(cacheKey)
    if (cachedRaw) {
      const cachedResult = JSON.parse(cachedRaw)
      const used = parseInt(await redis.get(usageKey)) || 0
      return res.json({ ok: true, text: cachedResult.text, buttons: cachedResult.buttons, usage: { used }, cached: true })
    }

    const systemInstruction = `Você escreve mensagens curtas para disparo em massa no Telegram, geralmente pra divulgar lives/conteúdo de uma casa de apostas esportivas.
Regras de conformidade publicitária (Portaria SPA/MF nº 1.964/2026) — nunca violar:
- NUNCA prometa ganho, lucro, vitória ou retorno garantido, nem afirme que apostar é seguro ou sem risco.
- NUNCA trate a aposta como investimento ou fonte de renda.
- NUNCA use pressão por ação imediata (ex: "só hoje", "última chance", "por tempo limitado", "corre", "agora ou nunca").
- NÃO inclua nenhuma advertência do Ministério da Fazenda no texto — ela é anexada automaticamente depois do seu texto, não duplique.

Regras de estilo: use tags HTML (<b>, <i>, <u>, <s>, <code>) para destacar informação relevante quando fizer sentido.
Use emojis relevantes com moderação (geralmente 1-3), sem exagerar. {first_name} quando fizer sentido personalizar.
Seja claro e direto, use o tamanho que a mensagem pedir sem enrolar,
sem saudações genéricas tipo "Olá!", sem enumerar todos os fatos disponíveis, só o essencial.${persona}

Se o prompt pedir ou fizer sentido ter botão(ões) (chamada para ação, link, ir para algo), inclua um bloco por botão pedido
(até 3 no total), cada um em uma linha separada ao final do texto, no formato exato:
[BUTTON: texto do botão | url ou start | valor]
Exemplo: [BUTTON: Jogar agora | url | https://exemplo.com]
Se o prompt pedir "dois botões", inclua exatamente dois blocos, um para cada. Se não pedir botão, não inclua nenhum bloco.

Responda APENAS com o texto da mensagem (e os blocos de botão se aplicável), sem explicações, sem markdown, sem aspas envolvendo o texto.`

    const AI_STUDIO_MODEL = 'gemini-flash-latest'
    const aiStudioBody = {
      system_instruction: { parts: [{ text: systemInstruction }] },
      contents: [{ parts: [{ text: prompt.trim() }] }],
      generationConfig: { temperature: 0.9, maxOutputTokens: 2048 },
    }
    const vertexBody = {
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: 'user', parts: [{ text: prompt.trim() }] }],
      generationConfig: { temperature: 0.9, maxOutputTokens: 2048 },
      safetySettings: [
        { category: 'HARM_CATEGORY_HARASSMENT',        threshold: 'BLOCK_ONLY_HIGH' },
        { category: 'HARM_CATEGORY_HATE_SPEECH',       threshold: 'BLOCK_ONLY_HIGH' },
        { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_ONLY_HIGH' },
        { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_ONLY_HIGH' },
      ],
    }

    let r, data
    // Tenta Vertex primeiro — usa os créditos do Google Cloud em vez do saldo
    // pré-pago da chave do AI Studio (GEMINI_API_KEY), que trava assim que
    // zera e não reseta sozinho. Só cai pro AI Studio se Vertex não estiver
    // configurado ou falhar.
    if (USE_VERTEX) {
      const res = await vertexGenerateContent(GEMINI_MODEL, vertexBody)
      r = { ok: res.ok }; data = res.data
    }

    if ((!r || !r.ok) && GEMINI_API_KEY) {
      log.warn('API', 'generate-copy: Vertex falhou, tentando AI Studio', { erro: data?.error?.message || 'sem Vertex configurado' })
      const httpRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${AI_STUDIO_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(aiStudioBody),
          signal: AbortSignal.timeout(20_000),
        }
      )
      r = httpRes; data = await httpRes.json()
    }
    if (!r) {
      return res.status(500).json({ ok: false, error: 'Nenhuma credencial de IA configurada' })
    }
    if (!r.ok) {
      log.error('API', 'generate-copy Gemini erro', { erro: data?.error?.message || 'erro desconhecido' })
      return res.status(502).json({ ok: false, error: data?.error?.message || 'Erro ao gerar copy' })
    }
    const candidate = data?.candidates?.[0]
    const rawText = (candidate?.content?.parts || [])
      .filter(p => !p.thought)
      .map(p => p.text || '').join('').trim()
    if (candidate?.finishReason && candidate.finishReason !== 'STOP') {
      log.warn('API', 'generate-copy finishReason não-STOP', { finishReason: candidate.finishReason })
    }
    if (!rawText) return res.status(502).json({ ok: false, error: 'IA não retornou texto' })

    // Extrai todos os blocos [BUTTON: texto | tipo | valor] (até 3)
    const btnRegex = /\[BUTTON:\s*(.+?)\s*\|\s*(url|start)\s*\|\s*(.+?)\]/gim
    const buttons = []
    let m
    while ((m = btnRegex.exec(rawText)) && buttons.length < 3) {
      buttons.push({ text: m[1].trim(), type: m[2].trim(), value: m[3].trim() })
    }
    const text = rawText.replace(btnRegex, '').trim()

    const used = await redis.incr(usageKey)
    await redis.expire(usageKey, 172800) // 48h, cobre virada de dia com folga

    await redis.set(cacheKey, JSON.stringify({ text, buttons }), 'EX', COPY_CACHE_TTL_SEC)

    return res.json({ ok: true, text, buttons, usage: { used } })
  } catch (e) {
    log.error('API', 'POST /api/generate-copy', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// Config de conformidade — o frontend precisa da allowlist pra rodar a mesma
// checagem antes do envio e mostrar os apontamentos a quem está disparando.
app.get('/api/compliance/config', requireAuth, (req, res) => {
  return res.json({ ok: true, allowedDomains: BET_ALLOWED_DOMAINS })
})

app.get('/api/dashboard', requireAuth, async (req, res) => {
  try { return res.json({ ok: true, ...(await db.getDashboardStats()) }) }
  catch (e) {
    log.error('API', 'GET /api/dashboard', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.get('/api/dashboard/workspace-health', requireAuth, async (req, res) => {
  try { return res.json({ ok: true, workspaces: await db.getWorkspaceHealth() }) }
  catch (e) {
    log.error('API', 'GET /api/dashboard/workspace-health', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Templates de mensagem ─────────────────────────────────────────────────────────────────
app.use('/api/templates', createTemplatesRouter({ db, log, requireAuth, getOperator, parseButtons, retentionDays: CAMPAIGN_RETENTION_DAYS }))

// ── Links salvos (URLs com UTM/btag, isolados por bot) ────────────────────────────────────
app.use('/api/links', createLinksRouter({ db, log, requireAuth, getOperator }))

// ── Placares dos minigames do DeskPet ─────────────────────────────────────────────────────
app.use('/api/pingpong', createPingpongRouter({ db, log, requireAuth, getOperator }))
app.use('/api/dodge', createDodgeRouter({ db, log, requireAuth, getOperator }))
app.use('/api/osu', createOsuRouter({ db, log, requireAuth, getOperator }))
app.use('/api/sinuca', createSinucaRouter({ db, log, requireAuth, getOperator }))

// GET /api/minigames/overall → ranking geral combinando os 3 minigames (por pontos de colocação)
app.get('/api/minigames/overall', requireAuth, async (req, res) => {
  try {
    const leaderboard = await db.getOverallLeaderboard(10)
    return res.json({ ok: true, leaderboard })
  } catch (e) {
    log.error('API', 'GET /api/minigames/overall', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Histórico de ações — "quem fez o quê" em campanhas, agendamentos e templates ─────────
app.get('/api/history/actions', requireAuth, async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 200)
    const events = await db.getActionLog(limit)
    return res.json({ ok: true, events })
  } catch (e) {
    log.error('API', 'GET /api/history/actions', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Listas (bases de leads persistidas) ──────────────────────────────────────────────────

// GET /api/lists → lista todas as bases
app.get('/api/lists', requireAuth, async (req, res) => {
  try {
    const lists = await db.listLists()
    return res.json({ ok: true, lists })
  } catch (e) {
    log.error('API', 'GET /api/lists', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// POST /api/lists → cria lista + faz upload do CSV
// Body (multipart): name (string), botId (uuid, opcional), csv (file)
app.post('/api/lists', requireAuth, requestTimeout(TIMEOUT_LIST_UPLOAD_MS), upload.single('csv'), async (req, res) => {
  try {
    const { name, botId } = req.body
    if (!name || !name.trim())
      return res.status(400).json({ ok: false, error: 'name é obrigatório' })
    if (!req.file)
      return res.status(400).json({ ok: false, error: 'csv é obrigatório' })

    const leads = parseListCsv(req.file.buffer)
    if (!leads.length)
      return res.status(400).json({ ok: false, error: 'Nenhum lead válido encontrado no CSV (esperado: coluna user_id com números)' })

    const list = await db.createList({ name: name.trim(), botId: botId || null })
    const inserted = await db.insertListLeads(list.id, leads)

    log.ok('API', 'Lista criada', {
      id:     list.id.slice(0, 8) + '…',
      nome:   list.name,
      leads:  inserted,
      bot:    botId ? botId.slice(0, 8) + '…' : 'sem vínculo',
    })

    return res.status(201).json({ ok: true, list: { ...list, leads_count: inserted } })
  } catch (e) {
    const status = e.statusCode || 500
    log.error('API', 'POST /api/lists', { erro: e.message })
    return res.status(status).json({ ok: false, error: e.message })
  }
})

// GET /api/lists/:id/leads?page=0&pageSize=50 → preview paginado dos leads
app.get('/api/lists/:id/leads', requireAuth, async (req, res) => {
  try {
    const page     = Math.max(0, parseInt(req.query.page     || 0))
    const pageSize = Math.min(200, parseInt(req.query.pageSize || 50))
    const list     = await db.getList(req.params.id)
    if (!list) return res.status(404).json({ ok: false, error: 'Lista não encontrada' })
    const leads = await db.loadListLeadsPage(req.params.id, page, pageSize)
    return res.json({ ok: true, leads, page, pageSize, total: list.leads_count })
  } catch (e) {
    log.error('API', 'GET /api/lists/:id/leads', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// DELETE /api/lists/:id → remove lista e todos os leads (CASCADE)
app.delete('/api/lists/:id', requireAuth, async (req, res) => {
  try {
    await db.deleteList(req.params.id)
    log.ok('API', 'Lista removida', { id: req.params.id })
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'DELETE /api/lists/:id', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Interno: worker → api ───────────────────────────────────────────────────────────────────
app.post('/internal/schedule-dispatch', requireInternal, async (req, res) => {
  try {
    const { scheduleId, campaignId, botToken,
      message, fileUrl, fileType, caption, buttons, parseMode, jitterMs } = req.body

    const sc = await db.getScheduledById(scheduleId)
    if (!sc) return res.status(404).json({ ok: false, error: 'Agendamento não encontrado' })

    const effectiveToken = botToken || sc.bot_token
    const lockOwner = await getBotLockOwner(effectiveToken)
    if (lockOwner && lockOwner !== campaignId) {
      // Verifica se a campanha dona do lock já foi finalizada — se sim, libera o lock órfão
      const ownerCampaign = await db.getCampaign(lockOwner)
      const ownerFinished = ownerCampaign && ['completed', 'canceled', 'failed'].includes(ownerCampaign.status)
      if (ownerFinished) {
        await releaseBotLock(effectiveToken, lockOwner)
        log.warn('API', 'Lock órfão liberado automaticamente', {
          schedule: scheduleId.slice(0, 8) + '…',
          campaign: campaignId.slice(0, 8) + '…',
          owner:    lockOwner.slice(0, 8) + '…',
          status:   ownerCampaign.status,
        })
      } else {
        log.warn('API', 'Dispatch bloqueado — bot já em uso', {
          schedule: scheduleId.slice(0, 8) + '…',
          campaign: campaignId.slice(0, 8) + '…',
          owner:    lockOwner.slice(0, 8) + '…',
        })
        return res.status(409).json({
          ok:    false,
          error: `Bot já está em uso pela campanha ${lockOwner.slice(0, 8)}….`,
          conflictCampaignId: lockOwner,
        })
      }
    }

    const acquired = await acquireBotLock(effectiveToken, campaignId)
    if (!acquired) {
      const owner = await getBotLockOwner(effectiveToken)
      return res.status(409).json({
        ok:    false,
        error: `Bot bloqueado por campanha ${(owner || '?').slice(0, 8)}….`,
        conflictCampaignId: owner,
      })
    }

    await db.updateScheduledStatus(scheduleId, 'running', { campaign_id: campaignId })

    let leads = []
    if (sc.leads_source === 'contacts') {
      // Carrega contatos da dops_contacts no momento do disparo (dados sempre atualizados)
      const botRecord = await db.getBot(sc.bot_id)
      if (!botRecord?.workspace_id) {
        log.error('API', 'Dispatch contacts: bot sem workspace_id', { schedule: scheduleId.slice(0, 8) + '…', campaign: campaignId.slice(0, 8) + '…' })
        await db.updateScheduledStatus(scheduleId, 'failed')
        await releaseBotLock(effectiveToken, campaignId)
        return res.status(400).json({ ok: false, error: 'Bot não tem workspace_id vinculado' })
      }
      const dispatchStatuses = parseContactStatuses(sc.contact_status)
      leads = await db.loadContactLeads(botRecord.workspace_id, dispatchStatuses)
    } else if (sc.leads_source === 'list' && sc.list_id) {
      // Carrega leads da lista persistida e remapeia user_id → id para o enqueueCampaign
      // loadListLeads já retorna { id, first_name } — não remapear com l.user_id (seria undefined)
      leads = await db.loadListLeads(sc.list_id)
    } else if (sc.leads_source === 'csv' || sc.leads_source === 'csv_inline') {
      leads = await db.loadLeadsBatches(scheduleId) || []
    } else if (sc.leads_source === 'sheets' && sc.sheets_url) {
      const tag = sc.sheets_tag || sc.tag_filter || ''
      leads = await fetchSheetsLeads(sc.sheets_url, tag).catch(e => {
        log.error('API', 'Erro ao buscar leads do Sheets', { erro: e.message })
        return []
      })
    }

    if (!leads.length) {
      log.warn('API', 'Dispatch sem leads — agendamento marcado como falhou', { schedule: scheduleId.slice(0, 8) + '…', campaign: campaignId.slice(0, 8) + '…' })
      await db.updateScheduledStatus(scheduleId, 'failed')
      await releaseBotLock(effectiveToken, campaignId)
      return res.status(400).json({ ok: false, error: 'Nenhum lead disponível' })
    }

    await db.updateScheduledStatus(scheduleId, 'running', { leads_count: leads.length, campaign_id: campaignId })

    if (sc.leads_source === 'contacts') await markReengageIfApplicable(campaignId, parseContactStatuses(sc.contact_status))

    const effectiveRps = resolveRps(sc.rate_per_sec, sc.file_type)

    // Cria o registro na tabela dops_campaigns para que o monitor e os
    // contadores Redis funcionem corretamente (getCampaignStatus, MonitorModal)
    await db.createCampaign({
      id:          campaignId,
      botId:       sc.bot_id,
      botToken:    effectiveToken,
      type:        sc.file_type || 'text',
      message:     sc.message_override || message || sc.message || '',
      caption:     sc.caption    || null,
      fileUrl:     sc.file_url   || null,
      fileType:    sc.file_type  || null,
      buttons:     sc.buttons    || [],
      parseMode:   sc.parse_mode || null,
      leadsSource: sc.leads_source || 'csv',
      leadsCount:  leads.length,
      ratePerSec:  effectiveRps,
      isReengage:  sc.leads_source === 'contacts' && isReengageStatuses(parseContactStatuses(sc.contact_status)),
      trackClicks: !!sc.track_clicks,
      createdBy:   sc.created_by || null,
      // Propaga o template que originou o agendamento pra campanha resultante —
      // sem isso o relatório de conversão por template (que lê dops_campaigns)
      // enxergaria só os disparos imediatos, nunca os agendados.
      templateId:  sc.template_id || null,
    })

    const { queued, estimatedSeconds, estimatedFinishAt, currentRate } =
      await enqueueCampaign({
        campaignId, leads,
        botToken:      effectiveToken,
        ratePerSecond: effectiveRps,
        message:       sc.message_override || message || sc.message || '',
        fileUrl:       fileUrl   || sc.file_url   || null,
        fileType:      fileType  || sc.file_type  || null,
        caption:       caption   || sc.caption    || null,
        buttons:       buttons   || sc.buttons    || [],
        parseMode:     parseMode || sc.parse_mode || null,
        jitterMs:      jitterMs  || 0,
        trackClicks:   !!sc.track_clicks,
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
    log.error('API', '/internal/schedule-dispatch', {
      schedule: req.body?.scheduleId ? req.body.scheduleId.slice(0, 8) + '…' : '?',
      campaign: req.body?.campaignId ? req.body.campaignId.slice(0, 8) + '…' : '?',
      erro: e.message,
    })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// Chamada pelo cron do worker (advanceAbTests) — verifica se a variante atual
// de um teste A/B terminou e, se sim, inicia a próxima (ou marca concluído).
// Segue exatamente o mesmo padrão do /internal/schedule-dispatch acima.
app.post('/internal/ab-test-advance', requireInternal, async (req, res) => {
  try {
    const { abTestId } = req.body
    const test = await db.getAbTest(abTestId)
    if (!test) return res.status(404).json({ ok: false, error: 'Teste não encontrado' })
    if (test.status !== 'running') return res.json({ ok: true, advanced: false, reason: 'já concluído' })

    const variants = test.variants || []
    const currentVariant = variants[test.current_variant_index]
    if (!currentVariant) return res.json({ ok: true, advanced: false, reason: 'índice inválido' })

    // Busca a campanha real da variante atual pra ver se já terminou
    const currentList = await db.getAbTestDetail(abTestId)
    const currentCampaign = (currentList.campaigns || []).find(c => c.ab_variant === currentVariant.variant)
    if (!currentCampaign) return res.json({ ok: true, advanced: false, reason: 'campanha da variante atual ainda não existe' })
    if (!['completed', 'canceled', 'failed'].includes(currentCampaign.status)) {
      return res.json({ ok: true, advanced: false, reason: 'variante atual ainda rodando' })
    }

    const nextIndex = test.current_variant_index + 1
    const nextVariant = variants[nextIndex]

    if (!nextVariant) {
      await db.completeAbTest(abTestId)
      return res.json({ ok: true, advanced: false, completed: true })
    }

    const bot = await db.getBot(test.bot_id)
    if (!bot) return res.status(400).json({ ok: false, error: 'Bot do teste não encontrado' })

    const leadsRow = await db.getAbTestVariantLeads(abTestId, nextVariant.variant)
    if (!leadsRow) return res.json({ ok: true, advanced: false, reason: 'leads da próxima variante não encontrados' })

    const lockOwner = await getBotLockOwner(bot.token)
    if (lockOwner) {
      const ownerCampaign = await db.getCampaign(lockOwner)
      const ownerFinished = ownerCampaign && ['completed', 'canceled', 'failed'].includes(ownerCampaign.status)
      if (ownerFinished) await releaseBotLock(bot.token, lockOwner)
      else return res.json({ ok: true, advanced: false, reason: 'bot ocupado por outra campanha — tenta na próxima checagem' })
    }

    const campaignId = crypto.randomUUID()
    const acquired = await acquireBotLock(bot.token, campaignId)
    if (!acquired) return res.json({ ok: true, advanced: false, reason: 'não conseguiu travar o bot — tenta na próxima checagem' })

    await db.createCampaign({
      id: campaignId, botId: bot.id, botToken: bot.token,
      type: nextVariant.fileType || 'text', message: nextVariant.message, caption: nextVariant.caption,
      fileUrl: nextVariant.fileUrl, fileType: nextVariant.fileType, buttons: nextVariant.buttons,
      parseMode: nextVariant.parseMode, leadsSource: 'ab_test', leadsCount: leadsRow.leads.length,
      ratePerSec: test.rate_per_sec || 10, trackClicks: true,
      createdBy: currentCampaign.created_by || null,
    })

    await enqueueCampaign({
      campaignId, leads: leadsRow.leads, botToken: bot.token, botUsername: bot.username || bot.name || null,
      ratePerSecond: test.rate_per_sec || 10, message: nextVariant.message, fileUrl: nextVariant.fileUrl,
      fileType: nextVariant.fileType, caption: nextVariant.caption, buttons: nextVariant.buttons,
      parseMode: nextVariant.parseMode, trackClicks: true,
    })

    await db.linkCampaignToAbTest(campaignId, abTestId, nextVariant.variant)
    await db.deleteAbTestVariantLeads(leadsRow.id)
    await db.advanceAbTest(abTestId, nextIndex)

    log.campaign('API', 'Teste A/B avançou de variante', {
      teste: abTestId.slice(0, 8) + '…', variante: nextVariant.variant, leads: leadsRow.leads.length,
    })

    return res.json({ ok: true, advanced: true, variant: nextVariant.variant, campaignId })
  } catch (e) {
    log.error('API', '/internal/ab-test-advance', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Admin: esvaziar fila ──────────────────────────────────────────────────────────────────
app.post('/api/admin/queue/drain', requireAuth, async (req, res) => {
  try {
    await queue.drain()
    log.warn('API', 'Fila esvaziada manualmente')
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'POST /api/admin/queue/drain', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Contatos (CRM externo) ────────────────────────────────────────────────────────────────
// Autenticação via INTERNAL_KEY — permite chamadas do Digochat, n8n ou qualquer sistema externo
// sem necessidade de sessão de usuário.

// GET /api/contacts/count — conta contatos de um workspace (autenticado via sessão)
app.get('/api/contacts/count', requireAuth, async (req, res) => {
  try {
    const { workspace_id, status } = req.query
    if (!workspace_id)
      return res.status(400).json({ ok: false, error: 'workspace_id obrigatório' })

    const statuses = parseContactStatuses(req.query.statuses || req.query.status)
    const count = await db.countContacts(workspace_id, statuses)
    return res.json({ ok: true, count })
  } catch (e) {
    log.error('API', 'GET /api/contacts/count', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// POST /api/contacts/upsert — insere ou atualiza contatos em lote
app.post('/api/contacts/upsert', requireInternal, async (req, res) => {
  try {
    const { workspace_id, contacts } = req.body
    if (!workspace_id)
      return res.status(400).json({ ok: false, error: 'workspace_id obrigatório' })
    if (!Array.isArray(contacts) || contacts.length === 0)
      return res.status(400).json({ ok: false, error: 'contacts deve ser um array não vazio' })

    const rows = contacts
      .filter(c => {
        // Aceita user_id numérico mesmo em formato float (ex: 123456.0)
        const id = String(c.user_id || '').replace(/\.0+$/, '')
        return id && /^\d+$/.test(id)
      })
      .map(c => ({
        user_id:      parseInt(String(c.user_id).replace(/\.0+$/, '')),
        first_name:   c.first_name || null,
        status:       c.status ? String(c.status).trim().toLowerCase().slice(0, 50) : 'frio',
        workspace_id: parseInt(workspace_id),
      }))

    const upserted = await db.upsertContacts(rows)
    log.ok('API', 'Contatos upserted', { workspace_id, total: upserted })
    return res.json({ ok: true, upserted })
  } catch (e) {
    log.error('API', 'POST /api/contacts/upsert', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// PATCH /api/contacts/status — atualiza o status de um único contato (uso via automações externas)
app.patch('/api/contacts/status', requireInternal, async (req, res) => {
  try {
    const { workspace_id, user_id, status } = req.body
    if (!workspace_id)
      return res.status(400).json({ ok: false, error: 'workspace_id obrigatório' })
    if (!user_id || !/^\d+$/.test(String(user_id).replace(/\.0+$/, '')))
      return res.status(400).json({ ok: false, error: 'user_id inválido ou ausente' })
    if (!status || !String(status).trim())
      return res.status(400).json({ ok: false, error: 'status obrigatório' })

    const cleanUserId = parseInt(String(user_id).replace(/\.0+$/, ''))
    const cleanStatus = String(status).trim().toLowerCase().slice(0, 50)

    await db.updateContactStatus(workspace_id, cleanUserId, cleanStatus)
    log.ok('API', 'Status de contato atualizado', { workspace_id, user_id: cleanUserId, status: cleanStatus })
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'PATCH /api/contacts/status', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// GET /api/contacts/statuses — retorna status distintos com contagem para o workspace
app.get('/api/contacts/statuses', requireAuth, async (req, res) => {
  try {
    const { workspace_id } = req.query
    if (!workspace_id)
      return res.status(400).json({ ok: false, error: 'workspace_id obrigatório' })
    const statuses = await db.listContactStatuses(workspace_id)
    return res.json({ ok: true, statuses })
  } catch (e) {
    log.error('API', 'GET /api/contacts/statuses', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// GET /api/contacts — lista contatos de um workspace com filtro opcional de status
app.get('/api/contacts', requireInternal, async (req, res) => {
  try {
    const { workspace_id, status, limit = 100, offset = 0 } = req.query
    if (!workspace_id)
      return res.status(400).json({ ok: false, error: 'workspace_id obrigatório' })

    const contacts = await db.listContacts(workspace_id, { status, limit, offset })
    return res.json({ ok: true, contacts })
  } catch (e) {
    log.error('API', 'GET /api/contacts', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// POST /api/scheduled/:id/skip-occurrence — pula uma ocorrência futura projetada de uma série
// Cria um registro com status=skipped para a data especificada, impedindo o dispatch naquela data
app.post('/api/scheduled/:id/skip-occurrence', requireAuth, async (req, res) => {
  try {
    const parentId   = req.params.id
    const { scheduledAt } = req.body
    if (!scheduledAt) return res.status(400).json({ ok: false, error: 'scheduledAt obrigatório' })

    // Busca o agendamento — pode ser o pai ou qualquer ocorrência da série
    let sc = await db.getScheduled(parentId)
    if (!sc) return res.status(404).json({ ok: false, error: 'Agendamento não encontrado' })
    if (!sc.is_recurring) return res.status(400).json({ ok: false, error: 'Agendamento não é recorrente' })
    // Se for uma ocorrência filha, busca o pai para herdar configurações completas
    if (sc.recurring_parent_id) {
      const parent = await db.getScheduled(sc.recurring_parent_id)
      if (parent) sc = parent
    }

    // Verifica se já existe um registro para essa data
    const existing = await db.getScheduledByDate(parentId, scheduledAt)
    if (existing) return res.status(409).json({ ok: false, error: 'Já existe um registro para essa data' })

    await db.createSkippedOccurrence(sc, scheduledAt)
    log.ok('API', 'Ocorrência pulada', { parent: parentId.slice(0,8)+'…', data: scheduledAt })
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'POST /api/scheduled/:id/skip-occurrence', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Sequências de mensagens ────────────────────────────────────────────────────────────────
// Disparo com múltiplas etapas (até 3) para o mesmo lead, com delay entre elas.
// Usa o mesmo enqueueCampaign das campanhas normais, passando steps[].
app.post('/api/sequences', requireAuth, campaignLimiter, requestTimeout(TIMEOUT_CAMPAIGN_MS), upload.single('csv'), async (req, res) => {
  // Declarados fora do try para ficarem acessíveis no catch (lock release)
  let bot = null
  let campaignId = null
  try {
    const { botId, leadsSource, sheetsUrl, sheetsTag } = req.body

    let steps
    try { steps = JSON.parse(req.body.steps || '[]') }
    catch { return res.status(400).json({ ok: false, error: 'steps: JSON inválido' }) }

    if (!botId)                           return res.status(400).json({ ok: false, error: 'botId obrigatório' })
    if (!Array.isArray(steps) || steps.length === 0) return res.status(400).json({ ok: false, error: 'Sequência precisa de pelo menos 1 etapa' })
    if (steps.length > 3)                return res.status(400).json({ ok: false, error: 'Máximo de 3 etapas por sequência' })

    // Valida cada etapa antes de qualquer lock
    for (let idx = 0; idx < steps.length; idx++) {
      const s = steps[idx]
      const isText = !s.fileType || s.fileType === 'text'
      // Texto precisa de mensagem; mídia precisa de file_id
      if (isText && !s.message)
        return res.status(400).json({ ok: false, error: `Etapa ${idx + 1}: mensagem obrigatória` })
      if (!isText && !s.fileUrl)
        return res.status(400).json({ ok: false, error: `Etapa ${idx + 1}: file_id obrigatório para tipo ${s.fileType}` })
      const check = validateTelegramHtml(s.message || s.caption || '')
      if (!check.ok)
        return res.status(400).json({ ok: false, error: `Etapa ${idx + 1}: HTML inválido — ${check.error}` })
    }

    bot = await db.getBot(botId)
    if (!bot) return res.status(400).json({ ok: false, error: 'Bot não encontrado' })

    // Verifica lock do bot (igual às campanhas normais)
    const lockOwner = await getBotLockOwner(bot.token)
    if (lockOwner) {
      const ownerCampaign = await db.getCampaign(lockOwner)
      const ownerFinished = ownerCampaign && ['completed', 'canceled', 'failed'].includes(ownerCampaign.status)
      if (ownerFinished) {
        await releaseBotLock(bot.token, lockOwner)
      } else {
        return res.status(409).json({
          ok: false,
          error: `Bot @${bot.username || bot.name} está sendo usado pela campanha ${lockOwner.slice(0, 8)}….`,
          conflictCampaignId: lockOwner,
        })
      }
    }

    // Carrega leads (mesma lógica de /api/campaigns)
    let leads = []
    const source = leadsSource || (req.file ? 'csv' : 'sheets')

    if (source === 'sheets') {
      if (!sheetsUrl) return res.status(400).json({ ok: false, error: 'sheetsUrl obrigatório para leadsSource=sheets' })
      leads = await fetchSheetsLeads(sheetsUrl, sheetsTag || '')
    } else if (source === 'list') {
      const listId = req.body.listId
      if (!listId) return res.status(400).json({ ok: false, error: 'listId obrigatório para leadsSource=list' })
      const list = await db.getList(listId)
      if (!list) return res.status(400).json({ ok: false, error: 'Lista não encontrada' })
      leads = await db.loadListLeads(listId)
    } else if (source === 'contacts') {
      if (!bot.workspace_id)
        return res.status(400).json({ ok: false, error: 'Bot sem workspace_id vinculado. Edite o bot e defina o workspace.' })
      const contactStatuses = parseContactStatuses(req.body.contactStatuses || req.body.contactStatus)
      leads = await db.loadContactLeads(bot.workspace_id, contactStatuses)
      if (!leads.length)
        return res.status(400).json({ ok: false, error: 'Nenhum contato encontrado para este workspace.' })
    } else {
      if (req.file)            leads = parseLeadsCsv(req.file.buffer)
      else if (req.body.leads) leads = JSON.parse(req.body.leads)
    }

    if (!leads.length) return res.status(400).json({ ok: false, error: 'Nenhum lead válido encontrado' })

    campaignId = crypto.randomUUID()
    const ratePerSec = resolveRps(req.body.ratePerSecond, steps[0]?.fileType)

    const acquired = await acquireBotLock(bot.token, campaignId)
    if (!acquired) {
      const owner = await getBotLockOwner(bot.token)
      return res.status(409).json({
        ok: false,
        error: `Bot @${bot.username || bot.name} acabou de ser bloqueado pela campanha ${(owner || '?').slice(0, 8)}….`,
        conflictCampaignId: owner,
      })
    }

    // Normaliza etapas
    const normalizedSteps = steps.map((s, idx) => ({
      message:   s.message   || '',
      fileUrl:   s.fileUrl   || null,
      fileType:  s.fileType  || null,
      caption:   s.caption   || null,
      buttons:   parseButtons(s.buttons),
      parseMode: s.parseMode || null,
      delay:     idx === 0 ? 0 : Math.max(0, Math.min(300, parseInt(s.delay) || 5)),
    }))

    // leads_count = total de mensagens (leads × etapas) para o monitor funcionar corretamente
    await db.createCampaign({
      id: campaignId, botId: bot.id, botToken: bot.token,
      type:        normalizedSteps[0].fileType || 'text',
      message:     normalizedSteps[0].message  || '',
      caption:     normalizedSteps[0].caption  || null,
      fileUrl:     normalizedSteps[0].fileUrl  || null,
      fileType:    normalizedSteps[0].fileType  || null,
      buttons:     normalizedSteps[0].buttons,
      parseMode:   normalizedSteps[0].parseMode || null,
      leadsSource: source,
      leadsCount:  leads.length * normalizedSteps.length,
      ratePerSec,
      isSequence:    true,
      sequenceSteps: normalizedSteps,
      isReengage:    source === 'contacts' && isReengageStatuses(parseContactStatuses(req.body.contactStatuses || req.body.contactStatus)),
      trackClicks:   !!req.body.trackClicks,
      createdBy:     getOperator(req),
    })

    // Confirma criação antes de enfileirar — se falhar (ex: migration não aplicada),
    // libera o lock imediatamente em vez de enfileirar jobs órfãos
    const createdCampaign = await db.getCampaign(campaignId)
    if (!createdCampaign) {
      await releaseBotLock(bot.token, campaignId).catch(() => {})
      return res.status(500).json({
        ok: false,
        error: 'Falha ao criar campanha. Verifique se o SQL da migration foi aplicado no Supabase.',
      })
    }

    if (source === 'contacts') {
      await markReengageIfApplicable(campaignId, parseContactStatuses(req.body.contactStatuses || req.body.contactStatus))
    }

    const { queued, estimatedSeconds, estimatedFinishAt, currentRate } =
      await enqueueCampaign({
        campaignId, leads, botToken: bot.token, botUsername: bot.username || bot.name || null,
        ratePerSecond: ratePerSec,
        jitterMs: 0,
        steps: normalizedSteps,
        trackClicks: isTruthy(req.body.trackClicks),
      })

    log.campaign('API', 'Sequência criada', {
      id:     campaignId.slice(0, 8) + '…',
      bot:    '@' + (bot.username || bot.name),
      leads:  leads.length,
      etapas: normalizedSteps.length,
      total:  queued,
      fonte:  source,
      rate:   currentRate.toFixed(1) + 'msg/s',
      eta:    formatEta(estimatedSeconds),
    })

    return res.json({
      ok: true, campaignId,
      total: leads.length,
      steps: normalizedSteps.length,
      queued,
      eta: { estimatedSeconds, estimatedFinishAt, currentRate, formatted: formatEta(estimatedSeconds) },
    })
  } catch (e) {
    const status = e.statusCode || 500
    // Libera lock caso tenha sido adquirido antes do erro
    if (bot?.token && campaignId) await releaseBotLock(bot.token, campaignId).catch(() => {})
    log.error('API', 'POST /api/sequences', { erro: e.message })
    return res.status(status).json({ ok: false, error: e.message })
  }
})

// ── Grupos do Telegram ─────────────────────────────────────────────────────────────────
// Bloco isolado do resto do sistema (ver shared/groupSend.js) — cadastro
// manual de grupo (o operador cola o chat_id, obtido por fora) e disparo
// pra um ou mais grupos, imediato ou agendado. Nenhuma rota aqui toca em
// dops_campaigns, dops_scheduled, no bot-lock ou no limitador de taxa
// compartilhado — grupos têm sua própria fila de estado (dops_group_sends),
// processada pelo runGroupSends do worker só pros agendados.

app.get('/api/groups', requireAuth, async (req, res) => {
  try {
    const groups = await db.listGroups(req.query.botId || null)
    return res.json({ ok: true, groups })
  } catch (e) {
    log.error('API', 'GET /api/groups', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/groups', requireAuth, async (req, res) => {
  try {
    const { botId, chatId } = req.body
    if (!botId || !chatId) return res.status(400).json({ ok: false, error: 'botId e chatId obrigatórios' })

    const bot = await db.getBot(botId)
    if (!bot) return res.status(404).json({ ok: false, error: 'Bot não encontrado' })

    const tgBot = new TelegramBot(bot.token, { polling: false })
    const chat  = await tgBot.getChat(chatId).catch(e => {
      throw Object.assign(new Error(`Não consegui confirmar esse grupo pelo bot @${bot.username || bot.name}: ${e.message}. Confira se o bot foi adicionado ao grupo.`), { statusCode: 400 })
    })
    if (!['group', 'supergroup', 'channel'].includes(chat.type)) {
      return res.status(400).json({ ok: false, error: `Esse chat_id não é um grupo/canal (tipo: ${chat.type}).` })
    }

    const group = await db.createGroup({
      botId, chatId: String(chatId), title: chat.title || null, type: chat.type,
      createdBy: getOperator(req),
    })
    log.ok('API', 'Grupo cadastrado', { titulo: chat.title, bot: bot.username || bot.name })
    return res.json({ ok: true, group })
  } catch (e) {
    const status = e.statusCode || 500
    log.error('API', 'POST /api/groups', { erro: e.message })
    return res.status(status).json({ ok: false, error: e.message })
  }
})

app.delete('/api/groups/:id', requireAuth, async (req, res) => {
  try {
    await db.deleteGroup(req.params.id)
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'DELETE /api/groups/:id', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.get('/api/group-sends', requireAuth, async (req, res) => {
  try {
    const [active, history] = await Promise.all([
      db.getActiveGroupSends(),
      db.getGroupSendHistory(50),
    ])
    return res.json({ ok: true, active, history })
  } catch (e) {
    log.error('API', 'GET /api/group-sends', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/group-sends', requireAuth, campaignLimiter, requestTimeout(120_000), async (req, res) => {
  try {
    const {
      botId, groupIds, message, fileUrl, fileType, caption, buttons, parseMode, scheduledAt,
      isRecurring, recurrenceType, recurrenceTime, recurrenceDays, recurrenceEndDate,
    } = req.body
    if (!botId) return res.status(400).json({ ok: false, error: 'botId obrigatório' })
    if (!Array.isArray(groupIds) || !groupIds.length) return res.status(400).json({ ok: false, error: 'Selecione ao menos um grupo' })
    if (!message && !fileUrl) return res.status(400).json({ ok: false, error: 'Mensagem ou mídia obrigatória' })
    if (isRecurring && (!scheduledAt || !recurrenceTime)) {
      return res.status(400).json({ ok: false, error: 'Disparo recorrente precisa de data/hora inicial e do horário de repetição' })
    }

    const bot = await db.getBot(botId)
    if (!bot) return res.status(404).json({ ok: false, error: 'Bot não encontrado' })

    const groups = await db.getGroupsByIds(groupIds)
    if (!groups.length) return res.status(400).json({ ok: false, error: 'Nenhum dos grupos selecionados foi encontrado' })

    const scheduledAtIso = scheduledAt ? new Date(scheduledAt).toISOString() : null
    const isFuture = scheduledAtIso && new Date(scheduledAtIso).getTime() > Date.now() + 5000

    const record = await db.createGroupSend({
      botId, groupIds, message, fileUrl, fileType, caption, buttons, parseMode,
      scheduledAt: (isFuture || isRecurring) ? scheduledAtIso : null,
      createdBy: getOperator(req),
      isRecurring: !!isRecurring, recurrenceType, recurrenceTime,
      recurrenceDays: Array.isArray(recurrenceDays) ? recurrenceDays : [], recurrenceEndDate,
    })

    if (isFuture || isRecurring) {
      log.info('API', 'Disparo pra grupos agendado', { id: record.id.slice(0, 8) + '…', grupos: groups.length, quando: scheduledAtIso, recorrente: isRecurring ? (recurrenceType || 'sim') : 'não' })
      return res.json({ ok: true, groupSend: record, scheduled: true })
    }

    // Imediato — roda dentro da própria requisição (volume baixo, nunca é
    // uma base de milhares de leads como nos disparos individuais).
    const { sentCount, failedCount, errors } = await sendToGroups(bot.token, groups, { message, fileUrl, fileType, caption, buttons })
    await db.updateGroupSendResult(record.id, {
      status: failedCount > 0 && sentCount === 0 ? 'failed' : 'completed',
      sentCount, failedCount,
    })
    log.ok('API', 'Disparo pra grupos concluído', { id: record.id.slice(0, 8) + '…', enviados: sentCount, falhas: failedCount })
    return res.json({ ok: true, groupSend: { ...record, sent_count: sentCount, failed_count: failedCount }, errors })
  } catch (e) {
    log.error('API', 'POST /api/group-sends', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/group-sends/:id/cancel', requireAuth, async (req, res) => {
  try {
    await db.cancelGroupSend(req.params.id, getOperator(req))
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'POST /api/group-sends/:id/cancel', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/group-sends/:id/cancel-series', requireAuth, async (req, res) => {
  try {
    await db.cancelGroupSendSeries(req.params.id, getOperator(req))
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'POST /api/group-sends/:id/cancel-series', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// ── Moderação de grupos ────────────────────────────────────────────────────────────────
// Bloco isolado do resto do sistema (ver shared/moderation.js e
// shared/supabase.js). Único ponto do dispops que RECEBE dados do Telegram
// em vez de só enviar — daí o bot de moderação ser sempre um cadastro à
// parte, nunca um bot já usado em Disparos/Agendamentos/Grupos, que ficaria
// em conflito de webhook com qualquer outro sistema que já escute esse bot
// (ex: Digisac).

app.get('/api/moderation/bots', requireModAuth, async (req, res) => {
  try {
    const bots = await db.listModBots()
    return res.json({ ok: true, bots })
  } catch (e) {
    log.error('API', 'GET /api/moderation/bots', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/moderation/bots', requireModAuth, async (req, res) => {
  try {
    const { token } = req.body
    if (!token) return res.status(400).json({ ok: false, error: 'token obrigatório' })
    if (!PUBLIC_BASE_URL) return res.status(500).json({ ok: false, error: 'PUBLIC_BASE_URL não configurado no servidor — obrigatório pro webhook de moderação.' })

    const tgBot = new TelegramBot(token, { polling: false })
    const me = await tgBot.getMe().catch(() => null)
    if (!me) return res.status(400).json({ ok: false, error: 'Token inválido' })

    const webhookSecret = generateWebhookSecret()
    const modBot = await db.createModBot({ token, username: me.username, name: me.first_name, webhookSecret, createdBy: getOperator(req) })

    try {
      // allowed_updates precisa listar 'chat_member' explicitamente — por
      // padrão o Telegram NÃO manda esse tipo de update pro bot (é opt-in
      // desde a Bot API 5.3). Sem isso, ban/timeout feito direto no Telegram
      // (fora do painel) nunca chegaria no webhook pra gente reconhecer.
      // IMPORTANTE: precisa ser uma STRING serializada em JSON, não um array
      // JS puro — a lib manda esse parâmetro via query string/form (não
      // corpo JSON), e a API do Telegram só aceita array/objeto nesse
      // formato quando serializado como string; um array JS cru vira uma
      // query string malformada que o Telegram ignora silenciosamente,
      // caindo pro padrão sem chat_member (sem erro nenhum pra avisar).
      await tgBot.setWebHook(`${PUBLIC_BASE_URL}/webhook/moderation/${modBot.id}`, { secret_token: webhookSecret, allowed_updates: JSON.stringify(['message', 'edited_message', 'chat_member', 'callback_query']) })
    } catch (webhookErr) {
      // Sem o webhook registrado no Telegram, esse bot nunca vai receber updates —
      // não faz sentido deixar um cadastro "fantasma" no banco, então desfaz.
      await db.deleteModBot(modBot.id).catch(() => {})
      throw webhookErr
    }

    log.ok('API', 'Bot de moderação cadastrado', { username: '@' + (me.username || '?') })
    return res.json({ ok: true, bot: { id: modBot.id, username: modBot.username, name: modBot.name, created_at: modBot.created_at } })
  } catch (e) {
    log.error('API', 'POST /api/moderation/bots', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// Bot já cadastrado antes do allowed_updates incluir 'chat_member' fica com
// o webhook antigo registrado no Telegram (sem esse tipo de update) até
// alguém rodar isso — não dá pra simplesmente re-cadastrar o bot, porque
// isso geraria um id novo e todos os grupos/palavras já configurados
// ficariam órfãos. Reaproveita o mesmo id e webhook_secret, só atualiza a
// lista de updates que o Telegram deve mandar.
app.post('/api/moderation/bots/:id/refresh-webhook', requireModAuth, async (req, res) => {
  try {
    const modBot = await db.getModBot(req.params.id)
    if (!modBot) return res.status(404).json({ ok: false, error: 'Bot de moderação não encontrado' })
    if (!PUBLIC_BASE_URL) return res.status(500).json({ ok: false, error: 'PUBLIC_BASE_URL não configurado no servidor.' })

    const tgBot = new TelegramBot(modBot.token, { polling: false })
    // allowed_updates precisa ser string JSON, não array JS puro — ver
    // comentário equivalente no cadastro de bot novo, acima.
    await tgBot.setWebHook(`${PUBLIC_BASE_URL}/webhook/moderation/${modBot.id}`, { secret_token: modBot.webhook_secret, allowed_updates: JSON.stringify(['message', 'edited_message', 'chat_member', 'callback_query']) })

    log.ok('API', 'Webhook de moderação atualizado', { username: '@' + (modBot.username || '?') })
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'POST /api/moderation/bots/:id/refresh-webhook', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.delete('/api/moderation/bots/:id', requireModAuth, async (req, res) => {
  try {
    const modBot = await db.getModBot(req.params.id)
    if (modBot) {
      const tgBot = new TelegramBot(modBot.token, { polling: false })
      await tgBot.deleteWebHook().catch(() => {})
    }
    await db.deleteModBot(req.params.id)
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'DELETE /api/moderation/bots/:id', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.get('/api/moderation/groups', requireModAuth, async (req, res) => {
  try {
    const groups = await db.listModGroups(req.query.modBotId || null)
    return res.json({ ok: true, groups })
  } catch (e) {
    log.error('API', 'GET /api/moderation/groups', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.post('/api/moderation/groups', requireModAuth, async (req, res) => {
  try {
    const { modBotId, chatId, bannedWords, notifyChatIds, autoDeleteWords } = req.body
    if (!modBotId || !chatId) return res.status(400).json({ ok: false, error: 'modBotId e chatId obrigatórios' })

    const modBot = await db.getModBot(modBotId)
    if (!modBot) return res.status(404).json({ ok: false, error: 'Bot de moderação não encontrado' })

    const tgBot = new TelegramBot(modBot.token, { polling: false })
    const chat = await tgBot.getChat(chatId).catch(e => {
      throw Object.assign(new Error(`Não consegui confirmar esse grupo pelo bot @${modBot.username || modBot.name}: ${e.message}. Confira se o bot foi adicionado como admin.`), { statusCode: 400 })
    })

    const group = await db.createModGroup({
      modBotId, chatId: String(chatId), title: chat.title || null,
      bannedWords: Array.isArray(bannedWords) ? bannedWords : [],
      notifyChatIds: Array.isArray(notifyChatIds) ? notifyChatIds : [],
      autoDeleteWords: Array.isArray(autoDeleteWords) ? autoDeleteWords : [],
      createdBy: getOperator(req),
    })
    log.ok('API', 'Grupo cadastrado pra moderação', { titulo: chat.title })
    return res.json({ ok: true, group })
  } catch (e) {
    const status = e.statusCode || 500
    log.error('API', 'POST /api/moderation/groups', { erro: e.message })
    return res.status(status).json({ ok: false, error: e.message })
  }
})

app.patch('/api/moderation/groups/:id', requireModAuth, async (req, res) => {
  try {
    const { bannedWords, notifyChatIds, autoDeleteWords, monitoringEnabled, deleteLinks } = req.body
    await db.updateModGroup(req.params.id, { bannedWords, notifyChatIds, autoDeleteWords, monitoringEnabled, deleteLinks })
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'PATCH /api/moderation/groups/:id', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.delete('/api/moderation/groups/:id', requireModAuth, async (req, res) => {
  try {
    await db.deleteModGroup(req.params.id)
    return res.json({ ok: true })
  } catch (e) {
    log.error('API', 'DELETE /api/moderation/groups/:id', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

app.get('/api/moderation/flags', requireModAuth, async (req, res) => {
  try {
    const flags = await db.listModFlags(req.query.status || null)
    return res.json({ ok: true, flags })
  } catch (e) {
    log.error('API', 'GET /api/moderation/flags', { erro: e.message })
    return res.status(500).json({ ok: false, error: e.message })
  }
})

// Só pra deixar a duração legível na notificação de timeout (ex: "1 hora",
// "6 horas", "7 dias") — mesmo critério usado nas opções fixas do painel
// (ver TIMEOUT_OPTIONS em Groups.jsx), sem precisar importar nada do
// frontend pro backend.
function formatMinutesForNotify(minutes) {
  if (minutes < 60) return `${minutes} min`
  if (minutes < 1440) {
    const hours = Math.round(minutes / 60)
    return `${hours} hora${hours === 1 ? '' : 's'}`
  }
  const days = Math.round(minutes / 1440)
  return `${days} dia${days === 1 ? '' : 's'}`
}

// Texto que substitui os botões numa mensagem de aviso já resolvida — usado
// tanto na edição em cascata (ver resolveFlagCore) quanto quando alguém
// clica um botão de um alerta que já tinha sido resolvido por outro
// caminho nesse meio tempo (ver handleModerationCallbackQuery).
// who: link por ID (tg://user?id=...), nunca "@username" solto — ver
// formatUserLink em shared/moderation.js. flag.sender_username pode não ser
// um username de verdade (cai pro primeiro nome quando a pessoa não tem um
// configurado, ver criação da flag), então NUNCA pode ser escrito com "@" na
// frente fora de um link por ID — o Telegram tentaria linkar como menção de
// verdade e resolveria pra uma conta aleatória com esse nome, não pra quem
// foi de fato moderado.
function buildResolvedFlagText(flag, action, resolvedBy, minutes) {
  const who = formatUserLink(flag.sender_user_id, flag.sender_username, null)
  const labels = {
    ban:     '✅ Banido',
    timeout: `🔇 Timeout de ${formatMinutesForNotify(minutes || 60)} aplicado`,
    dismiss: '✋ Dispensado',
  }
  return `${labels[action] || action}\nUsuário: ${who}\nPor: ${escapeHtml(resolvedBy || '—')}`
}

// Texto do estado inicial (3 botões) — usado quando alguém cancela uma
// confirmação, pra voltar a mensagem pro ponto de partida.
function pendingAlertText(flag) {
  const who = formatUserLink(flag.sender_user_id, flag.sender_username, null)
  return `⚠️ Alerta pendente\nUsuário: ${who}\nPalavra: "${escapeHtml(flag.matched_word)}"\nEscolha uma ação:`
}

// Núcleo de banir/silenciar/dispensar — reaproveitado tanto pela rota HTTP
// do painel web (resolveFlagWithAction, abaixo) quanto pelo clique de botão
// no aviso do Telegram (ver handleModerationCallbackQuery), pra nunca ter
// duas implementações da mesma ação divergindo uma da outra. Erros viram
// exceções com `.statusCode` — quem chama decide como reportar (resposta
// HTTP de um lado, callback_query de outro).
async function resolveFlagCore({ flagId, action, minutes, resolvedBy }) {
  const flag = await db.getModFlag(flagId)
  if (!flag) throw Object.assign(new Error('Alerta não encontrado'), { statusCode: 404 })
  if (flag.status !== 'pending') throw Object.assign(new Error('Esse alerta já foi resolvido'), { statusCode: 400 })

  const group = await db.getModGroup(flag.group_id)
  if (!group) throw Object.assign(new Error('Grupo não encontrado'), { statusCode: 404 })
  const modBot = await db.getModBot(group.mod_bot_id)
  if (!modBot) throw Object.assign(new Error('Bot de moderação não encontrado'), { statusCode: 404 })

  if (!flag.sender_user_id) throw Object.assign(new Error('Esse alerta não tem um usuário identificado pra agir'), { statusCode: 400 })

  // Coleta ANTES de resolver — depois de resolvido não dá mais pra buscar
  // como "pending", e é isso que vira o motivo explicado na notificação (e
  // as mensagens de aviso que precisam ser editadas em cascata, ver abaixo).
  const pendingForUser = await db.getPendingFlagsForUser(flag.group_id, flag.sender_user_id)
  const reasonWords = [...new Set(pendingForUser.map(f => f.matched_word).filter(Boolean))]

  const timeoutMinutes = parseInt(minutes) || 60
  if (action === 'ban') {
    await banUser(modBot.token, group.chat_id, flag.sender_user_id)
  } else if (action === 'timeout') {
    await timeoutUser(modBot.token, group.chat_id, flag.sender_user_id, timeoutMinutes)
  }

  // Banimento é o único caso em que a mensagem que motivou a ação deixa de
  // fazer sentido continuar visível no grupo — a pessoa já foi removida por
  // causa dela. Mensagens que já tinham sido apagadas automaticamente na
  // detecção (auto_deleted) são ignoradas aqui; as que sobraram (palavra sem
  // exclusão automática, ou que falhou na hora) são apagadas agora, uma por
  // uma e sem lançar erro — mensagem já removida por fora, ou bot sem
  // permissão de apagar, não pode impedir o resto do banimento de completar.
  // deletedNow marca quem conseguiu, pra a notificação abaixo não oferecer
  // "Ver mensagem" de um link que já não abre mais nada.
  const deletedNow = new Set()
  if (action === 'ban') {
    for (const f of pendingForUser) {
      if (f.auto_deleted || !f.message_id) continue
      try {
        await deleteMessage(modBot.token, group.chat_id, f.message_id)
        deletedNow.add(f.id)
        await db.markFlagAutoDeleted(f.id)
      } catch (e) {
        log.warn('API', 'Erro ao apagar mensagem do grupo após banimento', { erro: e.message, flag: f.id.slice(0, 8) + '…' })
      }
    }
  }

  // A tela agrupa os alertas por pessoa (ver ModerationPanel) e mostra um
  // botão só pra cada ação — então agir aqui sempre resolve TODAS as
  // ocorrências pendentes dessa pessoa nesse grupo, não só o alerta que
  // originou a chamada. Faz sentido pras três ações: banido = removido do
  // grupo, timeout = a pessoa já não fala mais, dispensado = o operador
  // olhou o conjunto e decidiu que não era o caso.
  const statusByAction = { ban: 'banned', timeout: 'timeout', dismiss: 'dismissed' }
  const resolvedCount = await db.resolvePendingFlagsForUser(flag.group_id, flag.sender_user_id, { status: statusByAction[action], resolvedBy })

  const tgBot = new TelegramBot(modBot.token, { polling: false })

  // Ban e timeout notificam do mesmo jeito — os dois são ação de moderação
  // de verdade sobre uma pessoa, a equipe toda que acompanha o chat de
  // notificação precisa saber dos dois, não só de banimento. Dispensar não
  // notifica (não é uma ação SOBRE a pessoa, é só "não era o caso").
  const notifyIds = db.resolveNotifyChatIds(group)
  if ((action === 'ban' || action === 'timeout') && notifyIds.length) {
    // Link por ID (tg://user?id=...), nunca "@username" solto — ver
    // formatUserLink em shared/moderation.js e o comentário equivalente em
    // buildResolvedFlagText, acima.
    const who = formatUserLink(flag.sender_user_id, flag.sender_username, null)
    const motivo = reasonWords.length ? reasonWords.map(w => `"${escapeHtml(w)}"`).join(', ') : `"${escapeHtml(flag.matched_word)}"`
    // Quando/quando: momento em que a(s) mensagem(ns) que motivou a ação
    // foi(ram) enviada(s) — não confundir com "agora" (a ação pode
    // acontecer bem depois de a mensagem ter chegado, ver getPendingFlagsForUser).
    const sentTimes = pendingForUser.map(f => f.created_at).filter(Boolean).sort()
    const quando = sentTimes.length
      ? (sentTimes.length > 1 && sentTimes[0] !== sentTimes[sentTimes.length - 1]
        ? `${new Date(sentTimes[0]).toLocaleString('pt-BR')} até ${new Date(sentTimes[sentTimes.length - 1]).toLocaleString('pt-BR')}`
        : new Date(sentTimes[0]).toLocaleString('pt-BR'))
      : null
    const titulo = action === 'ban' ? '🚫 Usuário banido' : '🔇 Usuário silenciado (timeout)'
    const duracao = action === 'timeout' ? `\nDuração: ${formatMinutesForNotify(timeoutMinutes)}` : ''
    // Conteúdo de verdade da mensagem mais recente que motivou a ação — não
    // só a palavra que bateu. Sem isso, uma vez que a mensagem é apagada do
    // grupo (auto ou pelo banimento acima), não sobra nenhum jeito de ver o
    // que realmente foi escrito — nem o link nem o grupo mostram mais nada.
    const sortedByRecent = [...pendingForUser].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    const latestText = sortedByRecent[0]?.message_text
    const mensagemPreview = latestText ? `\nMensagem: "${escapeHtml(String(latestText).slice(0, 300))}"` : ''
    // Link da mensagem que originou a ação — se houver mais de uma
    // ocorrência resolvida junto, é só a da que motivou essa chamada
    // específica (não dá pra listar todas sem poluir a notificação). Omitido
    // quando a mensagem acabou de ser apagada aqui mesmo (deletedNow) — o
    // link não abriria mais nada.
    const messageLinkNote = (flag.message_link && !deletedNow.has(flag.id)) ? `\nVer mensagem: ${flag.message_link}` : ''
    const text = `${titulo}\nGrupo: ${escapeHtml(group.title || group.chat_id)}\nUsuário: ${who}\nMotivo: palavra(s) proibida(s) ${motivo}${quando ? `\nEnviada em: ${quando}` : ''}${mensagemPreview}${duracao}\nPor: ${escapeHtml(resolvedBy || '—')}${resolvedCount > 1 ? `\n(${resolvedCount} ocorrências resolvidas)` : ''}${messageLinkNote}`
    for (const chatId of notifyIds) {
      await tgBot.sendMessage(chatId, text, { parse_mode: 'HTML' }).catch(e => log.error('API', `Erro ao notificar ${action === 'ban' ? 'banimento' : 'timeout'}`, { erro: e.message, chat_id: chatId }))
    }
  }

  // Edita em cascata TODAS as mensagens de aviso com botão que já foram
  // mandadas — de TODOS os chats de notificação, e de TODAS as ocorrências
  // dessa pessoa resolvidas junto (não só a que originou essa chamada) —
  // trocando os botões pelo resultado final. Roda sempre daqui, então nunca
  // diverge entre resolver pelo painel web ou clicar um botão no Telegram.
  // Cada edição é tentada individualmente e sem lançar erro: uma mensagem
  // que já foi apagada por fora, ou uma flag antiga de antes dessa
  // funcionalidade existir (telegram_notifications vazio), não pode
  // impedir o resto da ação de completar.
  //
  // Dedupe por (chat, mensagem): com o bloco único por pessoa (ver
  // sendOrEditFloodAlert), várias flags dessa pessoa costumam compartilhar a
  // MESMA mensagem já editada — sem isso, editaria a mensagem idêntica uma
  // vez por flag à toa. Foto usa editMessageCaption (não dá pra usar
  // editMessageText numa mensagem de foto, o Telegram recusa); o tipo vem
  // guardado junto de cada flag (telegram_notifications.isPhoto).
  const resolvedText = buildResolvedFlagText(flag, action, resolvedBy, timeoutMinutes)
  const editedAlready = new Set()
  for (const f of pendingForUser) {
    const notif = f.telegram_notifications
    const refs = Array.isArray(notif) ? notif : (Array.isArray(notif?.refs) ? notif.refs : [])
    const isPhoto = !Array.isArray(notif) && !!notif?.isPhoto
    for (const ref of refs) {
      const dedupeKey = `${ref.chatId}:${ref.messageId}`
      if (editedAlready.has(dedupeKey)) continue
      editedAlready.add(dedupeKey)
      const editPromise = isPhoto
        ? tgBot.editMessageCaption(resolvedText, { chat_id: ref.chatId, message_id: ref.messageId, parse_mode: 'HTML' })
        : tgBot.editMessageText(resolvedText, { chat_id: ref.chatId, message_id: ref.messageId, parse_mode: 'HTML' })
      await editPromise.catch(() => {})
    }
  }

  // Limpa o bloco de flood (ver sendOrEditFloodAlert) — sem isso, uma
  // próxima infração dessa pessoa (depois de dispensada, por exemplo)
  // tentaria editar a mensagem "✅ Banido"/"✋ Dispensado" que acabou de ser
  // finalizada, em vez de começar um bloco novo do zero.
  await redis.del(`dispops:modflood:${flag.group_id}:${flag.sender_user_id}`).catch(() => {})

  log.warn('API', `Ação de moderação: ${action}`, { grupo: group.title || group.chat_id, usuario: flag.sender_username || flag.sender_user_id, alertas_resolvidos: resolvedCount })
  return { resolvedCount }
}

async function resolveFlagWithAction(req, res, action) {
  try {
    const result = await resolveFlagCore({
      flagId:     req.params.id,
      action,
      minutes:    req.body?.minutes,
      resolvedBy: getOperator(req),
    })
    return res.json({ ok: true, ...result })
  } catch (e) {
    const status = e.statusCode || 500
    log.error('API', `POST /api/moderation/flags/:id/${action}`, { erro: e.message })
    return res.status(status).json({ ok: false, error: e.message })
  }
}

app.post('/api/moderation/flags/:id/ban',     requireModAuth, (req, res) => resolveFlagWithAction(req, res, 'ban'))
app.post('/api/moderation/flags/:id/timeout', requireModAuth, (req, res) => resolveFlagWithAction(req, res, 'timeout'))
app.post('/api/moderation/flags/:id/dismiss', requireModAuth, (req, res) => resolveFlagWithAction(req, res, 'dismiss'))

// Ban/timeout feito DIRETO no Telegram (admin usando o app nativo, não o
// painel) — o update `chat_member` avisa QUALQUER mudança de status de
// membro no grupo, então dá pra reconhecer isso e notificar, com o mesmo
// formato das notificações de ban/timeout que já existem, só deixando claro
// que a ação não passou pelo bot. Notifica mesmo sem flag prévia nenhuma —
// quem administra o grupo quer visibilidade de TODO banimento, não só dos
// casos que o bot detectou; quando existia alerta pendente daquela pessoa,
// resolve ele também (e menciona quantos foram resolvidos).
async function handleModerationChatMemberUpdate(modBot, update) {
  try {
    const chatId = update.chat?.id
    const targetUser = update.new_chat_member?.user
    if (!chatId || !targetUser?.id) return

    // Ignora update causado pelo próprio bot — a ação feita pelo painel já
    // notifica e resolve na hora (ver resolveFlagWithAction); sem esse
    // filtro, toda ação normal pelo painel geraria uma notificação
    // duplicada aqui. Username é único e obrigatório pra bot no Telegram,
    // então essa comparação é segura sem precisar guardar o id numérico do
    // bot só pra isso.
    if (update.from?.username && modBot.username && update.from.username === modBot.username) return

    const action = detectChatMemberAction(update.old_chat_member, update.new_chat_member)
    if (!action) return

    const group = await db.getModGroupByChatId(modBot.id, chatId)
    if (!group || group.monitoring_enabled === false) return

    const targetUserId = String(targetUser.id)
    const resolvedCount = await db.resolvePendingFlagsForUser(group.id, targetUserId, {
      status: action === 'ban' ? 'banned' : 'timeout',
      resolvedBy: 'Ação direta no Telegram (fora do painel)',
    })
    // Notifica SEMPRE que alguém é banido/restrito direto pelo Telegram, com
    // ou sem flag prévia do bot — quem administra o grupo quer saber de todo
    // banimento pra ter visão completa do controle, não só dos casos que o
    // bot já tinha detectado. Quando não havia flag pendente (resolvedCount
    // === 0), a linha de "alertas resolvidos" simplesmente não aparece.
    const notifyIds = db.resolveNotifyChatIds(group)
    if (!notifyIds.length) return
    const tgBot = new TelegramBot(modBot.token, { polling: false })
    // Link por ID (tg://user?id=...), nunca "@username" solto — ver
    // formatUserLink em shared/moderation.js. Duas menções nessa mensagem
    // (quem foi banido/restrito E quem fez), as duas precisam do mesmo
    // cuidado.
    const who = formatUserLink(targetUser.id, targetUser.username, targetUser.first_name)
    const quemAgiu = update.from?.id
      ? formatUserLink(update.from.id, update.from.username, update.from.first_name || 'alguém com permissão de admin')
      : escapeHtml('alguém com permissão de admin')
    const titulo = action === 'ban' ? '🔗 Usuário banido diretamente pelo Telegram' : '🔗 Usuário restringido diretamente pelo Telegram'
    const resolvedNote = resolvedCount ? `\n(${resolvedCount} alerta(s) pendente(s) resolvido(s) automaticamente)` : ''
    const text = `${titulo}\nGrupo: ${escapeHtml(group.title || group.chat_id)}\nUsuário: ${who}\nFeito por: ${quemAgiu} (fora do painel)${resolvedNote}`
    for (const notifyId of notifyIds) {
      await tgBot.sendMessage(notifyId, text, { parse_mode: 'HTML' }).catch(e => log.error('API', 'Erro ao notificar ação direta no Telegram', { erro: e.message, chat_id: notifyId }))
    }
    log.warn('API', `Ação de moderação detectada fora do painel: ${action}`, { grupo: group.title || group.chat_id, usuario: who, alertas_resolvidos: resolvedCount })
  } catch (e) {
    log.error('API', 'Erro ao processar chat_member update de moderação', { erro: e.message })
  }
}

// Clique num botão do aviso privado de moderação (ver buildFlagKeyboard/
// buildConfirmKeyboard/buildTimeoutDurationKeyboard/parseCallbackData em
// shared/moderation.js). Ban e dispensa passam por uma etapa de
// confirmação antes de executar de verdade — evita clique acidental;
// timeout pede a duração, que já funciona como a confirmação (um clique só
// em vez de dois). A ação de verdade (resolveFlagCore) é a MESMA usada pelo
// painel web — nunca diverge entre os dois caminhos.
async function handleModerationCallbackQuery(modBot, cq) {
  const tgBot = new TelegramBot(modBot.token, { polling: false })
  // A mensagem do botão pode ser uma foto (ver sendOrEditFloodAlert) — o
  // Telegram recusa editMessageText numa mensagem de foto, tem que usar
  // editMessageCaption. cq.message.photo diz isso direto, sem precisar
  // consultar nada — é o estado real da mensagem que o Telegram está
  // mostrando agora.
  const isPhotoMessage = Array.isArray(cq.message?.photo) && cq.message.photo.length > 0
  const editModAlert = (text, opts) => (isPhotoMessage ? tgBot.editMessageCaption(text, opts) : tgBot.editMessageText(text, opts))
  try {
    const parsed = parseCallbackData(cq.data)
    if (!parsed || !parsed.flagId) {
      await tgBot.answerCallbackQuery(cq.id, { text: 'Botão inválido.' }).catch(() => {})
      return
    }

    const flag = await db.getModFlag(parsed.flagId)
    if (!flag) {
      await tgBot.answerCallbackQuery(cq.id, { text: 'Alerta não encontrado.' }).catch(() => {})
      return
    }

    // Já foi resolvido nesse meio tempo (outro clique, ou pelo painel web) —
    // avisa quem clicou e atualiza essa mensagem específica pro resultado
    // final, em vez de deixar os botões velhos clicáveis à toa.
    if (flag.status !== 'pending') {
      await tgBot.answerCallbackQuery(cq.id, { text: 'Esse alerta já foi resolvido.' }).catch(() => {})
      const statusToAction = { banned: 'ban', timeout: 'timeout', dismissed: 'dismiss' }
      await editModAlert(buildResolvedFlagText(flag, statusToAction[flag.status] || 'dismiss', flag.resolved_by), {
        chat_id: cq.message.chat.id, message_id: cq.message.message_id, parse_mode: 'HTML',
      }).catch(() => {})
      return
    }

    if (parsed.stage === 'cancel') {
      await tgBot.answerCallbackQuery(cq.id).catch(() => {})
      await editModAlert(pendingAlertText(flag), {
        chat_id: cq.message.chat.id, message_id: cq.message.message_id, parse_mode: 'HTML',
        reply_markup: buildFlagKeyboard(flag.id),
      }).catch(() => {})
      return
    }

    if (parsed.stage === 'select') {
      if (!['ban', 'timeout', 'dismiss'].includes(parsed.action)) {
        await tgBot.answerCallbackQuery(cq.id, { text: 'Botão inválido.' }).catch(() => {})
        return
      }
      await tgBot.answerCallbackQuery(cq.id).catch(() => {})
      // Link por ID (tg://user?id=...), nunca "@username" solto — ver
      // formatUserLink em shared/moderation.js.
      const who = formatUserLink(flag.sender_user_id, flag.sender_username, null)
      if (parsed.action === 'timeout') {
        await editModAlert(`Por quanto tempo silenciar ${who}?`, {
          chat_id: cq.message.chat.id, message_id: cq.message.message_id, parse_mode: 'HTML',
          reply_markup: buildTimeoutDurationKeyboard(flag.id),
        }).catch(() => {})
      } else {
        const rotulo = parsed.action === 'ban' ? 'banir' : 'dispensar (marcar como não é o caso)'
        await editModAlert(`Confirma ${rotulo} ${who}?`, {
          chat_id: cq.message.chat.id, message_id: cq.message.message_id, parse_mode: 'HTML',
          reply_markup: buildConfirmKeyboard(parsed.action, flag.id),
        }).catch(() => {})
      }
      return
    }

    if (parsed.stage === 'confirm') {
      if (!['ban', 'timeout', 'dismiss'].includes(parsed.action)) {
        await tgBot.answerCallbackQuery(cq.id, { text: 'Botão inválido.' }).catch(() => {})
        return
      }
      // Responde o callback JÁ AQUI, antes de qualquer chamada de rede
      // demorada — o Telegram exige resposta em poucos segundos ou o botão
      // mostra erro de carregamento pra quem clicou, mesmo que a ação em si
      // tenha dado certo.
      await tgBot.answerCallbackQuery(cq.id, { text: 'Processando...' }).catch(() => {})
      const resolvedBy = cq.from?.username ? `@${cq.from.username}` : (cq.from?.first_name || 'Telegram')
      try {
        await resolveFlagCore({ flagId: flag.id, action: parsed.action, minutes: parsed.minutes, resolvedBy })
      } catch (e) {
        log.error('API', 'Erro ao resolver flag via botão do Telegram', { erro: e.message })
        await editModAlert(`❌ Erro ao processar: ${e.message}`, {
          chat_id: cq.message.chat.id, message_id: cq.message.message_id,
          reply_markup: buildFlagKeyboard(flag.id),
        }).catch(() => {})
      }
      return
    }
  } catch (e) {
    log.error('API', 'Erro ao processar callback_query de moderação', { erro: e.message })
  }
}

// Quanto tempo o bloco de alerta de uma pessoa fica "editável" antes de
// aceitar que a próxima ocorrência dela merece uma mensagem nova mesmo (ver
// sendOrEditFloodAlert) — 24h é folgado o bastante pra qualquer enxurrada
// do mesmo dia, e limita até onde uma flag muito antiga tenta reabrir uma
// mensagem que já saiu do radar de quem opera.
const MOD_FLOOD_BLOCK_TTL_SEC = 24 * 60 * 60

// Um só bloco de mensagem por pessoa flagada — não uma mensagem nova a cada
// detecção. Se a mesma pessoa mandar várias mensagens proibidas seguidas
// (flood de golpe, comum quando alguém decide insistir), o operador via
// várias mensagens separadas pro mesmo caso — confuso, e fácil agir só numa
// e esquecer o resto (ver resolveFlagCore, que já resolvia todas juntas, só
// o AVISO que ainda vinha fragmentado).
//
// Guarda em Redis (TTL acima, renovado a cada toque) qual mensagem já
// mandada é o "bloco atual" de cada (grupo, pessoa): {isPhoto, refs:
// [{chatId, messageId}]}. Nova ocorrência tenta EDITAR essa mesma mensagem
// com o estado agregado atualizado (todas as ocorrências pendentes dela,
// não só a mais nova); só manda mensagem nova quando editar não é mais
// possível — bloco expirou, mensagem foi apagada por fora, ou trocou de
// tipo foto↔texto (Telegram não deixa editar um pro outro).
async function sendOrEditFloodAlert({ tgBot, group, flag, notifyIds, isPhoto, photoFileId, extraNote }) {
  if (!notifyIds.length || !flag) return
  const pendingFlags = await db.getPendingFlagsForUser(flag.group_id, flag.sender_user_id)
  const text = buildAggregatedAlertText(pendingFlags.length ? pendingFlags : [flag], group, extraNote)
  const keyboard = buildFlagKeyboard(flag.id)
  const blockKey = `dispops:modflood:${group.id}:${flag.sender_user_id}`

  let block = null
  try {
    const raw = await redis.get(blockKey)
    block = raw ? JSON.parse(raw) : null
  } catch { block = null }
  const sameType = !!block && block.isPhoto === isPhoto

  const refs = []
  for (const chatId of notifyIds) {
    const existingRef = sameType ? block.refs.find(r => r.chatId === chatId) : null
    let edited = false
    if (existingRef) {
      try {
        if (isPhoto) {
          await tgBot.editMessageMedia(
            { type: 'photo', media: photoFileId, caption: text.slice(0, 1000), parse_mode: 'HTML' },
            { chat_id: existingRef.chatId, message_id: existingRef.messageId, reply_markup: keyboard }
          )
        } else {
          await tgBot.editMessageText(text, { chat_id: existingRef.chatId, message_id: existingRef.messageId, parse_mode: 'HTML', reply_markup: keyboard })
        }
        edited = true
      } catch (e) {
        log.warn('API', 'Não deu pra editar o bloco de alerta — mandando mensagem nova', { erro: e.message, chat_id: chatId })
      }
    }
    if (edited) {
      refs.push(existingRef)
    } else {
      try {
        const sent = isPhoto
          ? await tgBot.sendPhoto(chatId, photoFileId, { caption: text.slice(0, 1000), parse_mode: 'HTML', reply_markup: keyboard })
          : await tgBot.sendMessage(chatId, text, { parse_mode: 'HTML', reply_markup: keyboard })
        if (sent?.message_id) refs.push({ chatId, messageId: sent.message_id })
      } catch (e) {
        log.error('API', 'Erro ao notificar alerta de moderação', { erro: e.message, chat_id: chatId })
      }
    }
  }

  if (refs.length) {
    await redis.set(blockKey, JSON.stringify({ isPhoto, refs }), 'EX', MOD_FLOOD_BLOCK_TTL_SEC)
    await db.updateFlagTelegramNotifications(flag.id, { isPhoto, refs })
  }
}

// Link é opt-in por grupo (ver ModerationPanel) e independente de qualquer
// lista de palavra — um grupo pode ligar isso sem ter palavra cadastrada
// nenhuma. Reaproveita o mesmo fluxo de flag/notificação já usado pra
// palavra (mesma tabela, mesmo formato de histórico), só com um
// "matched_word" fixo explicando que foi um link, não uma palavra.
async function handleLinkDetection(modBot, group, msg) {
  try {
    const isPhoto = Array.isArray(msg.photo) && msg.photo.length > 0
    const photoFileId = isPhoto ? msg.photo[msg.photo.length - 1].file_id : null
    const messageText = isPhoto
      ? `[imagem]${msg.caption ? ` ${msg.caption}` : ''}`
      : (msg.text || msg.caption || '[link enviado]')
    let deleted = false
    let deleteError = null
    try {
      await deleteMessage(modBot.token, msg.chat.id, msg.message_id)
      deleted = true
    } catch (e) {
      deleteError = e.message
      log.error('API', 'Erro ao apagar mensagem com link automaticamente', { erro: e.message, grupo: group.title || group.chat_id })
    }

    const messageLink = deleted ? null : buildMessageLink({ chatId: msg.chat.id, username: msg.chat.username, messageId: msg.message_id })

    const flag = await db.createModFlag({
      groupId:        group.id,
      senderUserId:   msg.from?.id,
      senderUsername: msg.from?.username || msg.from?.first_name || null,
      messageText,
      matchedWord:    '[link enviado]',
      messageId:      msg.message_id,
      messageLink,
      autoDeleted:    deleted,
    })
    log.warn('API', 'Link detectado no grupo', { grupo: group.title || group.chat_id, apagada: deleted })

    const notifyIds = db.resolveNotifyChatIds(group)
    const tgBot = new TelegramBot(modBot.token, { polling: false })
    const extraNote = deleteError
      ? `\n⚠️ Tentei apagar automaticamente e falhei — confira se o bot é admin com permissão de apagar mensagens nesse grupo.`
      : ''
    await sendOrEditFloodAlert({ tgBot, group, flag, notifyIds, isPhoto, photoFileId, extraNote })
  } catch (e) {
    log.error('API', 'Erro ao processar detecção de link', { erro: e.message })
  }
}

// Recebe updates do Telegram pro bot de moderação — NUNCA atrás de
// requireAuth (é o próprio Telegram chamando), a segurança aqui é o
// secret_token que só o Telegram e este servidor conhecem (ver setWebHook
// acima). Qualquer requisição sem o header certo é descartada sem processar
// nada — não expõe nenhuma ação, só ignora silenciosamente.
app.post('/webhook/moderation/:modBotId', async (req, res) => {
  res.sendStatus(200) // responde logo — Telegram não precisa esperar o processamento
  try {
    const modBot = await db.getModBot(req.params.modBotId)
    if (!modBot) return
    if (req.headers['x-telegram-bot-api-secret-token'] !== modBot.webhook_secret) return

    if (req.body?.chat_member) {
      await handleModerationChatMemberUpdate(modBot, req.body.chat_member)
      return
    }

    if (req.body?.callback_query) {
      await handleModerationCallbackQuery(modBot, req.body.callback_query)
      return
    }

    // edited_message tem exatamente o mesmo formato de message (chat, from,
    // text/caption, photo, entities) — só ganha "edit_date" a mais — então
    // todo o resto do handler funciona idêntico pros dois. Necessário
    // porque golpista pode mandar mensagem inocente, passar pela moderação,
    // e EDITAR depois pra inserir o golpe de verdade; sem tratar esse
    // evento, essa edição nunca seria vista (ver allowed_updates no
    // setWebHook, que precisa incluir 'edited_message' pro Telegram
    // sequer mandar isso — bots cadastrados antes dessa mudança só passam
    // a receber depois de "Atualizar webhook" na tela de Bots de moderação).
    const isEditedMessage = !!req.body?.edited_message
    const msg = req.body?.message || req.body?.edited_message
    const isPhoto = Array.isArray(msg?.photo) && msg.photo.length > 0
    const photoFileId = isPhoto ? msg.photo[msg.photo.length - 1].file_id : null
    if (!msg || !msg.chat?.id || (!msg.text && !isPhoto)) return

    const group = await db.getModGroupByChatId(modBot.id, msg.chat.id)
    if (!group) {
      // Grupo ainda não cadastrado nesse bot — loga o chat_id pra facilitar
      // o cadastro (evita depender de bot de terceiros só pra descobrir o
      // chat_id: basta adicionar o bot de moderação no grupo e mandar
      // qualquer mensagem, o chat_id aparece aqui no log).
      log.info('API', 'Mensagem de grupo ainda não cadastrado na moderação', {
        chat_id: msg.chat.id, titulo: msg.chat.title || '(sem título)', bot: modBot.username || modBot.id,
      })
      return
    }
    // monitoring_enabled é undefined em quem ainda não rodou a migração —
    // trata como ligado (=== false é o único jeito de estar desligado de
    // propósito, nunca ausência de coluna). Checado antes de qualquer outra
    // coisa: pausar o monitoramento de um grupo precisa ser instantâneo e
    // completo, sem OCR nem match nenhum rodando à toa por trás.
    if (group.monitoring_enabled === false) return

    // Admin e dono do grupo NUNCA são alvo de moderação — nem alerta, nem
    // exclusão automática (nem por palavra, nem por link), nem ban/timeout
    // (que nem chegam a ser possíveis, já que sem alerta não tem o que
    // resolver). Checado ANTES de qualquer detecção — link ou palavra —
    // pra propósito, incluindo antes do OCR, pra não gastar CPU lendo
    // imagem de quem nunca vai ser moderado de qualquer jeito. Post
    // anônimo "como o grupo" (recurso só disponível pra admin) é
    // reconhecido na hora, sem precisar confirmar via API — sender_chat
    // igual ao próprio chat só acontece nesse caso. Se a confirmação via
    // API falhar (erro de rede, por exemplo), cai pro comportamento de
    // sempre — modera normalmente, não é um risco NOVO, só deixa de dar a
    // isenção extra dessa vez específica.
    const isAnonymousAdminPost = msg.sender_chat?.id === msg.chat.id
    if (isAnonymousAdminPost) return
    if (msg.from?.id) {
      try {
        if (await isGroupAdminOrOwner(modBot.token, msg.chat.id, msg.from.id)) return
      } catch (e) {
        log.error('API', 'Erro ao checar se remetente é admin/dono do grupo — moderando normalmente', { erro: e.message })
      }
    }

    // Exclusão automática de QUALQUER link — independente de lista de
    // palavra (um grupo pode ligar isso sem ter palavra nenhuma
    // cadastrada). Usa a informação estruturada que o próprio Telegram já
    // manda (ver messageHasLink), não uma regex própria. Roda antes do
    // fluxo de palavra/OCR de propósito — se já bateu por link, não faz
    // sentido gastar OCR analisando a mesma mensagem de novo por palavra.
    if (group.delete_links && (messageHasLink(msg.entities) || messageHasLink(msg.caption_entities))) {
      await handleLinkDetection(modBot, group, msg)
      return
    }

    // Duas listas separadas por grupo (ver ModerationPanel): "banned_words"
    // só gera alerta pra revisão manual, "auto_delete_words" gera alerta E é
    // elegível pra exclusão automática — uma mesma mensagem pode disparar
    // por qualquer uma das duas, a lista da palavra específica que bateu é
    // que decide se a exclusão automática entra em jogo ou não.
    const flagWords = [...(group.banned_words || []), ...(group.auto_delete_words || [])]
    if (!flagWords.length) return

    // Foto: baixa o arquivo (maior resolução, último item do array — Telegram
    // já manda em ordem crescente) e roda OCR nela. Erro de download/OCR aqui
    // nunca derruba o webhook — a mensagem só deixa de ser analisada por
    // imagem, como se não tivesse foto nenhuma.
    let ocrText = ''
    if (isPhoto) {
      try {
        const tgBot = new TelegramBot(modBot.token, { polling: false })
        const fileUrl = await tgBot.getFileLink(photoFileId)
        const resp = await fetch(fileUrl)
        ocrText = await extractTextFromImage(Buffer.from(await resp.arrayBuffer()))
      } catch (e) {
        log.error('API', 'Erro ao baixar/ler imagem de moderação', { erro: e.message })
      }
    }

    const textForMatch = [msg.text, msg.caption, ocrText].filter(Boolean).join(' ').trim()
    if (!textForMatch) return

    const matched = matchBannedWord(textForMatch, flagWords)
    if (!matched) return

    const messageText = isPhoto
      ? `[imagem]${msg.caption ? ` ${msg.caption}` : ''}${ocrText.trim() ? ` — texto lido na imagem: "${ocrText.trim().slice(0, 200)}"` : ''}`
      : msg.text

    const tgBot = new TelegramBot(modBot.token, { polling: false })

    // A palavra que bateu precisa estar na lista de exclusão automática
    // desse grupo (não só na de alerta) — e, além disso, duas barreiras
    // contra falso positivo: matchBannedWord tolera erro de digitação
    // (distância de edição), ótimo pro alerta manual (é só um card pra
    // revisar) mas arriscado demais pra apagar mensagem sozinho; e mesmo
    // uma correspondência EXATA pode estar embutida dentro de outra palavra
    // maior (ex: "cao" dentro de "aplicação") — por isso a exclusão exige
    // correspondência de PALAVRA INTEIRA, não só substring.
    //
    // IMPORTANTE: a elegibilidade de exclusão NÃO pode depender só de qual
    // palavra `matchBannedWord` retornou — ele varre a lista combinada em
    // ORDEM e para na primeira substring que achar. Se uma palavra só de
    // alerta (ex: "alavanca") é substring de uma palavra maior de exclusão
    // automática (ex: "alavancagem") e vem antes na lista, `matched` vira
    // "alavanca" mesmo que "alavancagem" — palavra INTEIRA de exclusão
    // automática — também esteja ali na mensagem. Por isso checa TODAS as
    // palavras de auto_delete_words direto contra o texto, independente de
    // qual foi `matched`; se alguma bater por palavra inteira, é ela que
    // decide a exclusão (e aparece no alerta), não a que "venceu" primeiro.
    const autoDeleteMatch = (group.auto_delete_words || []).find(w => isWholeWordMatch(textForMatch, w))
    const isAutoDeleteWord = !!autoDeleteMatch || (group.auto_delete_words || []).some(w => normalizeText(w) === normalizeText(matched))
    const exactMatch = isExactBannedWordMatch(textForMatch, matched)
    const wholeWordMatch = !!autoDeleteMatch || isWholeWordMatch(textForMatch, matched)
    const deleteEligible = !!autoDeleteMatch || (isAutoDeleteWord && wholeWordMatch)
    // Palavra mostrada no alerta/log: a que realmente decidiu a exclusão,
    // quando houver uma — senão a que gerou o alerta normalmente.
    const displayWord = autoDeleteMatch || matched

    // Quando elegível, a exclusão acontece ANTES de qualquer outra coisa —
    // o objetivo é sumir com a mensagem do grupo o mais rápido possível,
    // antes que alguém tenha chance de clicar/cair no golpe. Precisa do bot
    // ser admin do grupo com permissão de apagar mensagens; se faltar
    // permissão ou a mensagem já não existir mais, não derruba o resto do
    // processamento — só vira uma tentativa que falhou (registrada no log e
    // avisada na notificação).
    let deleted = false
    let deleteError = null
    if (deleteEligible) {
      try {
        await deleteMessage(modBot.token, msg.chat.id, msg.message_id)
        deleted = true
      } catch (e) {
        deleteError = e.message
        log.error('API', 'Erro ao apagar mensagem automaticamente', { erro: e.message, grupo: group.title || group.chat_id })
      }
    }

    // Link direto pra mensagem original no Telegram (igual ao "Copiar link
    // da mensagem" nativo) — calculado aqui porque é o único momento em que
    // temos msg.chat.username de verdade (grupo público); depois disso só
    // temos o chat_id salvo no cadastro do grupo. Sem sentido incluir o link
    // se a mensagem já foi apagada (o link não abre mais nada).
    const messageLink = deleted ? null : buildMessageLink({ chatId: msg.chat.id, username: msg.chat.username, messageId: msg.message_id })

    const flag = await db.createModFlag({
      groupId:        group.id,
      senderUserId:   msg.from?.id,
      senderUsername: msg.from?.username || msg.from?.first_name || null,
      messageText,
      matchedWord:    displayWord,
      messageId:      msg.message_id,
      messageLink,
      autoDeleted:    deleted,
    })
    log.warn('API', 'Palavra proibida detectada', { grupo: group.title || group.chat_id, palavra: displayWord, origem: isPhoto ? 'imagem' : 'texto', apagada: deleted, editada: isEditedMessage })

    // Um mesmo bot de moderação pode cuidar de vários grupos, e um mesmo
    // destinatário pode receber aviso de mais de um grupo — por isso o
    // grupo e o motivo (palavra) vêm sempre explícitos na mensagem, nunca
    // "adivinháveis" pelo contexto de quem está lendo (ver
    // buildAggregatedAlertText em shared/moderation.js).
    const notifyIds = db.resolveNotifyChatIds(group)
    // Se a palavra que bateu É de exclusão automática nesse grupo mas essa
    // detecção específica não atende os dois critérios de segurança (exata,
    // não aproximada; e palavra inteira, não embutida), avisa por que a
    // mensagem NÃO foi apagada — sem isso o operador podia esperar que
    // sumiu sozinho só porque essa palavra está na lista.
    const skippedAutoDeleteNote = isAutoDeleteWord && !wholeWordMatch
      ? (exactMatch
        ? `\nℹ️ Não apagada automaticamente — a palavra aparece embutida dentro de outra palavra (não é uma correspondência de palavra inteira). Revise antes de agir.`
        : `\nℹ️ Não apagada automaticamente — correspondência por aproximação (erro de digitação), não exata. Revise antes de agir.`)
      : ''
    const extraNote = `${deleteError ? `\n⚠️ Tentei apagar automaticamente e falhei — confira se o bot é admin com permissão de apagar mensagens nesse grupo.` : ''}${skippedAutoDeleteNote}`
    await sendOrEditFloodAlert({ tgBot, group, flag, notifyIds, isPhoto, photoFileId, extraNote })
  } catch (e) {
    log.error('API', 'POST /webhook/moderation/:modBotId', { erro: e.message })
  }
})

// ── Health ──────────────────────────────────────────────────────────────────────────────
app.get('/health', async (req, res) => {
  try {
    await redis.ping()
    return res.json({ ok: true, service: 'dispops-api', redis: 'up' })
  } catch (e) {
    log.error('API', '/health Redis indisponível', { erro: e.message })
    return res.status(503).json({ ok: false, service: 'dispops-api', redis: 'down', error: e.message })
  }
})

// ── Static ─────────────────────────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, '../frontend/dist')))
app.get('*', (req, res) => res.sendFile(path.join(__dirname, '../frontend/dist/index.html')))

// Handler de erro de JSON malformado — evita crash e loga workspace_id para diagnóstico
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    const raw = req.rawBody || ''
    const wsMatch  = raw.match(/"workspace_id"\s*:\s*(\d+)/)
    const workspace = wsMatch ? wsMatch[1] : 'desconhecido'
    log.warn('API', 'JSON inválido na requisição', {
      path:         req.path,
      workspace_id: workspace,
      posição:      err.message,
      preview:      raw.slice(0, 80).replace(/\n/g, ' '),
    })
    return res.status(400).json({ ok: false, error: 'JSON inválido no corpo da requisição' })
  }
  next(err)
})

// Só sobe o servidor de verdade quando o arquivo é executado diretamente (node api/server.js).
// Quando é importado (ex: pelos testes automatizados), apenas exporta `app` sem abrir porta
// nem conectar em serviços externos de verdade.
if (require.main === module) {
  app.listen(PORT, () => {
    log.boot('API', `dispops-api rodando`, { porta: PORT, env: process.env.NODE_ENV || 'development' })
  })

  // ── Rede de segurança contra crash ─────────────────────────────────────────────────────
  // Evita que um erro assíncrono não tratado derrube o processo inteiro sem deixar rastro.
  process.on('unhandledRejection', (reason) => {
    log.error('API', 'unhandledRejection', { erro: reason instanceof Error ? reason.stack : String(reason) })
  })
  process.on('uncaughtException', (err) => {
    log.error('API', 'uncaughtException', { erro: err.stack || String(err) })
  })
}

module.exports = app
