// shared/supabase.js — camada de banco para dispops
//
// Nenhum outro arquivo do projeto fala com o Postgres diretamente: tanto a API
// quanto o worker importam este módulo. Está organizado por domínio, com
// cabeçalhos "// ── Nome ──" na mesma ordem das áreas do sistema (Bots,
// Campanhas, Agendamentos, Listas, Contatos, Grupos, Moderação e por aí).
//
// Dois padrões se repetem ao longo do arquivo e explicam boa parte do código:
//
//   1. Tolerância a coluna que ainda não existe (erro 42703 do Postgres).
//      O schema NÃO é versionado neste repositório — é aplicado à mão no SQL
//      Editor do Supabase —, então o código pode chegar em produção antes da
//      coluna. Em vez de derrubar a tela inteira, cerca de 15 pontos aqui caem
//      para uma consulta reduzida quando a coluna falta. Antes de remover um
//      desses tratamentos, confirme que a coluna já existe em produção.
//
//   2. Agregação via RPC no banco. Consultas que fariam o Node baixar milhares
//      de linhas só para contar viraram funções SQL no Supabase (por exemplo
//      `get_schedule_series_latest`, `get_click_counts_batch` e
//      `list_contact_statuses`). Essas funções vivem só no Supabase, não neste
//      arquivo: para lê-las ou alterá-las, use Database → Functions no painel.
const { createClient } = require("@supabase/supabase-js");
// O client do Supabase monta um RealtimeClient internamente mesmo sem usarmos
// nenhum recurso de realtime, e versões recentes exigem WebSocket nativo (Node 22+).
// Em Node < 22 isso derruba createClient() com "native WebSocket not found".
// Passamos o `ws` explicitamente como transporte para funcionar em qualquer versão do Node.
const WebSocket = require("ws");

const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || "";

let _client = null;
function db() {
  if (!_client) {
    if (!SUPABASE_URL || !SUPABASE_KEY) {
      console.warn("⚠️  SUPABASE_URL / SUPABASE_SERVICE_KEY não configurados");
      return null;
    }
    _client = createClient(SUPABASE_URL, SUPABASE_KEY, {
      realtime: { transport: WebSocket },
    });
  }
  return _client;
}

function enabled() { return !!db(); }

// Valida que o valor é um UUID v4 válido antes de interpolar em filtros .or()
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function assertUUID(value, context = "id") {
  if (!value || !UUID_REGEX.test(String(value))) {
    throw new Error(`[supabase] ${context} inválido ou não é um UUID: "${value}"`);
  }
  return String(value);
}

// ── Bots ──────────────────────────────────────────────────────────────────────────────

async function listBots() {
  if (!enabled()) return [];
  let { data, error } = await db()
    .from("dops_bots")
    .select("id, name, token, username, workspace_id, color, tracking_domain, created_at")
    .order("created_at", { ascending: true });
  if (error?.code === "42703") {
    // tracking_domain ainda não existe no banco (migration não rodou) — busca sem ela.
    ({ data, error } = await db()
      .from("dops_bots")
      .select("id, name, token, username, workspace_id, color, created_at")
      .order("created_at", { ascending: true }));
  }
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

async function createBot({ name, token, username, workspace_id }) {
  if (!enabled()) return null;
  const { data, error } = await db()
    .from("dops_bots")
    .insert({ name, token, username, workspace_id: workspace_id || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function updateBot(id, { name, workspace_id, color, tracking_domain }) {
  if (!enabled()) return null;
  const updates = {}
  if (name !== undefined) updates.name = name
  if (workspace_id !== undefined) updates.workspace_id = workspace_id || null
  if (color !== undefined) updates.color = color || null
  if (tracking_domain !== undefined) updates.tracking_domain = tracking_domain || null

  const attempt = (payload) => db()
    .from("dops_bots")
    .update(payload)
    .eq("id", id)
    .select()
    .single()

  let { data, error } = await attempt(updates)
  if (error?.code === "42703") {
    // Alguma coluna opcional ainda não existe no banco (migration não rodou).
    // Em vez de falhar a edição inteira, tenta de novo só com o essencial —
    // assim nome, workspace e cor sempre são salvos.
    console.warn("⚠️ updateBot: coluna ausente no banco, salvando só o essencial:", error.message)
    const safe = {}
    if ("name" in updates) safe.name = updates.name
    if ("workspace_id" in updates) safe.workspace_id = updates.workspace_id
    if ("color" in updates) safe.color = updates.color
    ;({ data, error } = await attempt(safe))
  }
  if (error) throw error
  return data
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
  fileUrl, fileType, buttons, parseMode, leadsSource, leadsCount, ratePerSec,
  isSequence = false, sequenceSteps = null, isReengage = false, trackClicks = false,
  createdBy = null, templateId = null }) {
  if (!enabled()) return;

  // Campos base — presentes em toda campanha
  const row = {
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
  };

  // Campos de sequência — só incluídos quando necessário.
  // Se a migration ainda não foi aplicada, campanhas normais continuam funcionando.
  if (isSequence) {
    row.is_sequence    = true;
    row.sequence_steps = sequenceSteps || null;
  }

  // Marca campanhas de reengajamento (disparo só pra 'bloqueado') para que
  // sejam excluídas das métricas de sucesso/saúde — falhas esperadas de
  // contatos ainda bloqueados não devem derrubar a taxa de sucesso do bot.
  if (isReengage) {
    row.is_reengage = true;
  }

  // Rastreamento de cliques é opcional — só grava a flag quando a campanha
  // pediu explicitamente. Sem ela, os botões saem exatamente como sempre saíram.
  if (trackClicks) {
    row.track_clicks = true;
  }

  // Vincula a campanha ao template que a originou, quando aplicável — usado
  // pelo relatório de conversão por template. Opcional: sem a coluna (migration
  // não aplicada) ou sem template escolhido, a campanha é gravada normalmente.
  if (templateId) {
    row.template_id = templateId;
  }

  const { error } = await db().from("dops_campaigns").insert({ ...row, created_by: createdBy || null });
  if (error?.code === "42703") {
    // Coluna created_by e/ou template_id ainda não existe (migration não
    // aplicada) — grava sem esses campos em vez de quebrar a campanha inteira.
    console.warn("⚠️  Coluna created_by ou template_id ainda não existe em dops_campaigns — rode a migration. Gravando sem esses campos.");
    const { template_id, ...rowWithoutTemplate } = row;
    const { error: error2 } = await db().from("dops_campaigns").insert(rowWithoutTemplate);
    if (error2) console.error("❌ createCampaign:", error2.message);
    return;
  }
  if (error) console.error("❌ createCampaign:", error.message);
}

// Grava um clique de botão — fire-and-forget, nunca deve travar o redirect do usuário.
async function recordClick({ campaignId, contactId, url, buttonLabel = null }) {
  if (!enabled()) return;
  const { error } = await db().from("dops_clicks").insert({
    campaign_id: String(campaignId || ""),
    contact_id:  String(contactId  || ""),
    target_url:  url || null,
    button_label: buttonLabel || null,
  });
  if (error) console.error("❌ recordClick:", error.message);
}

// Quebra de cliques por botão, pra uma única campanha — usado sob demanda
// (ex: ao abrir o detalhe de cliques no histórico), não em toda listagem.
// Quebra de cliques por botão, pra uma única campanha — usado sob demanda
// (ex: ao abrir o detalhe de cliques no histórico), não em toda listagem.
// Usa agregação SQL (RPC) em vez de somar linhas brutas no Node — o Postgrest
// corta qualquer resposta em 1000 linhas por padrão, o que fazia campanhas
// com muitos cliques ficarem com contagem incompleta e silenciosamente errada.
async function getClickBreakdown(campaignId) {
  if (!enabled()) return { byButton: [], total: 0, unique: 0 };
  const id = String(campaignId || "");

  const [{ data: rows, error: errRows }, { data: totalsRows, error: errTotals }] = await Promise.all([
    db().rpc("get_click_breakdown", { p_campaign_id: id }),
    db().rpc("get_campaign_click_totals", { p_campaign_id: id }),
  ]);

  if (errRows)   console.error("❌ getClickBreakdown (breakdown):", errRows.message);
  if (errTotals) console.error("❌ getClickBreakdown (totals):", errTotals.message);

  const byButton = (rows || [])
    .map(r => ({ label: r.button_label, total: Number(r.total), unique: Number(r.unique_contacts) }))
    .sort((a, b) => b.total - a.total);

  const totalsRow = (totalsRows || [])[0];
  return {
    byButton,
    total:  Number(totalsRow?.total)  || 0,
    unique: Number(totalsRow?.unique_contacts) || 0,
  };
}

// Contagem de cliques por campanha — usado pra mostrar taxa de clique no histórico
// Contagem de cliques por campanha — usado pra mostrar taxa de clique no histórico.
// Retorna { [campaignId]: { total, unique } }. Usa agregação SQL (RPC) em vez de
// somar linhas brutas no Node — ver nota em getClickBreakdown sobre o corte de
// 1000 linhas do Postgrest, que aqui era ainda mais fácil de estourar por somar
// os cliques de VÁRIAS campanhas numa query só.
async function getClickCounts(campaignIds) {
  if (!enabled() || !campaignIds || campaignIds.length === 0) return {};
  const { data, error } = await db().rpc("get_click_counts_batch", { campaign_ids: campaignIds });
  if (error) { console.error("❌ getClickCounts:", error.message); return {}; }
  const result = {};
  for (const row of data || []) {
    result[row.campaign_id] = { total: Number(row.total), unique: Number(row.unique_contacts) };
  }
  return result;
}

async function updateCampaignCounters(id, { sent, failed, canceled }) {
  if (!enabled()) return;
  await db().from("dops_campaigns").update({
    sent, failed, canceled,
    updated_at: new Date().toISOString(),
  }).eq("id", id);
}

async function finalizeCampaign(id, { sent, failed, canceled, status, durationSec, canceledBy = null }) {
  if (!enabled()) return;
  const base = {
    sent, failed, canceled,
    status,
    duration_sec: durationSec,
    updated_at:   new Date().toISOString(),
  };
  // canceled_by só faz sentido quando alguém cancelou de propósito — não grava
  // nada nesse campo quando a campanha só terminou normalmente (completed/failed).
  const withAttribution = status === "canceled" && canceledBy
    ? { ...base, canceled_by: canceledBy }
    : base;
  const { error } = await db().from("dops_campaigns").update(withAttribution).eq("id", id);
  if (error?.code === "42703") {
    console.warn("⚠️  Coluna canceled_by ainda não existe em dops_campaigns — rode a migration. Gravando sem atribuição.");
    const { error: error2 } = await db().from("dops_campaigns").update(base).eq("id", id);
    if (error2) console.error("❌ finalizeCampaign:", error2.message);
    return;
  }
  if (error) console.error("❌ finalizeCampaign:", error.message);
}

// Guarda (chatId, message_id) de cada mensagem entregue por uma campanha —
// só isso permite apagar depois, já que o Telegram exige o message_id exato
// pra deletar. Se a tabela ainda não existir (migration pendente), degrada
// silenciosamente: o recurso de apagar mensagens fica indisponível, mas nada
// mais no envio é afetado.
async function insertSentMessages(campaignId, entries) {
  if (!enabled() || !entries?.length) return 0;
  const rows = entries.map(e => ({
    campaign_id: campaignId,
    chat_id:     String(e.chatId),
    message_id:  e.messageId,
  }));
  const { data, error } = await db().from("dops_sent_messages").insert(rows).select("id");
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ insertSentMessages:", error.message);
    return 0;
  }
  return (data || []).length;
}

// Usado pelo botão "Apagar mensagens dessa campanha" — traz todos os
// (chat_id, message_id) gravados pra essa campanha específica.
async function getSentMessages(campaignId) {
  if (!enabled()) return [];
  const { data, error } = await db()
    .from("dops_sent_messages")
    .select("id, chat_id, message_id")
    .eq("campaign_id", campaignId)
    .limit(200000); // bem acima de qualquer base real — evita o corte padrão do Postgrest
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ getSentMessages:", error.message);
    return [];
  }
  return data || [];
}

// Remove os registros de (chat_id, message_id) de uma campanha depois que o
// apagamento de mensagens termina — chamado pelo worker logo após
// markMessagesDeleted. Nesse ponto o detalhe por mensagem não serve mais pra
// nada (o resumo já está salvo em dops_campaigns.messages_deleted_*), então
// não faz sentido esperar a retenção geral de dias pra limpar essa tabela.
async function deleteSentMessagesForCampaign(campaignId) {
  if (!enabled()) return 0;
  const { data, error } = await db()
    .from("dops_sent_messages")
    .delete()
    .eq("campaign_id", campaignId)
    .select("id");
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ deleteSentMessagesForCampaign:", error.message);
    return 0;
  }
  return (data || []).length;
}

// Grava no histórico que as mensagens dessa campanha foram apagadas — chamado
// pelo worker assim que o último job de apagar termina (sucesso ou falha por
// item). É o que dá o respaldo visual permanente no histórico (sobrevive a
// reload e aparece pra qualquer usuário), diferente do progresso em tempo
// real, que só existe em memória no navegador de quem clicou.
async function markMessagesDeleted(campaignId, { deletedCount, failedCount, deletedBy } = {}) {
  if (!enabled()) return;
  const { error } = await db()
    .from("dops_campaigns")
    .update({
      messages_deleted_at:          new Date().toISOString(),
      messages_deleted_count:       deletedCount ?? 0,
      messages_delete_failed_count: failedCount ?? 0,
      messages_deleted_by:          deletedBy || null,
    })
    .eq("id", campaignId);
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ markMessagesDeleted:", error.message);
  }
}

async function pauseCampaign(id, pausedBy = null) {
  if (!enabled()) return;
  const base = {
    status:     "paused",
    updated_at: new Date().toISOString(),
  };
  const { error } = await db().from("dops_campaigns")
    .update(pausedBy ? { ...base, paused_by: pausedBy } : base)
    .eq("id", id);
  if (error?.code === "42703") {
    console.warn("⚠️  Coluna paused_by ainda não existe em dops_campaigns — rode a migration. Gravando sem atribuição.");
    const { error: error2 } = await db().from("dops_campaigns").update(base).eq("id", id);
    if (error2) console.error("❌ pauseCampaign:", error2.message);
    return;
  }
  if (error) console.error("❌ pauseCampaign:", error.message);
}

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

