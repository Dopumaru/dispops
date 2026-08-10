// shared/groupSend.js — envio de mensagens pra grupos do Telegram.
//
// Módulo TOTALMENTE isolado do pipeline de disparo individual: não importa
// nada de worker.js, não usa BullMQ, não toca no bot-lock nem no limitador
// de taxa por token compartilhado com campanhas, não grava contadores no
// Redis. É um laço sequencial simples com uma pausa fixa entre mensagens —
// adequado porque o volume aqui é o número de grupos cadastrados (dezenas,
// não milhares), não uma base de leads.
//
// Usado tanto por api/server.js (envio imediato, dentro da própria
// requisição) quanto por worker/worker.js (runGroupSends, pro CRON de
// agendados) — a MESMA função, pra não duplicar a lógica de envio em dois
// lugares.
const TelegramBot = require('node-telegram-bot-api')
const { withDisclaimer } = require('./betCompliance')

const SEND_DELAY_MS = 400 // ~2,5 msg/s — folgado o bastante pra nunca preocupar com flood control

function escapeHtmlEntities(s) {
  return (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function buildReplyMarkup(buttons) {
  const valid = (buttons || []).filter(b => b && b.type === 'url' && b.text && b.value)
  if (!valid.length) return null
  return { inline_keyboard: valid.map(b => [{ text: b.text, url: b.value }]) }
}

async function sendOneGroup(bot, chatId, { message, fileUrl, fileType, caption, buttons }) {
  const type = String(fileType || 'text').toLowerCase()
  const reply_markup = buildReplyMarkup(buttons)
  const textToSend    = withDisclaimer(escapeHtmlEntities(message))
  const captionToSend = withDisclaimer(escapeHtmlEntities(caption || message || ''))
  const opts = { parse_mode: 'HTML' }
  if (reply_markup) opts.reply_markup = reply_markup

  switch (type) {
    case 'photo':
      return bot.sendPhoto(chatId, fileUrl, { caption: captionToSend, ...opts })
    case 'video':
      return bot.sendVideo(chatId, fileUrl, { caption: captionToSend, ...opts })
    case 'document':
      return bot.sendDocument(chatId, fileUrl, { caption: captionToSend, ...opts })
    default:
      return bot.sendMessage(chatId, textToSend, opts)
  }
}

// entries: array de { chat_id }. Retorna { sentCount, failedCount, errors }.
async function sendToGroups(botToken, entries, payload) {
  const bot = new TelegramBot(botToken, { polling: false })
  let sentCount = 0
  let failedCount = 0
  const errors = []

  for (let i = 0; i < entries.length; i++) {
    try {
      await sendOneGroup(bot, entries[i].chat_id, payload)
      sentCount++
    } catch (e) {
      failedCount++
      errors.push({ chatId: entries[i].chat_id, error: e?.message || String(e) })
    }
    if (i < entries.length - 1) await new Promise(r => setTimeout(r, SEND_DELAY_MS))
  }

  return { sentCount, failedCount, errors }
}

module.exports = { sendToGroups }
