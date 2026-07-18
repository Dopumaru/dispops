import { useState, useEffect, useMemo } from 'react'
import { History as HistoryIcon, Plus, XCircle, PauseCircle, RefreshCw } from 'lucide-react'
import { api } from '../lib/api'

const ACTION_META = {
  created:  { label: 'criou',    icon: Plus,        color: 'var(--green, #10b981)' },
  canceled: { label: 'cancelou', icon: XCircle,     color: 'var(--red, #ef4444)' },
  paused:   { label: 'pausou',   icon: PauseCircle, color: 'var(--yellow, #f59e0b)' },
}
const ENTITY_LABELS = {
  campaign:  'campanha',
  scheduled: 'agendamento',
  template:  'template',
}
const ENTITY_FILTERS = [
  { value: 'all',       label: 'Todos' },
  { value: 'campaign',  label: 'Campanhas' },
  { value: 'scheduled', label: 'Agendamentos' },
  { value: 'template',  label: 'Templates' },
]
const ACTION_FILTERS = [
  { value: 'all',      label: 'Todas as ações' },
  { value: 'created',  label: 'Criações' },
  { value: 'paused',   label: 'Pausas' },
  { value: 'canceled', label: 'Cancelamentos' },
]

// Mesma ideia da paleta por bot já usada em Agendamentos — aqui hasheia o
// nome do operador, pra cada pessoa ter sempre a mesma cor no histórico.
const OPERATOR_PALETTE = [
  '#60a5fa', '#a78bfa', '#34d399', '#fbbf24', '#f87171',
  '#2dd4bf', '#fb923c', '#f472b6', '#818cf8', '#facc15', '#22d3ee', '#c084fc',
]
function operatorColor(name) {
  if (!name) return 'var(--muted)'
  let hash = 5381
  for (let i = 0; i < name.length; i++) hash = ((hash << 5) + hash) + name.charCodeAt(i)
  return OPERATOR_PALETTE[Math.abs(hash) % OPERATOR_PALETTE.length]
}
function operatorInitials(name) {
  const parts = String(name).trim().split(/\s+/)
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?'
}

function fmtTime(iso) {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

function dayLabel(iso) {
  const d = new Date(iso)
  const today = new Date()
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1)
  const sameDay = (a, b) => a.toDateString() === b.toDateString()
  if (sameDay(d, today)) return 'Hoje'
  if (sameDay(d, yesterday)) return 'Ontem'
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: d.getFullYear() !== today.getFullYear() ? 'numeric' : undefined })
}

function FilterChips({ options, value, onChange }) {
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {options.map(o => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={`btn btn-sm ${value === o.value ? 'btn-primary' : 'btn-ghost'}`}
          style={{ fontSize: 12 }}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function History({ toast }) {
  const [events, setEvents]     = useState(null) // null = carregando
  const [loading, setLoading]   = useState(false)
  const [entityFilter, setEntityFilter] = useState('all')
  const [actionFilter, setActionFilter] = useState('all')

  async function load() {
    setLoading(true)
    try {
      const d = await api.getActionLog(100)
      setEvents(d.events || [])
    } catch (e) {
      toast?.(e.message, 'err')
      setEvents(prev => prev ?? [])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  const filtered = useMemo(() => {
    if (!events) return []
    return events.filter(e =>
      (entityFilter === 'all' || e.entity === entityFilter) &&
      (actionFilter === 'all' || e.action === actionFilter)
    )
  }, [events, entityFilter, actionFilter])

  const groups = useMemo(() => {
    const map = new Map() // dayLabel -> eventos
    for (const e of filtered) {
      const key = dayLabel(e.at)
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(e)
    }
    return [...map.entries()]
  }, [filtered])

  return (
    <div className="page">
      <div className="page-header flex justify-between items-center">
        <div>
          <div className="page-title">Histórico de ações</div>
          <div className="page-sub">Quem criou, cancelou ou pausou campanhas, agendamentos e templates</div>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={load} disabled={loading}>
          <RefreshCw size={14} /> Atualizar
        </button>
      </div>

      {events !== null && events.length > 0 && (
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
          <FilterChips options={ENTITY_FILTERS} value={entityFilter} onChange={setEntityFilter} />
          <FilterChips options={ACTION_FILTERS} value={actionFilter} onChange={setActionFilter} />
        </div>
      )}

      <div className="card">
        {events === null ? (
          <div className="empty">
            <HistoryIcon size={32} />
            <div className="empty-title">Carregando…</div>
          </div>
        ) : events.length === 0 ? (
          <div className="empty">
            <HistoryIcon size={32} />
            <div className="empty-title">Nenhuma ação registrada ainda</div>
            <div className="empty-sub">
              Assim que alguém criar, cancelar ou pausar algo com o nome preenchido em Configurações, aparece aqui
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty">
            <HistoryIcon size={32} />
            <div className="empty-title">Nada por aqui com esse filtro</div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            {groups.map(([label, evs]) => (
              <div key={label}>
                <div style={{
                  fontSize: 11, fontWeight: 700, color: 'var(--muted2)',
                  textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 10,
                }}>
                  {label}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {evs.map((e, i) => {
                    const meta = ACTION_META[e.action] || { label: e.action, icon: RefreshCw, color: 'var(--muted)' }
                    const Icon = meta.icon
                    const color = operatorColor(e.by)
                    return (
                      <div
                        key={`${e.entity}-${e.action}-${e.at}-${i}`}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 12,
                          padding: '10px 14px', borderRadius: 8,
                          background: 'var(--bg2)', border: '1px solid var(--border)',
                        }}
                      >
                        <div style={{
                          width: 26, height: 26, borderRadius: '50%', flexShrink: 0,
                          background: `${color}22`, border: `1px solid ${color}55`,
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          fontSize: 10, fontWeight: 700, color,
                        }}>
                          {operatorInitials(e.by)}
                        </div>
                        <Icon size={15} color={meta.color} style={{ flexShrink: 0 }} />
                        <div style={{ flex: 1, minWidth: 0, fontSize: 13 }}>
                          <strong style={{ color }}>{e.by}</strong> {meta.label} {ENTITY_LABELS[e.entity] || e.entity}
                          {': '}
                          <span style={{ color: 'var(--muted)' }}>{e.label}</span>
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--muted2)', fontFamily: 'var(--mono)', flexShrink: 0, whiteSpace: 'nowrap' }}>
                          {fmtTime(e.at)}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
