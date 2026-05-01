// worker/worker.js — worker de disparos para dispops
"use strict";

const { Worker }   = require("bullmq");
const TelegramBot  = require("node-telegram-bot-api");
const { makeRedis, redis } = require("../shared/redis");
const db           = require("../shared/supabase");

const WORKER_NAME        = process.env.WORKER_NAME        || "dispops-worker";
const WORKER_CONCURRENCY = parseInt(process.env.WORKER_CONCURRENCY || "50");
const DEFAULT_TOKEN      = process.env.TELEGRAM_BOT_TOKEN || "";
const CRON_INTERVAL_MS   = parseInt(process.env.CRON_INTERVAL_MS   || "15000");
const API_INTERNAL_URL   = process.env.API_INTERNAL_URL   || "http://dispops-api:3000";

console.log(`🚀 ${WORKER_NAME} iniciando | concurrency=${WORKER_CONCURRENCY}`);

// ────────────────────────────────────────────────────────────────────────────────
// RATE LIMITER ADAPTATIVO (AIMD — Additive Increase / Multiplicative Decrease)
//
// Mesmo algoritmo do TCP para descobrir o throughput máximo sem congestionamento.
//
// Estado por bot-token (chaves no Redis, compartilhadas entre workers):
//   dispops:rl:{token}:rate      → taxa atual em msgs/s  (float, default=10)
//   dispops:rl:{token}:ok_streak → envios bem-sucedidos consecutivos
//   dispops:rl:{token}:throttle  → existe = token em cooldown (TTL = retry_after)
//   dispops:rl:{token}:delay_ms  → delay mínimo atual entre jobs (ms)
//
// Regras AIMD:
//   Sucesso: a cada AIMD_INCREASE_EVERY sucessos, rate += AIMD_STEP (max AIMD_MAX)
//   429:     rate = max(rate * AIMD_FACTOR, AIMD_MIN)  +  throttle por retry_after
//
// O "delay entre jobs" é calculado como 1000/rate ms e fica em Redis para que
// TODOS os workers do mesmo token respeitem a mesma cadencia via sleepIfNeeded().
// ────────────────────────────────────────────────────────────────────────────────

const AIMD_MIN            = 1;
const AIMD_MAX            = 28;
const AIMD_STEP           = 1;
const AIMD_FACTOR         = 0.5;
const AIMD_INCREASE_EVERY = 20;

function rlKey(tokenKey, field) {
  return `dispops:rl:${tokenKey}:${field}`;
}

async function getRate(tokenKey) {
  const v = await redis.get(rlKey(tokenKey, "rate"));
  return v ? parseFloat(v) : 10;
}

async function setRate(tokenKey, rate) {
  const clamped = Math.max(AIMD_MIN, Math.min(AIMD_MAX, rate));
  const delayMs = Math.ceil(1000 / clamped);
  await redis.set(rlKey(tokenKey, "rate"),     clamped.toFixed(2), "EX", 3600);
  await redis.set(rlKey(tokenKey, "delay_ms"), delayMs,            "EX", 3600);
  return { rate: clamped, delayMs };
}

async function onSuccess(tokenKey) {
  const streak = await redis.incr(rlKey(tokenKey, "ok_streak"));
  await redis.expire(rlKey(tokenKey, "ok_streak"), 3600);
  if (streak % AIMD_INCREASE_EVERY === 0) {
    const cur = await getRate(tokenKey);
    if (cur < AIMD_MAX) {
      const { rate } = await setRate(tokenKey, cur + AIMD_STEP);
      console.info(`📈 AIMD increase | token=…${tokenKey.slice(-6)} | rate=${rate} msg/s`);
    }
  }
}

async function on429(tokenKey, retryAfterSec) {
  const cur = await getRate(tokenKey);
  const { rate } = await setRate(tokenKey, cur * AIMD_FACTOR);
  await redis.set(rlKey(tokenKey, "throttle"), "1", "EX", retryAfterSec + 3);
  await redis.set(rlKey(tokenKey, "ok_streak"), "0", "EX", 3600);
  console.warn(
    `🔴 AIMD decrease | token=…${tokenKey.slice(-6)} | ${cur.toFixed(1)} → ${rate.toFixed(1)} msg/s | pause=${retryAfterSec}s`
  );
}

async function isThrottled(tokenKey) {
  return (await redis.exists(rlKey(tokenKey, "throttle"))) === 1;
}

async function waitForSlot(tokenKey) {
  const raw = await redis.get(rlKey(tokenKey, "delay_ms"));
  const delayMs = raw ? parseInt(raw) : 100;
  if (delayMs <= 0) return;
  await new Promise(r => setTimeout(r, delayMs));
}

// ── Bot cache ─────────────────────────────────────────────────────────────

