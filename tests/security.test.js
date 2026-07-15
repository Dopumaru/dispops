// tests/security.test.js
import { describe, it, expect } from 'vitest'
import { timingSafeEqualStr } from '../shared/security.js'

describe('timingSafeEqualStr', () => {
  it('retorna true para strings idênticas', () => {
    expect(timingSafeEqualStr('minha-chave-secreta', 'minha-chave-secreta')).toBe(true)
  })

  it('retorna false para strings diferentes de mesmo tamanho', () => {
    expect(timingSafeEqualStr('minha-chave-secreta', 'outra-chave-secreta')).toBe(false)
  })

  it('retorna false para strings de tamanhos diferentes, sem lançar erro', () => {
    expect(timingSafeEqualStr('curta', 'muito-mais-longa-que-a-primeira')).toBe(false)
  })

  it('retorna false para string vazia comparada com chave real', () => {
    expect(timingSafeEqualStr('', 'minha-chave-secreta')).toBe(false)
  })
})
