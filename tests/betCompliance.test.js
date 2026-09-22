import { describe, it, expect } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const { checkBetCompliance, ADVERTENCIAS, withDisclaimer } = require('../shared/betCompliance.js')

const ADV = ADVERTENCIAS[0] // "...Apostar pode causar dependência"

const codigos = (f) => f.map(x => x.codigo)
const motivos = (f) => f.map(x => x.motivo).join(' | ')

// checkBetCompliance NÃO checa mais ausência de advertência: ela passou a ser
// anexada automaticamente a toda mensagem no momento do envio (withDisclaimer,
// testado mais abaixo) — apontar "falta a advertência" ao compor o texto seria
// falso alarme permanente, já que o texto nunca (e não deve) conter a frase.
describe('checkBetCompliance — advertência oficial não gera falso positivo', () => {
  it('a advertência "Aposta não é investimento" não dispara alerta contra si mesma', () => {
    // Ela contém a palavra "investimento", que é termo vigiado — sem tratamento
    // especial, a frase exigida pela lei acusaria a própria mensagem (relevante
    // se alguém digitar a advertência manualmente, ou ela aparecer em algum
    // texto por outro motivo).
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

describe('withDisclaimer — anexado automático ao envio, sempre em itálico', () => {
  const ITALICO = `<i>${ADVERTENCIAS[2]}</i>`

  it('anexa a advertência em <i> ao final, separada por linha em branco', () => {
    expect(withDisclaimer('Live às 20h!')).toBe(`Live às 20h!\n\n${ITALICO}`)
  })

  it('usa exatamente o texto pedido (índice 2), sem variar entre as três opções', () => {
    expect(ADVERTENCIAS[2]).toBe('Ministério da Fazenda adverte: Aposta não é investimento')
    expect(withDisclaimer('Live às 20h!')).toBe(`Live às 20h!\n\n<i>${ADVERTENCIAS[2]}</i>`)
  })

  it('mensagem vazia vira só a advertência em itálico (nunca envia mensagem em branco)', () => {
    expect(withDisclaimer('')).toBe(ITALICO)
    expect(withDisclaimer(null)).toBe(ITALICO)
    expect(withDisclaimer(undefined)).toBe(ITALICO)
  })

  it('não duplica se o texto já contiver a advertência (ex: digitada à mão) — não força itálico nesse caso', () => {
    const jaTem = `Live às 20h. ${ADVERTENCIAS[0]}`
    expect(withDisclaimer(jaTem)).toBe(jaTem)
  })

  it('tira espaço em branco nas pontas antes de decidir', () => {
    expect(withDisclaimer('   ')).toBe(ITALICO)
  })

  // A comparação de duplicidade é tolerante (mesma normalização do
  // checkBetCompliance) — quem já digitou a advertência manualmente em
  // agendamentos antigos raramente bate 100% com o texto oficial (acento,
  // caixa, tag). Uma checagem por igualdade exata deixaria essas variações
  // passar batido e duplicaria a frase em todo envio.
  it('não duplica mesmo sem acentuação idêntica', () => {
    const semAcento = 'Live hoje! Ministerio da Fazenda adverte: Apostar pode causar dependencia'
    expect(withDisclaimer(semAcento)).toBe(semAcento)
  })

  it('não duplica com capitalização diferente', () => {
    const maiusculas = 'LIVE HOJE! MINISTÉRIO DA FAZENDA ADVERTE: APOSTAR PODE CAUSAR DEPENDÊNCIA'
    expect(withDisclaimer(maiusculas)).toBe(maiusculas)
  })

  it('não duplica quando a advertência já digitada está dentro de uma tag', () => {
    const comTag = 'Live hoje! <b>Ministério da Fazenda adverte: Apostar pode causar dependência</b>'
    expect(withDisclaimer(comTag)).toBe(comTag)
  })

  it('não duplica se já contiver QUALQUER uma das três variantes oficiais, não só a usada aqui', () => {
    const outraVariante = `Live hoje! ${ADVERTENCIAS[2]}` // "...Aposta não é investimento"
    expect(withDisclaimer(outraVariante)).toBe(outraVariante)
  })
})

describe('checkBetCompliance — robustez', () => {
  it('não quebra com entradas vazias/nulas', () => {
    expect(() => checkBetCompliance('')).not.toThrow()
    expect(() => checkBetCompliance(null, null)).not.toThrow()
    expect(() => checkBetCompliance(undefined, [null, undefined])).not.toThrow()
  })
})
