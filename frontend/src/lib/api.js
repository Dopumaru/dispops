// src/lib/api.js — wrapper de fetch para a API dispops

// Nome de quem está operando (Configurações), enviado em toda requisição pra
// aparecer como "criado/cancelado/pausado por" no histórico. Não é autenticação.
function getOperatorName() {
  try {
    const raw = localStorage.getItem('dispops:settings')
    const name = raw ? JSON.parse(raw)?.operatorName : ''
    return typeof name === 'string' ? name.trim() : ''
  } catch { return '' }
}

async function req(method, path, body, isForm = false) {
  const operatorName = getOperatorName()
  const opts = {
    method,
    credentials: 'include',
    headers: {
      ...(isForm ? {} : { 'Content-Type': 'application/json' }),
      ...(operatorName ? { 'x-operator-name': operatorName } : {}),
    },
  }
  if (body) opts.body = isForm ? body : JSON.stringify(body)
  const res = await fetch(path, opts)
  const data = await res.json().catch(() => ({ ok: false, error: 'Resposta inválida' }))
  if (!res.ok || !data.ok) throw new Error(data?.error || `Erro ${res.status}`)
  return data
}

export const api = {
  // Auth
  login:       (password) => req('POST', '/api/auth/login', { password }),
  logout:      ()         => req('POST', '/api/auth/logout'),
  checkAuth:   ()         => req('GET',  '/api/auth/check'),
  modLogin:    (password) => req('POST', '/api/auth/mod-login', { password }),
  checkModAuth: ()        => req('GET',  '/api/auth/mod-check'),

  // Bots
  listBots:       ()     => req('GET',    '/api/bots'),
  createBot:      (data) => req('POST',   '/api/bots', data),
  updateBot:      (id, data) => req('PATCH', `/api/bots/${id}`, data),
  listWorkspaces:  ()                    => req('GET',   '/api/bots/workspaces'),
  getBotPhoto:     (botId)               => req('GET',   `/api/bots/${botId}/photo`),
  getFileUrl:      (botId, fileId)       => req('GET',   `/api/bots/${botId}/file-url?file_id=${encodeURIComponent(fileId)}`),
  deleteBot:      (id)   => req('DELETE', `/api/bots/${id}`),
  releaseBotLock: (id)   => req('POST',   `/api/bots/${id}/release-lock`),
  getBotHealth:   (id)   => req('GET',    `/api/bots/${id}/health`),

  // Planilhas cadastradas
  listSheets:   ()     => req('GET',    '/api/sheets'),
  createSheet:  (data) => req('POST',   '/api/sheets', data),
  deleteSheet:  (id)   => req('DELETE', `/api/sheets/${id}`),

  // Campanhas
  getCampaigns:      ()     => req('GET',  '/api/campaigns'),
  getCampaignStatus: (id)   => req('GET',  `/api/campaigns/${id}/status`),
  createCampaign:    (form) => req('POST', '/api/campaigns', form, true),
  cancelCampaign:    (id, { continueSeries } = {}) => req('POST', `/api/campaigns/${id}/cancel`, { continueSeries }),
  pauseCampaign:     (id)   => req('POST', `/api/campaigns/${id}/pause`),
  resumeCampaign:    (id)   => req('POST', `/api/campaigns/${id}/resume`),
  deleteMessages:      (id) => req('POST', `/api/campaigns/${id}/delete-messages`),
  getDeleteMessagesStatus: (id) => req('GET', `/api/campaigns/${id}/delete-status`),

  // Sequências
  createSequence: (form) => req('POST', '/api/sequences', form, true),

  // Admin
  drainQueue: () => req('POST', '/api/admin/queue/drain'),

  // Agendamentos
  getScheduled:        ()           => req('GET',   '/api/scheduled'),
  getScheduledHistory: (limit = 50) => req('GET',   `/api/scheduled/history?limit=${limit}`),
  getScheduleHealth:   ()           => req('GET',   '/api/scheduled/health'),
  resumeScheduleSeries: (familyId)  => req('POST',  `/api/scheduled/health/${familyId}/resume`),
  dismissScheduleSeries: (familyId) => req('POST',  `/api/scheduled/health/${familyId}/dismiss`),
  dismissAllStoppedSeries: ()       => req('POST',  '/api/scheduled/health/dismiss-all'),
  createScheduled:     (form)       => req('POST',  '/api/scheduled', form, true),
  updateScheduled:     (id, data)   => req('PATCH', `/api/scheduled/${id}`, data),
  cancelScheduled:     (id)         => req('POST',  `/api/scheduled/${id}/cancel`),
  cancelSeries:        (id)         => req('POST',  `/api/scheduled/${id}/cancel-series`),
  skipOccurrence:      (id, scheduledAt) => req('POST', `/api/scheduled/${id}/skip-occurrence`, { scheduledAt }),

  // Sheets leads (fetch dinâmico)
  getSheetsLeads: (url, tag) => req('GET', `/api/sheets-leads?url=${encodeURIComponent(url)}${tag ? `&tag=${encodeURIComponent(tag)}` : ''}`),

  // Dashboard
  getDashboard: () => req('GET', '/api/dashboard'),
  getWorkspaceHealth: () => req('GET', '/api/dashboard/workspace-health'),

  // Histórico de ações (quem criou/cancelou/pausou o quê)
  getActionLog: (limit = 50) => req('GET', `/api/history/actions?limit=${limit}`),

  // Grupos do Telegram (isolado do resto)
  listGroups:      (botId)  => req('GET',    `/api/groups${botId ? `?botId=${botId}` : ''}`),
  createGroup:     (data)   => req('POST',   '/api/groups', data),
  deleteGroup:     (id)     => req('DELETE', `/api/groups/${id}`),
  getGroupSends:   ()       => req('GET',    '/api/group-sends'),
  createGroupSend: (data)   => req('POST',   '/api/group-sends', data),
  cancelGroupSend: (id)     => req('POST',   `/api/group-sends/${id}/cancel`),
  cancelGroupSendSeries: (id) => req('POST', `/api/group-sends/${id}/cancel-series`),

  // Moderação de grupos (isolado do resto)
  listModBots:    ()             => req('GET',    '/api/moderation/bots'),
  createModBot:   (token)        => req('POST',   '/api/moderation/bots', { token }),
  deleteModBot:   (id)           => req('DELETE', `/api/moderation/bots/${id}`),
  refreshModBotWebhook: (id)     => req('POST',   `/api/moderation/bots/${id}/refresh-webhook`),
  listModGroups:  (modBotId)     => req('GET',    `/api/moderation/groups${modBotId ? `?modBotId=${modBotId}` : ''}`),
  createModGroup: (data)         => req('POST',   '/api/moderation/groups', data),
  updateModGroup: (id, data)     => req('PATCH',  `/api/moderation/groups/${id}`, data),
  deleteModGroup: (id)           => req('DELETE', `/api/moderation/groups/${id}`),
  listModFlags:   (status)       => req('GET',    `/api/moderation/flags${status ? `?status=${status}` : ''}`),
  banModFlag:     (id)           => req('POST',   `/api/moderation/flags/${id}/ban`),
  timeoutModFlag: (id, minutes)  => req('POST',   `/api/moderation/flags/${id}/timeout`, { minutes }),
  dismissModFlag: (id)           => req('POST',   `/api/moderation/flags/${id}/dismiss`),

  // Placares dos minigames do DeskPet
  getPingpongLeaderboard: () => req('GET', '/api/pingpong/leaderboard'),
  submitPingpongScore: (score) => req('POST', '/api/pingpong/score', { score }),
  getDodgeLeaderboard: () => req('GET', '/api/dodge/leaderboard'),
  submitDodgeScore: (score) => req('POST', '/api/dodge/score', { score }),
  getOsuLeaderboard: () => req('GET', '/api/osu/leaderboard'),
  submitOsuScore: (score) => req('POST', '/api/osu/score', { score }),
  getSinucaLeaderboard: () => req('GET', '/api/sinuca/leaderboard'),
  submitSinucaScore: (score) => req('POST', '/api/sinuca/score', { score }),
  getOverallLeaderboard: () => req('GET', '/api/minigames/overall'),

  // IA — geração de copy
  generateCopy: (prompt, botId) => req('POST', '/api/generate-copy', { prompt, botId }),
  getCopyUsage: () => req('GET', '/api/generate-copy/usage'),
  generateImage: (form) => req('POST', '/api/generate-image', form, true),
  getImageUsage: () => req('GET', '/api/generate-image/usage'),
  updateBotPersona: (id, ai_persona) => req('PATCH', `/api/bots/${id}`, { ai_persona }),

  // Templates
  listTemplates:  (botId)  => req('GET',    `/api/templates${botId ? `?botId=${encodeURIComponent(botId)}` : ''}`),
  saveTemplate:   (data)   => req('POST',   '/api/templates', data),
  updateTemplate: (id, data) => req('PATCH', `/api/templates/${id}`, data),
  deleteTemplate: (id)     => req('DELETE', `/api/templates/${id}`),
  getTemplateReport: ()    => req('GET',    '/api/templates/report'),
  getComplianceConfig: ()  => req('GET',    '/api/compliance/config'),
  listLinks:  (botId) => req('GET',    `/api/links${botId ? `?botId=${encodeURIComponent(botId)}` : ''}`),
  createLink: (data)  => req('POST',   '/api/links', data),
  updateLink: (id, data) => req('PATCH', `/api/links/${id}`, data),
  deleteLink: (id)    => req('DELETE', `/api/links/${id}`),

  // Contatos
  countContacts: (workspace_id, statuses) => {
    const param = Array.isArray(statuses) && statuses.length > 0
      ? `&statuses=${encodeURIComponent(JSON.stringify(statuses))}`
      : statuses ? `&status=${encodeURIComponent(statuses)}` : ''
    return req('GET', `/api/contacts/count?workspace_id=${workspace_id}${param}`)
  },
  getContactStatuses: (workspace_id) =>
    req('GET', `/api/contacts/statuses?workspace_id=${workspace_id}`),
  listContacts: (workspace_id, { status, limit = 1, offset = 0 } = {}) =>
    req('GET', `/api/contacts?workspace_id=${workspace_id}${status ? `&status=${status}` : ''}&limit=${limit}&offset=${offset}`),

  // Listas (bases de leads persistidas)
  listLists:    ()                      => req('GET',    '/api/lists'),
  createList:   (form)                  => req('POST',   '/api/lists', form, true),
  deleteList:   (id)                    => req('DELETE', `/api/lists/${id}`),
  getListLeads: (id, page = 0, pageSize = 50) =>
    req('GET', `/api/lists/${id}/leads?page=${page}&pageSize=${pageSize}`),
}
