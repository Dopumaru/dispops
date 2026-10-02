// shared/moderation.js — detecção de palavras proibidas e ações de banir/
// silenciar em grupos do Telegram. Módulo isolado: não depende de nada de
// worker.js, campanhas, agendamentos ou do disparo pra grupos (groupSend.js)
// além da biblioteca genérica do Telegram.
'use strict'

const TelegramBot = require('node-telegram-bot-api')
const crypto = require('crypto')
const { spawn } = require('child_process')

function normalizeText(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

// Escapa texto pra entrar com seguran\u00e7a num parse_mode: 'HTML' do Telegram
// (ver formatUserLink abaixo, que exige HTML) \u2014 sem isso, uma mensagem ou
// legenda com "<", ">" ou "&" (comum em spam/golpe, ex: link ou texto tipo
// "<clique aqui>") quebraria a formata\u00e7\u00e3o ou faria o Telegram recusar a
// mensagem inteira com erro 400, derrubando a notifica\u00e7\u00e3o por completo.
function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

// Link clic\u00e1vel pra abrir a conversa com a pessoa certa \u2014 sempre por ID
// num\u00e9rico do Telegram (tg://user?id=...), NUNCA escrevendo "@username" como
// texto solto. Motivo: "@algumacoisa" escrito como texto vira uma MEN\u00c7\u00c3O de
// verdade no Telegram, que resolve pra QUALQUER conta que tenha esse
// username exato \u2014 e como nem todo mundo tem @username configurado, o
// sistema cai pro primeiro nome como r\u00f3tulo (ver uso em api/server.js). Se
// escrito com "@" na frente, "@Fernando" pode virar uma men\u00e7\u00e3o real que
// aponta pra um estranho qualquer que por coincid\u00eancia se chame assim, n\u00e3o
// pra quem foi banido/silenciado de verdade \u2014 um operador podia acabar
// mandando mensagem pra pessoa errada achando que \u00e9 o alvo da modera\u00e7\u00e3o.
// Link por ID sempre aponta pra conta certa, n\u00e3o importa o r\u00f3tulo mostrado
// nem se a pessoa tem username ou n\u00e3o.
function formatUserLink(userId, username, firstName) {
  const label = escapeHtml(username ? `@${username}` : (firstName || (userId != null ? String(userId) : 'algu\u00e9m')))
  if (userId == null) return label
  return `<a href="tg://user?id=${userId}">${label}</a>`
}

// Texto de UM bloco de alerta agregado por pessoa \u2014 em vez de uma mensagem
// nova a cada ocorr\u00eancia (confuso numa enxurrada de mensagens da mesma
// pessoa flodando golpe), resume TODAS as ocorr\u00eancias pendentes dela nesse
// grupo num s\u00f3 lugar, sempre recalculado a partir do estado atual. Ver
// sendOrEditFloodAlert em api/server.js, que decide se edita a mensagem j\u00e1
// mandada ou manda uma nova.
//
// `extraNote` \u00e9 opcional \u2014 motivo espec\u00edfico da ocorr\u00eancia mais recente que
// n\u00e3o d\u00e1 pra derivar s\u00f3 da flag (ex: "n\u00e3o apagada automaticamente porque a
// palavra est\u00e1 embutida dentro de outra"), pra n\u00e3o perder esse contexto que
// j\u00e1 existia antes da agrega\u00e7\u00e3o.
function buildAggregatedAlertText(pendingFlags, group, extraNote) {
  const sorted = [...(pendingFlags || [])].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
  const latest = sorted[0]
  if (!latest) return ''
  const words = [...new Set(sorted.map(f => f.matched_word).filter(Boolean))]
  const who = formatUserLink(latest.sender_user_id, latest.sender_username, null)
  const count = sorted.length
  const enviadaEm = latest.created_at ? new Date(latest.created_at).toLocaleString('pt-BR') : null
  const titulo = count > 1 ? `\u26a0\ufe0f ${count} mensagens proibidas detectadas` : '\u26a0\ufe0f Palavra proibida detectada'
  const motivo = words.map(w => `"${escapeHtml(w)}"`).join(', ')
  const statusNote = latest.auto_deleted ? '\n\ud83d\uddd1\ufe0f \u00daltima mensagem apagada automaticamente' : ''
  const linkNote = (!latest.auto_deleted && latest.message_link) ? `\nVer mensagem: ${latest.message_link}` : ''
  const preview = latest.message_text ? `\n\u00daltima mensagem: "${escapeHtml(String(latest.message_text).slice(0, 300))}"` : ''
  return `${titulo}\nGrupo: ${escapeHtml(group?.title || group?.chat_id)}\nUsu\u00e1rio: ${who}\nPalavra(s): ${motivo}${enviadaEm ? `\n\u00daltima em: ${enviadaEm}` : ''}${statusNote}${linkNote}${preview}${extraNote || ''}`
}

// Distância de edição (Levenshtein) — quantas inserções/remoções/trocas de
// caractere separam duas strings. Usada só pra tolerar erro de digitação
// (ex: "prvado" pra "privado"), não pra achar sinônimos nem nada semântico.
function levenshtein(a, b) {
  const m = a.length, n = b.length
  if (m === 0) return n
  if (n === 0) return m
  let prev = new Array(n + 1)
  let curr = new Array(n + 1)
  for (let j = 0; j <= n; j++) prev[j] = j
  for (let i = 1; i <= m; i++) {
    curr[0] = i
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost)
    }
    ;[prev, curr] = [curr, prev]
  }
  return prev[n]
}