// Busca só o essencial pra decidir se o botão "Apagar mensagens" faz
// sentido numa lista de campanhas (usado pelo histórico de Agendamentos,
// que não tem essas colunas — elas vivem em dops_campaigns, não em
// dops_scheduled). Status e created_at são os mesmos usados na validação
// real da rota de apagar; os campos messages_deleted_* dão o indicador
// permanente de que já foi apagada.
async function getCampaignsSummaryByIds(ids) {
  if (!enabled() || !ids?.length) return {};
  const query = (cols) => db().from("dops_campaigns").select(cols).in("id", ids);
  const extraCols = "id, status, created_at, messages_deleted_at, messages_deleted_count, messages_delete_failed_count, messages_deleted_by";
  let { data, error } = await query(extraCols);
  if (error?.code === "42703") {
    ({ data, error } = await query("id, status, created_at"));
  }
  if (error) { console.error("❌ getCampaignsSummaryByIds:", error.message); return {}; }
  const result = {};
  for (const row of data || []) result[row.id] = row;
  return result;
}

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
  // Colunas explícitas em vez de "*" — evita puxar bot_token (nunca usado no
  // histórico) e sequence_steps (JSON grande de sequências) a cada poll da tela.
  const baseCols = `
      id, bot_id, status, type, message, caption,
      file_url, file_type, buttons, parse_mode, leads_source, leads_count,
      sent, failed, canceled, rate_per_sec, duration_sec,
      created_at, updated_at, is_reengage, track_clicks
    `;
  const query = (cols) => db().from("dops_campaigns").select(cols)
    .in("status", ["completed", "canceled", "failed"])
    .order("created_at", { ascending: false })
    .limit(limit);

  const extraCols = `created_by, canceled_by, paused_by, template_id,
      messages_deleted_at, messages_deleted_count, messages_delete_failed_count, messages_deleted_by`;

  const { data, error } = await query(`${baseCols}, ${extraCols}`);
  if (error?.code === "42703") {
    // Alguma coluna extra ainda não existe (atribuição ou apagamento de
    // mensagens) — segue mostrando o histórico sem elas.
    const { data: data2, error: error2 } = await query(baseCols);
    if (error2) console.error("❌ getCampaignHistory:", error2.message);
    return data2 || [];
  }
  if (error) console.error("❌ getCampaignHistory:", error.message);
  return data || [];
}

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

// Cliques órfãos (de campanhas já removidas pelo purge acima) ficariam
// acumulando pra sempre sem isso — mesma janela de retenção das campanhas.
async function purgeOldClicks(retentionDays = 30) {
  if (!enabled()) return 0;
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db()
    .from("dops_clicks")
    .delete()
    .lt("clicked_at", cutoff)
    .select("id");
  if (error) {
    console.error("❌ purgeOldClicks:", error.message);
    return 0;
  }
  return (data || []).length;
}

// Mesma janela de retenção das campanhas — sem isso, dops_sent_messages
// (que só existe pra permitir apagar mensagens até 48h depois do envio)
// cresceria pra sempre com registros que já passaram muito da janela útil.
async function purgeOldSentMessages(retentionDays = 30) {
  if (!enabled()) return 0;
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db()
    .from("dops_sent_messages")
    .delete()
    .lt("created_at", cutoff)
    .select("id");
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ purgeOldSentMessages:", error.message);
    return 0;
  }
  return (data || []).length;
}

// Alertas de moderação já resolvidos (banido/timeout/dispensado) não
// precisam ficar pra sempre — um registro é criado por MENSAGEM detectada,
// não por pessoa, então um grupo grande e movimentado acumula rápido sem
// isso. Alerta PENDENTE nunca é tocado aqui, não importa a idade — só quem
// resolve manualmente (painel ou botão do Telegram) decide o destino de um
// alerta pendente; apagar um sozinho pelo purge faria a pessoa flagada
// nunca ser banida/dispensada. Usa created_at (não resolved_at) de
// propósito, mesmo padrão de purgeOldCampaigns acima — garante que todo
// alerta resolvido eventualmente é limpo, mesmo um muito antigo cujo
// resolved_at nunca tenha sido gravado (coluna adicionada depois da flag em
// si já existir).
async function purgeOldModFlags(retentionDays = 30) {
  if (!enabled()) return 0;
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db()
    .from("dops_mod_flags")
    .delete()
    .neq("status", "pending")
    .lt("created_at", cutoff)
    .select("id");
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ purgeOldModFlags:", error.message);
    return 0;
  }
  return (data || []).length;
}

// Relatório de conversão por template — quantas campanhas usaram cada template,
// quantos envios/leads geraram e a taxa de clique resultante. Campanhas de
// sequência ficam de fora naturalmente: como não têm template_id (uma
// sequência tem vários passos, cada um podendo vir de um template diferente,
// então uma única coluna não representaria bem "o template usado"), o filtro
// abaixo já as exclui.
async function getTemplateReport() {
  if (!enabled()) return [];

  const { data: campaigns, error } = await db()
    .from("dops_campaigns")
    .select("id, template_id, sent, leads_count")
    .not("template_id", "is", null)
    .in("status", ["completed", "canceled", "failed"]);

  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ getTemplateReport:", error.message);
    return [];
  }
  if (!campaigns || campaigns.length === 0) return [];

  const { data: templates, error: errTpl } = await db().from("dops_templates").select("id, name");
  if (errTpl) console.error("❌ getTemplateReport (templates):", errTpl.message);
  const templateNames = {};
  for (const t of templates || []) templateNames[t.id] = t.name;

  const byTemplate = {};
  for (const c of campaigns) {
    const tid = c.template_id;
    if (!byTemplate[tid]) {
      byTemplate[tid] = {
        template_id:     tid,
        template_name:   templateNames[tid] || "Template removido",
        campaigns_count: 0,
        total_sent:      0,
        total_leads:     0,
      };
    }
    byTemplate[tid].campaigns_count += 1;
    byTemplate[tid].total_sent  += c.sent || 0;
    byTemplate[tid].total_leads += c.leads_count || 0;
  }

  const clickCounts = await getClickCounts(campaigns.map(c => c.id));
  const result = Object.values(byTemplate).map(row => {
    const clicks = campaigns
      .filter(c => c.template_id === row.template_id)
      .reduce((acc, c) => {
        const cc = clickCounts[c.id];
        if (cc) { acc.total += cc.total; acc.unique += cc.unique; }
        return acc;
      }, { total: 0, unique: 0 });
    return {
      ...row,
      total_clicks:  clicks.total,
      unique_clicks: clicks.unique,
      click_rate:    row.total_sent > 0 ? clicks.unique / row.total_sent : 0,
    };
  });

  result.sort((a, b) => b.total_sent - a.total_sent);
  return result;
}

// Agendamentos encerrados também precisam de purge — sem isso dops_scheduled
// (e os leads presos a ela) cresciam pra sempre, já que só campanhas e cliques
// eram limpos. Usa updated_at, não scheduled_at: um agendamento antigo que foi
// cancelado ontem deve continuar visível no histórico recente.
async function purgeOldScheduled(retentionDays = 30, maxPerRun = 500) {
  if (!enabled()) return 0;
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();

  const { data: candidates, error: errCand } = await db()
    .from("dops_scheduled")
    .select("id")
    .in("status", ["completed", "failed", "canceled", "done"])
    .lt("updated_at", cutoff)
    .limit(maxPerRun);
  if (errCand) { console.error("❌ purgeOldScheduled:", errCand.message); return 0; }
  if (!candidates || candidates.length === 0) return 0;

  // Séries recorrentes vivas apontam pra ocorrência-raiz via recurring_parent_id.
  // Apagar essa raiz quebraria o "cancelar série" e a projeção do calendário,
  // então preservamos qualquer id ainda referenciado por uma ocorrência ativa —
  // mesmo que a raiz em si já esteja encerrada e velha.
  const { data: activeChildren } = await db()
    .from("dops_scheduled")
    .select("recurring_parent_id")
    .in("status", ["pending", "fetching_leads", "running"])
    .not("recurring_parent_id", "is", null);
  const protectedIds = new Set((activeChildren || []).map(r => r.recurring_parent_id));

  const ids = candidates.map(c => c.id).filter(id => !protectedIds.has(id));
  if (ids.length === 0) return 0;

  // Leads primeiro: se algo falhar no meio, sobra agendamento sem leads
  // (inofensivo) em vez de leads órfãos sem dono nenhum.
  for (const id of ids) await deleteLeadsBatches(id);

  const { data, error } = await db()
    .from("dops_scheduled")
    .delete()
    .in("id", ids)
    .select("id");
  if (error) { console.error("❌ purgeOldScheduled:", error.message); return 0; }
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
  if (error?.code === "42703" && ("created_by" in fields || "template_id" in fields)) {
    // Coluna created_by e/ou template_id ainda não existe — grava sem esses
    // campos em vez de impedir a criação do agendamento inteiro.
    console.warn("⚠️  Coluna created_by ou template_id ainda não existe em dops_scheduled — rode a migration. Gravando sem esses campos.");
    const { created_by, template_id, ...withoutExtras } = fields;
    const { data: data2, error: error2 } = await db()
      .from("dops_scheduled")
      .insert(withoutExtras)
      .select()
      .single();
    if (error2) throw error2;
    return data2;
  }
  if (error) throw error;
  return data;
}

async function getPendingScheduled() {
  if (!enabled()) return [];
  // Busca até 24h no futuro para capturar registros com adiantamento configurado
  // Ex: scheduled_at = 20:00, delay_minutes = -60 → deve disparar às 19:00
  const cutoff = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db()
    .from("dops_scheduled")
    .select("*")
    .in("status", ["pending"])
    .lte("scheduled_at", cutoff)
    .order("scheduled_at", { ascending: true });
  if (error) { console.error("❌ getPendingScheduled:", error.message); return []; }
  // Filtra pelo horário efetivo de disparo
  // delay_minutes positivo = atrasa | negativo = adianta
  const nowMs = Date.now();
  return (data || []).filter(sc => {
    const delayMs = (sc.delay_minutes || 0) * 60 * 1000;
    return new Date(sc.scheduled_at).getTime() + delayMs <= nowMs;
  });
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

// Saúde das séries recorrentes — agrupa por família (raiz = recurring_parent_id
// ou o próprio id, pra quem é a raiz) e classifica cada série:
//   'ativa'     — tem alguma ocorrência pending/fetching_leads/running
//   'cancelada' — a ocorrência mais recente foi cancelada explicitamente
//   'encerrada' — chegou ao fim natural (recurrence_end_date já passou)
//   'parada'    — nenhuma ocorrência ativa, sem motivo esperado (o problema
//                 real: reagendamento falhou silenciosamente em algum ponto)
// Usado tanto pra página de saúde dos agendamentos quanto pro badge de alerta
// na barra lateral — uma série 'parada' é sempre algo a investigar.
function classifyHealth(latestStatus, hasActive, recurrenceEndDate) {
  const now = Date.now();
  if (hasActive) return "ativa";
  if (latestStatus === "canceled") return "cancelada";
  if (recurrenceEndDate && new Date(recurrenceEndDate).getTime() <= now) return "encerrada";
  return "parada";
}

// Fallback client-side caso a RPC get_schedule_series_latest ainda não tenha
// sido criada no banco (42883 — função inexistente). Continua sujeito ao
// corte de linhas do Postgrest em séries com histórico muito grande — por
// isso a RPC é o caminho correto; isto é só uma rede de segurança temporária.
async function getScheduleSeriesHealthFallback() {
  const { data, error } = await db()
    .from("dops_scheduled")
    .select("id, label, bot_username, status, scheduled_at, recurrence_type, recurrence_time, recurrence_end_date, recurring_parent_id")
    .eq("is_recurring", true)
    .order("scheduled_at", { ascending: false })
    .limit(5000);
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ getScheduleSeriesHealth (fallback):", error.message);
    return [];
  }

  const families = new Map();
  for (const row of data || []) {
    const familyId = row.recurring_parent_id || row.id;
    if (!families.has(familyId)) families.set(familyId, []);
    families.get(familyId).push(row);
  }

  const ACTIVE = new Set(["pending", "fetching_leads", "running"]);
  const result = [];
  for (const [familyId, rows] of families) {
    rows.sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at));
    const latest = rows[rows.length - 1];
    const hasActive = rows.some(r => ACTIVE.has(r.status));
    result.push({
      familyId,
      label: latest.label,
      botUsername: latest.bot_username,
      recurrenceType: latest.recurrence_type,
      recurrenceTime: latest.recurrence_time,
      lastStatus: latest.status,
      lastScheduledAt: latest.scheduled_at,
      health: classifyHealth(latest.status, hasActive, latest.recurrence_end_date),
    });
  }
  return result;
}

async function getScheduleSeriesHealth() {
  if (!enabled()) return [];

  // Agregação feita no Postgres via RPC (mesmo padrão de get_click_counts_batch):
  // pega, por família (recurring_parent_id ou o próprio id pra quem é raiz), só a
  // linha mais recente + se existe alguma ocorrência ativa — sem trazer o histórico
  // inteiro pro Node. Isso elimina de vez o corte de 1000/5000 linhas do Postgrest,
  // que voltava a acontecer em produção com séries diárias rodando há meses (24
  // séries diárias desde janeiro somam bem mais de 5000 linhas sozinhas).
  const { data, error } = await db().rpc("get_schedule_series_latest");

  if (error) {
    // 42883 = função ainda não criada no banco — usa o fallback client-side
    // até a migração (ver SQL em docs internos) ser aplicada no Supabase.
    if (error.code === "42883" || /function .* does not exist/i.test(error.message || "")) {
      return getScheduleSeriesHealthFallback();
    }
    if (!isMissingSchemaError(error)) console.error("❌ getScheduleSeriesHealth:", error.message);
    return [];
  }

  const result = (data || []).map(row => ({
    familyId: row.family_id,
    label: row.label,
    botUsername: row.bot_username,
    recurrenceType: row.recurrence_type,
    recurrenceTime: row.recurrence_time,
    lastStatus: row.status,
    lastScheduledAt: row.scheduled_at,
    health: classifyHealth(row.status, row.has_active, row.recurrence_end_date),
  }));

  // Paradas primeiro — é o que precisa de atenção.
  const ORDER = { parada: 0, ativa: 1, cancelada: 2, encerrada: 3 };
  result.sort((a, b) => (ORDER[a.health] - ORDER[b.health]) || (new Date(b.lastScheduledAt) - new Date(a.lastScheduledAt)));
  return result;
}

