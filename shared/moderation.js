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

// Lê texto de uma imagem via OCR (binário `tesseract` do sistema, instalado
// pelo nixpacks.toml — ver comentário lá). Usa o binário nativo em vez da
// biblioteca tesseract.js (WASM) porque em teste real a versão WASM abortou
// com erro de instrução SIMD num ambiente de container; o binário nativo,
// chamado por stdin/stdout, foi rápido (~100-150ms/imagem) e não tem esse
// problema. Nunca lança erro — se o OCR falhar (binário ausente, timeout,
// imagem corrompida), retorna string vazia e a mensagem só não é analisada
// por imagem, sem derrubar o resto do processamento do webhook.
function extractTextFromImage(buffer, { timeoutMs = 8000 } = {}) {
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

function generateWebhookSecret() {
  return crypto.randomBytes(24).toString('hex')
}

async function banUser(botToken, chatId, userId) {
  const bot = new TelegramBot(botToken, { polling: false })
  await bot.banChatMember(chatId, userId)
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

module.exports = { normalizeText, matchBannedWord, generateWebhookSecret, banUser, timeoutUser, extractTextFromImage }
