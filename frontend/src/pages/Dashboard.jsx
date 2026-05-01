import { useState, useEffect, useCallback } from 'react'
import {
  Activity, Bot, Calendar, Send, TrendingUp,
  XCircle, Clock, Zap, CheckCircle2, BarChart2,
} from 'lucide-react'
import { api } from '../lib/api'

// ── Formata segundos em string legível ──────────────────────────────────────
function fmtDuration(sec) {
  if (!sec || sec <= 0) return '—'
  if (sec < 60)  return `${sec}s`
  if (sec < 3600) {
    const m = Math.floor(sec / 60), s = sec % 60
    return s > 0 ? `${m}m ${s}s` : `${m}m`
  }
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60)
  return m > 0 ? `${h}h ${m}m` : `${h}h`
}

function fmtDate(iso) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit',
    hour: '2-digit', minute: '2-digit',
  })
}

function fmtNum(n) {
  if (n === null || n === undefined) return '—'
  return Number(n).toLocaleString('pt-BR')
}

// ── Badge de status ────────────────────────────────────────────────────────────
const STATUS_STYLE = {
  completed:  { bg: 'rgba(74,222,128,.12)', color: 'var(--green)',  label: 'Concluída' },
  running:    { bg: 'rgba(99,179,237,.12)', color: 'var(--accent)', label: 'Rodando'  },
  canceled:   { bg: 'rgba(156,163,175,.12)',color: 'var(--muted)',  label: 'Cancelada'},
  failed:     { bg: 'rgba(248,113,113,.12)',color: 'var(--red)',    label: 'Falhou'   },
  pending:    { bg: 'rgba(250,204,21,.12)', color: 'var(--yellow)', label: 'Pendente' },
}
function StatusBadge({ status }) {
  const s = STATUS_STYLE[status] || STATUS_STYLE.pending
  return (
    <span style={{
      fontSize: 11, fontWeight: 600, padding: '2px 8px',
      borderRadius: 999, background: s.bg, color: s.color,
      whiteSpace: 'nowrap',
    }}>{s.label}</span>
  )
}

// ── Barra de progresso ─────────────────────────────────────────────────────────
function ProgressBar({ pct, color = 'var(--accent)' }) {
  return (
    <div style={{ position: 'relative', height: 6, borderRadius: 999, background: 'var(--border)', overflow: 'hidden', flex: 1 }}>
      <div style={{
        position: 'absolute', left: 0, top: 0, bottom: 0,
        width: `${Math.min(100, pct)}%`,
        background: color,
        borderRadius: 999,
        transition: 'width .4s ease',
      }} />
    </div>
  )
}

// ── StatCard ──────────────────────────────────────────────────────────────────────
function StatCard({ icon, label, value, sub, color }) {
  return (
    <div className="stat-card">
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12, color }}>
        {icon}
        <span className="stat-label" style={{ margin: 0 }}>{label}</span>
      </div>
      <div className="stat-value">
        {typeof value === 'number' ? value.toLocaleString('pt-BR') : (value ?? '—')}
      </div>
      {sub && <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>{sub}</div>}
    </div>
  )
}

