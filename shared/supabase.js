// shared/supabase.js — camada de banco para dispops
const { createClient } = require("@supabase/supabase-js");

const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || "";

let _client = null;
function db() {
  if (!_client) {
    if (!SUPABASE_URL || !SUPABASE_KEY) {
      console.warn("⚠️  SUPABASE_URL / SUPABASE_SERVICE_KEY não configurados");
      return null;
    }
    _client = createClient(SUPABASE_URL, SUPABASE_KEY);
  }
  return _client;
}

function enabled() { return !!db(); }

// ── Bots ──────────────────────────────────────────────────────────────────────────────

async function listBots() {
  if (!enabled()) return [];
  const { data, error } = await db()
    .from("dops_bots")
    .select("id, name, token, username, created_at")
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data || [];
}

async function getBot(id) {
  if (!enabled()) return null;
  const { data, error } = await db()
    .from("dops_bots")
    .select("*")
    .eq("id", id)
    .single();
  if (error) throw error;
  return data;
}

async function getBotByToken(token) {
  if (!enabled()) return null;
  const { data } = await db()
    .from("dops_bots")
    .select("*")
    .eq("token", token)
    .maybeSingle();
  return data;
}

async function createBot({ name, token, username }) {
  if (!enabled()) return null;
  const { data, error } = await db()
    .from("dops_bots")
    .insert({ name, token, username })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function deleteBot(id) {
  if (!enabled()) return;
  const { error } = await db().from("dops_bots").delete().eq("id", id);
  if (error) throw error;
}

// ── Planilhas ──────────────────────────────────────────────────────────────

async function listSheets() {
  if (!enabled()) return [];
  const { data, error } = await db()
    .from("dops_sheets")
    .select("id, name, url, tag_filter, created_at")
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data || [];
}

async function getSheet(id) {
  if (!enabled()) return null;
  const { data, error } = await db()
    .from("dops_sheets")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function createSheet({ name, url, tag_filter }) {
  if (!enabled()) return null;
  const { data, error } = await db()
    .from("dops_sheets")
    .insert({ name, url, tag_filter: tag_filter || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function deleteSheet(id) {
  if (!enabled()) return;
  const { error } = await db().from("dops_sheets").delete().eq("id", id);
  if (error) throw error;
}

// ── Campanhas ──────────────────────────────────────────────────────────────

async function createCampaign({ id, botId, botToken, type, message, caption,
  fileUrl, fileType, buttons, parseMode, leadsSource, leadsCount, ratePerSec }) {
  if (!enabled()) return;
  const { error } = await db().from("dops_campaigns").insert({
    id,
    bot_id:       botId,
    bot_token:    botToken,
    type:         type || "text",
    message:      message || "",
    caption:      caption || null,
    file_url:     fileUrl || null,
    file_type:    fileType || null,
    buttons:      buttons || [],
    parse_mode:   parseMode || null,
    leads_source: leadsSource || "csv",
    leads_count:  leadsCount || 0,
    rate_per_sec: ratePerSec || 10,
    status:       "running",
  });
  if (error) console.error("❌ createCampaign:", error.message);
}

async function updateCampaignCounters(id, { sent, failed, canceled }) {
  if (!enabled()) return;
  await db().from("dops_campaigns").update({
    sent, failed, canceled,
    updated_at: new Date().toISOString(),
  }).eq("id", id);
}

async function finalizeCampaign(id, { sent, failed, canceled, status, durationSec }) {
  if (!enabled()) return;
  const { error } = await db().from("dops_campaigns").update({
    sent, failed, canceled,
    status,
    duration_sec: durationSec,
    updated_at:   new Date().toISOString(),
  }).eq("id", id);
  if (error) console.error("❌ finalizeCampaign:", error.message);
}

/**
 * Pausa uma campanha em andamento: muda status para 'paused'.
 * Os jobs na fila BullMQ são preservados — o worker os reagenda
 * ao detectar a flag Redis enquanto a campanha está pausada.
 */
async function pauseCampaign(id) {
  if (!enabled()) return;
  const { error } = await db().from("dops_campaigns").update({
    status:     "paused",
    updated_at: new Date().toISOString(),
  }).eq("id", id);
  if (error) console.error("❌ pauseCampaign:", error.message);
}

/**
 * Retoma uma campanha pausada: volta status para 'running'.
 */
async function resumeCampaign(id) {
  if (!enabled()) return;
  const { error } = await db().from("dops_campaigns").update({
    status:     "running",
    updated_at: new Date().toISOString(),
  }).eq("id", id);
  if (error) console.error("❌ resumeCampaign:", error.message);
}

async function getCampaign(id) {
  if (!enabled()) return null;
  const { data } = await db().from("dops_campaigns").select("*").eq("id", id).maybeSingle();
  return data;
}

/**
 * Retorna campanhas em andamento ou pausadas.
 * Status 'paused' é incluído para que o frontend mostre corretamente
 * campanhas que foram suspensas pelo usuário.
 */
async function getActiveCampaigns() {
  if (!enabled()) return [];
  const { data } = await db()
    .from("dops_campaigns")
    .select("*")
    .in("status", ["running", "paused"])
    .order("created_at", { ascending: false });
  return data || [];
}

async function getCampaignHistory(limit = 50) {
  if (!enabled()) return [];
  const { data } = await db()
    .from("dops_campaigns")
    .select("*")
    .in("status", ["completed", "canceled", "failed"])
    .order("created_at", { ascending: false })
    .limit(limit);
  return data || [];
}

/**
 * Remove campanhas finalizadas (completed/canceled/failed) com mais de
 * `retentionDays` dias. Padrão: 30 dias. Nunca toca em campanhas ativas.
 * Retorna o número de registros deletados.
 */
async function purgeOldCampaigns(retentionDays = 30) {
  if (!enabled()) return 0;
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db()
    .from("dops_campaigns")
    .delete()
    .in("status", ["completed", "canceled", "failed"])
    .lt("created_at", cutoff)
    .select("id");
  if (error) {
    console.error("❌ purgeOldCampaigns:", error.message);
    return 0;
  }
  return (data || []).length;
}

// ── Agendamentos ───────────────────────────────────────────────────────────────────

async function createScheduled(fields) {
  if (!enabled()) return null;
  const { data, error } = await db()
    .from("dops_scheduled")
    .insert(fields)
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function getPendingScheduled() {
  if (!enabled()) return [];
  const now = new Date().toISOString();
  const { data, error } = await db()
    .from("dops_scheduled")
    .select("*")
    .in("status", ["pending"])
    .lte("scheduled_at", now)
    .order("scheduled_at", { ascending: true });
  if (error) { console.error("❌ getPendingScheduled:", error.message); return []; }
  return data || [];
}

async function getScheduledList() {
  if (!enabled()) return [];
  const { data } = await db()
    .from("dops_scheduled")
    .select("*")
    .in("status", ["pending", "fetching_leads", "running"])
    .order("scheduled_at", { ascending: true });
  return data || [];
}

async function getScheduledHistory(limit = 50) {
  if (!enabled()) return [];
  const { data } = await db()
    .from("dops_scheduled")
    .select("*")
    .in("status", ["completed", "failed", "canceled", "done"])
    .order("updated_at", { ascending: false })
    .limit(limit);
  return data || [];
}

async function getScheduledById(id) {
  if (!enabled()) return null;
  const { data } = await db()
    .from("dops_scheduled")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  return data;
}

async function getScheduledByCampaignId(campaignId) {
  if (!enabled()) return null;
  const { data } = await db()
    .from("dops_scheduled")
    .select("*")
    .eq("campaign_id", campaignId)
    .maybeSingle();
  return data;
}

/**
 * Verifica se um bot já possui algum agendamento ativo (pending/fetching_leads/running).
 * Usado pelo server.js para evitar agendamentos duplicados no mesmo bot.
 * Retorna o agendamento conflitante ou null se nenhum.
 */
async function hasActiveScheduleForBot(botId) {
  if (!enabled()) return null;
  const { data } = await db()
    .from("dops_scheduled")
    .select("id, label, status")
    .eq("bot_id", botId)
    .in("status", ["pending", "fetching_leads", "running"])
    .limit(1)
    .maybeSingle();
  return data || null;
}

async function updateScheduledStatus(id, status, extra = {}) {
  if (!enabled()) return;
  const { error } = await db()
    .from("dops_scheduled")
    .update({ status, ...extra, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) console.error("❌ updateScheduledStatus:", error.message);
}

/**
 * Finaliza um agendamento vinculado a uma campanha e limpa os leads
 * persistidos em dops_scheduled_leads para evitar acúmulo de dados.
 * A limpeza é feita após atualizar o status para garantir que o worker
 * não tente reler os leads de um agendamento já encerrado.
 */
async function finalizeScheduled(campaignId, campaignStatus) {
  if (!enabled()) return;
  const schedStatus = campaignStatus === "canceled" ? "canceled" : "done";

  // 1. Busca o id do agendamento vinculado antes de alterar o status
  const { data: sc } = await db()
    .from("dops_scheduled")
    .select("id")
    .eq("campaign_id", campaignId)
    .in("status", ["running", "fetching_leads"])
    .maybeSingle();

  // 2. Atualiza status do agendamento
  const { error } = await db()
    .from("dops_scheduled")
    .update({ status: schedStatus, updated_at: new Date().toISOString() })
    .eq("campaign_id", campaignId)
    .in("status", ["running", "fetching_leads"]);
  if (error) console.error("❌ finalizeScheduled:", error.message);

  // 3. Remove leads persistidos para liberar espaço em dops_scheduled_leads
  if (sc?.id) {
    await deleteLeadsBatches(sc.id);
    console.log(`🧹 Leads de dops_scheduled_leads removidos para schedule ${sc.id}`);
  }
}

/**
 * Atualiza campos opcionais de um agendamento (delay, override de mensagem).
 * Aceita tanto camelCase (delayMinutes) quanto snake_case (delay_minutes)
 * para compatibilidade com diferentes camadas que chamam esta função.
 */
async function updateScheduledOccurrence(id, body = {}) {
  if (!enabled()) return;
  const updates = { updated_at: new Date().toISOString() };

  // Suporta camelCase (delayMinutes) e snake_case (delay_minutes)
  const delayVal = body.delayMinutes !== undefined ? body.delayMinutes : body.delay_minutes;
  if (delayVal !== undefined) updates.delay_minutes = parseInt(delayVal) || 0;

  const overrideVal = body.messageOverride !== undefined ? body.messageOverride : body.message_override;
  if (overrideVal !== undefined) updates.message_override = overrideVal || null;

  if (Object.keys(updates).length === 1) return; // só updated_at, nada a salvar

  const { error } = await db().from("dops_scheduled").update(updates).eq("id", id);
  if (error) console.error("❌ updateScheduledOccurrence:", error.message);
}

async function cancelScheduled(id) {
  if (!enabled()) return;
  await db().from("dops_scheduled")
    .update({ status: "canceled", updated_at: new Date().toISOString() })
    .eq("id", id);
}

async function cancelScheduledSeries(rootId) {
  if (!enabled()) return;
  await db().from("dops_scheduled")
    .update({ status: "canceled", updated_at: new Date().toISOString() })
    .or(`id.eq.${rootId},recurring_parent_id.eq.${rootId}`)
    .in("status", ["pending", "fetching_leads"]);
}

async function countActiveSchedules() {
  if (!enabled()) return 0;
  const { count } = await db()
    .from("dops_scheduled")
    .select("id", { count: "exact", head: true })
    .in("status", ["pending", "fetching_leads", "running"]);
  return count || 0;
}

/**
 * Busca agendamentos travados em 'fetching_leads' há mais de `thresholdMs` ms.
 * Isso indica que o worker morreu antes de concluir o dispatch e o
 * registro precisa ser resetado para 'pending' para ser reprocessado.
 */
async function getStuckFetchingLeads(thresholdMs = 5 * 60 * 1000) {
  if (!enabled()) return [];
  const cutoff = new Date(Date.now() - thresholdMs).toISOString();
  const { data, error } = await db()
    .from("dops_scheduled")
    .select("id, label, updated_at")
    .eq("status", "fetching_leads")
    .lte("updated_at", cutoff);
  if (error) { console.error("❌ getStuckFetchingLeads:", error.message); return []; }
  return data || [];
}

async function rescheduleIfRecurring(campaignId) {
  if (!enabled()) return null;
  const { data: sc } = await db()
    .from("dops_scheduled")
    .select("*")
    .eq("campaign_id", campaignId)
    .maybeSingle();
  if (!sc || !sc.is_recurring) return null;
  if (sc.recurrence_end_date && new Date(sc.scheduled_at) >= new Date(sc.recurrence_end_date)) return null;

  const base = new Date(sc.scheduled_at);
  let nextAt = null;
  if (sc.recurrence_type === "daily") {
    nextAt = new Date(base);
    nextAt.setDate(nextAt.getDate() + 1);
  } else if (sc.recurrence_type === "weekly") {
    const days = sc.recurrence_days || [];
    const [h, m] = (sc.recurrence_time || "00:00").split(":").map(Number);
    const now = new Date(base);
    for (let i = 1; i <= 7; i++) {
      const candidate = new Date(now);
      candidate.setDate(now.getDate() + i);
      candidate.setHours(h, m, 0, 0);
      const dow = String(candidate.getDay());
      if (days.includes(dow) || days.includes(Number(dow))) {
        nextAt = candidate;
        break;
      }
    }
  }
  if (!nextAt) return null;

  const rootId = sc.recurring_parent_id || sc.id;

  const { data: existing } = await db()
    .from("dops_scheduled")
    .select("id")
    .eq("scheduled_at", nextAt.toISOString())
    .or(`id.eq.${rootId},recurring_parent_id.eq.${rootId}`)
    .in("status", ["pending", "fetching_leads", "running"])
    .limit(1);
  if (existing && existing.length > 0) return null;

  const SCHEDULE_LIMIT = Number(process.env.SCHEDULE_LIMIT) || 20;
  const activeCount = await countActiveSchedules();
  if (activeCount >= SCHEDULE_LIMIT) {
    console.warn(`⚠️ rescheduleIfRecurring: limite de ${SCHEDULE_LIMIT} atingido`);
    return null;
  }

  const { data: nextRow, error } = await db()
    .from("dops_scheduled")
    .insert({
      bot_id:               sc.bot_id,
      bot_token:            sc.bot_token,
      bot_username:         sc.bot_username,
      label:                sc.label,
      type:                 sc.type,
      message:              sc.message,
      caption:              sc.caption,
      file_url:             sc.file_url,
      file_type:            sc.file_type,
      buttons:              sc.buttons,
      parse_mode:           sc.parse_mode,
      leads_source:         sc.leads_source,
      tag_filter:           sc.tag_filter,
      sheets_url:           sc.sheets_url,
      sheets_tag:           sc.sheets_tag,
      label_id:             sc.label_id,
      leads_count:          sc.leads_count,
      rate_per_sec:         sc.rate_per_sec,
      status:               "pending",
      scheduled_at:         nextAt.toISOString(),
      delay_minutes:        sc.delay_minutes || 0,
      is_recurring:         true,
      recurrence_type:      sc.recurrence_type,
      recurrence_time:      sc.recurrence_time,
      recurrence_days:      sc.recurrence_days,
      recurrence_end_date:  sc.recurrence_end_date,
      recurring_parent_id:  rootId,
      message_override:     null,
    })
    .select()
    .single();
  if (error) { console.error("❌ rescheduleIfRecurring insert:", error.message); return null; }
  console.log(`🔁 Próxima ocorrência criada: ${nextRow.id} em ${nextAt.toISOString()}`);
  return nextRow;
}

// ── Leads persistidos ──────────────────────────────────────────────────────────────────────

async function saveLeadsBatch(scheduleId, leads, batchIndex = 0) {
  if (!enabled()) return;
  const { error } = await db().from("dops_scheduled_leads").insert({
    schedule_id:  scheduleId,
    batch_index:  batchIndex,
    leads:        leads,
  });
  if (error) console.error("❌ saveLeadsBatch:", error.message);
}

async function loadLeadsBatches(scheduleId) {
  if (!enabled()) return null;
  const { data, error } = await db()
    .from("dops_scheduled_leads")
    .select("leads, batch_index")
    .eq("schedule_id", scheduleId)
    .order("batch_index", { ascending: true });
  if (error || !data || !data.length) return null;
  return data.flatMap(b => b.leads);
}

async function deleteLeadsBatches(scheduleId) {
  if (!enabled()) return;
  await db().from("dops_scheduled_leads").delete().eq("schedule_id", scheduleId);
}

// ── Métricas do Dashboard ─────────────────────────────────────────────────────────────────

async function getDashboardStats() {
  if (!enabled()) return {};
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const [
    campaignsRes,
    scheduledRes,
    botsRes,
    recentRes,
    nextSchedRes,
    allTimeRes,
  ] = await Promise.all([
    // Campanhas de hoje
    db().from("dops_campaigns")
      .select("id, sent, failed, status, created_at, type, duration_sec, leads_count")
      .gte("created_at", today.toISOString()),

    // Agendamentos ativos
    db().from("dops_scheduled")
      .select("id, status")
      .in("status", ["pending", "running", "fetching_leads"]),

    // Total de bots
    db().from("dops_bots")
      .select("id", { count: "exact", head: true }),

    // Histórico recente (5 últimas campanhas concluídas)
    db().from("dops_campaigns")
      .select("id, sent, failed, status, created_at, type, duration_sec, leads_count")
      .in("status", ["completed", "canceled", "failed"])
      .order("created_at", { ascending: false })
      .limit(5),

    // Próximo agendamento pendente
    db().from("dops_scheduled")
      .select("id, label, scheduled_at, leads_count, bot_username, is_recurring, recurrence_type")
      .eq("status", "pending")
      .order("scheduled_at", { ascending: true })
      .limit(1),

    // Total enviado histórico (todas campanhas concluídas)
    db().from("dops_campaigns")
      .select("sent")
      .eq("status", "completed"),
  ]);

  const todayCampaigns = campaignsRes.data || [];
  const totalSent      = todayCampaigns.reduce((a, c) => a + (c.sent   || 0), 0);
  const totalFailed    = todayCampaigns.reduce((a, c) => a + (c.failed || 0), 0);
  const successRate    = (totalSent + totalFailed) > 0
    ? Math.round((totalSent / (totalSent + totalFailed)) * 100)
    : null;
  const totalSentAllTime = (allTimeRes.data || []).reduce((a, c) => a + (c.sent || 0), 0);

  return {
    // Hoje
    todayCampaigns:    todayCampaigns.length,
    todaySent:         totalSent,
    todayFailed:       totalFailed,
    successRate,
    // Geral
    activeSchedules:   (scheduledRes.data || []).length,
    totalBots:         botsRes.count || 0,
    totalSentAllTime,
    // Listas
    recentCampaigns:   recentRes.data  || [],
    nextScheduled:     (nextSchedRes.data || [])[0] || null,
  };
}

// ── Templates de mensagem ─────────────────────────────────────────────────────────────────

/**
 * Lista todos os templates salvos, ordenados do mais recente para o mais antigo.
 */
async function listTemplates() {
  if (!enabled()) return [];
  const { data, error } = await db()
    .from("dops_templates")
    .select("id, name, file_type, message, file_url, buttons, created_at")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data || [];
}

/**
 * Cria um novo template de mensagem.
 * @param {object} fields - { name, file_type, message, file_url, buttons }
 */
async function saveTemplate({ name, file_type, message, file_url, buttons }) {
  if (!enabled()) return null;
  const { data, error } = await db()
    .from("dops_templates")
    .insert({
      name:      name || "Sem nome",
      file_type: file_type || "text",
      message:   message || "",
      file_url:  file_url || null,
      buttons:   buttons || [],
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

/**
 * Remove um template pelo id.
 */
async function deleteTemplate(id) {
  if (!enabled()) return;
  const { error } = await db().from("dops_templates").delete().eq("id", id);
  if (error) throw error;
}

module.exports = {
  // bots
  listBots, getBot, getBotByToken, createBot, deleteBot,
  // planilhas
  listSheets, getSheet, createSheet, deleteSheet,
  // campanhas
  createCampaign, updateCampaignCounters, finalizeCampaign,
  pauseCampaign, resumeCampaign,
  getCampaign, getActiveCampaigns, getCampaignHistory,
  purgeOldCampaigns,
  // agendamentos
  createScheduled, getPendingScheduled, getScheduledList,
  getScheduledHistory, getScheduledById, getScheduledByCampaignId,
  updateScheduledStatus, finalizeScheduled, updateScheduledOccurrence,
  cancelScheduled, cancelScheduledSeries,
  countActiveSchedules, getStuckFetchingLeads, rescheduleIfRecurring,
  hasActiveScheduleForBot,
  // leads
  saveLeadsBatch, loadLeadsBatches, deleteLeadsBatches,
  // métricas
  getDashboardStats,
  // templates
  listTemplates, saveTemplate, deleteTemplate,
};