const botCache         = new Map();
const botUsernameCache = new Map();

function getBot(token) {
  const t = token || DEFAULT_TOKEN;
  if (!t) throw new Error("botToken ausente");
  if (!botCache.has(t)) botCache.set(t, new TelegramBot(t, { polling: false }));
  return botCache.get(t);
}

async function getBotUsername(bot, tokenKey) {
  if (botUsernameCache.has(tokenKey)) return botUsernameCache.get(tokenKey);
  try {
    const me = await bot.getMe();
    const username = me?.username || "";
    botUsernameCache.set(tokenKey, username);
    return username;
  } catch { return ""; }
}

// ── Reply markup ───────────────────────────────────────────────────────────

function normalizeButtons(raw) {
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : (typeof raw === "string" ? JSON.parse(raw) : []);
  return arr
    .filter(b => b && b.text && b.value && (b.type === "url" || b.type === "start"))
    .slice(0, 4);
}

async function buildReplyMarkup(bot, tokenKey, buttons) {
  const btns = normalizeButtons(buttons);
  if (!btns.length) return null;
  const username = await getBotUsername(bot, tokenKey);
  const row = [];
  for (const b of btns) {
    if (b.type === "url") {
      row.push({ text: b.text, url: b.value });
    } else if (b.type === "start") {
      if (!username) continue;
      row.push({ text: b.text, url: `https://t.me/${username}?start=${encodeURIComponent(b.value)}` });
    }
  }
  if (!row.length) return null;
  return { inline_keyboard: row.map(btn => [btn]) };
}

// ── Cancelamento ────────────────────────────────────────────────────────────

async function isCampaignCanceled(campaignId) {
  if (!campaignId) return false;
  return (await redis.exists(`dispops:campaign:${campaignId}:canceled`)) === 1;
}

// ── Contadores ───────────────────────────────────────────────────────────────

async function incCampaign(campaignId, field) {
  if (!campaignId) return;
  await redis.hincrby(`dispops:campaign:${campaignId}:counters`, field, 1);
}

async function getCounters(campaignId) {
  const raw = await redis.hgetall(`dispops:campaign:${campaignId}:counters`);
  return {
    sent:     parseInt(raw?.sent     || 0),
    failed:   parseInt(raw?.failed   || 0),
    canceled: parseInt(raw?.canceled || 0),
  };
}

// ── Parse mode ──────────────────────────────────────────────────────────────

