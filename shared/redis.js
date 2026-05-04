// shared/redis.js — conexão Redis para dispops
const { Redis } = require("ioredis");

const REDIS_URL  = process.env.REDIS_URL  || "redis://:12345678@redis-dispops:6379";
const REDIS_HOST = process.env.REDIS_HOST || "redis-dispops";
const REDIS_PORT = parseInt(process.env.REDIS_PORT || "6379");
const REDIS_PASS = process.env.REDIS_PASSWORD || "12345678";

// TTL de segurança: se o worker morrer sem liberar o lock, ele expira em 24h
const BOT_LOCK_TTL_SEC = parseInt(process.env.BOT_LOCK_TTL_SEC || String(24 * 60 * 60));

function makeRedis(opts = {}) {
  return new Redis({
    host:           REDIS_HOST,
    port:           REDIS_PORT,
    password:       REDIS_PASS,
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    lazyConnect:    false,
    ...opts,
  });
}

const redis = makeRedis();

redis.on("error",   (e) => console.error("Redis error:", e.message));
redis.on("connect", ()  => console.log("✅ Redis conectado"));

/**
 * Tenta adquirir o lock exclusivo de um bot para uma campanha.
 * Usa SET NX (somente se não existir) para garantir atomicidade.
 *
 * @param {string} botToken  — token do bot
 * @param {string} campaignId — id da campanha que quer o lock
 * @returns {Promise<boolean>} true se adquiriu, false se já estava em uso
 */
async function acquireBotLock(botToken, campaignId) {
  const key    = `dispops:bot-lock:${botToken}`;
  // SET key value NX EX ttl  →  retorna "OK" se adquiriu, null se já existe
  const result = await redis.set(key, campaignId, "NX", "EX", BOT_LOCK_TTL_SEC);
  return result === "OK";
}

/**
 * Retorna o campaignId que possui o lock do bot, ou null se livre.
 * @param {string} botToken
 * @returns {Promise<string|null>}
 */
async function getBotLockOwner(botToken) {
  return redis.get(`dispops:bot-lock:${botToken}`);
}

/**
 * Libera o lock do bot.  Só remove se o campaignId bater (evita liberar
 * o lock de outra campanha em caso de race condition extremo).
 * @param {string} botToken
 * @param {string} campaignId
 */
async function releaseBotLock(botToken, campaignId) {
  const key    = `dispops:bot-lock:${botToken}`;
  const owner  = await redis.get(key);
  if (owner === campaignId) await redis.del(key);
}

module.exports = { redis, makeRedis, acquireBotLock, getBotLockOwner, releaseBotLock };
