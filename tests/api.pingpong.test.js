// tests/api.pingpong.test.js
//
// Cobre GET /api/pingpong/leaderboard e POST /api/pingpong/score, testando o
// router isolado (mesmo padrão de tests/api.templates.test.js) — dependências
// mockadas diretamente, sem precisar subir server.js inteiro.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import express from 'express'
import request from 'supertest'
import createPingpongRouter from '../api/routes/pingpong.js'

function buildApp(dbMock, operatorName) {
  const app = express()
  app.use(express.json())
  const requireAuth = (req, res, next) => next()
  const getOperator = () => operatorName
  app.use('/api/pingpong', createPingpongRouter({
    db: dbMock,
    log: { ok: vi.fn(), error: vi.fn(), warn: vi.fn() },
    requireAuth,
    getOperator,
  }))
  return app
}

describe('rotas do placar de pingue-pongue (api/routes/pingpong.js)', () => {
  let dbMock
  beforeEach(() => {
    dbMock = {
      getPingpongLeaderboard: vi.fn(async () => [{ operator_name: 'Maria', best_score: 42 }]),
      submitPingpongScore: vi.fn(async (name, score) => ({ operator_name: name, best_score: score })),
    }
  })

  it('GET /leaderboard retorna o placar', async () => {
    const app = buildApp(dbMock, 'Carla')
    const res = await request(app).get('/api/pingpong/leaderboard')
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
    expect(res.body.leaderboard).toEqual([{ operator_name: 'Maria', best_score: 42 }])
    expect(dbMock.getPingpongLeaderboard).toHaveBeenCalledWith(10)
  })

  it('POST /score sem nome de operador não grava, mas não dá erro', async () => {
    const app = buildApp(dbMock, null)
    const res = await request(app).post('/api/pingpong/score').send({ score: 30 })
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
    expect(res.body.saved).toBe(false)
    expect(dbMock.submitPingpongScore).not.toHaveBeenCalled()
  })

  it('POST /score rejeita score inválido', async () => {
    const app = buildApp(dbMock, 'Carla')
    const res = await request(app).post('/api/pingpong/score').send({ score: -5 })
    expect(res.status).toBe(400)
    expect(dbMock.submitPingpongScore).not.toHaveBeenCalled()
  })

  it('POST /score grava com o nome do operador e o score enviado', async () => {
    const app = buildApp(dbMock, 'Carla')
    const res = await request(app).post('/api/pingpong/score').send({ score: 30 })
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
    expect(res.body.saved).toBe(true)
    expect(dbMock.submitPingpongScore).toHaveBeenCalledWith('Carla', 30)
  })

  it('erro no banco vira 500 com a mensagem do erro', async () => {
    dbMock.getPingpongLeaderboard.mockRejectedValue(new Error('boom'))
    const app = buildApp(dbMock, 'Carla')
    const res = await request(app).get('/api/pingpong/leaderboard')
    expect(res.status).toBe(500)
    expect(res.body.error).toBe('boom')
  })
})