// ── Campanha ativa com ETA ao vivo ──────────────────────────────────────────────
function ActiveCampaignRow({ campaign }) {
  const [live, setLive] = useState(null)

  useEffect(() => {
    let cancelled = false
    const refresh = () => {
      api.getCampaignStatus(campaign.id)
        .then(d => { if (!cancelled) setLive(d) })
        .catch(() => {})
    }
    refresh()
    const t = setInterval(refresh, 5000)
    return () => { cancelled = true; clearInterval(t) }
  }, [campaign.id])

  const sent     = live?.sent     ?? campaign.sent     ?? 0
  const failed   = live?.failed   ?? campaign.failed   ?? 0
  const total    = live?.total    ?? campaign.leads_count ?? 0
  const pct      = live?.progress ?? (total > 0 ? Math.round(((sent + failed) / total) * 100) : 0)
  const rate     = live?.eta?.currentRate
  const eta      = live?.eta?.formatted

  return (
    <tr>
      <td>
        <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
          {campaign.id.slice(0, 12)}…
        </span>
      </td>
      <td>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ProgressBar pct={pct} />
            <span className="mono" style={{ fontSize: 11, color: 'var(--muted)', minWidth: 32, textAlign: 'right' }}>
              {pct}%
            </span>
          </div>
        </div>
      </td>
      <td className="mono">{fmtNum(sent)}<span style={{ color: 'var(--muted)' }}> / {fmtNum(total)}</span></td>
      <td className="mono text-red">{fmtNum(failed)}</td>
      <td className="mono" style={{ color: 'var(--accent)', fontSize: 12 }}>
        {rate != null ? `${rate} msg/s` : '—'}
      </td>
      <td style={{ whiteSpace: 'nowrap' }}>
        {eta ? (
          <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--yellow)' }}>
            <Clock size={12} />{eta}
          </span>
        ) : '—'}
      </td>
    </tr>
  )
}

