// shared/moderation.js — detecção de palavras proibidas e ações de banir/
// silenciar em grupos do Telegram. Módulo isolado: não depende de nada de
// worker.js, campanhas, agendamentos ou do disparo pra grupos (groupSend.js)
// além da biblioteca genérica do Telegram.
'use strict'

const TelegramBot = require('node-telegram-bot-api')
const crypto = require('crypto')

function normalizeText(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

// Retorna a primeira palavra da lista encontrada no texto (comparação
// tolerante a acento/caixa), ou null se nenhuma bater.
function matchBannedWord(text, bannedWords) {
  const normalized = normalizeText(text)
  if (!normalized) return null
  for (const word of bannedWords || []) {
    const w = normalizeText(word)
    if (w && normalized.includes(w)) return word
  }
  return null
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

module.exports = { normalizeText, matchBannedWord, generateWebhookSecret, banUser, timeoutUser }
