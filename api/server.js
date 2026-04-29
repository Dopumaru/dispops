// api/server.js — API principal do Disparos Operações
"use strict";

const express      = require("express");
const multer       = require("multer");
const cookieParser = require("cookie-parser");
const crypto       = require("crypto");
const path         = require("path");
const { parse }    = require("csv-parse/sync");
const { Queue }    = require("bullmq");
const { redis, makeRedis } = require("../shared/redis");
const db           = require("../shared/supabase");
const TelegramBot  = require("node-telegram-bot-api");
const fetch        = require("node-fetch");

const app  = express();
const PORT = parseInt(process.env.PORT || "3000");

const ADMIN_PASSWORD  = process.env.ADMIN_PASSWORD  || "dispops2024";
const INTERNAL_KEY    = process.env.INTERNAL_KEY    || "dispops-internal";
const SESSION_TTL_SEC = parseInt(process.env.SESSION_TTL_SEC || "86400"); // 24h
const SCHEDULE_LIMIT  = parseInt(process.env.SCHEDULE_LIMIT  || "20");
const GOOGLE_SHEETS_API_KEY = process.env.GOOGLE_SHEETS_API_KEY || "";

// ── Fila BullMQ ─────────────────────────────────────────────────────────────
const queue = new Queue("dispops", {
  connection: makeRedis(),
  defaultJobOptions: {
    removeOnComplete: { count: 100 },
    removeOnFail:     { count: 200 },
    attempts: 3,
    backoff: { type: "exponential", delay: 3000 },
  },
});

// ── Middlewares ─────────────────────────────────────────────────────────────
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));
app.use(cookieParser());

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

// ── Auth middleware ─────────────────────────────────────────────────────────
async function requireAuth(req, res, next) {
  const token = req.cookies?.session || req.headers?.["x-session-token"];
  if (!token) return res.status(401).json({ ok: false, error: "Não autenticado" });
  const valid = await redis.get(`dispops:session:${token}`);
  if (!valid) return res.status(401).json({ ok: false, error: "Sessão inválida ou expirada" });
  next();
}

// Middleware para rotas internas (worker → api)
function requireInternal(req, res, next) {
  const key = req.headers["x-internal-key"];
  if (key !== INTERNAL_KEY) return res.status(403).json({ ok: false, error: "Proibido" });
  next();
}

// ── Utilitários ─────────────────────────────────────────────────────────────
function parseButtons(raw) {
  if (!raw) return [];
  try {
    const v = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(v)) return [];
    return v.map(b => ({
      text:  String(b?.text  || "").trim(),
      type:  String(b?.type  || "").toLowerCase(),
      value: String(b?.value || "").trim(),
    })).filter(b => b.text && b.value && (b.type === "url" || b.type === "start")).slice(0, 4);
  } catch { return []; }
}

function parseLeadsCsv(buffer, chatIdColumn = "id") {
  const text = buffer.toString("utf-8");
  const records = parse(text, { columns: true, skip_empty_lines: true, trim: true });
  return records
    .map(r => ({ id: r[chatIdColumn] || r["id"] || r["chat_id"], ...r }))
    .filter(r => r.id && /^\d+$/.test(String(r.id).trim()))
    .map(r => ({ ...r, id: String(r.id).trim() }));
}

async function enqueueCampaign({ campaignId, leads, botToken, ratePerSecond,
  message, fileUrl, fileType, caption, buttons, parseMode, jitterMs = 0 }) {

  const rps = Math.min(ratePerSecond || 10, 25);
  const delayBetween = Math.round(1000 / rps);

  const jobs = leads.map((lead, i) => {
    const text = message ? message.replace(/\{first_name\}/gi, lead.first_name || "")
                                   .replace(/\{name\}/gi, lead.name || lead.first_name || "")
                                   .replace(/\{tag\}/gi, lead.tag || "") : "";
    return {
      name: "send",
      data: {
        campaignId,
        chatId:    lead.id,
        botToken,
        text,
        caption:   caption || undefined,
        fileUrl:   fileUrl  || undefined,
        fileType:  fileType || undefined,
        buttons:   buttons  || [],
        parseMode: parseMode || undefined,
        startedAt: Date.now(),
      },
      opts: {
        delay: jitterMs + i * delayBetween,
        jobId: `${campaignId}:${lead.id}:${i}`,
      },
    };
  });

  await queue.addBulk(jobs);
  return { queued: jobs.length };
}

