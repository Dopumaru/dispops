// shared/security.js — utilitários de segurança compartilhados entre api e worker
'use strict'

const crypto = require('crypto')

// Compara duas strings em tempo constante, evitando vazar informação por timing.
function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) {
    // Ainda gasta o tempo de uma comparação, para não vazar o tamanho da chave por timing.
    crypto.timingSafeEqual(bufA, bufA)
    return false
  }
  return crypto.timingSafeEqual(bufA, bufB)
}

module.exports = { timingSafeEqualStr }
