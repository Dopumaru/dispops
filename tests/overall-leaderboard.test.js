// tests/overall-leaderboard.test.js
//
// Testa computeOverallPoints (shared/supabase.js) — a função pura que combina
// os 3 rankings dos minigames num único "geral" por pontos de colocação
// (1º=10, 2º=9, ... 10º=1). Não toca Supabase de verdade.
import { describe, it, expect } from 'vitest'
import { computeOverallPoints } from '../shared/supabase.js'

describe('computeOverallPoints', () => {
  it('soma pontos de colocação entre os jogos', () => {
    const pingpong = [{ operator_name: 'Ana' }, { operator_name: 'Bia' }]
    const dodge    = [{ operator_name: 'Bia' }, { operator_name: 'Ana' }]
    const osu      = [{ operator_name: 'Ana' }]

    const result = computeOverallPoints([pingpong, dodge, osu])
    // Ana: 1º ping-pong (10) + 2º esquiva (9) + 1º reação (10) = 29
    // Bia: 2º ping-pong (9) + 1º esquiva (10) = 19
    expect(result).toEqual([
      { operator_name: 'Ana', total_points: 29 },
      { operator_name: 'Bia', total_points: 19 },
    ])
  })

  it('quem só jogou um jogo ainda entra no ranking', () => {
    const result = computeOverallPoints([[{ operator_name: 'Carla' }], [], []])
    expect(result).toEqual([{ operator_name: 'Carla', total_points: 10 }])
  })

  it('colocações além da 10ª não somam pontos', () => {
    const list = Array.from({ length: 12 }, (_, i) => ({ operator_name: `p${i}` }))
    const result = computeOverallPoints([list])
    expect(result.find(r => r.operator_name === 'p10')).toBeUndefined()
    expect(result.find(r => r.operator_name === 'p9').total_points).toBe(1) // 10ª colocação (índice 9)
  })

  it('respeita o limite pedido', () => {
    const list = Array.from({ length: 5 }, (_, i) => ({ operator_name: `p${i}` }))
    const result = computeOverallPoints([list], 2)
    expect(result).toHaveLength(2)
  })

  it('sem nenhum dado retorna lista vazia', () => {
    expect(computeOverallPoints([[], [], []])).toEqual([])
  })
})
