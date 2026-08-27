// src/components/DateInput.jsx — campo de data no formato brasileiro
// (dd/mm/aaaa) sempre, em qualquer navegador. O <input type="date"> nativo
// segue o idioma configurado no NAVEGADOR (não da página, nem do atributo
// lang) — em Chrome/Chromium isso quase sempre é mm/dd/yyyy mesmo com o
// resto do app em português, destoando de toda outra data mostrada no
// sistema. value/onChange continuam no formato ISO "yyyy-mm-dd" (ou vazio),
// exatamente como o input nativo — drop-in replacement, sem mudar nada em
// quem usa.
import { useState, useEffect, useRef } from 'react'
import { Calendar } from 'lucide-react'

const MESES = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro']
const DOWS = ['D','S','T','Q','Q','S','S']

function isoToBr(iso) {
  if (!iso) return ''
  const [y, m, d] = iso.split('-')
  if (!y || !m || !d) return ''
  return `${d}/${m}/${y}`
}

// Converte "dd/mm/aaaa" (parcial ou completo) pra ISO — só retorna algo
// quando os 8 dígitos já foram digitados E formam uma data real (evita
// disparar onChange com "31/02/2026", por exemplo).
function brToIso(br) {
  const digits = br.replace(/\D/g, '')
  if (digits.length !== 8) return null
  const d = parseInt(digits.slice(0, 2), 10)
  const m = parseInt(digits.slice(2, 4), 10)
  const y = parseInt(digits.slice(4, 8), 10)
  const dt = new Date(y, m - 1, d)
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

// Aplica a máscara dd/mm/aaaa enquanto digita, sempre a partir dos dígitos
// puros — assim funciona igual colando, apagando do meio, etc.
function maskBr(raw) {
  const digits = raw.replace(/\D/g, '').slice(0, 8)
  const parts = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 8)].filter(Boolean)
  return parts.join('/')
}

export function DateInput({ value, onChange, className = 'input', style, title, placeholder = 'dd/mm/aaaa' }) {
  const [text, setText] = useState(isoToBr(value))
  const [open, setOpen] = useState(false)
  const [viewDate, setViewDate] = useState(() => (value ? new Date(value + 'T00:00:00') : new Date()))
  const wrapRef = useRef(null)

  // Sincroniza o texto exibido quando o valor muda por fora (limpar filtro, etc.)
  useEffect(() => { setText(isoToBr(value)) }, [value])

  useEffect(() => {
    if (!open) return
    function onDocClick(e) { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [open])

  function handleTextChange(raw) {
    const masked = maskBr(raw)
    setText(masked)
    if (masked === '') { onChange(''); return }
    const iso = brToIso(masked)
    if (iso) onChange(iso)
  }

  function pickDay(day) {
    const iso = `${viewDate.getFullYear()}-${String(viewDate.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    onChange(iso)
    setOpen(false)
  }

  function openCalendar() {
    setViewDate(value ? new Date(value + 'T00:00:00') : new Date())
    setOpen(o => !o)
  }

  const firstOfMonth = new Date(viewDate.getFullYear(), viewDate.getMonth(), 1)
  const daysInMonth = new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 0).getDate()
  const startWeekday = firstOfMonth.getDay()
  const todayStr = new Date().toDateString()

  return (
    <div ref={wrapRef} style={{ position: 'relative', display: 'inline-block', ...style }}>
      <div style={{ position: 'relative' }}>
        <input
          className={className}
          value={text}
          placeholder={placeholder}
          title={title}
          inputMode="numeric"
          onChange={e => handleTextChange(e.target.value)}
          style={{ paddingRight: 30, width: '100%' }}
        />
        <button
          type="button"
          onClick={openCalendar}
          title="Escolher no calendário"
          style={{
            position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)',
            background: 'none', border: 'none', cursor: 'pointer', padding: 4,
            display: 'flex', color: 'var(--muted)',
          }}
        >
          <Calendar size={14} />
        </button>
      </div>

      {open && (
        <div style={{
          position: 'absolute', top: 'calc(100% + 4px)', left: 0, zIndex: 50,
          background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 10,
          padding: 10, boxShadow: '0 8px 24px rgba(0,0,0,0.35)', width: 220,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <button type="button" className="btn btn-ghost btn-sm" style={{ padding: '2px 6px' }}
              onClick={() => setViewDate(d => new Date(d.getFullYear(), d.getMonth() - 1, 1))}>‹</button>
            <span style={{ fontSize: 12, fontWeight: 600 }}>{MESES[viewDate.getMonth()]} {viewDate.getFullYear()}</span>
            <button type="button" className="btn btn-ghost btn-sm" style={{ padding: '2px 6px' }}
              onClick={() => setViewDate(d => new Date(d.getFullYear(), d.getMonth() + 1, 1))}>›</button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2, marginBottom: 4 }}>
            {DOWS.map((d, i) => (
              <div key={i} style={{ fontSize: 10, color: 'var(--muted2)', textAlign: 'center' }}>{d}</div>
            ))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2 }}>
            {Array.from({ length: startWeekday }).map((_, i) => <div key={`e${i}`} />)}
            {Array.from({ length: daysInMonth }, (_, i) => i + 1).map(day => {
              const dayDate = new Date(viewDate.getFullYear(), viewDate.getMonth(), day)
              const isToday = dayDate.toDateString() === todayStr
              const isSelected = value === `${viewDate.getFullYear()}-${String(viewDate.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => pickDay(day)}
                  style={{
                    fontSize: 11, padding: '4px 0', borderRadius: 6, border: 'none', cursor: 'pointer',
                    background: isSelected ? 'var(--accent)' : 'transparent',
                    color: isSelected ? '#fff' : (isToday ? 'var(--accent)' : 'var(--text)'),
                    fontWeight: isToday || isSelected ? 700 : 400,
                  }}
                >
                  {day}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
