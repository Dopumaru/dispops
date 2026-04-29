// shared/redis.js — conexão Redis para dispops
const { Redis } = require("ioredis");

const REDIS_URL  = process.env.REDIS_URL  || "redis://:12345678@redis-dispops:6379";
const REDIS_HOST = process.env.REDIS_HOST || "redis-dispops";
const REDIS_PORT = parseInt(process.env.REDIS_PORT || "6379");
const REDIS_PASS = process.env.REDIS_PASSWORD || "12345678";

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

module.exports = { redis, makeRedis };
