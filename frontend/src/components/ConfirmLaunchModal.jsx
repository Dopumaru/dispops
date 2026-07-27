// components/ConfirmLaunchModal.jsx — modal de confirmação antes de disparar/agendar
// Mostra um resumo (bot, base, velocidade, tipo de mensagem...) pra reduzir erro
// humano em disparos grandes, exigindo uma confirmação explícita.
import { createPortal } from 'react-dom'
import { AlertTriangle, X } from 'lucide-react'

export function ConfirmLaunchModal({ title, rows, confirmLabel, confirming, onConfirm, onClose, warning, children }) {
  return createPortal(
    <div className="modal-backdrop">
      <div className="modal" style={{ maxWidth: 440, width: '100%' }}>
        <div className="modal-header">
          <span className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={16} style={{ color: 'var(--yellow)' }} />
            {title}
          </span>
          <button className="btn btn-ghost btn-sm" onClick={onClose} disabled={confirming}><X size={14} /></button>
        </div>

        {warning && (
          <div style={{
            margin: '16px 24px 0', padding: '10px 12px', borderRadius: 8,
            background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.35)',
            display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12.5, color: 'var(--red, #ef4444)',
          }}>
            <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{warning}</span>
          </div>
        )}

        {/* Espaço pra avisos extras (ex: conformidade publicitária) — não
            bloqueiam a confirmação, só aparecem antes dela. */}
        {children && <div style={{ margin: '16px 24px 0' }}>{children}</div>}

        <div style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          {rows.map((r, i) => (
            <div key={i} style={{
              display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16,
              padding: '9px 0', borderBottom: i < rows.length - 1 ? '1px solid var(--border)' : 'none',
            }}>
              <span style={{ fontSize: 12.5, color: 'var(--muted)', flexShrink: 0 }}>{r.label}</span>
              <span style={{ fontSize: 13, color: r.color || 'var(--text)', fontWeight: 600, textAlign: 'right' }}>{r.value}</span>
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 10, padding: '4px 24px 20px' }}>
          <button type="button" className="btn btn-ghost" style={{ flex: 1, justifyContent: 'center' }}
            onClick={onClose} disabled={confirming}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" style={{ flex: 1, justifyContent: 'center' }}
            onClick={onConfirm} disabled={confirming}>
            {confirming ? 'Confirmando...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