// Quanto maior a palavra, mais folga pra erro de digitação — numa palavra de
// 3 letras, 1 erro já pode virar outra palavra completamente diferente
// (ex: "sim"→"fim"), então ali exige igualdade exata.
function maxEditDistance(len) {
  if (len <= 3) return 0
  if (len <= 6) return 1
  return 2
}

// Retorna a primeira palavra da lista encontrada no texto — tolerante a
// caixa/acento sempre, e a erro de digitação (distância de edição) pra
// palavras proibidas de um termo só (frases com espaço continuam exigindo
// substring exato, comparar frase inteira por edição não faz sentido).
// Ou null se nada bater.
function matchBannedWord(text, bannedWords) {
  const normalized = normalizeText(text)
  if (!normalized) return null

  // Passo 1: substring exato (mesmo comportamento de sempre) — cobre frases
  // e o caso comum de a palavra aparecer certinha ou embutida em outra.
  for (const word of bannedWords || []) {
    const w = normalizeText(word)
    if (w && normalized.includes(w)) return word
  }

  // Passo 2: tolerância a erro de digitação, palavra por palavra da
  // mensagem contra cada termo proibido de uma palavra só.
  const tokens = normalized.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  for (const word of bannedWords || []) {
    const w = normalizeText(word)
    if (!w || w.includes(' ')) continue
    const maxDist = maxEditDistance(w.length)
    if (maxDist === 0) continue
    for (const token of tokens) {
      if (Math.abs(token.length - w.length) > maxDist) continue // corte rápido
      if (levenshtein(token, w) <= maxDist) return word
    }
  }

  return null
}

// Diz se `word` (o retorno de matchBannedWord) apareceu na mensagem por
// substring EXATO, sem depender de tolerância a erro de digitação — usado
// só pra decidir exclusão automática (ver api/server.js): alerta manual
// pode confiar no fuzzy (é só um card pra revisar), mas apagar a mensagem
// sozinho não pode arriscar num falso positivo por coincidência de poucos
// caracteres de diferença.
function isExactBannedWordMatch(text, word) {
  const normalized = normalizeText(text)
  const w = normalizeText(word)
  return !!w && normalized.includes(w)
}

// Igual a isExactBannedWordMatch, mas exige fronteira de PALAVRA INTEIRA —
// substring exato não basta. Sem isso, uma palavra curta cadastrada pra
// exclusão automática (ex: "cao") apagaria mensagens totalmente inocentes
// só por aparecer embutida em outra palavra maior (ex: "aplicação", que
// normalizada vira "aplicacao" e CONTÉM a sequência "cao"). Fronteira aqui
// é "não é letra nem número" — cobre acento, pontuação, espaço, início/fim
// de string, sem depender de \b do regex (que erra fronteira Unicode com
// acento já removido por normalizeText).
function isWholeWordMatch(text, word) {
  const normalized = normalizeText(text)
  const w = normalizeText(word)
  if (!w) return false
  const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u')
  return re.test(normalized)
}