// ── Auth ─────────────────────────────────────────────────────────────────────
app.post("/api/auth/login", async (req, res) => {
  const { password } = req.body;
  if (password !== ADMIN_PASSWORD) {
    return res.status(401).json({ ok: false, error: "Senha incorreta" });
  }
  const token = crypto.randomBytes(32).toString("hex");
  await redis.set(`dispops:session:${token}`, "1", "EX", SESSION_TTL_SEC);
  res.cookie("session", token, {
    httpOnly: true,
    maxAge:   SESSION_TTL_SEC * 1000,
    sameSite: "lax",
  });
  return res.json({ ok: true, token });
});

app.post("/api/auth/logout", async (req, res) => {
  const token = req.cookies?.session;
  if (token) await redis.del(`dispops:session:${token}`);
  res.clearCookie("session");
  return res.json({ ok: true });
});

app.get("/api/auth/check", requireAuth, (req, res) => res.json({ ok: true }));

// ── Bots ──────────────────────────────────────────────────────────────────
app.get("/api/bots", requireAuth, async (req, res) => {
  try {
    const bots = await db.listBots();
    return res.json({ ok: true, bots });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
});

app.post("/api/bots", requireAuth, async (req, res) => {
  try {
    const { token, name } = req.body;
    if (!token) return res.status(400).json({ ok: false, error: "token obrigatório" });
    // Valida token com Telegram
    const bot = new TelegramBot(token, { polling: false });
    const me = await bot.getMe().catch(() => null);
    if (!me) return res.status(400).json({ ok: false, error: "Token inválido" });
    const created = await db.createBot({
      name:     name || me.first_name || me.username,
      token,
      username: me.username || "",
    });
    return res.json({ ok: true, bot: created });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
});

app.delete("/api/bots/:id", requireAuth, async (req, res) => {
  try {
    await db.deleteBot(req.params.id);
    return res.json({ ok: true });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
});

// ── Disparo imediato ──────────────────────────────────────────────────────
app.post("/api/campaigns", requireAuth, upload.single("csv"), async (req, res) => {
  try {
    const { botId, message, caption, fileUrl, fileType, parseMode, ratePerMin } = req.body;
    const buttons = parseButtons(req.body.buttons);

    if (!botId) return res.status(400).json({ ok: false, error: "botId obrigatório" });

    const bot = await db.getBot(botId);
    if (!bot) return res.status(400).json({ ok: false, error: "Bot não encontrado" });

    // Parse CSV
    let leads = [];
    if (req.file) {
      leads = parseLeadsCsv(req.file.buffer);
    } else if (req.body.leads) {
      leads = JSON.parse(req.body.leads);
    }
    if (!leads.length) return res.status(400).json({ ok: false, error: "Nenhum lead válido" });

    const campaignId  = crypto.randomBytes(10).toString("hex");
    const ratePerSec  = Math.min((parseInt(ratePerMin) || 300) / 60, 25);

    await db.createCampaign({
      id:          campaignId,
      botId:       bot.id,
      botToken:    bot.token,
      type:        fileType || "text",
      message:     message || "",
      caption:     caption || null,
      fileUrl:     fileUrl || null,
      fileType:    fileType || null,
      buttons,
      parseMode:   parseMode || null,
      leadsSource: "csv",
      leadsCount:  leads.length,
      ratePerSec,
    });

    await enqueueCampaign({
      campaignId,
      leads,
      botToken:      bot.token,
      ratePerSecond: ratePerSec,
      message:       message || "",
      fileUrl:       fileUrl || null,
      fileType:      fileType || null,
      caption:       caption || null,
      buttons,
      parseMode:     parseMode || null,
    });

    return res.json({ ok: true, campaignId, total: leads.length });
  } catch (e) {
    console.error("❌ POST /api/campaigns:", e.message);
    return res.status(500).json({ ok: false, error: e.message });
  }
});

app.get("/api/campaigns", requireAuth, async (req, res) => {
  try {
    const active  = await db.getActiveCampaigns();
    const history = await db.getCampaignHistory(50);
    return res.json({ ok: true, active, history });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
});

app.get("/api/campaigns/:id/status", requireAuth, async (req, res) => {
  try {
    const c = await db.getCampaign(req.params.id);
    if (!c) return res.status(404).json({ ok: false, error: "Não encontrado" });
    // Pega contadores em tempo real do Redis
    const raw = await redis.hgetall(`dispops:campaign:${req.params.id}:counters`);
    return res.json({
      ok:     true,
      status: c.status,
      total:  c.leads_count,
      sent:   parseInt(raw?.sent    || c.sent    || 0),
      failed: parseInt(raw?.failed  || c.failed  || 0),
      canceled: parseInt(raw?.canceled || c.canceled || 0),
    });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
});

app.post("/api/campaigns/:id/cancel", requireAuth, async (req, res) => {
  try {
    const id = req.params.id;
    await redis.set(`dispops:campaign:${id}:canceled`, "1", "EX", 7200);
    await db.finalizeCampaign(id, {
      sent: 0, failed: 0, canceled: 0,
      status: "canceled", durationSec: 0,
    });
    return res.json({ ok: true });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
});

// ── Agendamentos ─────────────────────────────────────────────────────────
app.get("/api/scheduled", requireAuth, async (req, res) => {
  try {
    const list = await db.getScheduledList();
    return res.json({ ok: true, scheduled: list });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
});

app.get("/api/scheduled/history", requireAuth, async (req, res) => {
  try {
    const limit = Math.min(100, parseInt(req.query.limit) || 50);
    const history = await db.getScheduledHistory(limit);
    return res.json({ ok: true, history });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
});

app.post("/api/scheduled", requireAuth, upload.single("csv"), async (req, res) => {
  try {
    const {
      botId, label, type, message, caption, fileUrl, fileType,
      parseMode, scheduledAt, ratePerMin, isRecurring, recurrenceType,
      recurrenceTime, recurrenceEndDate, leadsSource, tagFilter, sheetsUrl, sheetsTag,
    } = req.body;
    const buttons      = parseButtons(req.body.buttons);
    const recDays      = req.body.recurrenceDays ? JSON.parse(req.body.recurrenceDays) : [];
    const delayMinutes = parseInt(req.body.delayMinutes || 0);

    if (!botId || !scheduledAt) {
      return res.status(400).json({ ok: false, error: "botId e scheduledAt obrigatórios" });
    }

    const bot = await db.getBot(botId);
    if (!bot) return res.status(400).json({ ok: false, error: "Bot não encontrado" });

    // Checa limite
    const activeCount = await db.countActiveSchedules();
    if (activeCount >= SCHEDULE_LIMIT) {
      return res.status(400).json({ ok: false, error: `Limite de ${SCHEDULE_LIMIT} agendamentos ativos atingido` });
    }

    const ratePerSec = Math.min((parseInt(ratePerMin) || 600) / 60, 25);

    let leadsJson = null;
    let leadsCount = 0;
    if (req.file) {
      const leads = parseLeadsCsv(req.file.buffer);
      leadsJson   = leads;
      leadsCount  = leads.length;
    }

    const sc = await db.createScheduled({
      bot_id:             bot.id,
      bot_token:          bot.token,
      bot_username:       bot.username,
      label:              label || "",
      type:               type || "text",
      message:            message || "",
      caption:            caption || null,
      file_url:           fileUrl  || null,
      file_type:          fileType || null,
      buttons,
      parse_mode:         parseMode || null,
      leads_source:       leadsSource || (req.file ? "csv" : "sheets"),
      tag_filter:         tagFilter || null,
      sheets_url:         sheetsUrl || null,
      sheets_tag:         sheetsTag || null,
      leads_count:        leadsCount,
      rate_per_sec:       ratePerSec,
      status:             "pending",
      scheduled_at:       new Date(scheduledAt).toISOString(),
      delay_minutes:      delayMinutes,
      is_recurring:       isRecurring === "true" || isRecurring === true,
      recurrence_type:    recurrenceType || null,
      recurrence_time:    recurrenceTime || null,
      recurrence_days:    recDays.length ? recDays : null,
      recurrence_end_date: recurrenceEndDate || null,
    });

    // Persiste leads CSV em batches
    if (leadsJson && leadsJson.length > 0) {
      const CHUNK = 5000;
      for (let i = 0; i < leadsJson.length; i += CHUNK) {
        await db.saveLeadsBatch(sc.id, leadsJson.slice(i, i + CHUNK), Math.floor(i / CHUNK));
      }
    }

    return res.json({ ok: true, scheduled: sc });
  } catch (e) {
    console.error("❌ POST /api/scheduled:", e.message);
    return res.status(500).json({ ok: false, error: e.message });
  }
});

app.patch("/api/scheduled/:id", requireAuth, async (req, res) => {
  try {
    const { delayMinutes, messageOverride } = req.body;
    await db.updateScheduledOccurrence(req.params.id, { delayMinutes, messageOverride });
    return res.json({ ok: true });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
});

app.post("/api/scheduled/:id/cancel", requireAuth, async (req, res) => {
  try {
    await db.cancelScheduled(req.params.id);
    return res.json({ ok: true });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
});

app.post("/api/scheduled/:id/cancel-series", requireAuth, async (req, res) => {
  try {
    await db.cancelScheduledSeries(req.params.id);
    return res.json({ ok: true });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
});

// ── Google Sheets leads ───────────────────────────────────────────────────
app.get("/api/sheets-leads", requireAuth, async (req, res) => {
  try {
    const { url, tag } = req.query;
    if (!url) return res.status(400).json({ ok: false, error: "url obrigatória" });
    if (!GOOGLE_SHEETS_API_KEY) return res.status(500).json({ ok: false, error: "GOOGLE_SHEETS_API_KEY não configurada" });

    const match = url.match(/\/d\/([\w-]+)/);
    if (!match) return res.status(400).json({ ok: false, error: "URL inválida" });
    const sheetId = match[1];

    const apiUrl = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/A:Z?key=${GOOGLE_SHEETS_API_KEY}`;
    const r = await fetch(apiUrl);
    const data = await r.json();
    if (!r.ok) return res.status(400).json({ ok: false, error: data?.error?.message || "Erro Sheets" });

    const [headers, ...rows] = data.values || [];
    if (!headers) return res.json({ ok: true, leads: [], total: 0 });

    let leads = rows
      .map(row => {
        const obj = {};
        headers.forEach((h, i) => { obj[h.trim()] = (row[i] || "").trim(); });
        return obj;
      })
      .filter(r => r.user_id && /^\d+$/.test(r.user_id))
      .map(r => ({ id: r.user_id, first_name: r.first_name || "", tag: r.tag || "" }));

    if (tag) leads = leads.filter(l => l.tag === tag);

    return res.json({ ok: true, leads, total: leads.length });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
});

// ── Dashboard ─────────────────────────────────────────────────────────────
app.get("/api/dashboard", requireAuth, async (req, res) => {
  try {
    const stats = await db.getDashboardStats();
    return res.json({ ok: true, ...stats });
  } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
});

// ── Interno: worker → api para processar agendamento ─────────────────────
app.post("/internal/schedule-dispatch", requireInternal, async (req, res) => {
  try {
    const {
      scheduleId, campaignId, botToken, ratePerSecond,
      message, fileUrl, fileType, caption, buttons, parseMode, jitterMs,
    } = req.body;

    const sc = await db.getScheduledById(scheduleId);
    if (!sc) return res.status(404).json({ ok: false, error: "Agendamento não encontrado" });

    await db.updateScheduledStatus(scheduleId, "running", { campaign_id: campaignId });

    let leads = [];

    if (sc.leads_source === "csv" || sc.leads_source === "csv_inline") {
      leads = await db.loadLeadsBatches(scheduleId) || [];
    } else if (sc.leads_source === "sheets" && sc.sheets_url) {
      const tag = sc.sheets_tag || sc.tag_filter || "";
      const apiUrl = `https://sheets.googleapis.com/v4/spreadsheets/${sc.sheets_url.match(/\/d\/([\w-]+)/)?.[1]}/values/A:Z?key=${GOOGLE_SHEETS_API_KEY}`;
      const r = await fetch(apiUrl).catch(() => null);
      if (r?.ok) {
        const data = await r.json();
        const [headers, ...rows] = data.values || [];
        if (headers) {
          leads = rows
            .map(row => {
              const obj = {};
              headers.forEach((h, i) => { obj[h.trim()] = (row[i] || "").trim(); });
              return obj;
            })
            .filter(row => row.user_id && /^\d+$/.test(row.user_id))
            .map(row => ({ id: row.user_id, first_name: row.first_name || "", tag: row.tag || "" }));
          if (tag) leads = leads.filter(l => l.tag === tag);
        }
      }
    }

    if (!leads.length) {
      await db.updateScheduledStatus(scheduleId, "failed");
      return res.status(400).json({ ok: false, error: "Nenhum lead disponível" });
    }

    await db.updateScheduledStatus(scheduleId, "running", { leads_count: leads.length });

    const effectiveMessage = sc.message_override || message || sc.message || "";

    await enqueueCampaign({
      campaignId,
      leads,
      botToken:      botToken || sc.bot_token,
      ratePerSecond: ratePerSecond || sc.rate_per_sec || 10,
      message:       effectiveMessage,
      fileUrl:       fileUrl  || sc.file_url  || null,
      fileType:      fileType || sc.file_type || null,
      caption:       caption  || sc.caption   || null,
      buttons:       buttons  || sc.buttons   || [],
      parseMode:     parseMode || sc.parse_mode || null,
      jitterMs:      jitterMs || 0,
    });

    return res.json({ ok: true, campaignId, total: leads.length });
  } catch (e) {
    console.error("❌ /internal/schedule-dispatch:", e.message);
    return res.status(500).json({ ok: false, error: e.message });
  }
});

// ── Health ────────────────────────────────────────────────────────────────
app.get("/health", (req, res) => res.json({ ok: true, service: "dispops-api" }));

// ── Static (frontend React buildado) ─────────────────────────────────────
app.use(express.static(path.join(__dirname, "../frontend/dist")));
app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "../frontend/dist/index.html"));
});

app.listen(PORT, () => console.log(`✅ dispops-api rodando na porta ${PORT}`));
