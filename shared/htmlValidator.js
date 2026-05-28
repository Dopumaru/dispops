// shared/htmlValidator.js — valida HTML antes de disparar para o Telegram
'use strict'

const ALLOWED_TAGS = new Set([
  'b', 'strong', 'i', 'em', 'u', 'ins',
  's', 'strike', 'del', 'code', 'pre',
  'a', 'span', 'tg-spoiler', 'blockquote', 'tg-emoji',
])

const ALIASES = { strong: 'b', em: 'i', ins: 'u', strike: 's', del: 's' }
function normalize(tag) { return ALIASES[tag] || tag }

const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)(\s[^>]*)?\s*\/?>/g

/**
 * Valida se o texto tem HTML bem formado para o Telegram.
 * Retorna { ok: true } ou { ok: false, error: string }.
 * Textos sem '<' são aprovados imediatamente.
 */
function validateTelegramHtml(text) {
  if (!text || typeof text !== 'string') return { ok: true }
  if (!text.includes('<'))               return { ok: true }

  const stack = []
  let match
  TAG_RE.lastIndex = 0

  while ((match = TAG_RE.exec(text)) !== null) {
    const isClose     = match[1] === '/'
    const rawTag      = match[2].toLowerCase()
    const attrs       = (match[3] || '').trim()
    const isSelfClose = match[0].endsWith('/>')

    if (!ALLOWED_TAGS.has(rawTag)) {
      return {
        ok: false,
        error: `Tag <${rawTag}> não é suportada pelo Telegram. Tags aceitas: b, i, u, s, code, pre, a, blockquote, tg-spoiler`,
      }
    }

    if (isClose) {
      if (stack.length === 0)
        return { ok: false, error: `Tag </${rawTag}> encontrada sem abertura correspondente` }

      const topNorm = normalize(stack[stack.length - 1])
      const curNorm = normalize(rawTag)
      if (topNorm !== curNorm)
        return { ok: false, error: `Tag </${rawTag}> fora de ordem — esperava fechar <${stack[stack.length - 1]}> antes` }

      stack.pop()
      continue
    }

    if (isSelfClose) continue

    if (rawTag === 'a' && !/href\s*=/i.test(attrs))
      return { ok: false, error: `Tag <a> precisa ter atributo href. Ex: <a href="https://site.com">texto</a>` }

    if (rawTag === 'span' && !/class\s*=\s*["']tg-spoiler["']/i.test(attrs))
      return { ok: false, error: `<span> só é aceito com class="tg-spoiler". Use <tg-spoiler>texto</tg-spoiler> no lugar.` }

    if (rawTag === 'tg-emoji' && !/emoji-id\s*=/i.test(attrs))
      return { ok: false, error: `Tag <tg-emoji> precisa ter atributo emoji-id` }

    stack.push(rawTag)
  }

  if (stack.length > 0)
    return { ok: false, error: `Tag <${stack[stack.length - 1]}> foi aberta mas nunca fechada` }

  return { ok: true }
}

module.exports = { validateTelegramHtml }
