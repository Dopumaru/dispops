// api/routes/pingpong.js — placar de recorde do minigame de pingue-pongue do DeskPet
// Reaproveita o mesmo mecanismo de atribuição de nome (x-operator-name) já
// usado em campanhas/agendamentos/templates — sem precisar de nada novo além
// do que a pessoa já preencheu em Configurações.
'use strict'

const express = require('express')

module.exports = function createPingpongRouter({ db, log, requireAuth, getOperator }) {
  const router = express.Router()

  router.get('/leaderboard', requireAuth, async (req, res) => {
    try {
      const leaderboard = await db.getPingpongLeaderboard(10)
      return res.json({ ok: true, leaderboard })
    } catch (e) {
      log.error('API', 'GET /api/pingpong/leaderboard', { erro: e.message })
      return res.status(500).json({ ok: false, error: e.message })
    }
  })

  router.post('/score', requireAuth, async (req, res) => {
    try {
      const operatorName = getOperator(req)
      const score = parseInt(req.body?.score)
      if (!operatorName) return res.json({ ok: true, saved: false, reason: 'sem nome de operador definido' })
      if (!Number.isFinite(score) || score <= 0) return res.status(400).json({ ok: false, error: 'score inválido' })

      const result = await db.submitPingpongScore(operatorName, score)
      return res.json({ ok: true, saved: !!result, entry: result })
    } catch (e) {
      log.error('API', 'POST /api/pingpong/score', { erro: e.message })
      return res.status(500).json({ ok: false, error: e.message })
    }
  })

  return router
}