function resolveParseMode(payload, text, caption) {
  if (payload.parseMode) return payload.parseMode;
  const content = text || caption || "";
  if (/<[bius]>|<\/[bius]>|<code>|<a\s/i.test(content)) return "HTML";
  if (/\*\*|__|\[.+\]\(/.test(content)) return "Markdown";
  return undefined;
}

// ── Erros fatais do Telegram ─────────────────────────────────────────────────────

const FATAL_REGEX = /
  blocked\s+by\s+the\s+user          |
  user\s+is\s+deactivated             |
  bot\s+was\s+kicked                  |
  not\s+a\s+member                    |
  can't\s+send\s+messages\s+to\s+bots |
  have\s+no\s+rights                  |
  chat\s+not\s+found                  |
  PEER_ID_INVALID                     |
  kicked\s+from                       |
  group\s+chat\s+was\s+upgraded       |
  wrong\s+file\s+identifier           |
  wrong\s+type\s+of\s+the\s+web\s+page|
  failed\s+to\s+get\s+HTTP\s+URL      |
  URL\s+host\s+is\s+inaccessible
/xi;

function isFatalTelegramError(err) {
  const msg  = err?.message || "";
  const desc = err?.response?.body?.description || err?.response?.description || "";
  return FATAL_REGEX.test(msg) || FATAL_REGEX.test(desc);
}

// ── Tipos de mídia suportados ───────────────────────────────────────────────────────
//
// Matriz de capacidades por tipo:
//   caption  → suporta legenda
//   markup   → suporta inline_keyboard (reply_markup)
//   fileReq  → requer fileUrl não-vazio
//
const MEDIA_CAPS = {
  text:       { caption: false, markup: true,  fileReq: false },
  photo:      { caption: true,  markup: true,  fileReq: true  },
  video:      { caption: true,  markup: true,  fileReq: true  },
  audio:      { caption: true,  markup: true,  fileReq: true  },
  voice:      { caption: true,  markup: true,  fileReq: true  },
  document:   { caption: true,  markup: true,  fileReq: true  },
  animation:  { caption: true,  markup: true,  fileReq: true  }, // GIF
  // video_note (círculo): NÃO aceita caption nem reply_markup — API retorna 400
  video_note: { caption: false, markup: false, fileReq: true  },
};

// ── Envio Telegram ──────────────────────────────────────────────────────────────

async function sendTelegram(bot, tokenKey, payload) {
  if (await isCampaignCanceled(payload.campaignId)) return { ok: true, canceled: true };

  const chatId    = payload.chatId;
  const text      = payload.text;
  const caption   = payload.caption;
  const fileType  = String(payload.fileType || "").toLowerCase();
  const fileUrl   = String(payload.fileUrl  || "").trim();
  const parseMode = resolveParseMode(payload, text, caption);

  if (!chatId) throw new Error("chatId ausente");

  // Capacidades do tipo atual (cai em "text" se desconhecido)
  const caps = MEDIA_CAPS[fileType] || MEDIA_CAPS.text;

  // fileUrl vazio em tipo que exige arquivo → erro fatal imediato (sem retry)
  if (caps.fileReq && !fileUrl) {
    throw Object.assign(
      new Error(`fileUrl ausente para fileType="${fileType}"`),
      { _forceFatal: true }
    );
  }

  // Monta opts respeitando as capacidades do tipo
  const reply_markup = caps.markup
    ? await buildReplyMarkup(bot, tokenKey, payload.buttons)
    : null;

  const baseOpts = {};
  if (parseMode)    baseOpts.parse_mode   = parseMode;
  if (reply_markup) baseOpts.reply_markup = reply_markup;

  // Opts para mídia com caption
  const captionText = caption || text || "";
  const mediaOpts   = caps.caption
    ? { caption: captionText, ...baseOpts }
    : { ...baseOpts };

  switch (fileType) {
    case "text":
      await bot.sendMessage(chatId, text || "", baseOpts);
      break;
    case "photo":
      await bot.sendPhoto(chatId, fileUrl, mediaOpts);
      break;
    case "video":
      await bot.sendVideo(chatId, fileUrl, mediaOpts);
      break;
    case "audio":
      await bot.sendAudio(chatId, fileUrl, mediaOpts);
      break;
    case "voice":
      await bot.sendVoice(chatId, fileUrl, mediaOpts);
      break;
    case "document":
      await bot.sendDocument(chatId, fileUrl, mediaOpts);
      break;
    case "animation":
      // sendAnimation não existe no node-telegram-bot-api — usa sendDocument
      // com force_document=false para que o Telegram renderize como GIF animado
      await bot.sendDocument(chatId, fileUrl, { ...mediaOpts, disable_content_type_detection: false });
      break;
    case "video_note":
      // video_note: sem caption, sem reply_markup (400 se enviado)
      await bot.sendVideoNote(chatId, fileUrl);
      break;
    default:
      // Tipo desconhecido → tenta como mensagem de texto com fallback
      console.warn(`⚠️  Tipo de mídia desconhecido: "${fileType}" — enviando como texto`);
      await bot.sendMessage(chatId, text || "", baseOpts);
  }

  return { ok: true };
}

// ── Log fim de campanha ────────────────────────────────────────────────────────────

async function logCampaignEndIfDone(campaignId, startedAt) {
  if (!campaignId) return;
  const doneKey = `dispops:campaign:${campaignId}:done`;
  const already = await redis.set(doneKey, "1", "NX", "EX", 120);
  if (already !== "OK") return;

  const remaining = await redis.llen(`dispops:campaign:${campaignId}:queue`);
  if (remaining > 0) {
    await redis.del(doneKey);
    return;
  }

  const { sent, failed, canceled } = await getCounters(campaignId);
  const status = canceled > 0 && sent === 0 ? "canceled" : "completed";
  const durationSec = startedAt ? Math.round((Date.now() - startedAt) / 1000) : 0;

  await db.finalizeCampaign(campaignId, { sent, failed, canceled, status, durationSec });
  await db.finalizeScheduled(campaignId, status).catch(e =>
    console.error(`❌ finalizeScheduled ${campaignId.slice(0,8)}…:`, e.message)
  );

  const lockKey = `dispops:reschedule_lock:${campaignId}`;
  const lock = await redis.set(lockKey, WORKER_NAME, "NX", "EX", 60).catch(() => null);
  if (lock === "OK") {
    await db.rescheduleIfRecurring(campaignId).catch(() => {});
  }

  await redis.del(`dispops:campaign:${campaignId}:counters`);
  console.log(`✅ Campanha ${campaignId.slice(0,8)}… finalizada | sent=${sent} failed=${failed} status=${status}`);
}

// ── Worker principal ────────────────────────────────────────────────────────────────

const worker = new Worker(
  "dispops",
  async (job) => {
    const data       = job.data;
    const campaignId = data.campaignId;
    const tokenKey   = data.botToken || DEFAULT_TOKEN || "";

    if (await isCampaignCanceled(campaignId)) {
      await incCampaign(campaignId, "canceled");
      return { ok: true, canceled: true };
    }

    if (await isThrottled(tokenKey)) {
      const ttl = await redis.pttl(rlKey(tokenKey, "throttle"));
      const delayMs = ttl > 0 ? ttl + 500 : 30_000;
      await job.moveToDelayed(Date.now() + delayMs, job.token);
      return { ok: false, throttled: true };
    }

    await waitForSlot(tokenKey);

    const bot = getBot(data.botToken);

    try {
      const r = await sendTelegram(bot, tokenKey, data);

      if (r?.canceled) {
        await incCampaign(campaignId, "canceled");
        return r;
      }

      await incCampaign(campaignId, "sent");
      await onSuccess(tokenKey);
      return r;

    } catch (err) {
      const msg = err?.message || String(err);

      // ── 1) Rate limit 429 ────────────────────────────────────────────
      const is429 =
        err?.response?.statusCode === 429 ||
        /too many requests/i.test(msg);

      if (is429) {
        const retryAfterSec = err?.response?.body?.parameters?.retry_after
          ?? err?.response?.parameters?.retry_after
          ?? 30;
        await on429(tokenKey, retryAfterSec);
        const delayMs = (retryAfterSec + 3) * 1000;
        await job.moveToDelayed(Date.now() + delayMs, job.token);
        return { ok: false, throttled: true };
      }

      // ── 2) Erro fatal: _forceFatal (ex: fileUrl vazio) ou erro do Telegram ──
      if (err._forceFatal || isFatalTelegramError(err)) {
        console.info(`🚫 Fatal | job=${job.id} chatId=${data.chatId} | ${msg.slice(0, 120)}`);
        await redis.rpush(`dispops:campaign:${campaignId}:failures`, String(data.chatId));
        await incCampaign(campaignId, "failed");
        return { ok: false, fatal: true, error: msg };
      }

      // ── 3) Outros erros: backoff exponencial via BullMQ ──────────────────
      throw err;

    } finally {
      await logCampaignEndIfDone(campaignId, data.startedAt);
    }
  },
  {
    connection:  makeRedis(),
    concurrency: WORKER_CONCURRENCY,
    settings: {
      backoffStrategy: (attemptsMade, type, err) => {
        if (err?.retryAfter) return err.retryAfter;
        return Math.min(1000 * Math.pow(2, attemptsMade), 30_000);
      },
    },
  }
);

worker.on("failed", (job, err) => {
  console.error(`❌ Job ${job?.id} falhou definitivamente: ${err?.message}`);
});

// ── CRON: processa agendamentos ─────────────────────────────────────────────────────

async function runScheduledCampaigns() {
  try {
    const pending = await db.getPendingScheduled();
    if (!pending.length) return;
    await Promise.all(pending.map(sc => processSingleScheduled(sc).catch(e => {
      console.error(`❌ Agendamento ${sc.id}: ${e.message}`);
    })));
  } catch (e) {
    console.error("❌ runScheduledCampaigns:", e.message);
  }
}

async function processSingleScheduled(sc) {
  if (sc.delay_minutes > 0) {
    const delayedAt = new Date(sc.scheduled_at).getTime() + sc.delay_minutes * 60000;
    if (Date.now() < delayedAt) return;
  }

  const effectiveMessage = sc.message_override || sc.message || "";
  const campaignId = require("crypto").randomBytes(10).toString("hex");
  await db.updateScheduledStatus(sc.id, "fetching_leads", { campaign_id: campaignId });

  try {
    const jitterMs = Math.floor(Math.random() * 2000);
    const body = JSON.stringify({
      scheduleId:    sc.id,
      campaignId,
      botToken:      sc.bot_token,
      ratePerSecond: sc.rate_per_sec || 10,
      message:       effectiveMessage,
      fileUrl:       sc.file_url,
      fileType:      sc.file_type,
      caption:       sc.caption,
      buttons:       sc.buttons,
      parseMode:     sc.parse_mode,
      jitterMs,
    });

    const res = await fetch(`${API_INTERNAL_URL}/internal/schedule-dispatch`, {
      method:  "POST",
      headers: { "Content-Type": "application/json", "x-internal-key": process.env.INTERNAL_KEY || "dispops-internal" },
      body,
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`dispatch falhou: ${res.status} ${txt}`);
    }
  } catch (e) {
    console.error(`❌ processSingleScheduled ${sc.id}:`, e.message);
    await db.updateScheduledStatus(sc.id, "failed");
  }
}

// ── Inicia CRON ───────────────────────────────────────────────────────────────────

setTimeout(runScheduledCampaigns, 5000);
setInterval(runScheduledCampaigns, CRON_INTERVAL_MS);

console.log(`⏱️  CRON agendamentos: a cada ${CRON_INTERVAL_MS / 1000}s`);
