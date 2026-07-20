// api/routes/sinuca.js — placar de recorde do minigame de sinuca do DeskPet
// Mesmo padrão do api/routes/dodge.js — score aqui é quantas bolas a pessoa
// afundou numa partida contra o DeskPet.
'use strict'

const express = require('express')

module.exports = function createSinucaRouter({ db, log, requireAuth, getOperator }) {
  const router = express.Router()

  router.get('/leaderboard', requireAuth, async (req, res) => {
    try {
      const leaderboard = await db.getSinucaLeaderboard(10)
      return res.json({ ok: true, leaderboard })
    } catch (e) {
      log.error('API', 'GET /api/sinuca/leaderboard', { erro: e.message })
      return res.status(500).json({ ok: false, error: e.message })
    }
  })

  router.post('/score', requireAuth, async (req, res) => {
    try {
      const operatorName = getOperator(req)
      const score = parseInt(req.body?.score)
      if (!operatorName) return res.json({ ok: true, saved: false, reason: 'sem nome de operador definido' })
      if (!Number.isFinite(score) || score <= 0) return res.status(400).json({ ok: false, error: 'score inválido' })

      const result = await db.submitSinucaScore(operatorName, score)
      return res.json({ ok: true, saved: !!result, entry: result })
    } catch (e) {
      log.error('API', 'POST /api/sinuca/score', { erro: e.message })
      return res.status(500).json({ ok: false, error: e.message })
    }
  })

  return router
}
