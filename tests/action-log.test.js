// tests/action-log.test.js
//
// Testa buildActionEvents (shared/supabase.js) — a função pura que monta o
// feed cronológico do histórico de ações a partir das linhas cruas de
// campanhas/agendamentos/templates. Não toca Supabase de verdade.
import { describe, it, expect } from 'vitest'
import { buildActionEvents } from '../shared/supabase.js'

describe('buildActionEvents', () => {
  it('gera um evento "created" pra campanha com created_by', () => {
    const campaigns = [{
      id: '1', type: 'campaign', message: '<b>Oi</b> mundo', created_by: 'Ana',
      created_at: '2026-07-01T10:00:00Z', updated_at: '2026-07-01T10:00:00Z',
    }]
    const result = buildActionEvents(campaigns, [], [])
    expect(result).toEqual([
      { at: '2026-07-01T10:00:00Z', by: 'Ana', action: 'created', entity: 'campaign', label: 'Oi mundo' },
    ])
  })

  it('uma campanha pausada e depois cancelada gera dois eventos', () => {
    const campaigns = [{
      id: '1', type: 'campaign', message: 'Teste', created_by: null,
      paused_by: 'Bia', canceled_by: 'Carla',
      created_at: '2026-07-01T10:00:00Z', updated_at: '2026-07-01T11:00:00Z',
    }]
    const result = buildActionEvents(campaigns, [], [])
    expect(result).toHaveLength(2)
    expect(result.find(e => e.action === 'paused').by).toBe('Bia')
    expect(result.find(e => e.action === 'canceled').by).toBe('Carla')
  })

  it('ignora eventos sem operador (coluna nula ou ainda não migrada)', () => {
    const campaigns = [{ id: '1', type: 'campaign', message: 'x', created_at: '2026-07-01T10:00:00Z', updated_at: '2026-07-01T10:00:00Z' }]
    const scheduled = [{ id: '2', label: 'Agendado', created_at: '2026-07-01T10:00:00Z', updated_at: '2026-07-01T10:00:00Z' }]
    expect(buildActionEvents(campaigns, scheduled, [])).toEqual([])
  })

  it('ordena os eventos das 3 origens por data, mais recente primeiro', () => {
    const campaigns = [{ id: '1', type: 'campaign', message: 'Camp', created_by: 'Ana', created_at: '2026-07-01T08:00:00Z', updated_at: '2026-07-01T08:00:00Z' }]
    const scheduled = [{ id: '2', label: 'Agendado', created_by: 'Bia', created_at: '2026-07-01T12:00:00Z', updated_at: '2026-07-01T12:00:00Z' }]
    const templates = [{ id: '3', name: 'Template', created_by: 'Carla', created_at: '2026-07-01T10:00:00Z' }]
    const result = buildActionEvents(campaigns, scheduled, templates)
    expect(result.map(e => e.by)).toEqual(['Bia', 'Carla', 'Ana'])
  })

  it('usa rótulo padrão quando a campanha não tem mensagem/agendamento não tem nome', () => {
    const campaigns = [{ id: '1', type: 'sequence', message: '', created_by: 'Ana', created_at: '2026-07-01T10:00:00Z', updated_at: '2026-07-01T10:00:00Z' }]
    const scheduled = [{ id: '2', label: null, created_by: 'Bia', created_at: '2026-07-01T09:00:00Z', updated_at: '2026-07-01T09:00:00Z' }]
    const result = buildActionEvents(campaigns, scheduled, [])
    expect(result.find(e => e.entity === 'campaign').label).toBe('Sequência sem mensagem')
    expect(result.find(e => e.entity === 'scheduled').label).toBe('Agendamento sem nome')
  })

  it('respeita o limite pedido', () => {
    const campaigns = Array.from({ length: 5 }, (_, i) => ({
      id: String(i), type: 'campaign', message: `Camp ${i}`, created_by: 'Ana',
      created_at: `2026-07-0${i + 1}T10:00:00Z`, updated_at: `2026-07-0${i + 1}T10:00:00Z`,
    }))
    expect(buildActionEvents(campaigns, [], [], 2)).toHaveLength(2)
  })
})
