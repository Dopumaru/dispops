// shared/betCompliance.js — checagem de conformidade publicitária para apostas
// (Portaria SPA/MF nº 1.964/2026, que alterou a nº 1.231/2024, em vigor desde
// 17/07/2026). Roda antes do disparo, no mesmo ponto onde o HTML já é validado.
//
// IMPORTANTE: isto ALERTA, não bloqueia — a decisão de enviar continua sendo de
// quem opera. E não substitui análise jurídica: é uma rede de segurança contra
// erro humano (esquecer a advertência, deixar passar um termo proibido), não um
// certificado de conformidade.
'use strict'

// Texto literal exigido pela portaria. A peça deve exibir uma das três.
const ADVERTENCIAS = [
  'Ministério da Fazenda adverte: Apostar pode causar dependência',
  'Ministério da Fazenda adverte: Apostar faz você perder dinheiro',
  'Ministério da Fazenda adverte: Aposta não é investimento',
]

// Tira tags HTML, acentos e caixa pra comparação tolerante — a advertência
// costuma vir dentro de <b>, e "Ministério"/"ministerio" devem casar igual.
function normalizeText(s) {
  return String(s || '')
    .replace(/<[^>]*>/g, ' ')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

// Lista deliberadamente conservadora. Termo genérico demais (ex: "agora"
// sozinho) apareceria em quase toda mensagem e treinaria a equipe a ignorar o
// aviso — o que destruiria o valor do alerta. Só entram padrões que são
// claramente promessa de retorno ou pressão por ação imediata.
const TERMOS_PROIBIDOS = [
  // Promessa de ganho — vedação direta (informação enganosa sobre probabilidade)
  { re: /\bganhos? garantidos?\b/,            severidade: 'alta',  motivo: 'promete ganho garantido' },
  { re: /\blucro (garantido|certo)\b/,        severidade: 'alta',  motivo: 'promete lucro garantido' },
  { re: /\bretorno garantido\b/,              severidade: 'alta',  motivo: 'promete retorno garantido' },
  { re: /\bvitoria garantida\b/,              severidade: 'alta',  motivo: 'promete vitória garantida' },
  { re: /\bgreen (garantido|certo)\b/,        severidade: 'alta',  motivo: 'promete resultado garantido' },
  { re: /\b(dinheiro|grana|money) facil\b/,   severidade: 'alta',  motivo: 'apresenta aposta como dinheiro fácil' },
  { re: /\brenda extra\b/,                    severidade: 'alta',  motivo: 'apresenta aposta como fonte de renda' },
  { re: /\bsem risco\b|\brisco zero\b/,       severidade: 'alta',  motivo: 'sugere aposta sem risco' },
  { re: /\baposta (segura|garantida)\b/,      severidade: 'alta',  motivo: 'sugere aposta segura/garantida' },
  { re: /\bmetodo infalivel\b/,               severidade: 'alta',  motivo: 'sugere método infalível' },
  { re: /\b100% de acerto\b/,                 severidade: 'alta',  motivo: 'promete acerto certo' },

  // Aposta como investimento — contradiz a própria advertência oficial
  { re: /\binvist[ae]\b|\binvestimento\b/,    severidade: 'media', motivo: 'trata aposta como investimento' },

  // Pressão por ação imediata / mecânica promocional
  { re: /\b(so|somente) hoje\b/,              severidade: 'media', motivo: 'pressão por ação imediata' },
  { re: /\bultim[ao]s? (chance|chances|vagas|horas)\b/, severidade: 'media', motivo: 'pressão por ação imediata' },
  { re: /\bpor tempo limitado\b/,             severidade: 'media', motivo: 'pressão por ação imediata' },
  { re: /\b(acaba|termina) hoje\b/,           severidade: 'media', motivo: 'pressão por ação imediata' },
  { re: /\bagora ou nunca\b/,                 severidade: 'media', motivo: 'pressão por ação imediata' },
  { re: /\bnao perca tempo\b/,                severidade: 'media', motivo: 'pressão por ação imediata' },
  { re: /\bcorre (que|pra|para|la)\b/,        severidade: 'media', motivo: 'pressão por ação imediata' },
]

function hostOf(url) {
  try {
    return new URL(String(url)).hostname.replace(/^www\./, '').toLowerCase()
  } catch {
    return null // URL malformada é problema de outro validador, não deste
  }
}

/**
 * Analisa a peça e retorna a lista de apontamentos.
 * @param {string} text  mensagem/legenda (pode conter HTML do Telegram)
 * @param {Array}  buttons  [{ text, type: 'url'|'start', value }]
 * @param {Object} options  { allowedDomains?: string[] }
 * @returns {Array<{ codigo, severidade, motivo }>}  vazio = nada apontado
 */
function checkBetCompliance(text, buttons = [], options = {}) {
  const findings = []
  const normalized = normalizeText(text)

  // Não checa mais a ausência da advertência aqui: ela é anexada
  // automaticamente a toda mensagem no momento do envio (worker.js,
  // withDisclaimer), então apontar "falta a advertência" na hora de compor o
  // texto seria falso alarme permanente — o texto nunca tem a frase (nem deve
  // ter, pra não duplicar), mas a mensagem que sai sempre tem.

  // A advertência oficial "Aposta não é investimento" contém a palavra
  // "investimento" — sem removê-la antes da varredura, a própria frase exigida
  // pela portaria dispararia o alerta de termo proibido contra si mesma.
  let semAdvertencia = normalized
  for (const a of ADVERTENCIAS) semAdvertencia = semAdvertencia.split(normalizeText(a)).join(' ')

  for (const termo of TERMOS_PROIBIDOS) {
    if (termo.re.test(semAdvertencia)) {
      findings.push({ codigo: 'termo_proibido', severidade: termo.severidade, motivo: termo.motivo })
    }
  }

  // Só checa domínio quando há allowlist configurada — sem ela, apontar
  // "domínio não autorizado" em todo link seria ruído puro.
  const allowed = (options.allowedDomains || []).map(d => String(d).replace(/^www\./, '').toLowerCase()).filter(Boolean)
  if (allowed.length > 0) {
    for (const b of buttons || []) {
      if (!b || b.type !== 'url' || !b.value) continue
      const host = hostOf(b.value)
      if (!host) continue
      if (!allowed.some(d => host === d || host.endsWith('.' + d))) {
        findings.push({
          codigo: 'dominio_nao_autorizado',
          severidade: 'alta',
          motivo: `Botão "${b.text || b.value}" aponta para ${host}, fora da lista de operadores autorizados`,
        })
      }
    }
  }

  return findings
}

// Advertência obrigatória anexada automaticamente a toda mensagem enviada
// (worker.js, no único ponto real de saída pro Telegram — cobre disparo
// imediato, agendado, sequências e testes A/B sem depender de quem dispara
// lembrar de incluir). Não duplica se o texto já contiver a frase (ex: alguém
// digitou à mão) — nesse caso não mexe na formatação que a pessoa já usou.
// Vai sempre em itálico (<i>), então quem chama isto precisa garantir
// parse_mode HTML no envio, senão a tag aparece literalmente.
const DISCLAIMER_HTML = `<i>${ADVERTENCIAS[0]}</i>`

function withDisclaimer(text) {
  const base = (text || '').trim()
  // Comparação tolerante (mesma de normalizeText) — evita duplicar quando
  // alguém já digitou a advertência manualmente, mas sem acento, com letra
  // diferente, ou dentro de uma tag (<b>advertência</b>). Uma checagem por
  // igualdade exata deixaria passar essas variações e duplicaria a frase.
  // Checa as três variantes oficiais, não só a usada aqui: quem já tinha
  // digitado manualmente uma das outras duas antes dessa mudança não deve
  // acabar com duas advertências diferentes na mesma mensagem.
  const normalizedBase = normalizeText(base)
  if (ADVERTENCIAS.some(a => normalizedBase.includes(normalizeText(a)))) return base
  return base ? `${base}\n\n${DISCLAIMER_HTML}` : DISCLAIMER_HTML
}

module.exports = { checkBetCompliance, ADVERTENCIAS, withDisclaimer }
