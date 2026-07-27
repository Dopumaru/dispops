import { describe, it, expect } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const { checkBetCompliance, ADVERTENCIAS, withDisclaimer } = require('../shared/betCompliance.js')

const ADV = ADVERTENCIAS[0] // "...Apostar pode causar dependência"

const codigos = (f) => f.map(x => x.codigo)
const motivos = (f) => f.map(x => x.motivo).join(' | ')

describe('checkBetCompliance — advertência obrigatória', () => {
  it('aponta quando a advertência está ausente', () => {
    const f = checkBetCompliance('Live hoje às 20h, participe!')
    expect(codigos(f)).toContain('advertencia_ausente')
  })

  it('aceita a advertência mesmo dentro de tags HTML', () => {
    const f = checkBetCompliance(`Live às 20h\n<b>${ADV}</b>`)
    expect(codigos(f)).not.toContain('advertencia_ausente')
  })

  it('aceita qualquer uma das três advertências oficiais', () => {
    for (const a of ADVERTENCIAS) {
      const f = checkBetCompliance(`Live às 20h. ${a}`)
      expect(codigos(f), `falhou para: ${a}`).not.toContain('advertencia_ausente')
    }
  })

  it('não exige acentuação idêntica para reconhecer a advertência', () => {
    const semAcento = 'Ministerio da Fazenda adverte: Apostar pode causar dependencia'
    const f = checkBetCompliance(`Live às 20h. ${semAcento}`)
    expect(codigos(f)).not.toContain('advertencia_ausente')
  })

  it('a advertência "Aposta não é investimento" não dispara alerta contra si mesma', () => {
    // Ela contém a palavra "investimento", que é termo vigiado — sem tratamento
    // especial, a frase exigida pela lei acusaria a própria mensagem.
    const f = checkBetCompliance(`Live às 20h. ${ADVERTENCIAS[2]}`)
    expect(f).toEqual([])
  })
})

describe('checkBetCompliance — termos proibidos', () => {
  it('aponta promessa de ganho garantido como severidade alta', () => {
    const f = checkBetCompliance(`${ADV} Entre no grupo do ganho garantido`)
    const item = f.find(x => x.codigo === 'termo_proibido')
    expect(item).toBeTruthy()
    expect(item.severidade).toBe('alta')
  })

  it('aponta "renda extra" e "sem risco"', () => {
    const f = checkBetCompliance(`${ADV} Faça sua renda extra sem risco`)
    expect(motivos(f)).toMatch(/fonte de renda/)
    expect(motivos(f)).toMatch(/sem risco/)
  })

  it('aponta pressão por ação imediata', () => {
    const f = checkBetCompliance(`${ADV} Última chance, só hoje!`)
    const urgencia = f.filter(x => /ação imediata/.test(x.motivo))
    expect(urgencia.length).toBeGreaterThanOrEqual(2)
    expect(urgencia.every(x => x.severidade === 'media')).toBe(true)
  })

  it('trata aposta como investimento quando o texto diz "invista"', () => {
    const f = checkBetCompliance(`${ADV} Invista no nosso grupo`)
    expect(motivos(f)).toMatch(/investimento/)
  })

  it('não acusa mensagem legítima (evita ruído que faria ignorarem o alerta)', () => {
    const f = checkBetCompliance(`Live começa às 20h no nosso canal. Assista agora. ${ADV}`)
    expect(f).toEqual([])
  })
})

describe('checkBetCompliance — domínio dos botões', () => {
  const botoes = [{ text: 'Entrar', type: 'url', value: 'https://naoautorizado.com/x' }]

  it('não checa domínio quando não há allowlist configurada', () => {
    const f = checkBetCompliance(`${ADV}`, botoes)
    expect(codigos(f)).not.toContain('dominio_nao_autorizado')
  })

  it('aponta domínio fora da allowlist', () => {
    const f = checkBetCompliance(`${ADV}`, botoes, { allowedDomains: ['casaautorizada.bet.br'] })
    expect(codigos(f)).toContain('dominio_nao_autorizado')
  })

  it('aceita domínio da allowlist e seus subdomínios', () => {
    const ok = [
      { text: 'A', type: 'url', value: 'https://casaautorizada.bet.br/live' },
      { text: 'B', type: 'url', value: 'https://www.casaautorizada.bet.br/live' },
      { text: 'C', type: 'url', value: 'https://promo.casaautorizada.bet.br/live' },
    ]
    const f = checkBetCompliance(`${ADV}`, ok, { allowedDomains: ['casaautorizada.bet.br'] })
    expect(codigos(f)).not.toContain('dominio_nao_autorizado')
  })

  it('não confunde domínio que apenas termina com o texto autorizado', () => {
    const falso = [{ text: 'X', type: 'url', value: 'https://falsacasaautorizada.bet.br/live' }]
    const f = checkBetCompliance(`${ADV}`, falso, { allowedDomains: ['casaautorizada.bet.br'] })
    expect(codigos(f)).toContain('dominio_nao_autorizado')
  })

  it('ignora botões START (não são link) e URLs malformadas', () => {
    const mistos = [
      { text: 'Start', type: 'start', value: 'promo123' },
      { text: 'Quebrado', type: 'url', value: 'nao-e-url' },
    ]
    const f = checkBetCompliance(`${ADV}`, mistos, { allowedDomains: ['casaautorizada.bet.br'] })
    expect(codigos(f)).not.toContain('dominio_nao_autorizado')
  })
})

describe('withDisclaimer — anexado automático ao envio', () => {
  it('anexa a advertência fixa ao final, separada por linha em branco', () => {
    expect(withDisclaimer('Live às 20h!')).toBe(`Live às 20h!\n\n${ADVERTENCIAS[0]}`)
  })

  it('usa exatamente o texto pedido, sem variar entre as três opções', () => {
    expect(ADVERTENCIAS[0]).toBe('Ministério da Fazenda adverte: Apostar pode causar dependência')
  })

  it('mensagem vazia vira só a advertência (nunca envia mensagem em branco)', () => {
    expect(withDisclaimer('')).toBe(ADVERTENCIAS[0])
    expect(withDisclaimer(null)).toBe(ADVERTENCIAS[0])
    expect(withDisclaimer(undefined)).toBe(ADVERTENCIAS[0])
  })

  it('não duplica se o texto já contiver a advertência (ex: digitada à mão)', () => {
    const jaTem = `Live às 20h. ${ADVERTENCIAS[0]}`
    expect(withDisclaimer(jaTem)).toBe(jaTem)
  })

  it('tira espaço em branco nas pontas antes de decidir', () => {
    expect(withDisclaimer('   ')).toBe(ADVERTENCIAS[0])
  })
})

describe('checkBetCompliance — robustez', () => {
  it('não quebra com entradas vazias/nulas', () => {
    expect(() => checkBetCompliance('')).not.toThrow()
    expect(() => checkBetCompliance(null, null)).not.toThrow()
    expect(() => checkBetCompliance(undefined, [null, undefined])).not.toThrow()
  })
})
