import { useState, useEffect } from 'react'
import { AlertTriangle } from 'lucide-react'
import { checkBetCompliance } from '../lib/betCompliance'
import { api } from '../lib/api'

// Allowlist de domínios vem do servidor (env BET_ALLOWED_DOMAINS). Buscada uma
// vez e reaproveitada — não muda durante a sessão.
let cachedDomains = null
export function useComplianceDomains() {
  const [domains, setDomains] = useState(cachedDomains || [])
  useEffect(() => {
    if (cachedDomains) return
    api.getComplianceConfig()
      .then(d => { cachedDomains = d.allowedDomains || []; setDomains(cachedDomains) })
      .catch(() => { cachedDomains = [] })
  }, [])
  return domains
}

export function useComplianceFindings(message, buttons) {
  const domains = useComplianceDomains()
  try {
    return checkBetCompliance(message, buttons, { allowedDomains: domains })
  } catch {
    return [] // nunca deixa a checagem quebrar a tela de disparo
  }
}

/**
 * Aviso de conformidade publicitária. Alerta, nunca bloqueia — o envio
 * continua liberado; a decisão é de quem opera.
 */
export function ComplianceWarning({ findings, compact = false }) {
  if (!findings || findings.length === 0) return null

  const alta = findings.filter(f => f.severidade === 'alta')
  const cor = alta.length > 0 ? 'var(--red, #f87171)' : 'var(--yellow, #facc15)'

  return (
    <div style={{
      border: `1px solid ${cor}`,
      background: alta.length > 0 ? 'rgba(248,113,113,.08)' : 'rgba(250,204,21,.08)',
      borderRadius: 8,
      padding: compact ? '8px 10px' : '10px 12px',
      marginTop: 10,
      display: 'flex',
      gap: 8,
      alignItems: 'flex-start',
    }}>
      <AlertTriangle size={compact ? 13 : 15} color={cor} style={{ flexShrink: 0, marginTop: 1 }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: compact ? 12 : 13, fontWeight: 600, color: cor, marginBottom: 4 }}>
          Conformidade publicitária — {findings.length} ponto{findings.length > 1 ? 's' : ''} a revisar
        </div>
        <ul style={{ margin: 0, paddingLeft: 16, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {findings.map((f, i) => (
            <li key={i} style={{ fontSize: compact ? 11 : 12, color: 'var(--text)', lineHeight: 1.5 }}>
              {f.motivo}
              {f.severidade === 'media' && (
                <span style={{ color: 'var(--muted2)' }}> (revisar)</span>
              )}
            </li>
          ))}
        </ul>
        <div style={{ fontSize: 11, color: 'var(--muted2)', marginTop: 6 }}>
          Aviso apenas — o envio não está bloqueado. Não substitui a análise do jurídico.
        </div>
      </div>
    </div>
  )
}