async function getLatestScheduledForFamily(familyId) {
  if (!enabled()) return null;
  const { data, error } = await db()
    .from("dops_scheduled")
    .select("*")
    .or(`id.eq.${familyId},recurring_parent_id.eq.${familyId}`)
    .order("scheduled_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) { console.error("❌ getLatestScheduledForFamily:", error.message); return null; }
  return data || null;
}

// Religa manualmente uma série "parada" (ver getScheduleSeriesHealth) — cria a
// próxima ocorrência a partir da última linha da família, reaproveitando a
// mesma lógica de rescheduleFromCanceled. Usado pelo botão "Reagendar agora"
// na página de Saúde; nunca roda sozinho, só quando o operador pede.
async function resumeScheduleSeries(familyId) {
  if (!enabled()) return { ok: false, error: "Banco não configurado" };
  if (!familyId || !UUID_REGEX.test(String(familyId))) return { ok: false, error: "ID inválido" };

  const sc = await getLatestScheduledForFamily(familyId);
  if (!sc) return { ok: false, error: "Série não encontrada" };
  if (!sc.is_recurring) return { ok: false, error: "Não é uma série recorrente" };
  if (["pending", "fetching_leads", "running"].includes(sc.status)) {
    return { ok: true, alreadyActive: true };
  }
  if (sc.status === "canceled") {
    return { ok: false, error: "A série foi cancelada explicitamente — crie um novo agendamento pra reativar" };
  }

  const nextAt = nextRecurrenceDate(sc.scheduled_at, sc.recurrence_type, sc.recurrence_time, sc.recurrence_days);
  if (!nextAt) return { ok: false, error: "Não foi possível calcular a próxima ocorrência" };
  if (sc.recurrence_end_date && nextAt >= new Date(sc.recurrence_end_date)) {
    return { ok: false, error: "A série já passou da data de término configurada" };
  }

  const next = await rescheduleFromCanceled(sc);
  if (!next) return { ok: false, error: "Não foi possível reagendar — veja os logs do servidor" };
  return { ok: true, scheduled: next };
}

// Descarta manualmente uma série "parada" — marca a última ocorrência como
// 'canceled' pra ela sair da lista de "parada" (vira "cancelada") e ficar
// elegível pro purge de retenção normal (purgeOldScheduled), sem apagar nada
// na hora. Usado pelo botão "Descartar" na página de Saúde.
async function dismissScheduleSeries(familyId, canceledBy = null) {
  if (!enabled()) return { ok: false, error: "Banco não configurado" };
  if (!familyId || !UUID_REGEX.test(String(familyId))) return { ok: false, error: "ID inválido" };

  const sc = await getLatestScheduledForFamily(familyId);
  if (!sc) return { ok: false, error: "Série não encontrada" };
  if (["pending", "fetching_leads", "running"].includes(sc.status)) {
    return { ok: false, error: "Série está ativa — cancele pela aba Ativos" };
  }
  if (sc.status === "canceled") return { ok: true, alreadyDismissed: true };

  await cancelScheduled(sc.id, canceledBy);
  return { ok: true };
}

// Descarta todas as séries atualmente "paradas" de uma vez — usado pelo botão
// "Descartar todas as paradas" na página de Saúde, pra não precisar clicar
// série por série quando há muitas acumuladas.
async function dismissAllStoppedSeries(canceledBy = null) {
  if (!enabled()) return { ok: false, error: "Banco não configurado", dismissed: 0 };
  const series = await getScheduleSeriesHealth();
  const stopped = series.filter(s => s.health === "parada");
  let dismissed = 0;
  const failed = [];
  for (const s of stopped) {
    const r = await dismissScheduleSeries(s.familyId, canceledBy);
    if (r.ok) dismissed++;
    else failed.push({ familyId: s.familyId, label: s.label, error: r.error });
  }
  return { ok: true, dismissed, failed };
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
  if (error) {
    console.error("❌ updateScheduledStatus:", error.message, "| status:", status, "| extra keys:", Object.keys(extra));
  }
}

async function finalizeScheduled(campaignId, campaignStatus) {
  if (!enabled()) return;
  const schedStatus = campaignStatus === "canceled" ? "canceled" : "done";

  // Busca pelo campaign_id (fluxo normal após fix)
  const { data: sc } = await db()
    .from("dops_scheduled")
    .select("id")
    .eq("campaign_id", campaignId)
    .in("status", ["running", "fetching_leads"])
    .maybeSingle();

  if (sc?.id) {
    // Caminho normal: atualiza por campaign_id
    const { error } = await db()
      .from("dops_scheduled")
      .update({ status: schedStatus, updated_at: new Date().toISOString() })
      .eq("campaign_id", campaignId)
      .in("status", ["running", "fetching_leads"]);
    if (error) console.error("❌ finalizeScheduled (by campaign_id):", error.message);
    // Limpeza dos leads dessa ocorrência SEM esperar terminar (ver comentário
    // grande na definição de deleteLeadsBatches, abaixo) — base grande demora
    // segundos a minutos pra apagar, e quem chama finalizeScheduled
    // (rescheduleAfterCampaignEnd, em worker.js) só cria a PRÓXIMA ocorrência
    // da série DEPOIS que essa função retornar. Esperando a limpeza, a série
    // ficava minutos sem nenhuma ocorrência ativa — tempo suficiente pra
    // aparecer como "parada" na Saúde por engano, mesmo a série continuando
    // normal (ela reagenda sozinha assim que a limpeza termina).
    deleteLeadsBatches(sc.id)
      .then(() => console.log(`🧹 Leads de dops_scheduled_leads removidos para schedule ${sc.id}`))
      .catch(e => console.error("❌ finalizeScheduled: erro ao limpar dops_scheduled_leads:", e.message));
    return;
  }

  // Diagnóstico: existe uma linha com esse campaign_id, só que num status
  // inesperado (ajuda a entender POR QUE a busca normal não bateu, caso isso
  // aconteça de novo — não sabemos ainda a causa raiz dessa falha pontual).
  const { data: anyMatch } = await db()
    .from("dops_scheduled")
    .select("id, status, label")
    .eq("campaign_id", campaignId)
    .maybeSingle();
  if (anyMatch) {
    console.warn(`⚠️ finalizeScheduled: agendamento ${anyMatch.id.slice(0, 8)}… ("${anyMatch.label || ''}") tem campaign_id=${campaignId.slice(0, 8)}… mas status inesperado ("${anyMatch.status}") — não foi tocado`);
    return;
  }

  // Fallback: campaign_id nunca chegou a ser gravado nessa linha (agendamentos
  // criados antes do fix, ou alguma falha pontual na gravação). Restringe os
  // candidatos ao MESMO bot da campanha em vez de pegar qualquer linha
  // running/fetching_leads do banco inteiro — a trava de lock garante só uma
  // campanha rodando por bot por vez, então isso identifica a linha certa mesmo
  // com várias séries disparando no mesmo horário (ex.: múltiplas séries "14h"
  // simultâneas, que antes podiam ser confundidas entre si por este fallback).
  const { data: campaign } = await db().from("dops_campaigns").select("bot_id").eq("id", campaignId).maybeSingle();
  const botId = campaign?.bot_id || null;
  if (!botId) {
    console.error(`❌ finalizeScheduled: sem campaign_id nem bot_id pra localizar o agendamento da campanha ${campaignId.slice(0, 8)}… — nada foi atualizado`);
    return;
  }

  const { data: running } = await db()
    .from("dops_scheduled")
    .select("id, label")
    .eq("bot_id", botId)
    .in("status", ["running", "fetching_leads"])
    .order("updated_at", { ascending: false })
    .limit(1);

  if (running && running.length > 0) {
    const fallbackId = running[0].id;
    const { error } = await db()
      .from("dops_scheduled")
      .update({ status: schedStatus, campaign_id: campaignId, updated_at: new Date().toISOString() })
      .eq("id", fallbackId);
    if (error) console.error("❌ finalizeScheduled (fallback):", error.message);
    else console.warn(`⚠️ finalizeScheduled fallback usado (por bot) — campanha=${campaignId.slice(0, 8)}… bot=${botId.slice(0, 8)}… agendamento=${fallbackId.slice(0, 8)}… label="${running[0].label || ''}"`);
    // Não espera terminar — mesmo motivo do caminho normal, acima.
    deleteLeadsBatches(fallbackId).catch(e => console.error("❌ finalizeScheduled (fallback): erro ao limpar dops_scheduled_leads:", e.message));
  } else {
    console.error(`❌ finalizeScheduled: nenhum agendamento running/fetching_leads pro bot ${botId.slice(0, 8)}… (campanha ${campaignId.slice(0, 8)}…) — nada foi atualizado`);
  }
}

async function updateScheduledOccurrence(id, body = {}) {
  if (!enabled()) return;
  const updates = { updated_at: new Date().toISOString() };

  // Suporte a camelCase (legado) e snake_case (via sanitizeSchedulePatch do server.js)

  // delay_minutes
  const delayVal = body.delayMinutes !== undefined ? body.delayMinutes : body.delay_minutes;
  if (delayVal !== undefined) updates.delay_minutes = parseInt(delayVal) || 0;

  // message_override
  const overrideVal = body.messageOverride !== undefined ? body.messageOverride : body.message_override;
  if (overrideVal !== undefined) updates.message_override = overrideVal || null;

  // label
  if (body.label !== undefined) updates.label = body.label || null;

  // scheduled_at (já vem como ISO string do sanitizeSchedulePatch)
  if (body.scheduled_at !== undefined) updates.scheduled_at = body.scheduled_at;

  // recurrence_end_date
  if (body.recurrence_end_date !== undefined) updates.recurrence_end_date = body.recurrence_end_date || null;

  // recurrence_time (ex: "08:30")
  if (body.recurrence_time !== undefined) updates.recurrence_time = body.recurrence_time || null;

  // recurrence_days (array de inteiros 0–6)
  if (body.recurrence_days !== undefined) updates.recurrence_days = body.recurrence_days;

  // buttons (array já validado pelo sanitizeSchedulePatch)
  if (body.buttons !== undefined) updates.buttons = body.buttons;

  // status (apenas valores seguros: pending | skipped | done — validado pelo sanitizeSchedulePatch)
  if (body.status !== undefined) updates.status = body.status;

  if (Object.keys(updates).length === 1) return;

  const { error } = await db().from("dops_scheduled").update(updates).eq("id", id);
  if (error) console.error("❌ updateScheduledOccurrence:", error.message);
}

async function cancelScheduled(id, canceledBy = null) {
  if (!enabled()) return;
  const base = { status: "canceled", updated_at: new Date().toISOString() };
  const { error } = await db().from("dops_scheduled")
    .update(canceledBy ? { ...base, canceled_by: canceledBy } : base)
    .eq("id", id);
  if (error?.code === "42703") {
    console.warn("⚠️  Coluna canceled_by ainda não existe em dops_scheduled — rode a migration. Gravando sem atribuição.");
    await db().from("dops_scheduled").update(base).eq("id", id);
  }
  // Um agendamento cancelado nunca vai disparar, então os leads salvos pra ele
  // (fonte CSV) viram lixo permanente — só o finalizeScheduled limpava, e ele
  // só roda quando o disparo realmente acontece. Reagendar uma recorrência não
  // reaproveita esses leads: cria uma linha nova, com id próprio.
  await deleteLeadsBatches(id);
}

async function cancelScheduledSeries(rootId, canceledBy = null) {
  if (!enabled()) return;
  // Valida UUID antes de interpolar no filtro .or() para prevenir injeção
  const safeId = assertUUID(rootId, "cancelScheduledSeries.rootId");
  const base = { status: "canceled", updated_at: new Date().toISOString() };
  const cancelQuery = (patch) => db().from("dops_scheduled")
    .update(patch)
    .or(`id.eq.${safeId},recurring_parent_id.eq.${safeId}`)
    .in("status", ["pending", "fetching_leads"])
    .select("id");

  let { data: canceled, error } = await cancelQuery(canceledBy ? { ...base, canceled_by: canceledBy } : base);
  if (error?.code === "42703") {
    console.warn("⚠️  Coluna canceled_by ainda não existe em dops_scheduled — rode a migration. Gravando sem atribuição.");
    ({ data: canceled } = await cancelQuery(base));
  }
  // Mesmo motivo do cancelScheduled: ocorrências canceladas não disparam mais,
  // então os leads salvos pra elas ficariam órfãos pra sempre.
  for (const row of canceled || []) await deleteLeadsBatches(row.id);
}

async function countActiveSchedules() {
  if (!enabled()) return 0;
  const { count } = await db()
    .from("dops_scheduled")
    .select("id", { count: "exact", head: true })
    .in("status", ["pending", "fetching_leads", "running"]);
  return count || 0;
}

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

const BRT_OFFSET_MS = 3 * 60 * 60 * 1000; // BRT = UTC-3

// Calcula a próxima ocorrência (timestamp UTC) de uma recorrência diária/semanal
// a partir do scheduled_at anterior (ISO, em UTC) e um horário em BRT (ex: "21:05").
// Função pura — sem I/O — pra ficar fácil de testar sem precisar de um Supabase de verdade.
//
// Toda a aritmética de dia é feita num referencial "BRT ingênuo": subtrai o
// deslocamento do fuso uma vez (desfazendo o que já está embutido no
// scheduled_at anterior), soma os dias, aplica a hora, e só then soma o
// deslocamento de volta — uma única vez, no final. Fazer a conta direto em
// cima do scheduled_at (já em UTC) e reaplicar "+3h" por cima causava um bug
// real: qualquer recurrence_time >= 21:00 BRT fazia a data estourar 24h duas
// vezes (uma já embutida no timestamp salvo, outra ao reaplicar a hora),
// pulando um dia inteiro da recorrência sempre que o horário caía nessa janela.
function nextRecurrenceDate(scheduledAtIso, recurrenceType, recurrenceTime, recurrenceDays) {
  const base = new Date(scheduledAtIso);
  const [h, m] = (recurrenceTime || "00:00").split(":").map(Number);
  const baseBRT = new Date(base.getTime() - BRT_OFFSET_MS);

  if (recurrenceType === "daily") {
    const candidate = new Date(baseBRT);
    candidate.setUTCDate(candidate.getUTCDate() + 1);
    candidate.setUTCHours(h, m, 0, 0);
    return new Date(candidate.getTime() + BRT_OFFSET_MS);
  }

  if (recurrenceType === "weekly") {
    const days = (recurrenceDays || []).map(Number);
    for (let i = 1; i <= 7; i++) {
      const candidate = new Date(baseBRT);
      candidate.setUTCDate(candidate.getUTCDate() + i);
      candidate.setUTCHours(h, m, 0, 0);
      if (days.includes(candidate.getUTCDay())) {
        return new Date(candidate.getTime() + BRT_OFFSET_MS);
      }
    }
  }

  return null;
}

async function rescheduleFromCanceled(sc) {
  if (!enabled() || !sc || !sc.is_recurring) return null;

  const rootId = sc.recurring_parent_id || sc.id;
  if (!rootId || !UUID_REGEX.test(String(rootId))) return null;

  const nextAt = nextRecurrenceDate(sc.scheduled_at, sc.recurrence_type, sc.recurrence_time, sc.recurrence_days);

  if (!nextAt) return null;

  // Não agenda além do end_date
  if (sc.recurrence_end_date && nextAt >= new Date(sc.recurrence_end_date)) return null;

  // Verifica se a SÉRIE foi explicitamente cancelada via "Cancelar série"
  // (cancelScheduledSeries marca todas as ocorrências futuras como 'canceled')
  // Se houver ocorrências futuras canceladas, a série foi cancelada intencionalmente
  const { data: canceledFuture } = await db()
    .from("dops_scheduled")
    .select("id")
    .or(`id.eq.${rootId},recurring_parent_id.eq.${rootId}`)
    .eq("status", "canceled")
    .neq("id", sc.id)
    .gt("scheduled_at", sc.scheduled_at)
    .limit(1);
  if (canceledFuture && canceledFuture.length > 0) {
    console.log("ℹ️ rescheduleFromCanceled: série cancelada explicitamente — não reagendando");
    return null;
  }

  // Verifica se já existe ocorrência futura pending na série (evita duplicata)
  const { data: existingFuture } = await db()
    .from("dops_scheduled")
    .select("id")
    .or(`id.eq.${rootId},recurring_parent_id.eq.${rootId}`)
    .in("status", ["pending", "fetching_leads", "running"])
    .neq("id", sc.id)  // exclui o registro recém-cancelado
    .gt("scheduled_at", sc.scheduled_at)  // apenas futuros após o cancelado
    .limit(1);
  if (existingFuture && existingFuture.length > 0) return null;

  const { data, error } = await db().from("dops_scheduled").insert({
    bot_id:              sc.bot_id,
    bot_token:           sc.bot_token,
    bot_username:        sc.bot_username,
    label:               sc.label,
    type:                sc.type,
    message:             sc.message,
    file_url:            sc.file_url,
    file_type:           sc.file_type,
    buttons:             sc.buttons,
    leads_source:        sc.leads_source,
    list_id:             sc.list_id || null,
    contact_status:      sc.contact_status || null,
    leads_count:         sc.leads_count,
    rate_per_sec:        sc.rate_per_sec,
    status:              "pending",
    scheduled_at:        nextAt.toISOString(),
    is_recurring:        true,
    recurrence_type:     sc.recurrence_type,
    recurrence_time:     sc.recurrence_time,
    recurrence_days:     sc.recurrence_days,
    recurrence_end_date: sc.recurrence_end_date,
    recurring_parent_id: rootId,
    delay_minutes:       0,
    message_override:    null,
    track_clicks:        sc.track_clicks || false,
  }).select().single();

  if (error) { console.error("❌ rescheduleFromCanceled:", error.message); return null; }
  console.log("✅ rescheduleFromCanceled: próxima ocorrência criada:", data?.id, "em", nextAt.toISOString());
  return data;
}

async function rescheduleIfRecurring(campaignId) {
  if (!enabled()) return null;

  // Busca pelo campaign_id — sem filtro de status pois finalizeScheduled
  // já pode ter mudado para 'done'/'completed' antes desta chamada
  let { data: sc } = await db()
    .from("dops_scheduled")
    .select("*")
    .eq("campaign_id", campaignId)
    .maybeSingle();

  // Fallback: campaign_id null — busca pelo mais recente finalizado agora
  if (!sc) {
    const { data: fallback } = await db()
      .from("dops_scheduled")
      .select("*")
      .in("status", ["done", "completed", "running", "fetching_leads"])
      .eq("is_recurring", true)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    sc = fallback || null;
  }

  if (!sc || !sc.is_recurring) return null;
  if (sc.status === 'canceled') return null; // não reagenda série cancelada
  const nextAt = nextRecurrenceDate(sc.scheduled_at, sc.recurrence_type, sc.recurrence_time, sc.recurrence_days);
  if (!nextAt) return null;

  // Verifica end_date com nextAt — não com scheduled_at (seria um ciclo antes do esperado)
  if (sc.recurrence_end_date && nextAt >= new Date(sc.recurrence_end_date)) return null;

  const rootId = sc.recurring_parent_id || sc.id;

  // Valida formato UUID manualmente sem lançar exceção
  if (!rootId || !UUID_REGEX.test(String(rootId))) {
    console.error("❌ rescheduleIfRecurring: rootId inválido:", rootId, "| sc.id:", sc.id, "| sc.recurring_parent_id:", sc.recurring_parent_id);
    return null;
  }
  const safeRootId = String(rootId);

  const { data: existing } = await db()
    .from("dops_scheduled")
    .select("id")
    .eq("scheduled_at", nextAt.toISOString())
    .or(`id.eq.${safeRootId},recurring_parent_id.eq.${safeRootId}`)
    .in("status", ["pending", "fetching_leads", "running"])
    .limit(1);
  if (existing && existing.length > 0) return null;

  // Sem checagem de SCHEDULE_LIMIT aqui de propósito: essa constante é o teto de
  // agendamentos que um humano pode CRIAR manualmente pela API (api/server.js),
  // pensado pra evitar que alguém acumule uma fila gigante sem querer. Reagendar
  // uma série recorrente é diferente — é 1-pra-1, sempre troca a ocorrência que
  // acabou de terminar pela próxima, nunca aumenta o total de agendamentos ativos.
  // Aplicar o mesmo teto aqui bloqueava TODAS as séries recorrentes assim que o
  // total de agendamentos ativos (recorrentes + avulsos) cruzasse o limite manual
  // — foi exatamente isso que fez as 24 séries pararem ao mesmo tempo em produção.
  // rescheduleFromCanceled (cancelamento/falha) nunca teve esse teto, por isso
  // só esse caminho (conclusão normal) travava.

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
      list_id:              sc.list_id || null,
      contact_status:       sc.contact_status || null,
      leads_count:          sc.leads_count,
      rate_per_sec:         sc.rate_per_sec,
      status:               "pending",
      scheduled_at:         nextAt.toISOString(),
      delay_minutes:        0,  // delay não se propaga para próximas ocorrências
      is_recurring:         true,
      recurrence_type:      sc.recurrence_type,
      recurrence_time:      sc.recurrence_time,
      recurrence_days:      sc.recurrence_days,
      recurrence_end_date:  sc.recurrence_end_date,
      recurring_parent_id:  safeRootId,
      message_override:     null,
      track_clicks:         sc.track_clicks || false,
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

// Apaga os leads já consumidos de uma ocorrência que acabou de terminar — só
// limpeza, nada depende do resultado. Base grande (dezenas/centenas de
// milhares de leads) pode levar segundos a minutos pra apagar numa exclusão
// só; por isso finalizeScheduled (acima) NUNCA espera essa função terminar —
// só dispara e segue. Se isso voltar a ser `await`ado, uma série recorrente
// grande fica minutos sem nenhuma ocorrência ativa entre o fim de uma e o
// início da próxima, aparecendo como "parada" na Saúde por engano (bug
// 2026-08, reagendava sozinha segundos/minutos depois, mas a Saúde não
// atualiza sozinha — só mostra "parada" até alguém entrar na aba de novo).
async function deleteLeadsBatches(scheduleId) {
  if (!enabled()) return;
  await db().from("dops_scheduled_leads").delete().eq("schedule_id", scheduleId);
}

// ── Métricas do Dashboard ─────────────────────────────────────────────────────────────────

async function getWorkspaceHealth() {
  if (!enabled()) return [];

  const [{ data: bots }, { data: campaigns }] = await Promise.all([
    db().from("dops_bots").select("id, username, name, workspace_id").not("workspace_id", "is", null),
    db().from("dops_campaigns")
      .select("bot_id, sent, failed, is_reengage")
      .in("status", ["completed", "canceled", "failed"])
      .gte("created_at", new Date(Date.now() - 30 * 86400000).toISOString()),
  ]);

  const botToWs = new Map((bots || []).map(b => [b.id, { workspace_id: b.workspace_id, label: b.username || b.name }]));
  const wsStats = new Map();

  for (const c of campaigns || []) {
    if (c.is_reengage) continue; // reengajamento não deve derrubar a taxa de sucesso
    const info = botToWs.get(c.bot_id);
    if (!info) continue;
    const key = info.workspace_id;
    const cur = wsStats.get(key) || { workspace_id: key, label: info.label, sent: 0, failed: 0, total: 0, bloqueado: 0 };
    cur.sent   += c.sent   || 0;
    cur.failed += c.failed || 0;
    wsStats.set(key, cur);
  }

  // Contagem por status via RPC (agrupada no banco) — evita o limite de 1000
  // linhas do client do Supabase ao puxar dops_contacts inteira.
  await Promise.all(
    Array.from(wsStats.keys()).map(async wsId => {
      const cur = wsStats.get(wsId);
      const statuses = await listContactStatuses(wsId);
      cur.total = statuses.reduce((s, r) => s + r.total, 0);
      cur.bloqueado = statuses.find(r => r.status === "bloqueado")?.total || 0;
    })
  );

  return Array.from(wsStats.values())
    .map(w => ({
      workspace_id:  w.workspace_id,
      label:         w.label,
      successRate:   (w.sent + w.failed) > 0 ? Math.round((w.sent / (w.sent + w.failed)) * 100) : null,
      blockRate:     w.total > 0 ? Math.round((w.bloqueado / w.total) * 100) : null,
      blockedCount:  w.bloqueado,
      sent:          w.sent,
      failed:        w.failed,
      totalContacts: w.total,
    }))
    .filter(w => w.successRate !== null || w.blockRate !== null)
    .sort((a, b) => (b.successRate || 0) - (a.successRate || 0));
}

// Últimos N dias de enviados/falhas por dia — usado no sparkline dos cards
// do Dashboard. Filtra por data (não por linha), então não corre risco do
// corte de 1000 linhas do Postgrest mesmo se o volume diário crescer muito —
// uma semana de campanhas nunca chega perto do limit(5000) usado aqui.
async function getDailyTrend(days = 7) {
  if (!enabled()) return [];
  const since = new Date();
  since.setUTCDate(since.getUTCDate() - (days - 1));
  since.setUTCHours(0, 0, 0, 0);

  const { data, error } = await db()
    .from("dops_campaigns")
    .select("created_at, sent, failed, is_reengage")
    .gte("created_at", since.toISOString())
    .limit(5000);
  if (error) { console.error("❌ getDailyTrend:", error.message); return []; }

  const byDay = new Map();
  for (const c of data || []) {
    if (c.is_reengage) continue;
    const dayKey = new Date(c.created_at).toISOString().slice(0, 10);
    if (!byDay.has(dayKey)) byDay.set(dayKey, { day: dayKey, sent: 0, failed: 0 });
    const entry = byDay.get(dayKey);
    entry.sent += c.sent || 0;
    entry.failed += c.failed || 0;
  }

  const result = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - i);
    const key = d.toISOString().slice(0, 10);
    result.push(byDay.get(key) || { day: key, sent: 0, failed: 0 });
  }
  return result;
}

