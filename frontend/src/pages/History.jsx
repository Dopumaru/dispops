import { useState, useEffect } from 'react'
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

function fmtDate(iso) {
  return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export function History({ toast }) {
  const [events, setEvents]   = useState(null) // null = carregando
  const [loading, setLoading] = useState(false)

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
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {events.map((e, i) => {
              const meta = ACTION_META[e.action] || { label: e.action, icon: RefreshCw, color: 'var(--muted)' }
              const Icon = meta.icon
              return (
                <div
                  key={`${e.entity}-${e.action}-${e.at}-${i}`}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12,
                    padding: '10px 14px', borderRadius: 8,
                    background: 'var(--bg2)', border: '1px solid var(--border)',
                  }}
                >
                  <Icon size={16} color={meta.color} style={{ flexShrink: 0 }} />
                  <div style={{ flex: 1, minWidth: 0, fontSize: 13 }}>
                    <strong>{e.by}</strong> {meta.label} {ENTITY_LABELS[e.entity] || e.entity}
                    {': '}
                    <span style={{ color: 'var(--muted)' }}>{e.label}</span>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--muted2)', fontFamily: 'var(--mono)', flexShrink: 0, whiteSpace: 'nowrap' }}>
                    {fmtDate(e.at)}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
