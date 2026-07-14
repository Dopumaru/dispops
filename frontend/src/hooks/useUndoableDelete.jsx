import { useState, useRef, useCallback } from 'react'

// Exclusão com "desfazer" — em vez de excluir na hora, remove da tela
// otimisticamente e só executa a exclusão de verdade depois de alguns
// segundos, dando tempo da pessoa desfazer por engano.
export function useUndoableDelete(delayMs = 5000) {
  const [pending, setPending] = useState(null) // { label, onConfirm, onRestore }
  const timerRef = useRef(null)
  const pendingRef = useRef(null)

  const scheduleDelete = useCallback((label, onConfirm, onRestore) => {
    // Se já tinha uma exclusão pendente, confirma ela antes de agendar a nova
    // (evita perder a exclusão anterior silenciosamente)
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      pendingRef.current?.onConfirm?.()
    }
    const entry = { label, onConfirm, onRestore }
    pendingRef.current = entry
    setPending(entry)
    timerRef.current = setTimeout(() => {
      onConfirm()
      pendingRef.current = null
      timerRef.current = null
      setPending(null)
    }, delayMs)
  }, [])

  const undo = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = null
    pendingRef.current?.onRestore?.() // devolve o item pra lista visível
    pendingRef.current = null
    setPending(null)
  }, [])

  return { pending, scheduleDelete, undo }
}

// Barra fixa no rodapé mostrando o que foi excluído, com botão de desfazer.
export function UndoBar({ pending, onUndo }) {
  if (!pending) return null
  return (
    <div style={{
      position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)',
      background: 'var(--bg2)', border: '1px solid var(--border2)', borderRadius: 10,
      padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 12,
      boxShadow: 'var(--shadow-lg)', zIndex: 500, fontSize: 13, color: 'var(--text)',
      animation: 'toastIn 0.3s cubic-bezier(0.34, 1.56, 0.64, 1)',
    }}>
      <span>{pending.label} excluído</span>
      <button
        className="btn btn-ghost btn-sm"
        onClick={onUndo}
        style={{ color: 'var(--accent)', fontWeight: 700 }}
      >
        Desfazer
      </button>
    </div>
  )
}