async function getDashboardStats() {
  if (!enabled()) return {};
  // BRT = UTC-3 — "hoje" começa às 03:00 UTC (00:00 BRT)
  const today = new Date();
  today.setUTCHours(3, 0, 0, 0);
  // Se ainda não passou das 03:00 UTC (antes da meia-noite BRT), volta um dia
  if (new Date() < today) today.setUTCDate(today.getUTCDate() - 1);

  const [
    campaignsRes,
    scheduledRes,
    botsRes,
    recentRes,
    nextSchedRes,
    allTimeRes,
    dailyTrend,
  ] = await Promise.all([
    db().from("dops_campaigns")
      .select("id, sent, failed, status, created_at, type, duration_sec, leads_count, is_reengage")
      .gte("created_at", today.toISOString()),

    db().from("dops_scheduled")
      .select("id, status")
      .in("status", ["pending", "running", "fetching_leads"]),

    db().from("dops_bots")
      .select("id", { count: "exact", head: true }),

    db().from("dops_campaigns")
      .select("id, sent, failed, status, created_at, type, duration_sec, leads_count, message")
      .in("status", ["completed", "canceled", "failed"])
      .order("created_at", { ascending: false })
      .limit(5),

    db().from("dops_scheduled")
      .select("id, label, scheduled_at, leads_count, bot_username, is_recurring, recurrence_type")
      .eq("status", "pending")
      .order("scheduled_at", { ascending: true })
      .limit(4),

    // Agregação feita NO BANCO via RPC — antes isso puxava a coluna "sent" de
    // TODA campanha completada já existente (sem limite) e somava no JS.
    // Conforme o histórico cresce, aquilo ficava mais pesado a cada refresh
    // do Dashboard. A função SQL soma direto no Postgres e retorna 1 número.
    db().rpc("get_total_sent_completed"),

    getDailyTrend(7),
  ]);

  const todayCampaigns = campaignsRes.data || [];
  // Campanhas de reengajamento (só 'bloqueado') ficam fora do cálculo de sucesso —
  // falha esperada de quem ainda não desbloqueou não deve puxar a métrica pra baixo.
  const metricsCampaigns = todayCampaigns.filter(c => !c.is_reengage);
  const totalSent      = metricsCampaigns.reduce((a, c) => a + (c.sent   || 0), 0);
  const totalFailed    = metricsCampaigns.reduce((a, c) => a + (c.failed || 0), 0);
  const successRate    = (totalSent + totalFailed) > 0
    ? Math.round((totalSent / (totalSent + totalFailed)) * 100)
    : null;
  // allTimeRes.data vem como [{ get_total_sent_completed: N }] de uma função RPC escalar
  const totalSentAllTime = Number(allTimeRes.data) || 0;

  return {
    todayCampaigns:    todayCampaigns.length,
    todaySent:         totalSent,
    todayFailed:       totalFailed,
    successRate,
    activeSchedules:   (scheduledRes.data || []).length,
    totalBots:         botsRes.count || 0,
    totalSentAllTime,
    recentCampaigns:   recentRes.data  || [],
    nextScheduledList: nextSchedRes.data || [],
    dailyTrend,
  };
}

// ── Templates de mensagem ─────────────────────────────────────────────────────────────────

async function listTemplates(botId) {
  if (!enabled()) return [];
  const baseCols = "id, name, file_type, message, file_url, buttons, bot_id, created_at";

  function buildQuery(cols) {
    let q = db().from("dops_templates").select(cols).order("created_at", { ascending: false });
    if (botId) {
      // Valida UUID antes de interpolar no filtro .or() para prevenir injeção
      const safeBotId = assertUUID(botId, "listTemplates.botId");
      q = q.or(`bot_id.eq.${safeBotId},bot_id.is.null`);
    }
    return q;
  }

  const { data, error } = await buildQuery(`${baseCols}, created_by`);
  if (error?.code === "42703") {
    // Coluna created_by ainda não existe — lista normalmente sem ela.
    const { data: data2, error: error2 } = await buildQuery(baseCols);
    if (error2) throw error2;
    return data2 || [];
  }
  if (error) throw error;
  return data || [];
}

async function saveTemplate({ name, file_type, message, file_url, buttons, bot_id, createdBy = null }) {
  if (!enabled()) return null;
  const row = {
    name:      name || "Sem nome",
    file_type: file_type || "text",
    message:   message || "",
    file_url:  file_url || null,
    buttons:   buttons || [],
    bot_id:    bot_id  || null,
  };
  const { data, error } = await db().from("dops_templates")
    .insert({ ...row, created_by: createdBy || null })
    .select()
    .single();
  if (error?.code === "42703") {
    console.warn("⚠️  Coluna created_by ainda não existe em dops_templates — rode a migration. Gravando sem atribuição.");
    const { data: data2, error: error2 } = await db().from("dops_templates").insert(row).select().single();
    if (error2) throw error2;
    return data2;
  }
  if (error) throw error;
  return data;
}

