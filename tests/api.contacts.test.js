// tests/api.contacts.test.js
//
// Cobre as rotas mais sensíveis do sistema: as que recebem chamadas de fora
// (n8n, CRM, o próprio bot) autenticadas apenas por INTERNAL_KEY.
//
// SUPABASE_URL/SUPABASE_SERVICE_KEY não são definidos em teste de propósito:
// shared/supabase.js já foi projetado para funcionar em modo "não configurado"
// (não lança erro, apenas não persiste nada), então os testes conseguem exercitar
// as rotas de ponta a ponta sem bater em rede real. Redis e BullMQ são mockados
// porque, ao contrário do Supabase, tentam abrir conexão de verdade ao carregar o módulo.
import { describe, it, expect, vi } from 'vitest'
import request from 'supertest'

vi.mock('../shared/redis', () => ({
  redis: { on: vi.fn(), get: vi.fn(), set: vi.fn() },
  makeRedis: vi.fn(() => ({ on: vi.fn() })),
  acquireBotLock: vi.fn(),
  getBotLockOwner: vi.fn(),
  releaseBotLock: vi.fn(),
}))

vi.mock('bullmq', () => ({
  Queue: vi.fn().mockImplementation(() => ({
    add: vi.fn(),
    getJob: vi.fn(),
  })),
}))

const { default: app } = await import('../api/server.js')

const INTERNAL_KEY = process.env.INTERNAL_KEY

describe('POST /api/contacts/upsert', () => {
  it('rejeita requisição sem x-internal-key', async () => {
    const res = await request(app)
      .post('/api/contacts/upsert')
      .send({ workspace_id: 1, contacts: [{ user_id: 123 }] })
    expect(res.status).toBe(403)
  })

  it('rejeita requisição com x-internal-key errada', async () => {
    const res = await request(app)
      .post('/api/contacts/upsert')
      .set('x-internal-key', 'chave-errada')
      .send({ workspace_id: 1, contacts: [{ user_id: 123 }] })
    expect(res.status).toBe(403)
  })

  it('rejeita quando workspace_id está ausente', async () => {
    const res = await request(app)
      .post('/api/contacts/upsert')
      .set('x-internal-key', INTERNAL_KEY)
      .send({ contacts: [{ user_id: 123 }] })
    expect(res.status).toBe(400)
  })

  it('rejeita quando contacts não é um array não vazio', async () => {
    const res = await request(app)
      .post('/api/contacts/upsert')
      .set('x-internal-key', INTERNAL_KEY)
      .send({ workspace_id: 1, contacts: [] })
    expect(res.status).toBe(400)
  })

  it('aceita chave correta e payload válido, mesmo com um contato de user_id inválido misturado', async () => {
    const res = await request(app)
      .post('/api/contacts/upsert')
      .set('x-internal-key', INTERNAL_KEY)
      .send({
        workspace_id: 1,
        contacts: [
          { user_id: 123456, first_name: 'Ana' },
          { user_id: 'abc', first_name: 'Inválido' }, // deve ser filtrado, não deve derrubar a rota
        ],
      })
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
  })
})

describe('PATCH /api/contacts/status', () => {
  it('rejeita sem x-internal-key', async () => {
    const res = await request(app)
      .patch('/api/contacts/status')
      .send({ workspace_id: 1, user_id: 123, status: 'bloqueado' })
    expect(res.status).toBe(403)
  })

  it('rejeita user_id inválido', async () => {
    const res = await request(app)
      .patch('/api/contacts/status')
      .set('x-internal-key', INTERNAL_KEY)
      .send({ workspace_id: 1, user_id: 'não-é-numero', status: 'bloqueado' })
    expect(res.status).toBe(400)
  })

  it('rejeita status ausente', async () => {
    const res = await request(app)
      .patch('/api/contacts/status')
      .set('x-internal-key', INTERNAL_KEY)
      .send({ workspace_id: 1, user_id: 123 })
    expect(res.status).toBe(400)
  })

  it('aceita chave correta e payload válido', async () => {
    const res = await request(app)
      .patch('/api/contacts/status')
      .set('x-internal-key', INTERNAL_KEY)
      .send({ workspace_id: 1, user_id: 123, status: 'Bloqueado' })
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
  })
})