// Cada leitura de imagem sobe um processo `tesseract` de verdade (custa CPU
// e memória de verdade, ~50-100MB enquanto roda). Em uso normal isso nunca
// chega a importar, mas em eventos onde muita gente manda print ao mesmo
// tempo (centenas de imagens em poucos segundos num grupo grande), deixar
// todas rodarem em paralelo sem limite podia esgotar os recursos do
// servidor.
//
// MAX_CONCURRENT é 1 por padrão — não é conservadorismo, é o que testei e
// funcionou melhor de verdade: reconhecimento de imagem é pesado de CPU, e
// rodar vários `tesseract` ao mesmo tempo faz eles brigarem pelo
// processador em vez de somar velocidade. Em teste real (rajada de 100
// imagens simultâneas), com 1 por vez cada leitura levou uns 110ms (fila
// inteira drenada em ~11s); com 4 ao mesmo tempo, cada leitura individual
// passou a levar VÁRIOS SEGUNDOS (uma chegou a 66s) só de disputa de CPU —
// mais paralelismo deixou tudo mais lento, não mais rápido. Se o servidor
// de produção tiver CPU de sobra, dá pra subir esse número via env var e
// testar; o padrão é o que provou ser mais rápido e mais previsível.
//
// MAX_QUEUE é uma proteção extra: se a fila passar disso, as imagens mais
// novas nem entram na fila — a mensagem só deixa de ser analisada por
// imagem (igual uma falha normal de OCR), em vez de deixar a fila crescer
// sem limite e consumir memória com imagens acumuladas. 200 imagens na fila,
// processadas uma por vez a ~150ms cada, drenam em ~30s — folga suficiente
// pra uma rajada de evento sem deixar a fila crescer pra sempre.
//
// TIMEOUT_MS individual é folgado (bem mais que os ~150ms do caso normal)
// só como rede de segurança pra imagem grande/complexa incomum — não pra
// compensar disputa de CPU, que o MAX_CONCURRENT=1 já evita na raiz.
const OCR_MAX_CONCURRENT = parseInt(process.env.MOD_OCR_MAX_CONCURRENT) || 1
const OCR_MAX_QUEUE = parseInt(process.env.MOD_OCR_MAX_QUEUE) || 200
const OCR_TIMEOUT_MS = parseInt(process.env.MOD_OCR_TIMEOUT_MS) || 20000
let ocrActive = 0
const ocrQueue = []

function runOcrProcess(buffer, timeoutMs) {
  return new Promise(resolve => {
    let settled = false
    const finish = (text) => { if (!settled) { settled = true; resolve(text) } }

    let proc
    try {
      proc = spawn('tesseract', ['stdin', 'stdout', '-l', 'por'])
    } catch {
      return finish('')
    }

    const timer = setTimeout(() => { proc.kill('SIGKILL'); finish('') }, timeoutMs)

    let out = ''
    proc.stdout.on('data', d => { out += d })
    proc.stderr.on('data', () => {}) // tesseract loga info/warning em stderr mesmo em sucesso — ignora
    proc.on('error', () => { clearTimeout(timer); finish('') })
    proc.on('close', code => {
      clearTimeout(timer)
      finish(code === 0 ? out : '')
    })

    proc.stdin.on('error', () => {}) // EPIPE se o processo já morreu (timeout) — ignora
    proc.stdin.write(buffer)
    proc.stdin.end()
  })
}

function drainOcrQueue() {
  if (ocrActive >= OCR_MAX_CONCURRENT) return
  const job = ocrQueue.shift()
  if (!job) return
  ocrActive++
  runOcrProcess(job.buffer, job.timeoutMs)
    .then(job.resolve)
    .finally(() => { ocrActive--; drainOcrQueue() })
}

// Lê texto de uma imagem via OCR (binário `tesseract` do sistema, instalado
// pelo Dockerfile — ver Dockerfile na raiz). Usa o binário nativo em vez da
// biblioteca tesseract.js (WASM) porque em teste real a versão WASM abortou
// com erro de instrução SIMD num ambiente de container; o binário nativo,
// chamado por stdin/stdout, foi rápido (~100-150ms/imagem) e não tem esse
// problema. Nunca lança erro — se o OCR falhar (binário ausente, timeout,
// imagem corrompida, fila cheia), retorna string vazia e a mensagem só não
// é analisada por imagem, sem derrubar o resto do processamento do webhook.
function extractTextFromImage(buffer, { timeoutMs = OCR_TIMEOUT_MS } = {}) {
  return new Promise(resolve => {
    if (ocrQueue.length >= OCR_MAX_QUEUE) return resolve('')
    ocrQueue.push({ buffer, timeoutMs, resolve })
    drainOcrQueue()
  })
}

function generateWebhookSecret() {
  return crypto.randomBytes(24).toString('hex')
}

