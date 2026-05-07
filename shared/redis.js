// shared/redis.js — conexão Redis para dispops
'use strict'

const { Redis } = require('ioredis')

// ── Validação de variáveis obrigatórias ───────────────────────────────────────
// Credenciais Redis não podem ter fallback hardcoded — falhar no boot é intencional.
const REQUIRED_REDIS = ['REDIS_PASSWORD']
for (const key of REQUIRED_REDIS) {
  if (!process.env[key]) {
    console.error(`❌ Variável de ambiente obrigatória não definida: ${key}`)
    process.exit(1)
  }
}

const REDIS_HOST = process.env.REDIS_HOST || 'redis-dispops'
const REDIS_PORT = parseInt(process.env.REDIS_PORT || '6379')
const REDIS_PASS = process.env.REDIS_PASSWORD

function makeRedis(opts = {}) {
  return new Redis({
    host:                 REDIS_HOST,
    port:                 REDIS_PORT,
    password:             REDIS_PASS,
    maxRetriesPerRequest: null,
    enableReadyCheck:     false,
    lazyConnect:          false,
    ...opts,
  })
}

const redis = makeRedis()

redis.on('error',   (e) => console.error('Redis error:', e.message))
redis.on('connect', ()  => console.log('✅ Redis conectado'))

// ── Bot Lock ──────────────────────────────────────────────────────────────────
// Garante que apenas uma campanha por bot rode simultaneamente.
// A chave é: dispops:bot-lock:<botToken>
// O valor é o campaignId dono do lock.
// TTL de 12h como segurança contra locks órfãos (worker crash, etc).

const BOT_LOCK_TTL = 12 * 60 * 60 // 12 horas em segundos

/**
 * Tenta adquirir o lock de um bot para uma campanha.
 * Usa SET NX (only if not exists) para garantir atomicidade.
 * Retorna true se o lock foi adquirido, false se já estava bloqueado.
 */
async function acquireBotLock(botToken, campaignId) {
  const key    = `dispops:bot-lock:${botToken}`
  const result = await redis.set(key, campaignId, 'EX', BOT_LOCK_TTL, 'NX')
  return result === 'OK'
}

/**
 * Retorna o campaignId que detém o lock do bot, ou null se livre.
 */
async function getBotLockOwner(botToken) {
  const key = `dispops:bot-lock:${botToken}`
  return await redis.get(key)
}

/**
 * Libera o lock do bot somente se o campaignId fornecido for o dono atual.
 * Usa um script Lua para garantir atomicidade (check-and-delete).
 */
async function releaseBotLock(botToken, campaignId) {
  const key = `dispops:bot-lock:${botToken}`
  const script = `
    if redis.call("GET", KEYS[1]) == ARGV[1] then
      return redis.call("DEL", KEYS[1])
    else
      return 0
    end
  `
  await redis.eval(script, 1, key, campaignId)
}

module.exports = { redis, makeRedis, acquireBotLock, getBotLockOwner, releaseBotLock }
