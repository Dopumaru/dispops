// tests/api.osu.test.js
//
// Cobre GET /api/osu/leaderboard e POST /api/osu/score, testando o
// router isolado (mesmo padrão de tests/api.pingpong.test.js).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import express from 'express'
import request from 'supertest'
import createOsuRouter from '../api/routes/osu.js'

function buildApp(dbMock, operatorName) {
  const app = express()
  app.use(express.json())
  const requireAuth = (req, res, next) => next()
  const getOperator = () => operatorName
  app.use('/api/osu', createOsuRouter({
    db: dbMock,
    log: { ok: vi.fn(), error: vi.fn(), warn: vi.fn() },
    requireAuth,
    getOperator,
  }))
  return app
}

describe('rotas do placar da corrida de reação (api/routes/osu.js)', () => {
  let dbMock
  beforeEach(() => {
    dbMock = {
      getOsuLeaderboard: vi.fn(async () => [{ operator_name: 'Maria', best_score: 22 }]),
      submitOsuScore: vi.fn(async (name, score) => ({ operator_name: name, best_score: score })),
    }
  })

  it('GET /leaderboard retorna o placar', async () => {
    const app = buildApp(dbMock, 'Carla')
    const res = await request(app).get('/api/osu/leaderboard')
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
    expect(res.body.leaderboard).toEqual([{ operator_name: 'Maria', best_score: 22 }])
    expect(dbMock.getOsuLeaderboard).toHaveBeenCalledWith(10)
  })

  it('POST /score sem nome de operador não grava, mas não dá erro', async () => {
    const app = buildApp(dbMock, null)
    const res = await request(app).post('/api/osu/score').send({ score: 10 })
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
    expect(res.body.saved).toBe(false)
    expect(dbMock.submitOsuScore).not.toHaveBeenCalled()
  })

  it('POST /score rejeita score inválido', async () => {
    const app = buildApp(dbMock, 'Carla')
    const res = await request(app).post('/api/osu/score').send({ score: -5 })
    expect(res.status).toBe(400)
    expect(dbMock.submitOsuScore).not.toHaveBeenCalled()
  })

  it('POST /score grava com o nome do operador e o score enviado', async () => {
    const app = buildApp(dbMock, 'Carla')
    const res = await request(app).post('/api/osu/score').send({ score: 10 })
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
    expect(res.body.saved).toBe(true)
    expect(dbMock.submitOsuScore).toHaveBeenCalledWith('Carla', 10)
  })

  it('erro no banco vira 500 com a mensagem do erro', async () => {
    dbMock.getOsuLeaderboard.mockRejectedValue(new Error('boom'))
    const app = buildApp(dbMock, 'Carla')
    const res = await request(app).get('/api/osu/leaderboard')
    expect(res.status).toBe(500)
    expect(res.body.error).toBe('boom')
  })
})
