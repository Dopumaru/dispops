// api/routes/links.js — rotas de links salvos (URLs com UTM/btag), isolados por bot
// Mesmo padrão do api/routes/templates.js.
'use strict'

const express = require('express')

module.exports = function createLinksRouter({ db, log, requireAuth, getOperator }) {
  const router = express.Router()

  router.get('/', requireAuth, async (req, res) => {
    try {
      const botId = req.query.botId || null
      const links = await db.listLinks(botId)
      return res.json({ ok: true, links })
    } catch (e) {
      log.error('API', 'GET /api/links', { erro: e.message })
      return res.status(500).json({ ok: false, error: e.message })
    }
  })

  router.post('/', requireAuth, async (req, res) => {
    try {
      const { name, url, bot_id } = req.body
      if (!name || !name.trim())
        return res.status(400).json({ ok: false, error: 'name é obrigatório' })
      if (!url || !/^https?:\/\//i.test(url))
        return res.status(400).json({ ok: false, error: 'url precisa ser http(s) válida' })
      const link = await db.createLink({
        name:      name.trim(),
        url:       url.trim(),
        bot_id:    bot_id || null,
        createdBy: getOperator(req),
      })
      if (!link) return res.status(503).json({ ok: false, error: 'Banco de dados indisponível' })
      log.ok('API', 'Link salvo', { nome: link.name, bot: bot_id ? bot_id.slice(0, 8) + '…' : 'global' })
      return res.status(201).json({ ok: true, link })
    } catch (e) {
      log.error('API', 'POST /api/links', { erro: e.message })
      return res.status(500).json({ ok: false, error: e.message })
    }
  })

  router.patch('/:id', requireAuth, async (req, res) => {
    try {
      const { name, url, bot_id } = req.body
      if (name !== undefined && !name.trim())
        return res.status(400).json({ ok: false, error: 'name não pode ficar vazio' })
      if (url !== undefined && !/^https?:\/\//i.test(url))
        return res.status(400).json({ ok: false, error: 'url precisa ser http(s) válida' })
      const link = await db.updateLink(req.params.id, {
        name: name !== undefined ? name.trim() : undefined,
        url:  url  !== undefined ? url.trim()  : undefined,
        bot_id,
      })
      return res.json({ ok: true, link })
    } catch (e) {
      log.error('API', 'PATCH /api/links/:id', { erro: e.message })
      return res.status(500).json({ ok: false, error: e.message })
    }
  })

  router.delete('/:id', requireAuth, async (req, res) => {
    try {
      await db.deleteLink(req.params.id)
      log.ok('API', 'Link removido', { id: req.params.id })
      return res.json({ ok: true })
    } catch (e) {
      log.error('API', 'DELETE /api/links/:id', { erro: e.message })
      return res.status(500).json({ ok: false, error: e.message })
    }
  })

  return router
}
