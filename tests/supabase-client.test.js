// tests/supabase-client.test.js
//
// Regressão do incidente de 2026-07-15: adicionar package-lock.json fixou
// @supabase/supabase-js numa versão cujo RealtimeClient exige WebSocket nativo
// (Node 22+), derrubando createClient() em runtimes mais antigos com
// "Node.js detected but native WebSocket not found" — mesmo o app nunca usando
// realtime. Este teste simula um Node sem WebSocket global (removendo-o) e garante
// que shared/supabase.js continua funcionando graças ao transporte `ws` explícito.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

describe('shared/supabase — client em runtime sem WebSocket nativo', () => {
  const originalWebSocket = globalThis.WebSocket

  beforeEach(() => {
    delete globalThis.WebSocket
    process.env.SUPABASE_URL = 'https://exemplo.supabase.co'
    process.env.SUPABASE_SERVICE_KEY = 'chave-fake-de-teste'
    vi.resetModules()
  })

  afterEach(() => {
    globalThis.WebSocket = originalWebSocket
    delete process.env.SUPABASE_URL
    delete process.env.SUPABASE_SERVICE_KEY
  })

  it('não lança "native WebSocket not found" ao criar o client', async () => {
    const db = await import('../shared/supabase.js')
    expect(() => db.enabled()).not.toThrow()
    expect(db.enabled()).toBe(true)
  })
})