// Edição in-place, preservando o id. Antes a tela de templates "editava"
// fazendo delete + create, o que gerava um id novo — e como dops_campaigns
// referencia template_id com ON DELETE SET NULL, cada edição apagava
// silenciosamente o vínculo de todas as campanhas antigas, zerando o
// histórico daquele template no relatório de conversão.
async function updateTemplate(id, { name, file_type, message, file_url, buttons, bot_id }) {
  if (!enabled()) return null;
  const { data, error } = await db().from("dops_templates")
    .update({
      name:      name || "Sem nome",
      file_type: file_type || "text",
      message:   message || "",
      file_url:  file_url || null,
      buttons:   buttons || [],
      bot_id:    bot_id  || null,
    })
    .eq("id", id)
    .select()
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function deleteTemplate(id) {
  if (!enabled()) return;
  const { error } = await db().from("dops_templates").delete().eq("id", id);
  if (error) throw error;
}

// ── Links salvos (URLs com UTM/btag prontas, isoladas por bot) ───────────────────────────
// Mesmo padrão do listTemplates: sem botId retorna todos; com botId, retorna os
// vinculados àquele bot + os globais (bot_id null). Tolerante à tabela ainda não
// existir (42P01) — nesse caso simplesmente não há links pra sugerir ainda.
async function listLinks(botId) {
  if (!enabled()) return [];
  let q = db().from("dops_links").select("id, name, url, bot_id, created_at").order("created_at", { ascending: false });
  if (botId) {
    const safeBotId = assertUUID(botId, "listLinks.botId");
    q = q.or(`bot_id.eq.${safeBotId},bot_id.is.null`);
  }
  const { data, error } = await q;
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ listLinks:", error.message);
    return [];
  }
  return data || [];
}

async function createLink({ name, url, bot_id, createdBy = null }) {
  if (!enabled()) return null;
  const row = { name: name || "Sem nome", url: url || "", bot_id: bot_id || null };
  const { data, error } = await db().from("dops_links")
    .insert({ ...row, created_by: createdBy || null })
    .select()
    .single();
  if (error?.code === "42703") {
    const { data: data2, error: error2 } = await db().from("dops_links").insert(row).select().single();
    if (error2) throw error2;
    return data2;
  }
  if (error) throw error;
  return data;
}

async function updateLink(id, { name, url, bot_id }) {
  if (!enabled()) return null;
  const updates = {};
  if (name !== undefined) updates.name = name;
  if (url  !== undefined) updates.url  = url;
  if (bot_id !== undefined) updates.bot_id = bot_id || null;
  const { data, error } = await db().from("dops_links").update(updates).eq("id", id).select().single();
  if (error) throw error;
  return data;
}

async function deleteLink(id) {
  if (!enabled()) return;
  const { error } = await db().from("dops_links").delete().eq("id", id);
  if (error) throw error;
}

// ── Listas (bases de leads persistidas) ──────────────────────────────────────────────────

/**
 * Lista todas as listas de leads.
 * Retorna: id, name, leads_count, created_at
 */
async function listLists() {
  if (!enabled()) return [];
  const { data, error } = await db()
    .from("dops_lists")
    .select("id, name, bot_id, leads_count, created_at")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data || [];
}

/**
 * Retorna uma lista pelo id.
 * Retorna: id, name, leads_count, created_at
 */
async function getList(id) {
  if (!enabled()) return null;
  const { data, error } = await db()
    .from("dops_lists")
    .select("id, name, leads_count, created_at")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/**
 * Cria uma nova lista (sem leads ainda).
 * @param {string} name - Nome da lista
 * @param {string|null} botId - UUID do bot associado (opcional)
 */
async function createList({ name, botId = null }) {
  if (!enabled()) return null;
  const { data, error } = await db()
    .from("dops_lists")
    .insert({ name, leads_count: 0, bot_id: botId || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

/**
 * Insere leads em lote numa lista.
 * leads = array de objetos { user_id, first_name } vindos do parseListCsv.
 * Insere em chunks de 1000 e atualiza o contador leads_count ao final com o total real.
 * Retorna total inserido.
 *
 * FIX: a versão anterior passava `inserted` (tamanho do último chunk) ao invés do
 * acumulado total para o UPDATE de leads_count, fazendo o contador ficar errado
 * para qualquer lista com mais de 1000 leads.
 */
async function insertListLeads(listId, leads) {
  if (!enabled()) return 0;
  const CHUNK = 1000;
  let totalInserted = 0;
  for (let i = 0; i < leads.length; i += CHUNK) {
    const chunk = leads.slice(i, i + CHUNK).map(lead => ({
      list_id:    listId,
      user_id:    String(lead.user_id || lead.id || lead),
      first_name: String(lead.first_name || lead.name || ""),
    }));
    const { error } = await db().from("dops_list_leads").insert(chunk);
    if (error) {
      console.error(`❌ insertListLeads chunk ${i}:`, error.message);
      throw error;
    }
    totalInserted += chunk.length;
  }
  // FIX: usa totalInserted (acumulado) e não o tamanho do último chunk
  await db().from("dops_lists").update({ leads_count: totalInserted }).eq("id", listId);
  return totalInserted;
}

// Busca os contact_id únicos que clicaram numa campanha (opcionalmente só
// num botão específico). Paginado em blocos de 1000 — mesma precaução do
// fix de contagem de cliques, evita o corte silencioso do Postgrest.
async function getClickContactIds(campaignId, buttonLabel = null) {
  if (!enabled()) return [];
  const ids = new Set();
  const PAGE = 1000;
  let from = 0;
  while (true) {
    let q = db().from("dops_clicks").select("contact_id").eq("campaign_id", String(campaignId || ""));
    if (buttonLabel) q = q.eq("button_label", buttonLabel);
    const { data, error } = await q.range(from, from + PAGE - 1);
    if (error) { console.error("❌ getClickContactIds:", error.message); break; }
    for (const row of data || []) ids.add(row.contact_id);
    if (!data || data.length < PAGE) break;
    from += PAGE;
  }
  return Array.from(ids);
}

// Cria uma lista nova a partir de quem clicou numa campanha (opcionalmente só
// num botão). Tenta enriquecer com first_name via dops_contacts — nem sempre
// disponível (depende da origem do disparo original), fica em branco se não achar.
async function createListFromClicks({ campaignId, buttonLabel = null, name, botId = null }) {
  if (!enabled()) return { list: null, count: 0 };
  const contactIds = await getClickContactIds(campaignId, buttonLabel);
  if (!contactIds.length) return { list: null, count: 0 };

  const numericIds = contactIds.map(id => parseInt(id)).filter(n => !isNaN(n));
  let nameMap = new Map();
  if (numericIds.length > 0) {
    const { data: contactRows, error } = await db()
      .from("dops_contacts")
      .select("user_id, first_name")
      .in("user_id", numericIds);
    if (error) console.error("❌ createListFromClicks (lookup nomes):", error.message);
    nameMap = new Map((contactRows || []).map(c => [String(c.user_id), c.first_name || ""]));
  }

  const list = await createList({ name, botId });
  const leads = contactIds.map(id => ({ user_id: id, first_name: nameMap.get(String(id)) || "" }));
  const inserted = await insertListLeads(list.id, leads);
  return { list, count: inserted };
}

/**
 * Carrega todos os leads de uma lista (paginado internamente em blocos de 5000).
 * Retorna array de objetos { id, first_name } — formato compatível com enqueueCampaign.
 */
async function loadListLeads(listId) {
  if (!enabled()) return [];
  // PAGE=1000 pois o Supabase limita 1000 linhas por query por padrão.
  // Com PAGE>1000, data.length sempre seria < PAGE na última página real,
  // fazendo o loop quebrar cedo e perder leads.
  const PAGE = 1000;
  let page = 0;
  let all = [];
  while (true) {
    const { data, error } = await db()
      .from("dops_list_leads")
      .select("user_id, first_name")
      .eq("list_id", listId)
      .range(page * PAGE, (page + 1) * PAGE - 1)
      .order("id", { ascending: true });
    if (error) { console.error("❌ loadListLeads:", error.message); break; }
    if (!data || data.length === 0) break;
    all = all.concat(data.map(r => ({ id: r.user_id, first_name: r.first_name || "" })));
    if (page % 50 === 0 && page > 0) console.log(`📋 loadListLeads: ${all.length} leads carregados...`);
    if (data.length < PAGE) break;
    page++;
  }
  console.log(`✅ loadListLeads: ${all.length} leads totais para lista ${listId}`);
  return all;
}

/**
 * Carrega uma página de leads de uma lista (para preview paginado na UI).
 * Retorna array de objetos { id, first_name }.
 */
async function loadListLeadsPage(listId, page = 0, pageSize = 5000) {
  if (!enabled()) return [];
  const { data, error } = await db()
    .from("dops_list_leads")
    .select("user_id, first_name")
    .eq("list_id", listId)
    .range(page * pageSize, (page + 1) * pageSize - 1)
    .order("id", { ascending: true });
  if (error) { console.error("❌ loadListLeadsPage:", error.message); return []; }
  return (data || []).map(r => ({ user_id: r.user_id, first_name: r.first_name || "" }));
}

/** Remove uma lista e seus leads (CASCADE no banco). */
async function deleteList(id) {
  if (!enabled()) return;
  const { error } = await db().from("dops_lists").delete().eq("id", id);
  if (error) throw error;
}

/** Conta leads de uma lista diretamente na tabela de leads. */
async function countListLeads(listId) {
  if (!enabled()) return 0;
  const { count, error } = await db()
    .from("dops_list_leads")
    .select("id", { count: "exact", head: true })
    .eq("list_id", listId);
  if (error) return 0;
  return count || 0;
}


async function getScheduledByDate(parentId, scheduledAt) {
  if (!enabled()) return null;
  const { data } = await db()
    .from("dops_scheduled")
    .select("id, status")
    .eq("scheduled_at", new Date(scheduledAt).toISOString())
    .or(`id.eq.${parentId},recurring_parent_id.eq.${parentId}`)
    .limit(1)
    .maybeSingle();
  return data || null;
}

async function createSkippedOccurrence(sc, scheduledAt) {
  if (!enabled()) return;
  const rootId = sc.recurring_parent_id || sc.id;
  const { error } = await db().from("dops_scheduled").insert({
    bot_id:              sc.bot_id,
    bot_token:           sc.bot_token,
    bot_username:        sc.bot_username,
    label:               sc.label,
    type:                sc.type,
    message:             sc.message,
    file_url:            sc.file_url,
    file_type:           sc.file_type,
    buttons:             sc.buttons,
    leads_source:        sc.leads_source,
    list_id:             sc.list_id || null,
    leads_count:         sc.leads_count,
    rate_per_sec:        sc.rate_per_sec,
    status:              "skipped",
    scheduled_at:        new Date(scheduledAt).toISOString(),
    is_recurring:        true,
    recurrence_type:     sc.recurrence_type,
    recurrence_time:     sc.recurrence_time,
    recurrence_days:     sc.recurrence_days,
    recurrence_end_date: sc.recurrence_end_date,
    recurring_parent_id: rootId,
    delay_minutes:       0,
    message_override:    null,
  });
  if (error) throw new Error(error.message);
}

async function getScheduled(id) {
  if (!enabled()) return null;
  const { data } = await db()
    .from("dops_scheduled")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  return data || null;
}

// ── Contatos (CRM externo) ─────────────────────────────────────────────────────────────────

async function listWorkspaces() {
  if (!enabled()) return [];
  // Busca workspaces distintos que têm contatos na tabela dops_contacts
  const { data, error } = await db()
    .from("dops_contacts")
    .select("workspace_id")
    .order("workspace_id", { ascending: true });
  if (error) { console.error("❌ listWorkspaces:", error.message); return []; }
  // Deduplica no JS pois o Supabase PostgREST não suporta SELECT DISTINCT diretamente
  const seen = new Set();
  return (data || [])
    .map(r => r.workspace_id)
    .filter(id => { if (seen.has(id)) return false; seen.add(id); return true; });
}

async function countContacts(workspaceId, statuses = null) {
  if (!enabled()) return 0;
  // statuses: array de strings ou null (null = todos exceto bloqueado)
  let query = db()
    .from("dops_contacts")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", parseInt(workspaceId));
  if (statuses && statuses.length > 0) {
    query = query.in("status", statuses);
  } else {
    query = query.neq("status", "bloqueado");
  }
  const { count, error } = await query;
  if (error) throw new Error(error.message);
  return count || 0;
}

async function upsertContacts(rows) {
  if (!enabled()) return 0;
  const CHUNK = 500; // menor para evitar timeout no RPC com payload grande
  let upserted = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    // Supabase serializa o array para jsonb automaticamente — não usar JSON.stringify
    const { data, error } = await db().rpc("upsert_contacts_safe", {
      p_contacts: chunk,
    });
    if (error) {
      console.error(`❌ upsertContacts chunk ${i}–${i + chunk.length}:`, error.message);
      throw new Error(error.message);
    }
    upserted += data || chunk.length;
  }
  return upserted;
}

async function updateContactStatus(workspaceId, userId, status) {
  if (!enabled()) return;
  const { error } = await db()
    .from("dops_contacts")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("user_id", parseInt(userId))
    .eq("workspace_id", parseInt(workspaceId));
  if (error) throw new Error(error.message);
}

async function listContacts(workspaceId, { status, limit = 100, offset = 0 } = {}) {
  if (!enabled()) return [];
  let query = db()
    .from("dops_contacts")
    .select("id, user_id, first_name, status, created_at, updated_at")
    .eq("workspace_id", parseInt(workspaceId))
    .order("created_at", { ascending: false })
    .range(parseInt(offset), parseInt(offset) + parseInt(limit) - 1);
  if (status) query = query.eq("status", status);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data || [];
}

/**
 * Carrega todos os contatos de um workspace para disparo (paginado em blocos de 1000).
 * FIX: a versão anterior fazia uma única query sem .range(), sendo truncada pelo
 * limite padrão do Supabase de 1000 linhas — causando disparos para no máximo 1000 leads.
 * Agora pagina corretamente até carregar todos os contatos disponíveis.
 */
async function loadContactLeads(workspaceId, statuses = null) {
  if (!enabled()) return [];
  if (!workspaceId) throw new Error("workspace_id obrigatório para carregar contatos");

  const PAGE = 1000;
  let page = 0;
  let all = [];

  while (true) {
    let query = db()
      .from("dops_contacts")
      .select("user_id, first_name")
      .eq("workspace_id", parseInt(workspaceId))
      .range(page * PAGE, (page + 1) * PAGE - 1)
      .order("id", { ascending: true });

    // statuses: array → usa .in() (permite buscar até "bloqueado" explicitamente);
    // null → comportamento original, exclui bloqueado
    if (statuses && statuses.length > 0) {
      query = query.in("status", statuses);
    } else {
      query = query.neq("status", "bloqueado");
    }

    const { data, error } = await query;
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;

    all = all.concat(data.map(r => ({ id: String(r.user_id), first_name: r.first_name || "" })));
    if (data.length < PAGE) break;
    page++;
  }

  return all;
}

async function restoreContactsFromBlocked(userIds, workspaceId) {
  if (!enabled() || !userIds.length) return 0;
  const { data, error } = await db().rpc("restore_contacts_from_blocked", {
    p_user_ids: userIds.map(id => parseInt(id)),
    p_workspace_id: parseInt(workspaceId),
  });
  if (error) { console.error("❌ restoreContactsFromBlocked:", error.message); return 0; }
  return data || 0;
}

async function listContactStatuses(workspaceId) {
  if (!enabled()) return [];
  const { data, error } = await db().rpc("list_contact_statuses", {
    p_workspace_id: parseInt(workspaceId),
  });
  if (error) { console.error("❌ listContactStatuses:", error.message); return []; }
  return (data || []).map(r => ({ status: r.status, total: Number(r.total) }));
}

// ── Teste A/B de copy ──────────────────────────────────────────────────────────
// Variantes rodam sequencialmente no mesmo bot — cada uma é uma campanha comum
// (dops_campaigns) marcada com ab_test_id/ab_variant, reaproveitando 100% do
// pipeline normal de disparo. Este módulo só orquestra QUANDO cada uma começa.

// Cria o registro pai do teste. `variants` é metadata leve (sem leads, que vão
// em dops_ab_test_leads separadamente — mesmo padrão de dops_scheduled_leads).
async function createAbTest({ id, botId, label, variants, ratePerSec }) {
  if (!enabled()) return;
  const { error } = await db().from("dops_ab_tests").insert({
    id, bot_id: botId, label: label || null,
    variants, rate_per_sec: ratePerSec || null,
    status: "running", current_variant_index: 0,
  });
  if (error) console.error("❌ createAbTest:", error.message);
}

// Guarda os leads de uma variante que ainda não começou.
async function storeAbTestVariantLeads(abTestId, variant, leads) {
  if (!enabled()) return;
  const { error } = await db().from("dops_ab_test_leads").insert({
    ab_test_id: abTestId, variant, leads,
  });
  if (error) console.error("❌ storeAbTestVariantLeads:", error.message);
}

// Busca (e não remove ainda) os leads pendentes de uma variante específica.
async function getAbTestVariantLeads(abTestId, variant) {
  if (!enabled()) return null;
  const { data, error } = await db()
    .from("dops_ab_test_leads")
    .select("id, leads")
    .eq("ab_test_id", abTestId)
    .eq("variant", variant)
    .maybeSingle();
  if (error) { console.error("❌ getAbTestVariantLeads:", error.message); return null; }
  return data;
}

// Remove os leads já consumidos (a variante já foi enfileirada)
async function deleteAbTestVariantLeads(rowId) {
  if (!enabled()) return;
  const { error } = await db().from("dops_ab_test_leads").delete().eq("id", rowId);
  if (error) console.error("❌ deleteAbTestVariantLeads:", error.message);
}

// Vincula uma campanha já criada (via createCampaign normal) ao teste A/B —
// update leve, só nesses 2 campos, sem duplicar a lógica de createCampaign.
async function linkCampaignToAbTest(campaignId, abTestId, variant) {
  if (!enabled()) return;
  const { error } = await db().from("dops_campaigns")
    .update({ ab_test_id: abTestId, ab_variant: variant })
    .eq("id", campaignId);
  if (error) console.error("❌ linkCampaignToAbTest:", error.message);
}

async function getAbTest(id) {
  if (!enabled()) return null;
  const { data, error } = await db().from("dops_ab_tests").select("*").eq("id", id).maybeSingle();
  if (error) { console.error("❌ getAbTest:", error.message); return null; }
  return data;
}

// Testes rodando (pra o cron de avanço encontrar qual precisa seguir pra próxima variante)
async function getRunningAbTests() {
  if (!enabled()) return [];
  const { data, error } = await db().from("dops_ab_tests").select("*").eq("status", "running");
  if (error) { console.error("❌ getRunningAbTests:", error.message); return []; }
  return data || [];
}

async function advanceAbTest(id, nextIndex) {
  if (!enabled()) return;
  const { error } = await db().from("dops_ab_tests")
    .update({ current_variant_index: nextIndex, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) console.error("❌ advanceAbTest:", error.message);
}

async function completeAbTest(id) {
  if (!enabled()) return;
  const { error } = await db().from("dops_ab_tests")
    .update({ status: "completed", updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) console.error("❌ completeAbTest:", error.message);
}

// Lista de testes pra tela — com um resumo leve por variante (sem cliques ainda,
// isso é buscado à parte só quando o detalhe é aberto)
async function listAbTests(limit = 30) {
  if (!enabled()) return [];
  const { data, error } = await db()
    .from("dops_ab_tests")
    .select("id, bot_id, label, status, current_variant_index, variants, created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) { console.error("❌ listAbTests:", error.message); return []; }
  return data || [];
}

// Detalhe de um teste: campanhas-variante reais com sent/failed/click_count
async function getAbTestDetail(id) {
  if (!enabled()) return null;
  const test = await getAbTest(id);
  if (!test) return null;
  const { data: campaigns, error } = await db()
    .from("dops_campaigns")
    .select("id, ab_variant, status, sent, failed, leads_count, created_at, duration_sec")
    .eq("ab_test_id", id)
    .order("ab_variant", { ascending: true });
  if (error) { console.error("❌ getAbTestDetail:", error.message); return { ...test, campaigns: [] }; }

  const campaignIds = (campaigns || []).map(c => c.id);
  const clickCounts = campaignIds.length > 0 ? await getClickCounts(campaignIds) : {};
  const withClicks = (campaigns || []).map(c => ({
    ...c,
    click_count: clickCounts[c.id]?.total || 0,
    click_unique: clickCounts[c.id]?.unique || 0,
  }));

  return { ...test, campaigns: withClicks };
}

// ── Placar do pingue-pongue do DeskPet (por pessoa, via dops_pingpong_scores) ─────────────
// Tabela pode ainda não existir (migration não aplicada) — nesse caso os erros
// 42P01 (tabela) / 42703 (coluna) são engolidos e a função devolve um estado
// "vazio", sem quebrar o minigame só porque o placar em si não está disponível.
function isMissingSchemaError(error) {
  return error && (error.code === "42P01" || error.code === "42703");
}

async function getPingpongLeaderboard(limit = 10) {
  if (!enabled()) return [];
  const { data, error } = await db()
    .from("dops_pingpong_scores")
    .select("operator_name, best_score, updated_at")
    .order("best_score", { ascending: false })
    .limit(limit);
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ getPingpongLeaderboard:", error.message);
    return [];
  }
  return data || [];
}

async function submitPingpongScore(operatorName, score) {
  if (!enabled()) return null;
  const name = String(operatorName || "").trim().slice(0, 60);
  if (!name || !Number.isFinite(score) || score <= 0) return null;

  const { data: existing, error: readError } = await db()
    .from("dops_pingpong_scores")
    .select("best_score")
    .eq("operator_name", name)
    .maybeSingle();
  if (readError) {
    if (!isMissingSchemaError(readError)) console.error("❌ submitPingpongScore (leitura):", readError.message);
    return null;
  }
  if (existing && existing.best_score >= score) return { operator_name: name, best_score: existing.best_score };

  const { data, error } = await db()
    .from("dops_pingpong_scores")
    .upsert({ operator_name: name, best_score: score, updated_at: new Date().toISOString() }, { onConflict: "operator_name" })
    .select()
    .single();
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ submitPingpongScore (gravação):", error.message);
    return null;
  }
  return data;
}

// ── Placar da esquiva do DeskPet (por pessoa, via dops_dodge_scores) ──────────────────────
// Score = ms sobrevividos na melhor rodada. Mesmo padrão tolerante a schema
// ausente do ping-pong: tabela pode ainda não existir, aí devolve vazio.
async function getDodgeLeaderboard(limit = 10) {
  if (!enabled()) return [];
  const { data, error } = await db()
    .from("dops_dodge_scores")
    .select("operator_name, best_score, updated_at")
    .order("best_score", { ascending: false })
    .limit(limit);
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ getDodgeLeaderboard:", error.message);
    return [];
  }
  return data || [];
}

async function submitDodgeScore(operatorName, score) {
  if (!enabled()) return null;
  const name = String(operatorName || "").trim().slice(0, 60);
  if (!name || !Number.isFinite(score) || score <= 0) return null;

  const { data: existing, error: readError } = await db()
    .from("dops_dodge_scores")
    .select("best_score")
    .eq("operator_name", name)
    .maybeSingle();
  if (readError) {
    if (!isMissingSchemaError(readError)) console.error("❌ submitDodgeScore (leitura):", readError.message);
    return null;
  }
  if (existing && existing.best_score >= score) return { operator_name: name, best_score: existing.best_score };

  const { data, error } = await db()
    .from("dops_dodge_scores")
    .upsert({ operator_name: name, best_score: score, updated_at: new Date().toISOString() }, { onConflict: "operator_name" })
    .select()
    .single();
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ submitDodgeScore (gravação):", error.message);
    return null;
  }
  return data;
}

// ── Placar da corrida de reação do DeskPet (por pessoa, via dops_osu_scores) ─────────────
// Score = maior combo (bolinhas acertadas em sequência) numa rodada.
async function getOsuLeaderboard(limit = 10) {
  if (!enabled()) return [];
  const { data, error } = await db()
    .from("dops_osu_scores")
    .select("operator_name, best_score, updated_at")
    .order("best_score", { ascending: false })
    .limit(limit);
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ getOsuLeaderboard:", error.message);
    return [];
  }
  return data || [];
}

async function submitOsuScore(operatorName, score) {
  if (!enabled()) return null;
  const name = String(operatorName || "").trim().slice(0, 60);
  if (!name || !Number.isFinite(score) || score <= 0) return null;

  const { data: existing, error: readError } = await db()
    .from("dops_osu_scores")
    .select("best_score")
    .eq("operator_name", name)
    .maybeSingle();
  if (readError) {
    if (!isMissingSchemaError(readError)) console.error("❌ submitOsuScore (leitura):", readError.message);
    return null;
  }
  if (existing && existing.best_score >= score) return { operator_name: name, best_score: existing.best_score };

  const { data, error } = await db()
    .from("dops_osu_scores")
    .upsert({ operator_name: name, best_score: score, updated_at: new Date().toISOString() }, { onConflict: "operator_name" })
    .select()
    .single();
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ submitOsuScore (gravação):", error.message);
    return null;
  }
  return data;
}