// Diz se a mensagem tem algum link — usa a lista de "entities" que o
// próprio Telegram já manda junto com toda mensagem de texto/legenda,
// apontando exatamente onde tem URL ('url', link "cru" detectado no texto,
// ex: alguém digitou ou colou um endereço) ou link com texto customizado
// ('text_link', ex: um botão de texto clicável que aponta pra uma URL
// diferente do que está escrito). Não precisa de regex própria pra achar
// link — o Telegram já faz esse parsing com muito mais precisão do que
// qualquer regex caseira conseguiria (não confundir @menção com link, por
// exemplo). Mensagem sem link nenhum não tem esses tipos de entity — array
// vazio ou ausente já cobre esse caso.
function messageHasLink(entities) {
  return Array.isArray(entities) && entities.some(e => e.type === 'url' || e.type === 'text_link')
}

// Monta o link de uma mensagem específica (o mesmo que o "Copiar link da
// mensagem" nativo do Telegram gera) — pra grupo/canal público com
// username, usa o formato t.me/<username>/<id>; pra grupo privado
// (supergrupo, chat_id no formato -100...), usa t.me/c/<id interno>/<id>,
// que só funciona pra quem já é membro. Grupo "básico" (não convertido pra
// supergrupo, chat_id sem o prefixo -100) não tem endereçamento por
// mensagem no Telegram — retorna null nesse caso, e quem exibir o link
// simplesmente não mostra nada.
function buildMessageLink({ chatId, username, messageId }) {
  if (!chatId || !messageId) return null
  if (username) return `https://t.me/${username}/${messageId}`
  const m = String(chatId).match(/^-100(\d+)$/)
  if (!m) return null
  return `https://t.me/c/${m[1]}/${messageId}`
}

async function banUser(botToken, chatId, userId) {
  const bot = new TelegramBot(botToken, { polling: false })
  // revoke_messages: true faz o Telegram apagar TODAS as mensagens desse usuário
  // no grupo — o histórico inteiro, do lado do servidor, inclusive mensagens que
  // o bot nunca viu passar. É o "banir e limpar tudo" nativo do Telegram; não
  // depende de a gente rastrear message_id por message_id. Vale pra supergrupo
  // (os grupos de moderação são -100…); em grupo básico o Telegram pode limitar.
  await bot.banChatMember(chatId, userId, { revoke_messages: true })
}

// Compara o status ANTES/DEPOIS de um update `chat_member` do Telegram pra
// dizer se um banimento ou timeout acabou de acontecer — feito direto no
// Telegram (por um admin humano) ou por qualquer outro meio fora do painel,
// já que o Bot API manda esse evento pra QUALQUER mudança de status de
// membro, não só as feitas pelo próprio bot (ver api/server.js, que filtra
// as que o próprio bot causou, pra não duplicar notificação). Compara com o
// estado anterior de propósito — sem isso, qualquer outra atualização de
// permissão (ex: mudar can_pin_messages de alguém já restrito) dispararia
// de novo à toa.
function detectChatMemberAction(oldMember, newMember) {
  const wasKicked = oldMember?.status === 'kicked'
  const wasMuted = oldMember?.status === 'restricted' && oldMember?.can_send_messages === false
  if (!wasKicked && newMember?.status === 'kicked') return 'ban'
  if (!wasMuted && newMember?.status === 'restricted' && newMember?.can_send_messages === false) return 'timeout'
  return null
}

// Apaga a mensagem do grupo (usado pelo auto-delete de moderação — ver
// api/server.js). Exige que o bot seja admin do grupo com permissão de
// apagar mensagens; sem isso o Telegram recusa e quem chamar precisa tratar
// o erro (aqui não é engolido, porque quem chama decide o que fazer —
// avisar que a exclusão falhou, por exemplo).
async function deleteMessage(botToken, chatId, messageId) {
  const bot = new TelegramBot(botToken, { polling: false })
  await bot.deleteMessage(chatId, messageId)
}

// Admin e dono do grupo nunca podem ser alvo de moderação — nem alerta, nem
// exclusão automática, nem (é claro) ban/timeout. Cache curto porque isso
// significaria 1 chamada à API do Telegram por MENSAGEM sem ele (em grupo
// movimentado, é gasto à toa — admin não muda de status a cada minuto).
const ADMIN_CACHE_TTL_MS = 5 * 60 * 1000
const adminStatusCache = new Map() // `${chatId}:${userId}` -> { isAdmin, expiresAt }

async function isGroupAdminOrOwner(botToken, chatId, userId) {
  const cacheKey = `${chatId}:${userId}`
  const cached = adminStatusCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached.isAdmin
  const bot = new TelegramBot(botToken, { polling: false })
  const member = await bot.getChatMember(chatId, userId)
  const isAdmin = member.status === 'creator' || member.status === 'administrator'
  adminStatusCache.set(cacheKey, { isAdmin, expiresAt: Date.now() + ADMIN_CACHE_TTL_MS })
  return isAdmin
}

