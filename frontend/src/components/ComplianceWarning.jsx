import { useState, useEffect } from 'react'
import { AlertTriangle, Megaphone } from 'lucide-react'
import { checkBetCompliance, ADVERTENCIAS } from '../lib/betCompliance'
import { api } from '../lib/api'

const DISCLAIMER_TEXT = ADVERTENCIAS[0] // "Ministério da Fazenda adverte: Apostar pode causar dependência"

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
 * Aviso BEM DESTACADO: a advertência do Ministério da Fazenda é anexada
 * automaticamente a toda mensagem enviada (worker.js) — disparo imediato,
 * agendado, sequência ou teste A/B. Isto não é uma opção nem um lembrete pra
 * digitar manualmente: acontece sozinho no envio, sempre. Único caso em que
 * não é possível: vídeo circular, porque o Telegram não tem campo de
 * texto/legenda pra esse formato.
 */
export function DisclaimerAutoAttachNotice({ fileType }) {
  const isVideoNote = fileType === 'video_note'
  return (
    <div style={{
      border: `1px solid ${isVideoNote ? 'var(--red, #f87171)' : 'var(--accent)'}`,
      background: isVideoNote ? 'rgba(248,113,113,.08)' : 'rgba(99,179,237,.08)',
      borderRadius: 8,
      padding: '10px 12px',
      marginBottom: 12,
      display: 'flex',
      gap: 8,
      alignItems: 'flex-start',
    }}>
      <Megaphone size={15} color={isVideoNote ? 'var(--red, #f87171)' : 'var(--accent)'} style={{ flexShrink: 0, marginTop: 1 }} />
      <div style={{ flex: 1, minWidth: 0, fontSize: 12, color: 'var(--text)', lineHeight: 1.5 }}>
        {isVideoNote ? (
          <>
            <strong style={{ color: 'var(--red, #f87171)' }}>Atenção:</strong> vídeo circular não tem campo de legenda no Telegram —
            a advertência abaixo <strong>não pode</strong> ser anexada automaticamente a este formato. Considere incluí-la
            verbalmente no vídeo ou usar outro tipo de mídia.
          </>
        ) : (
          <>Esta frase é <strong>anexada automaticamente em itálico ao final</strong> de toda mensagem enviada, sem precisar digitar nada:</>
        )}
        <div style={{
          marginTop: 6, padding: '6px 10px', borderRadius: 6,
          background: 'var(--bg3)', fontWeight: 700, fontSize: 12.5,
          fontStyle: isVideoNote ? 'normal' : 'italic',
          color: isVideoNote ? 'var(--muted)' : 'var(--text)',
          textDecoration: isVideoNote ? 'line-through' : 'none',
        }}>
          {DISCLAIMER_TEXT}
        </div>
      </div>
    </div>
  )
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