// ── Placar da sinuca do DeskPet (por pessoa, via dops_sinuca_scores) ─────────────────────
// Score = quantas bolas a pessoa afundou numa partida contra o DeskPet.
// Mesmo padrão tolerante a schema ausente dos outros minigames.
async function getSinucaLeaderboard(limit = 10) {
  if (!enabled()) return [];
  const { data, error } = await db()
    .from("dops_sinuca_scores")
    .select("operator_name, best_score, updated_at")
    .order("best_score", { ascending: false })
    .limit(limit);
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ getSinucaLeaderboard:", error.message);
    return [];
  }
  return data || [];
}

async function submitSinucaScore(operatorName, score) {
  if (!enabled()) return null;
  const name = String(operatorName || "").trim().slice(0, 60);
  if (!name || !Number.isFinite(score) || score <= 0) return null;

  const { data: existing, error: readError } = await db()
    .from("dops_sinuca_scores")
    .select("best_score")
    .eq("operator_name", name)
    .maybeSingle();
  if (readError) {
    if (!isMissingSchemaError(readError)) console.error("❌ submitSinucaScore (leitura):", readError.message);
    return null;
  }
  if (existing && existing.best_score >= score) return { operator_name: name, best_score: existing.best_score };

  const { data, error } = await db()
    .from("dops_sinuca_scores")
    .upsert({ operator_name: name, best_score: score, updated_at: new Date().toISOString() }, { onConflict: "operator_name" })
    .select()
    .single();
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ submitSinucaScore (gravação):", error.message);
    return null;
  }
  return data;
}

// ── Placar geral do DeskPet — combina os 3 minigames num único ranking ───────────────────
// As métricas de cada jogo são unidades diferentes (combo vs ms), então não dá
// pra somar os scores brutos. Em vez disso, cada jogo vira pontos por colocação
// (1º=10, 2º=9, ... 10º=1, resto=0 — estilo campeonato) e a soma dos 3 define
// o "geral". Quem só jogou 1 ou 2 dos jogos ainda entra no ranking, só que com
// menos pontos possíveis.
// Função pura (sem I/O) — recebe as 3 listas já ordenadas por best_score desc
// e devolve o ranking combinado por pontos de colocação. Separada da busca no
// banco só pra ficar fácil de testar sem precisar de um Supabase de verdade.
function computeOverallPoints(lists, limit = 10) {
  const points = new Map(); // operator_name -> pontos acumulados
  for (const list of lists) {
    list.forEach((entry, i) => {
      const pts = Math.max(0, 11 - (i + 1)); // 1º=10, 2º=9, ... 10º=1, resto=0
      if (pts <= 0) return;
      points.set(entry.operator_name, (points.get(entry.operator_name) || 0) + pts);
    });
  }
  return [...points.entries()]
    .map(([operator_name, total_points]) => ({ operator_name, total_points }))
    .sort((a, b) => b.total_points - a.total_points)
    .slice(0, limit);
}

async function getOverallLeaderboard(limit = 10) {
  if (!enabled()) return [];
  const [pingpong, dodge, osu, sinuca] = await Promise.all([
    getPingpongLeaderboard(50),
    getDodgeLeaderboard(50),
    getOsuLeaderboard(50),
    getSinucaLeaderboard(50),
  ]);
  return computeOverallPoints([pingpong, dodge, osu, sinuca], limit);
}

// ── Histórico de ações — "quem fez o quê" em campanhas, agendamentos e templates ─────────
// Junta os eventos de atribuição (created_by/canceled_by/paused_by) que já
// existem em cada tabela num único feed cronológico. Tolerante a colunas
// ainda não migradas (mesmo padrão do resto do módulo) — nesse caso a tabela
// simplesmente não contribui eventos, sem quebrar o restante.
async function selectForActionLog(table, colsFull, colsBase, orderCol, limit) {
  const { data, error } = await db().from(table).select(colsFull).order(orderCol, { ascending: false }).limit(limit);
  if (error) {
    if (isMissingSchemaError(error)) {
      const { data: data2, error: error2 } = await db().from(table).select(colsBase).order(orderCol, { ascending: false }).limit(limit);
      if (error2) {
        if (!isMissingSchemaError(error2)) console.error(`❌ getActionLog (${table}):`, error2.message);
        return [];
      }
      return data2 || [];
    }
    console.error(`❌ getActionLog (${table}):`, error.message);
    return [];
  }
  return data || [];
}

function campaignLabel(c) {
  const msg = (c.message || "").replace(/<[^>]+>/g, "").trim();
  if (msg) return msg.slice(0, 50) + (msg.length > 50 ? "…" : "");
  return c.type === "sequence" ? "Sequência sem mensagem" : "Campanha sem mensagem";
}