// ── Dashboard principal ────────────────────────────────────────────────────────────
export function Dashboard() {
  const [stats, setStats]       = useState(null)
  const [campaigns, setCampaigns] = useState([])

  const refresh = useCallback(() => {
    api.getDashboard().then(d => setStats(d)).catch(() => {})
    api.getCampaigns().then(d => setCampaigns(d.active || [])).catch(() => {})
  }, [])

  useEffect(() => {
    refresh()
    const t = setInterval(refresh, 10000)
    return () => clearInterval(t)
  }, [refresh])

  const successRate   = stats?.successRate
  const rateColor     = successRate == null ? 'var(--muted)'
    : successRate >= 90 ? 'var(--green)'
    : successRate >= 70 ? 'var(--yellow)'
    : 'var(--red)'

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title">Dashboard</div>
          <div className="page-sub">Visão geral — hoje</div>
        </div>
      </div>

      {/* ── Stats ── */}
      <div className="stats-grid">
        <StatCard
          icon={<Send size={15} />}
          label="Enviados hoje"
          value={stats?.todaySent ?? null}
          sub={stats?.totalSentAllTime != null ? `${fmtNum(stats.totalSentAllTime)} no total` : null}
          color="var(--green)"
        />
        <StatCard
          icon={<XCircle size={15} />}
          label="Falhas hoje"
          value={stats?.todayFailed ?? null}
          color="var(--red)"
        />
        <StatCard
          icon={<TrendingUp size={15} />}
          label="Taxa de sucesso"
          value={successRate != null ? `${successRate}%` : '—'}
          sub={successRate != null
            ? (successRate >= 90 ? 'Excelente' : successRate >= 70 ? 'Regular' : 'Crítico')
            : 'Nenhum envio hoje'}
          color={rateColor}
        />
        <StatCard
          icon={<Activity size={15} />}
          label="Campanhas hoje"
          value={stats?.todayCampaigns ?? null}
          color="var(--accent)"
        />
        <StatCard
          icon={<Calendar size={15} />}
          label="Agendamentos ativos"
          value={stats?.activeSchedules ?? null}
          color="var(--yellow)"
        />
        <StatCard
          icon={<Bot size={15} />}
          label="Bots cadastrados"
          value={stats?.totalBots ?? null}
          color="var(--muted)"
        />
      </div>

      {/* ── Campanhas em andamento ── */}
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <div className="card-title" style={{ margin: 0 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Zap size={14} style={{ color: 'var(--accent)' }} />
              Campanhas em andamento
            </span>
          </div>
          {campaigns.length > 0 && (
            <span style={{
              fontSize: 11, background: 'rgba(99,179,237,.15)',
              color: 'var(--accent)', padding: '2px 10px',
              borderRadius: 999, fontWeight: 600,
            }}>{campaigns.length} ativa{campaigns.length > 1 ? 's' : ''}</span>
          )}
        </div>

        {campaigns.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--muted)' }}>
            <BarChart2 size={32} style={{ margin: '0 auto 10px', opacity: .35 }} />
            <div style={{ fontSize: 13 }}>Nenhuma campanha rodando agora</div>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th style={{ minWidth: 160 }}>Progresso</th>
                  <th>Enviados</th>
                  <th>Falhas</th>
                  <th>Rate AIMD</th>
                  <th>ETA</th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map(c => <ActiveCampaignRow key={c.id} campaign={c} />)}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>

        {/* ── Próximo agendamento ── */}
        <div className="card">
          <div className="card-title" style={{ marginBottom: 16 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Calendar size={14} style={{ color: 'var(--yellow)' }} />
              Próximo agendamento
            </span>
          </div>
          {stats?.nextScheduled ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>
                {stats.nextScheduled.label || 'Sem rótulo'}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                <Chip icon={<Clock size={11} />} label={fmtDate(stats.nextScheduled.scheduled_at)} color="var(--yellow)" />
                {stats.nextScheduled.leads_count > 0 && (
                  <Chip icon={<Send size={11} />} label={`${fmtNum(stats.nextScheduled.leads_count)} leads`} color="var(--accent)" />
                )}
                {stats.nextScheduled.bot_username && (
                  <Chip icon={<Bot size={11} />} label={`@${stats.nextScheduled.bot_username}`} color="var(--muted)" />
                )}
                {stats.nextScheduled.is_recurring && (
                  <Chip label={`🔁 ${stats.nextScheduled.recurrence_type || 'recorrente'}`} color="var(--muted)" />
                )}
              </div>
            </div>
          ) : (
            <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--muted)' }}>
              <Calendar size={28} style={{ margin: '0 auto 8px', opacity: .3 }} />
              <div style={{ fontSize: 13 }}>Nenhum agendamento pendente</div>
            </div>
          )}
        </div>

        {/* ── Histórico recente ── */}
        <div className="card">
          <div className="card-title" style={{ marginBottom: 16 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <CheckCircle2 size={14} style={{ color: 'var(--green)' }} />
              Últimas campanhas
            </span>
          </div>
          {stats?.recentCampaigns?.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {stats.recentCampaigns.map(c => {
                const successPct = (c.sent + c.failed) > 0
                  ? Math.round((c.sent / (c.sent + c.failed)) * 100)
                  : null
                return (
                  <div key={c.id} style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '8px 10px', borderRadius: 8,
                    background: 'var(--surface)',
                    border: '1px solid var(--border)',
                  }}>
                    <StatusBadge status={c.status} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
                          {c.id.slice(0, 10)}…
                        </span>
                        <span style={{ fontSize: 11, color: 'var(--muted)' }}>· {fmtDate(c.created_at)}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                        <ProgressBar pct={successPct ?? 0} color={c.status === 'completed' ? 'var(--green)' : 'var(--muted)'} />
                        <span className="mono" style={{ fontSize: 11, color: 'var(--muted)', minWidth: 52 }}>
                          {fmtNum(c.sent)}/{fmtNum(c.leads_count)}
                        </span>
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', fontSize: 11, color: 'var(--muted)', flexShrink: 0 }}>
                      {fmtDuration(c.duration_sec)}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--muted)' }}>
              <Activity size={28} style={{ margin: '0 auto 8px', opacity: .3 }} />
              <div style={{ fontSize: 13 }}>Nenhuma campanha concluída ainda</div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function Chip({ icon, label, color }) {
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 4,
      fontSize: 11, padding: '2px 8px', borderRadius: 999,
      background: 'var(--surface)', border: '1px solid var(--border)',
      color: color || 'var(--muted)',
    }}>
      {icon}{label}
    </span>
  )
}
