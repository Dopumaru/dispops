// tests/api.templates.test.js
//
// Cobre GET/POST/DELETE /api/templates depois de extrair essas rotas de
// server.js para api/routes/templates.js (puro reorganização de código,
// nenhuma mudança de comportamento esperada). Testa o router isolado, com
// dependências (db, log, requireAuth, getOperator) mockadas diretamente —
// não precisa subir o server.js inteiro nem depender de Redis/Supabase reais.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import express from 'express'
import request from 'supertest'
import createTemplatesRouter from '../api/routes/templates.js'

function buildApp(dbMock) {
  const app = express()
  app.use(express.json())
  const requireAuth = (req, res, next) => next()
  const getOperator = (req) => req.headers['x-operator-name'] || null
  const parseButtons = (raw) => {
    if (!raw) return []
    try { return typeof raw === 'string' ? JSON.parse(raw) : raw } catch { return [] }
  }
  app.use('/api/templates', createTemplatesRouter({
    db: dbMock,
    log: { ok: vi.fn(), error: vi.fn(), warn: vi.fn() },
    requireAuth,
    getOperator,
    parseButtons,
  }))
  return app
}

describe('rotas de templates (api/routes/templates.js)', () => {
  let dbMock
  beforeEach(() => {
    dbMock = {
      listTemplates: vi.fn(async () => [{ id: 't1', name: 'Boas-vindas' }]),
      saveTemplate: vi.fn(async (fields) => ({ id: 't2', ...fields })),
      deleteTemplate: vi.fn(async () => {}),
    }
  })

  it('GET /api/templates retorna a lista', async () => {
    const app = buildApp(dbMock)
    const res = await request(app).get('/api/templates')
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
    expect(res.body.templates).toEqual([{ id: 't1', name: 'Boas-vindas' }])
    expect(dbMock.listTemplates).toHaveBeenCalledWith(null)
  })

  it('GET /api/templates?botId=xyz passa o botId adiante', async () => {
    const app = buildApp(dbMock)
    await request(app).get('/api/templates?botId=xyz')
    expect(dbMock.listTemplates).toHaveBeenCalledWith('xyz')
  })

  it('POST /api/templates rejeita sem name', async () => {
    const app = buildApp(dbMock)
    const res = await request(app).post('/api/templates').send({ message: 'oi' })
    expect(res.status).toBe(400)
    expect(dbMock.saveTemplate).not.toHaveBeenCalled()
  })

  it('POST /api/templates salva com os campos certos e a atribuição de autor', async () => {
    const app = buildApp(dbMock)
    const res = await request(app).post('/api/templates')
      .set('x-operator-name', 'Carla')
      .send({ name: '  Boas-vindas  ', message: 'Oi!', bot_id: 'b1' })
    expect(res.status).toBe(201)
    expect(res.body.ok).toBe(true)
    expect(dbMock.saveTemplate).toHaveBeenCalledWith({
      name: 'Boas-vindas', file_type: 'text', message: 'Oi!',
      file_url: null, buttons: [], bot_id: 'b1', createdBy: 'Carla',
    })
  })

  it('DELETE /api/templates/:id chama deleteTemplate com o id certo', async () => {
    const app = buildApp(dbMock)
    const res = await request(app).delete('/api/templates/t1')
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
    expect(dbMock.deleteTemplate).toHaveBeenCalledWith('t1')
  })

  it('erro no banco vira 500 com a mensagem do erro', async () => {
    dbMock.listTemplates.mockRejectedValue(new Error('boom'))
    const app = buildApp(dbMock)
    const res = await request(app).get('/api/templates')
    expect(res.status).toBe(500)
    expect(res.body.error).toBe('boom')
  })
})