// Função pura (sem I/O) — recebe as linhas cruas das 3 tabelas e devolve o
// feed cronológico de eventos. Separada da busca no banco só pra ficar fácil
// de testar sem precisar de um Supabase de verdade.
function buildActionEvents(campaigns, scheduled, templates, limit = 50) {
  const events = [];
  for (const c of campaigns) {
    const label = campaignLabel(c);
    if (c.created_by)  events.push({ at: c.created_at, by: c.created_by,  action: "created",  entity: "campaign", label });
    if (c.paused_by)   events.push({ at: c.updated_at, by: c.paused_by,   action: "paused",   entity: "campaign", label });
    if (c.canceled_by) events.push({ at: c.updated_at, by: c.canceled_by, action: "canceled", entity: "campaign", label });
  }
  for (const s of scheduled) {
    const label = s.label || "Agendamento sem nome";
    if (s.created_by)  events.push({ at: s.created_at, by: s.created_by,  action: "created",  entity: "scheduled", label });
    if (s.canceled_by) events.push({ at: s.updated_at, by: s.canceled_by, action: "canceled", entity: "scheduled", label });
  }
  for (const t of templates) {
    if (t.created_by) events.push({ at: t.created_at, by: t.created_by, action: "created", entity: "template", label: t.name });
  }

  return events
    .filter(e => e.at && e.by)
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .slice(0, limit);
}

async function getActionLog(limit = 50) {
  if (!enabled()) return [];

  const [campaigns, scheduled, templates] = await Promise.all([
    selectForActionLog(
      "dops_campaigns",
      "id, type, message, created_at, updated_at, created_by, canceled_by, paused_by",
      "id, type, message, created_at, updated_at",
      "updated_at", limit
    ),
    selectForActionLog(
      "dops_scheduled",
      "id, label, created_at, updated_at, created_by, canceled_by",
      "id, label, created_at, updated_at",
      "updated_at", limit
    ),
    selectForActionLog(
      "dops_templates",
      "id, name, created_at, created_by",
      "id, name, created_at",
      "created_at", limit
    ),
  ]);

  return buildActionEvents(campaigns, scheduled, templates, limit);
}

// ── Grupos do Telegram ────────────────────────────────────────────────────────────────────
// Bloco totalmente isolado do resto do sistema — tabelas próprias
// (dops_groups, dops_group_sends), sem nenhuma relação com dops_campaigns,
// dops_scheduled ou o pipeline de disparo individual. Cadastro de grupo é
// manual (o operador cola o chat_id, obtido por fora via um bot como
// @RawDataBot) — o bot nunca "escuta" nada, só confirma o grupo via getChat
// e continua sendo puramente emissor, como em todo o resto do sistema.

async function listGroups(botId) {
  if (!enabled()) return [];
  let query = db().from("dops_groups").select("*").order("created_at", { ascending: true });
  if (botId) query = query.eq("bot_id", botId);
  const { data, error } = await query;
  if (error) { if (!isMissingSchemaError(error)) console.error("❌ listGroups:", error.message); return []; }
  return data || [];
}

