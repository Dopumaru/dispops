// api/routes/templates.js — rotas de templates de mensagem
// Extraído de server.js sem mudar nenhum comportamento — mesmas validações,
// mesmas respostas, mesmos logs. Dependências vêm por parâmetro (em vez de
// importar server.js) pra não criar dependência circular.
'use strict'

const express = require('express')

module.exports = function createTemplatesRouter({ db, log, requireAuth, getOperator, parseButtons, retentionDays }) {
  const router = express.Router()

  router.get('/', requireAuth, async (req, res) => {
    try {
      const botId     = req.query.botId || null
      const templates = await db.listTemplates(botId)
      return res.json({ ok: true, templates })
    } catch (e) {
      log.error('API', 'GET /api/templates', { erro: e.message })
      return res.status(500).json({ ok: false, error: e.message })
    }
  })

  // Relatório de conversão por template — quantas campanhas usaram cada
  // template, quantos envios geraram e a taxa de clique resultante.
  router.get('/report', requireAuth, async (req, res) => {
    try {
      const report = await db.getTemplateReport()
      return res.json({ ok: true, report, retentionDays })
    } catch (e) {
      log.error('API', 'GET /api/templates/report', { erro: e.message })
      return res.status(500).json({ ok: false, error: e.message })
    }
  })

  router.post('/', requireAuth, async (req, res) => {
    try {
      const { name, file_type, message, file_url, buttons, bot_id } = req.body
      if (!name || !name.trim())
        return res.status(400).json({ ok: false, error: 'name é obrigatório' })
      const parsedButtons = parseButtons(buttons)
      const template = await db.saveTemplate({
        name:      name.trim(),
        file_type: file_type || 'text',
        message:   message  || '',
        file_url:  file_url || null,
        buttons:   parsedButtons,
        bot_id:    bot_id   || null,
        createdBy: getOperator(req),
      })
      log.ok('API', 'Template salvo', {
        nome: template.name,
        tipo: template.file_type,
        bot:  bot_id ? bot_id.slice(0, 8) + '…' : 'global',
      })
      return res.status(201).json({ ok: true, template })
    } catch (e) {
      log.error('API', 'POST /api/templates', { erro: e.message })
      return res.status(500).json({ ok: false, error: e.message })
    }
  })

  // Edição in-place. Precisa preservar o id: dops_campaigns referencia
  // template_id com ON DELETE SET NULL, então recriar o template (delete +
  // create, como a tela fazia antes) apagava o histórico de conversão dele.
  router.patch('/:id', requireAuth, async (req, res) => {
    try {
      const { name, file_type, message, file_url, buttons, bot_id } = req.body
      if (!name || !name.trim())
        return res.status(400).json({ ok: false, error: 'name é obrigatório' })
      const template = await db.updateTemplate(req.params.id, {
        name:      name.trim(),
        file_type: file_type || 'text',
        message:   message  || '',
        file_url:  file_url || null,
        buttons:   parseButtons(buttons),
        bot_id:    bot_id   || null,
      })
      if (!template) return res.status(404).json({ ok: false, error: 'Template não encontrado' })
      log.ok('API', 'Template atualizado', { id: req.params.id, nome: template.name })
      return res.json({ ok: true, template })
    } catch (e) {
      log.error('API', 'PATCH /api/templates/:id', { erro: e.message })
      return res.status(500).json({ ok: false, error: e.message })
    }
  })

  router.delete('/:id', requireAuth, async (req, res) => {
    try {
      await db.deleteTemplate(req.params.id)
      log.ok('API', 'Template removido', { id: req.params.id })
      return res.json({ ok: true })
    } catch (e) {
      log.error('API', 'DELETE /api/templates/:id', { erro: e.message })
      return res.status(500).json({ ok: false, error: e.message })
    }
  })

  return router
}
