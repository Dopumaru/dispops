// tests/api.dodge.test.js
//
// Cobre GET /api/dodge/leaderboard e POST /api/dodge/score, testando o
// router isolado (mesmo padrão de tests/api.pingpong.test.js).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import express from 'express'
import request from 'supertest'
import createDodgeRouter from '../api/routes/dodge.js'

function buildApp(dbMock, operatorName) {
  const app = express()
  app.use(express.json())
  const requireAuth = (req, res, next) => next()
  const getOperator = () => operatorName
  app.use('/api/dodge', createDodgeRouter({
    db: dbMock,
    log: { ok: vi.fn(), error: vi.fn(), warn: vi.fn() },
    requireAuth,
    getOperator,
  }))
  return app
}

describe('rotas do placar da esquiva (api/routes/dodge.js)', () => {
  let dbMock
  beforeEach(() => {
    dbMock = {
      getDodgeLeaderboard: vi.fn(async () => [{ operator_name: 'Maria', best_score: 18356 }]),
      submitDodgeScore: vi.fn(async (name, score) => ({ operator_name: name, best_score: score })),
    }
  })

  it('GET /leaderboard retorna o placar', async () => {
    const app = buildApp(dbMock, 'Carla')
    const res = await request(app).get('/api/dodge/leaderboard')
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
    expect(res.body.leaderboard).toEqual([{ operator_name: 'Maria', best_score: 18356 }])
    expect(dbMock.getDodgeLeaderboard).toHaveBeenCalledWith(10)
  })

  it('POST /score sem nome de operador não grava, mas não dá erro', async () => {
    const app = buildApp(dbMock, null)
    const res = await request(app).post('/api/dodge/score').send({ score: 5000 })
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
    expect(res.body.saved).toBe(false)
    expect(dbMock.submitDodgeScore).not.toHaveBeenCalled()
  })

  it('POST /score rejeita score inválido', async () => {
    const app = buildApp(dbMock, 'Carla')
    const res = await request(app).post('/api/dodge/score').send({ score: -5 })
    expect(res.status).toBe(400)
    expect(dbMock.submitDodgeScore).not.toHaveBeenCalled()
  })

  it('POST /score grava com o nome do operador e o score enviado', async () => {
    const app = buildApp(dbMock, 'Carla')
    const res = await request(app).post('/api/dodge/score').send({ score: 5000 })
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
    expect(res.body.saved).toBe(true)
    expect(dbMock.submitDodgeScore).toHaveBeenCalledWith('Carla', 5000)
  })

  it('erro no banco vira 500 com a mensagem do erro', async () => {
    dbMock.getDodgeLeaderboard.mockRejectedValue(new Error('boom'))
    const app = buildApp(dbMock, 'Carla')
    const res = await request(app).get('/api/dodge/leaderboard')
    expect(res.status).toBe(500)
    expect(res.body.error).toBe('boom')
  })
})