async function createGroup({ botId, chatId, title, type, createdBy }) {
  if (!enabled()) return null;
  const { data, error } = await db()
    .from("dops_groups")
    .insert({ bot_id: botId, chat_id: String(chatId), title: title || null, type: type || null, created_by: createdBy || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function getGroup(id) {
  if (!enabled()) return null;
  const { data } = await db().from("dops_groups").select("*").eq("id", id).maybeSingle();
  return data;
}

async function getGroupsByIds(ids) {
  if (!enabled() || !ids?.length) return [];
  const { data, error } = await db().from("dops_groups").select("*").in("id", ids);
  if (error) { console.error("❌ getGroupsByIds:", error.message); return []; }
  return data || [];
}

async function deleteGroup(id) {
  if (!enabled()) return;
  const { error } = await db().from("dops_groups").delete().eq("id", id);
  if (error) console.error("❌ deleteGroup:", error.message);
}

// isRecurring/recurrence*: mesmo modelo do disparo individual (dops_scheduled)
// — uma ocorrência "pending" por vez, a próxima só é criada quando essa roda
// (ver createNextGroupSendOccurrence, chamada pelo CRON em runGroupSends).
// recurringParentId aponta pra ocorrência raiz da série, pra dar pra
// cancelar a série inteira mesmo chamando com o id de uma ocorrência
// gerada automaticamente (ver cancelGroupSendSeries).
async function createGroupSend({
  botId, groupIds, message, fileUrl, fileType, caption, buttons, parseMode, scheduledAt, createdBy,
  isRecurring, recurrenceType, recurrenceTime, recurrenceDays, recurrenceEndDate, recurringParentId,
}) {
  if (!enabled()) return null;
  const { data, error } = await db()
    .from("dops_group_sends")
    .insert({
      bot_id:       botId,
      group_ids:    groupIds || [],
      message:      message || "",
      file_url:     fileUrl || null,
      file_type:    fileType || null,
      caption:      caption || null,
      buttons:      buttons || [],
      parse_mode:   parseMode || null,
      status:       scheduledAt ? "pending" : "running",
      scheduled_at: scheduledAt || null,
      created_by:   createdBy || null,
      is_recurring:        !!isRecurring,
      recurrence_type:     recurrenceType || null,
      recurrence_time:     recurrenceTime || null,
      recurrence_days:     recurrenceDays?.length ? recurrenceDays : null,
      recurrence_end_date: recurrenceEndDate || null,
      recurring_parent_id: recurringParentId || null,
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

// Chamada pelo CRON depois que uma ocorrência recorrente RODA (sucesso ou
// falha — igual ao disparo individual, a série continua mesmo se uma
// ocorrência falhar, ver runGroupSends). Usa a mesma matemática de data já
// usada pros disparos individuais (nextRecurrenceDate), pra não duplicar
// esse cálculo (fuso BRT, dia da semana, etc.) numa segunda versão.
async function createNextGroupSendOccurrence(gs) {
  if (!enabled() || !gs?.is_recurring) return null;
  const nextAt = nextRecurrenceDate(gs.scheduled_at, gs.recurrence_type, gs.recurrence_time, gs.recurrence_days);
  if (!nextAt) return null;
  if (gs.recurrence_end_date && nextAt >= new Date(gs.recurrence_end_date)) return null;

  const { data, error } = await db()
    .from("dops_group_sends")
    .insert({
      bot_id: gs.bot_id, group_ids: gs.group_ids, message: gs.message,
      file_url: gs.file_url, file_type: gs.file_type, caption: gs.caption,
      buttons: gs.buttons, parse_mode: gs.parse_mode,
      status: "pending", scheduled_at: nextAt.toISOString(),
      is_recurring: true, recurrence_type: gs.recurrence_type,
      recurrence_time: gs.recurrence_time, recurrence_days: gs.recurrence_days,
      recurrence_end_date: gs.recurrence_end_date,
      recurring_parent_id: gs.recurring_parent_id || gs.id,
      created_by: gs.created_by,
    })
    .select()
    .single();
  if (error) { console.error("❌ createNextGroupSendOccurrence:", error.message); return null; }
  return data;
}

async function getGroupSend(id) {
  if (!enabled()) return null;
  const { data } = await db().from("dops_group_sends").select("*").eq("id", id).maybeSingle();
  return data;
}

async function getPendingGroupSends() {
  if (!enabled()) return [];
  const { data, error } = await db()
    .from("dops_group_sends")
    .select("*")
    .eq("status", "pending")
    .lte("scheduled_at", new Date().toISOString());
  if (error) { console.error("❌ getPendingGroupSends:", error.message); return []; }
  return data || [];
}

async function getActiveGroupSends() {
  if (!enabled()) return [];
  const { data, error } = await db()
    .from("dops_group_sends")
    .select("*")
    .in("status", ["pending", "running"])
    .order("created_at", { ascending: false });
  if (error) { console.error("❌ getActiveGroupSends:", error.message); return []; }
  return data || [];
}

async function getGroupSendHistory(limit = 50) {
  if (!enabled()) return [];
  const { data, error } = await db()
    .from("dops_group_sends")
    .select("*")
    .in("status", ["completed", "failed", "canceled"])
    .order("updated_at", { ascending: false })
    .limit(limit);
  if (error) { console.error("❌ getGroupSendHistory:", error.message); return []; }
  return data || [];
}

async function updateGroupSendResult(id, { status, sentCount, failedCount }) {
  if (!enabled()) return;
  const updates = { status, updated_at: new Date().toISOString() };
  if (sentCount   !== undefined) updates.sent_count   = sentCount;
  if (failedCount !== undefined) updates.failed_count = failedCount;
  const { error } = await db().from("dops_group_sends").update(updates).eq("id", id);
  if (error) console.error("❌ updateGroupSendResult:", error.message);
}

async function cancelGroupSend(id, canceledBy) {
  if (!enabled()) return;
  const { error } = await db()
    .from("dops_group_sends")
    .update({ status: "canceled", canceled_by: canceledBy || null, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "pending"); // só cancela o que ainda não começou a rodar
  if (error) console.error("❌ cancelGroupSend:", error.message);
}

// Cancela a série inteira, não só a ocorrência atual — rootId pode ser tanto
// o id da ocorrência original quanto o de uma já gerada automaticamente
// (ambas têm o mesmo "significado" de série pro operador). Como só existe
// uma ocorrência "pending" por vez nesse modelo (a próxima só nasce quando a
// atual roda), duas idas ao banco (por id, por recurring_parent_id) cobrem
// os dois jeitos de chegar nela sem precisar de OR entre colunas.
async function cancelGroupSendSeries(rootId, canceledBy) {
  if (!enabled()) return;
  const patch = { status: "canceled", canceled_by: canceledBy || null, updated_at: new Date().toISOString() };
  const { error: e1 } = await db().from("dops_group_sends").update(patch).eq("id", rootId).eq("status", "pending");
  if (e1) console.error("❌ cancelGroupSendSeries (id):", e1.message);
  const { error: e2 } = await db().from("dops_group_sends").update(patch).eq("recurring_parent_id", rootId).eq("status", "pending");
  if (e2) console.error("❌ cancelGroupSendSeries (parent):", e2.message);
}

// ── Moderação de grupos ────────────────────────────────────────────────────────────────────
// Bloco isolado, independente de dops_groups/dops_group_sends (envio) e de
// todo o resto do sistema. Bot de moderação é um cadastro à parte
// (dops_mod_bots) — nunca reaproveita um bot já usado pra disparo, porque
// esse precisa receber updates via webhook (ver POST /webhook/moderation
// em api/server.js), e um bot já com webhook de outro sistema (ex: Digisac)
// nem pode assumir um segundo webhook.

async function createModBot({ token, username, name, webhookSecret, createdBy }) {
  if (!enabled()) return null;
  const { data, error } = await db()
    .from("dops_mod_bots")
    .insert({ token, username: username || null, name: name || null, webhook_secret: webhookSecret, created_by: createdBy || null })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function listModBots() {
  if (!enabled()) return [];
  const { data, error } = await db().from("dops_mod_bots").select("id, username, name, created_at, created_by").order("created_at", { ascending: true });
  if (error) { if (!isMissingSchemaError(error)) console.error("❌ listModBots:", error.message); return []; }
  return data || [];
}

// Cache curto (em memória) de bot/grupo de moderação — toda mensagem que
// chega num grupo moderado consulta esses dois antes mesmo de olhar o
// conteúdo, e essa config quase nunca muda entre uma mensagem e outra. Sem
// cache, um grupo bem movimentado gera duas idas ao banco por mensagem à
// toa. TTL curto o bastante pra uma edição feita na tela (palavra
// proibida, destinatário) valer rápido; e qualquer escrita (criar bot,
// editar/remover grupo, remover bot) já limpa tudo na hora, então na
// prática a única "espera" real é o TTL cobrindo o caso raro de checar
// direto no banco fora dessas rotas (ex: acesso concorrente).
const MOD_CACHE_TTL_MS = 20_000;
const modBotCache = new Map();
const modGroupCache = new Map();

function clearModCache() {
  modBotCache.clear();
  modGroupCache.clear();
}

async function getModBot(id) {
  if (!enabled()) return null;
  const cached = modBotCache.get(id);
  if (cached && cached.expiresAt > Date.now()) return cached.data;
  const { data } = await db().from("dops_mod_bots").select("*").eq("id", id).maybeSingle();
  if (data) modBotCache.set(id, { data, expiresAt: Date.now() + MOD_CACHE_TTL_MS });
  return data;
}

async function deleteModBot(id) {
  if (!enabled()) return;
  const { error } = await db().from("dops_mod_bots").delete().eq("id", id);
  if (error) console.error("❌ deleteModBot:", error.message);
  clearModCache();
}

async function createModGroup({ modBotId, chatId, title, bannedWords, notifyChatIds, autoDeleteWords, createdBy }) {
  if (!enabled()) return null;
  const base = {
    mod_bot_id: modBotId, chat_id: String(chatId), title: title || null,
    banned_words: bannedWords || [], notify_chat_ids: notifyChatIds || [], created_by: createdBy || null,
  };
  // monitoring_enabled e delete_links não entram no insert de propósito —
  // o default de ambas as colunas (true/false) já cobre grupo novo; só
  // updateModGroup precisa escrever nelas de verdade, quando alguém muda
  // isso num grupo já cadastrado.
  let { data, error } = await db().from("dops_mod_groups").insert({ ...base, auto_delete_words: autoDeleteWords || [] }).select().single();
  // Coluna auto_delete_words ainda não existe (migração não rodou) — o
  // cadastro do grupo em si não pode falhar por causa de um campo novo
  // opcional, então tenta de novo sem ele.
  if (error && isMissingSchemaError(error)) {
    ({ data, error } = await db().from("dops_mod_groups").insert(base).select().single());
  }
  if (error) throw error;
  return data;
}

// notify_chat_ids é a coluna atual (lista) — notify_chat_id (singular) é o
// campo antigo, de antes de suportar múltiplos destinatários. Mantido só
// pra não perder o que já estava configurado em grupos cadastrados antes
// dessa mudança; todo cadastro/edição novo já escreve só na lista.
function resolveNotifyChatIds(group) {
  if (group.notify_chat_ids?.length) return group.notify_chat_ids;
  if (group.notify_chat_id) return [group.notify_chat_id];
  return [];
}

async function listModGroups(modBotId) {
  if (!enabled()) return [];
  let query = db().from("dops_mod_groups").select("*").order("created_at", { ascending: true });
  if (modBotId) query = query.eq("mod_bot_id", modBotId);
  const { data, error } = await query;
  if (error) { if (!isMissingSchemaError(error)) console.error("❌ listModGroups:", error.message); return []; }
  return data || [];
}

async function getModGroup(id) {
  if (!enabled()) return null;
  const { data } = await db().from("dops_mod_groups").select("*").eq("id", id).maybeSingle();
  return data;
}

async function getModGroupByChatId(modBotId, chatId) {
  if (!enabled()) return null;
  const cacheKey = `${modBotId}:${chatId}`;
  const cached = modGroupCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.data;
  const { data } = await db().from("dops_mod_groups").select("*").eq("mod_bot_id", modBotId).eq("chat_id", String(chatId)).maybeSingle();
  if (data) modGroupCache.set(cacheKey, { data, expiresAt: Date.now() + MOD_CACHE_TTL_MS });
  return data;
}

async function updateModGroup(id, { bannedWords, notifyChatIds, autoDeleteWords, monitoringEnabled, deleteLinks }) {
  if (!enabled()) return;
  const updates = {};
  if (bannedWords      !== undefined) updates.banned_words       = bannedWords;
  if (notifyChatIds    !== undefined) updates.notify_chat_ids    = notifyChatIds || [];
  if (autoDeleteWords  !== undefined) updates.auto_delete_words  = autoDeleteWords || [];
  if (monitoringEnabled !== undefined) updates.monitoring_enabled = !!monitoringEnabled;
  if (deleteLinks       !== undefined) updates.delete_links       = !!deleteLinks;
  let { error } = await db().from("dops_mod_groups").update(updates).eq("id", id);
  // Mesma degradação graciosa do create: se alguma coluna nova ainda não
  // existir, tenta de novo sem ela em vez de deixar a edição inteira falhar
  // (ex: trocar as palavras proibidas não pode quebrar por causa disso).
  if (error && isMissingSchemaError(error)) {
    const { auto_delete_words, monitoring_enabled, delete_links, ...rest } = updates;
    ({ error } = await db().from("dops_mod_groups").update(rest).eq("id", id));
  }
  if (error) console.error("❌ updateModGroup:", error.message);
  clearModCache();
}

async function deleteModGroup(id) {
  if (!enabled()) return;
  const { error } = await db().from("dops_mod_groups").delete().eq("id", id);
  if (error) console.error("❌ deleteModGroup:", error.message);
  clearModCache();
}

async function createModFlag({ groupId, senderUserId, senderUsername, messageText, matchedWord, messageId, messageLink, autoDeleted }) {
  if (!enabled()) return null;
  const base = {
    group_id: groupId, sender_user_id: senderUserId ? String(senderUserId) : null,
    sender_username: senderUsername || null, message_text: messageText || null,
    matched_word: matchedWord || null, message_id: messageId || null, status: "pending",
  };
  const extra = { message_link: messageLink || null, auto_deleted: !!autoDeleted };
  let { data, error } = await db().from("dops_mod_flags").insert({ ...base, ...extra }).select().single();
  // message_link e auto_deleted podem não existir ainda (migração não
  // rodou) — a flag em si não pode deixar de ser gravada por causa de um
  // campo novo/opcional, então tenta de novo sem eles em vez de perder a
  // detecção inteira.
  if (error && isMissingSchemaError(error)) {
    ({ data, error } = await db().from("dops_mod_flags").insert(base).select().single());
  }
  if (error) { console.error("❌ createModFlag:", error.message); return null; }
  return data;
}

// Guarda onde (chat_id + message_id) o aviso com botões dessa flag foi
// mandado — chamado depois do sendMessage de cada aviso, uma vez que já se
// sabe o message_id de verdade. Usado só na hora de resolver (ver
// resolveFlagCore em api/server.js) pra editar essas mensagens trocando os
// botões pelo resultado final. Não crítico: se a coluna ainda não existir
// (migração não rodou) ou a escrita falhar, só perde a edição em cascata —
// os botões continuam funcionando (cada clique ainda resolve pelo id da
// própria flag), só não tira o botão das mensagens depois de resolvido.
async function updateFlagTelegramNotifications(id, notifications) {
  if (!enabled()) return;
  const { error } = await db()
    .from("dops_mod_flags")
    .update({ telegram_notifications: notifications })
    .eq("id", id);
  if (error && !isMissingSchemaError(error)) console.error("❌ updateFlagTelegramNotifications:", error.message);
}

async function listModFlags(status) {
  if (!enabled()) return [];
  let query = db().from("dops_mod_flags").select("*").order("created_at", { ascending: false }).limit(200);
  if (status) query = status === "pending" ? query.eq("status", "pending") : query.neq("status", "pending");
  const { data, error } = await query;
  if (error) { if (!isMissingSchemaError(error)) console.error("❌ listModFlags:", error.message); return []; }
  return data || [];
}

async function getModFlag(id) {
  if (!enabled()) return null;
  const { data } = await db().from("dops_mod_flags").select("*").eq("id", id).maybeSingle();
  return data;
}

async function resolveModFlag(id, { status, resolvedBy }) {
  if (!enabled()) return;
  const { error } = await db()
    .from("dops_mod_flags")
    .update({ status, resolved_by: resolvedBy || null, resolved_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "pending"); // idempotente — não reprocessa um flag já resolvido
  if (error) console.error("❌ resolveModFlag:", error.message);
}

// Marca que a mensagem de uma flag foi apagada do grupo — usado quando o
// banimento (ver resolveFlagCore em api/server.js) apaga uma mensagem que
// ainda não tinha sido excluída automaticamente na hora da detecção. Sem
// isso a aba "Apagadas" do histórico (ver ModerationHistoryPanel em
// Groups.jsx) ficaria desatualizada — mostraria como não apagada uma
// mensagem que já não existe mais no grupo.
async function markFlagAutoDeleted(id) {
  if (!enabled()) return;
  const { error } = await db().from("dops_mod_flags").update({ auto_deleted: true }).eq("id", id);
  if (error && !isMissingSchemaError(error)) console.error("❌ markFlagAutoDeleted:", error.message);
}

// Usado antes de resolver, pra saber TODAS as palavras que motivaram os
// alertas dessa pessoa nesse grupo — dá pra montar uma notificação de
// banimento que explica o motivo de verdade, não só "foi banido". select("*")
// de propósito (não só os 3 campos que já eram usados aqui): resolveFlagCore
// (api/server.js) também precisa de telegram_notifications de cada uma
// dessas flags pra editar em cascata as mensagens de aviso já mandadas — "*"
// não quebra se telegram_notifications ainda não existir (coluna nova,
// migração pode não ter rodado), só vem undefined nesse caso.
async function getPendingFlagsForUser(groupId, senderUserId) {
  if (!enabled()) return [];
  const { data, error } = await db()
    .from("dops_mod_flags")
    .select("*")
    .eq("group_id", groupId)
    .eq("sender_user_id", String(senderUserId))
    .eq("status", "pending");
  if (error) { console.error("❌ getPendingFlagsForUser:", error.message); return []; }
  return data || [];
}

// Usado só depois de um banimento: a pessoa já foi removida do grupo, então
// todo alerta pendente dela nesse mesmo grupo vira ruído — resolve tudo de
// uma vez em vez de deixar o operador clicando um por um. Retorna quantos
// registros foram fechados, pra dar retorno visual claro.
async function resolvePendingFlagsForUser(groupId, senderUserId, { status, resolvedBy }) {
  if (!enabled()) return 0;
  const { data, error } = await db()
    .from("dops_mod_flags")
    .update({ status, resolved_by: resolvedBy || null, resolved_at: new Date().toISOString() })
    .eq("group_id", groupId)
    .eq("sender_user_id", String(senderUserId))
    .eq("status", "pending")
    .select("id");
  if (error) { console.error("❌ resolvePendingFlagsForUser:", error.message); return 0; }
  return (data || []).length;
}

// Texto gravado em resolved_by pra distinguir banimento feito DIRETO no Telegram
// (fora do painel). É a chave que classifica a origem 'direto' vs 'painel' nos
// relatórios e no rollup — mantenha igual nos dois lados (aqui e no server.js).
const DIRECT_TG_RESOLVED_BY = "Ação direta no Telegram (fora do painel)";

// Registra um banimento/restrição feito DIRETO no Telegram quando NÃO havia flag
// pendente pra resolver (resolvePendingFlagsForUser devolveu 0). Sem isso, esse
// banimento só virava notificação e se perdia — nunca entrava no banco, então
// não dava pra contar. Nasce já resolvido (status final, não é alerta pendente)
// com um motivo sintético pra aparecer nos relatórios. Deduplica contra
// reentrega de webhook: não grava se já houver registro igual do mesmo
// usuário/grupo nos últimos 2 minutos (o handler responde 200 na hora, então
// retry do Telegram é raro, mas a contagem não pode inflar se acontecer).
async function recordDirectModAction({ groupId, senderUserId, senderUsername, action }) {
  if (!enabled() || !groupId || !senderUserId) return null;
  const status = action === "ban" ? "banned" : "timeout";
  const motivo = action === "ban" ? "[banimento direto no telegram]" : "[restrição direta no telegram]";

  const twoMinAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  const { data: dup } = await db()
    .from("dops_mod_flags")
    .select("id")
    .eq("group_id", groupId)
    .eq("sender_user_id", String(senderUserId))
    .eq("status", status)
    .eq("resolved_by", DIRECT_TG_RESOLVED_BY)
    .gte("resolved_at", twoMinAgo)
    .limit(1);
  if (dup && dup.length > 0) return null;

  const nowIso = new Date().toISOString();
  const { data, error } = await db().from("dops_mod_flags").insert({
    group_id: groupId,
    sender_user_id: String(senderUserId),
    sender_username: senderUsername || null,
    matched_word: motivo,
    status,
    resolved_by: DIRECT_TG_RESOLVED_BY,
    resolved_at: nowIso,
  }).select().single();
  if (error) { console.error("❌ recordDirectModAction:", error.message); return null; }
  return data;
}

// Consolida os banimentos num resumo diário permanente (dops_mod_ban_summary),
// pra o histórico sobreviver à retenção de 30 dias das flags. Recalcula só uma
// janela curta (windowDays, bem menor que a retenção) e faz upsert — dias fora
// da janela NUNCA são tocados, então o que já foi consolidado enquanto as flags
// existiam fica congelado mesmo depois de elas serem purgadas. Roda no worker,
// dentro do lock do purge. total = nº de registros de banimento, não pessoas.
async function rollupModBanSummary(windowDays = 14) {
  if (!enabled()) return 0;
  const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db()
    .from("dops_mod_flags")
    .select("matched_word, resolved_by, resolved_at")
    .eq("status", "banned")
    .gte("resolved_at", since);
  if (error) {
    if (!isMissingSchemaError(error)) console.error("❌ rollupModBanSummary (leitura):", error.message);
    return 0;
  }

  // Agrega em memória por (dia, motivo, origem). Chave em JSON pra não quebrar
  // caso o motivo (palavra banida, texto livre) contenha o separador.
  const agg = new Map();
  for (const r of data || []) {
    if (!r.resolved_at) continue;
    const dia = r.resolved_at.slice(0, 10); // YYYY-MM-DD
    const motivo = r.matched_word || "[sem motivo]";
    const origem = r.resolved_by === DIRECT_TG_RESOLVED_BY ? "direto" : "painel";
    const key = JSON.stringify([dia, motivo, origem]);
    agg.set(key, (agg.get(key) || 0) + 1);
  }
  if (agg.size === 0) return 0;

  const nowIso = new Date().toISOString();
  const rows = [...agg.entries()].map(([key, total]) => {
    const [dia, motivo, origem] = JSON.parse(key);
    return { dia, motivo, origem, total, updated_at: nowIso };
  });
  const { error: upErr } = await db()
    .from("dops_mod_ban_summary")
    .upsert(rows, { onConflict: "dia,motivo,origem" });
  if (upErr) {
    if (!isMissingSchemaError(upErr)) console.error("❌ rollupModBanSummary (upsert):", upErr.message);
    return 0;
  }
  return rows.length;
}

module.exports = {
  enabled,
  // bots
  listBots, getBot, getBotByToken, createBot, updateBot, deleteBot,
  // planilhas
  listSheets, getSheet, createSheet, deleteSheet,
  // campanhas
  createCampaign, updateCampaignCounters, finalizeCampaign,
  insertSentMessages, getSentMessages, markMessagesDeleted, deleteSentMessagesForCampaign,
  pauseCampaign, resumeCampaign,
  getCampaign, getActiveCampaigns, getCampaignHistory, getCampaignsSummaryByIds,
  purgeOldCampaigns, purgeOldClicks, purgeOldScheduled, purgeOldSentMessages, purgeOldModFlags,
  // cliques rastreados (opcional, por campanha)
  recordClick, getClickCounts, getClickBreakdown,
  // teste A/B de copy
  createAbTest, storeAbTestVariantLeads, getAbTestVariantLeads, deleteAbTestVariantLeads,
  getAbTest, getRunningAbTests, advanceAbTest, completeAbTest, listAbTests, getAbTestDetail,
  linkCampaignToAbTest,
  // agendamentos
  createScheduled, getPendingScheduled, getScheduledList,
  getScheduledHistory, getScheduledById, getScheduledByCampaignId, getScheduleSeriesHealth,
  resumeScheduleSeries, dismissScheduleSeries, dismissAllStoppedSeries,
  updateScheduledStatus, finalizeScheduled, updateScheduledOccurrence,
  getScheduled, getScheduledByDate, createSkippedOccurrence,
  cancelScheduled, cancelScheduledSeries,
  countActiveSchedules, getStuckFetchingLeads, rescheduleIfRecurring, rescheduleFromCanceled,
  nextRecurrenceDate,
  hasActiveScheduleForBot,
  // leads de agendamento (temporários)
  saveLeadsBatch, loadLeadsBatches, deleteLeadsBatches,
  // métricas
  getDashboardStats, getWorkspaceHealth, getDailyTrend,
  // templates
  listTemplates, saveTemplate, updateTemplate, deleteTemplate, getTemplateReport,
  listLinks, createLink, updateLink, deleteLink,
  // listas (bases persistidas)
  listLists, getList, createList,
  insertListLeads, loadListLeads, loadListLeadsPage,
  getClickContactIds, createListFromClicks,
  deleteList, countListLeads,
  // contatos
  listWorkspaces, countContacts, upsertContacts, updateContactStatus, listContacts, loadContactLeads, listContactStatuses, restoreContactsFromBlocked,
  // placar do pingue-pongue (DeskPet)
  getPingpongLeaderboard, submitPingpongScore,
  getDodgeLeaderboard, submitDodgeScore,
  getOsuLeaderboard, submitOsuScore,
  getSinucaLeaderboard, submitSinucaScore,
  getOverallLeaderboard, computeOverallPoints,
  getActionLog, buildActionEvents,
  // grupos do Telegram (isolado do resto)
  listGroups, createGroup, getGroup, getGroupsByIds, deleteGroup,
  createGroupSend, getGroupSend, getPendingGroupSends, getActiveGroupSends, getGroupSendHistory,
  updateGroupSendResult, cancelGroupSend, createNextGroupSendOccurrence, cancelGroupSendSeries,
  // moderação de grupos (isolado do resto)
  createModBot, listModBots, getModBot, deleteModBot,
  createModGroup, listModGroups, getModGroup, getModGroupByChatId, updateModGroup, deleteModGroup,
  createModFlag, listModFlags, getModFlag, resolveModFlag, resolvePendingFlagsForUser, getPendingFlagsForUser, updateFlagTelegramNotifications, markFlagAutoDeleted, recordDirectModAction, rollupModBanSummary,
  resolveNotifyChatIds,
};