async function timeoutUser(botToken, chatId, userId, minutes = 60) {
  const bot = new TelegramBot(botToken, { polling: false })
  const untilDate = Math.floor(Date.now() / 1000) + minutes * 60
  await bot.restrictChatMember(chatId, userId, {
    until_date: untilDate,
    permissions: {
      can_send_messages: false,
      can_send_media_messages: false,
      can_send_other_messages: false,
      can_add_web_page_previews: false,
    },
  })
}

// ── Botões inline no aviso privado de moderação ────────────────────────────────────────
// Deixa banir/silenciar/dispensar direto pelo Telegram, sem abrir o painel.
// Cada botão carrega tudo que precisa no próprio callback_data (Telegram
// permite até 64 bytes) — sem estado guardado em memória nem no banco além
// da flag em si, então sobrevive a restart do servidor sem perder o
// contexto de qual botão é qual.
//
// Formatos de callback_data:
//   ban:<flagId> | timeout:<flagId> | dismiss:<flagId>        — 1º clique, abre confirmação
//   confirm:ban:<flagId> | confirm:dismiss:<flagId>           — confirma a ação
//   confirm:timeout:<minutos>:<flagId>                        — confirma timeout com duração escolhida
//   cancel:<flagId>                                           — volta pro estado inicial (3 botões)

// Estado inicial do aviso — as 3 ações possíveis. Nenhuma delas executa
// nada sozinha: cada uma só abre a confirmação (ver buildConfirmKeyboard/
// buildTimeoutDurationKeyboard), de propósito, pra evitar clique acidental
// banindo/silenciando alguém sem querer.
function buildFlagKeyboard(flagId) {
  return {
    inline_keyboard: [
      [{ text: '🚫 Banir', callback_data: `ban:${flagId}` }],
      [{ text: '🔇 Timeout', callback_data: `timeout:${flagId}` }],
      [{ text: '✋ Dispensar', callback_data: `dismiss:${flagId}` }],
    ],
  }
}

// Confirmação de ban/dispensa — timeout usa buildTimeoutDurationKeyboard em
// vez desse (a escolha da duração já funciona como a confirmação, um clique
// só em vez de dois).
function buildConfirmKeyboard(action, flagId) {
  const label = action === 'ban' ? '✅ Confirmar banimento' : '✅ Confirmar dispensa'
  return {
    inline_keyboard: [
      [{ text: label, callback_data: `confirm:${action}:${flagId}` }],
      [{ text: '↩️ Cancelar', callback_data: `cancel:${flagId}` }],
    ],
  }
}

function buildTimeoutDurationKeyboard(flagId) {
  return {
    inline_keyboard: [
      [{ text: '30 min', callback_data: `confirm:timeout:30:${flagId}` }],
      [{ text: '1 hora', callback_data: `confirm:timeout:60:${flagId}` }],
      [{ text: '6 horas', callback_data: `confirm:timeout:360:${flagId}` }],
      [{ text: '↩️ Cancelar', callback_data: `cancel:${flagId}` }],
    ],
  }
}

// Desmonta o callback_data de volta pra um objeto estruturado. Retorna null
// pra qualquer formato que não reconhece (callback_data de outro bot/versão
// antiga, ou lixo) — quem chama trata isso como "botão inválido", nunca
// tenta adivinhar.
function parseCallbackData(data) {
  const parts = String(data || '').split(':')
  if (parts[0] === 'cancel' && parts[1]) return { stage: 'cancel', flagId: parts[1] }
  if (parts[0] === 'confirm' && parts[1]) {
    if (parts[1] === 'timeout' && parts[2] && parts[3]) {
      return { stage: 'confirm', action: 'timeout', minutes: parseInt(parts[2]), flagId: parts[3] }
    }
    if ((parts[1] === 'ban' || parts[1] === 'dismiss') && parts[2]) {
      return { stage: 'confirm', action: parts[1], flagId: parts[2] }
    }
    return null
  }
  if (['ban', 'timeout', 'dismiss'].includes(parts[0]) && parts[1]) {
    return { stage: 'select', action: parts[0], flagId: parts[1] }
  }
  return null
}

module.exports = { normalizeText, escapeHtml, formatUserLink, buildAggregatedAlertText, matchBannedWord, isExactBannedWordMatch, isWholeWordMatch, generateWebhookSecret, banUser, timeoutUser, extractTextFromImage, buildMessageLink, deleteMessage, isGroupAdminOrOwner, detectChatMemberAction, messageHasLink, buildFlagKeyboard, buildConfirmKeyboard, buildTimeoutDurationKeyboard, parseCallbackData }
