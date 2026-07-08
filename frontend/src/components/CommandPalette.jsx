import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Search } from 'lucide-react'

// Command palette (Ctrl+K / Cmd+K) — busca rápida pelas páginas do sistema.
// Fica sempre montado (como o DeskPet/ToastList) e controla seu próprio
// estado de abertura via listener global de teclado.
export function CommandPalette({ pages, onNavigate }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const inputRef = useRef(null)

  useEffect(() => {
    function onKeyDown(e) {
      const isK = e.key === 'k' || e.key === 'K'
      if ((e.metaKey || e.ctrlKey) && isK) {
        e.preventDefault()
        setOpen(v => !v)
        return
      }
      if (e.key === 'Escape' && open) {
        setOpen(false)
      }
    }
    function onExternalOpen() { setOpen(true) }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('dispops:open-command-palette', onExternalOpen)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('dispops:open-command-palette', onExternalOpen)
    }
  }, [open])

  useEffect(() => {
    if (open) {
      setQuery('')
      setSelected(0)
      setTimeout(() => inputRef.current?.focus(), 10)
    }
  }, [open])

  const filtered = (pages || []).filter(p =>
    p.label.toLowerCase().includes(query.trim().toLowerCase())
  )

  useEffect(() => { setSelected(0) }, [query])

  function choose(page) {
    if (!page) return
    onNavigate(page.id)
    setOpen(false)
  }

  function onKeyDownInput(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSelected(i => Math.min(i + 1, filtered.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSelected(i => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); choose(filtered[selected]) }
  }

  if (!open) return null

  return createPortal(
    <div className="cmdk-backdrop" onClick={e => e.target === e.currentTarget && setOpen(false)}>
      <div className="cmdk-box" onClick={e => e.stopPropagation()}>
        <div className="cmdk-input-row">
          <Search size={16} color="var(--muted)" />
          <input
            ref={inputRef}
            className="cmdk-input"
            placeholder="Ir para..."
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={onKeyDownInput}
          />
          <span className="cmdk-hint">Esc</span>
        </div>
        <div className="cmdk-list">
          {filtered.length === 0 ? (
            <div className="cmdk-empty">Nenhuma página encontrada</div>
          ) : (
            filtered.map((p, i) => {
              const Icon = p.icon
              return (
                <div
                  key={p.id}
                  className={`cmdk-item ${i === selected ? 'selected' : ''}`}
                  onMouseEnter={() => setSelected(i)}
                  onClick={() => choose(p)}
                >
                  {Icon && <Icon size={15} />}
                  {p.label}
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
