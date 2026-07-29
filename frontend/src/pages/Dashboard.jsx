import { useState, useEffect, useCallback } from 'react'
import {
  Activity, Bot, Calendar, Send, TrendingUp,
  XCircle, Clock, Zap, CheckCircle2, BarChart2,
} from 'lucide-react'
import { api } from '../lib/api'
import { AnimatedNumber } from '../components/AnimatedNumber'
import { Sparkline } from '../components/Sparkline'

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

function StatCardSkeleton() {
  return (
    <div className="stat-card-skeleton">
      <div className="skeleton skeleton-label" style={{ width: '45%' }} />
      <div className="skeleton skeleton-value" />
      <div className="skeleton skeleton-text" style={{ width: '55%' }} />
    </div>
  )
}

function CardRowSkeleton() {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 10,
      padding: '8px 10px', borderRadius: 8,
      background: 'var(--bg2)',
      border: '1px solid var(--border)',
    }}>
      <div className="skeleton skeleton-badge" />
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div className="skeleton skeleton-text" style={{ width: '60%' }} />
        <div className="skeleton skeleton-bar" style={{ width: '100%' }} />
      </div>
      <div className="skeleton skeleton-text" style={{ width: 36 }} />
    </div>
  )
}

function StatCard({ icon, label, value, sub, color, tooltip, trend }) {
  return (
    <div className="stat-card" style={{ '--stat-c': color }} title={tooltip}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <span className="stat-icon" style={{ marginBottom: 0 }}>{icon}</span>
        <span className="stat-label" style={{ margin: 0 }}>{label}</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 10 }}>
        <div>
          <div className="stat-value">
            {typeof value === 'number' ? <AnimatedNumber value={value} /> : (value ?? '—')}
          </div>
          {sub && <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>{sub}</div>}
        </div>
        {trend && trend.length >= 2 && (
          <div style={{ paddingBottom: 2 }} title="Últimos 7 dias">
            <Sparkline data={trend.map(t => ({ value: t }))} color={color} />
          </div>
        )}
      </div>
    </div>
  )
}

const SOURCE_LABEL = {
  csv:      'CSV',
  sheets:   'Sheets',
  list:     'Lista',
  contacts: 'Contatos',
}

const TYPE_LABEL = {
  text:       '✉ texto',
  photo:      '🖼 foto',
  video:      '🎬 vídeo',
  audio:      '🎵 áudio',
  voice:      '🎤 voz',
  document:   '📄 doc',
  animation:  '🎞 gif',
  video_note: '⭕ vídeo circular',
}

/* Campanha ativa — card com identidade */
function ActiveCampaignRow({ campaign, bots }) {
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

  const sent   = live?.sent     ?? campaign.sent     ?? 0
  const failed = live?.failed   ?? campaign.failed   ?? 0
  const total  = live?.total    ?? campaign.leads_count ?? 0
  const pct    = live?.progress ?? (total > 0 ? Math.round(((sent + failed) / total) * 100) : 0)
  const rate   = live?.eta?.currentRate
  const eta    = live?.eta?.formatted

  const bot     = bots?.find(b => b.id === campaign.bot_id)
  const botName = bot ? (bot.username ? `@${bot.username}` : bot.name) : null

  const msgPreview = campaign.message
    ? campaign.message.replace(/<[^>]+>/g, '').slice(0, 60) + (campaign.message.length > 60 ? '…' : '')
    : null

  return (
    <div className="active-campaign-card">
      {/* Linha 1: identidade + rate */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, overflow: 'hidden' }}>
          {botName && (
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent)', fontFamily: 'var(--mono)', flexShrink: 0 }}>
              {botName}
            </span>
          )}
          {campaign.type && campaign.type !== 'text' && (
            <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 6, background: 'var(--bg3)', color: 'var(--muted)', flexShrink: 0 }}>
              {TYPE_LABEL[campaign.type] || campaign.type}
            </span>
          )}
          {campaign.leads_source && (
            <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 6, background: 'var(--bg3)', color: 'var(--muted)', flexShrink: 0 }}>
              {SOURCE_LABEL[campaign.leads_source] || campaign.leads_source}
            </span>
          )}
        </div>
        <span className="mono" style={{ fontSize: 11, color: 'var(--accent)', flexShrink: 0 }}>
          {rate != null ? `${rate} msg/s` : ''}
        </span>
      </div>

      {/* Linha 2: preview da mensagem ou ID */}
      <div style={{ marginBottom: 8 }}>
        {msgPreview ? (
          <span style={{ fontSize: 11, color: 'var(--muted)', lineHeight: 1.4, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {msgPreview}
          </span>
        ) : (
          <span className="mono" style={{ fontSize: 10, color: 'var(--muted2)' }}>
            {campaign.id.slice(0, 14)}…
          </span>
        )}
      </div>

      {/* Linha 3: barra de progresso */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <ProgressBar pct={pct} />
        <span className="mono" style={{ fontSize: 11, color: 'var(--muted)', minWidth: 32, textAlign: 'right' }}>{pct}%</span>
      </div>

      {/* Linha 4: contadores + eta */}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 11, color: 'var(--green)', fontFamily: 'var(--mono)' }}>✓ {fmtNum(sent)}</span>
        <span style={{ fontSize: 11, color: 'var(--red)',   fontFamily: 'var(--mono)' }}>✗ {fmtNum(failed)}</span>
        <span style={{ fontSize: 11, color: 'var(--muted)', fontFamily: 'var(--mono)' }}>/ {fmtNum(total)}</span>
        {eta && (
          <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--yellow)' }}>
            <Clock size={11} />{eta}
          </span>
        )}
      </div>
    </div>
  )
}

function Chip({ icon, label, color }) {
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 4,
      fontSize: 11, padding: '2px 8px', borderRadius: 6,
      background: 'var(--bg3)', color: color || 'var(--muted)',
    }}>
      {icon}{label}
    </span>
  )
}

function countdownLabel(targetIso, now) {
  const diff = new Date(targetIso).getTime() - now
  if (diff <= 0) return { label: 'Ao vivo agora', color: 'var(--green)' }
  const totalSec = Math.floor(diff / 1000)
  const d = Math.floor(totalSec / 86400)
  const h = Math.floor((totalSec % 86400) / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  const label =
    d > 0 ? `em ${d}d ${h}h`
    : h > 0 ? `em ${h}h ${m}m`
    : m > 0 ? `em ${m}m ${s}s`
    : `em ${s}s`
  return { label, color: 'var(--yellow)' }
}

/* Card "Próximos agendamentos" — tem seu próprio tick de 1s isolado aqui
   pra não forçar o Dashboard inteiro a re-renderizar a cada segundo. */
function NextScheduleCard({ items, loading }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])

  return (
    <div className="card">
      <div className="card-title" style={{ marginBottom: 16 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Calendar size={14} style={{ color: 'var(--yellow)' }} />
          Próximos agendamentos
        </span>
      </div>
      {loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="skeleton skeleton-title" style={{ width: '70%' }} />
          <div style={{ display: 'flex', gap: 8 }}>
            <div className="skeleton skeleton-badge" />
            <div className="skeleton skeleton-badge" />
          </div>
        </div>
      ) : items.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {items.map((s, i) => {
            const countdown = countdownLabel(s.scheduled_at, now)
            return (
              <div key={s.id || i} style={{
                display: 'flex', flexDirection: 'column', gap: 8,
                ...(i > 0 ? { paddingTop: 12, borderTop: '1px solid var(--border)' } : {}),
              }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>
                  {s.label || 'Sem rótulo'}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <Chip icon={<Clock size={11} />} label={fmtDate(s.scheduled_at)} color="var(--yellow)" />
                  <Chip icon={<Zap size={11} />} label={countdown.label} color={countdown.color} />
                  {s.leads_count > 0 && (
                    <Chip icon={<Send size={11} />} label={`${fmtNum(s.leads_count)} leads`} color="var(--accent)" />
                  )}
                  {s.bot_username && (
                    <Chip icon={<Bot size={11} />} label={`@${s.bot_username}`} color="var(--muted)" />
                  )}
                  {s.is_recurring && (
                    <Chip label={`🔁 ${s.recurrence_type || 'recorrente'}`} color="var(--muted)" />
                  )}
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--muted)' }}>
          <Calendar size={28} style={{ margin: '0 auto 8px', opacity: .3 }} />
          <div style={{ fontSize: 13 }}>Nenhum agendamento pendente</div>
        </div>
      )}
    </div>
  )
}

export function Dashboard({ settings } = {}) {
  const [stats, setStats]         = useState(null)
  const [campaigns, setCampaigns] = useState([])
  const [bots, setBots]           = useState([])
  const [loading, setLoading]     = useState(true)
  const [wsHealth, setWsHealth]   = useState(null)

  const refresh = useCallback(() => {
    Promise.all([
      api.getDashboard().catch(() => null),
      api.getCampaigns().catch(() => ({ active: [] })),
      api.listBots().catch(() => ({ bots: [] })),
    ]).then(([d, c, b]) => {
      if (d) setStats(d)
      setCampaigns(c?.active || [])
      setBots(b?.bots || [])
      setLoading(false)
    })
  }, [])

  useEffect(() => {
    api.getWorkspaceHealth().then(d => setWsHealth(d.workspaces || [])).catch(() => setWsHealth([]))
  }, [])

  useEffect(() => {
    refresh()
    if (settings?.autoRefreshActive === false) return
    const pollMs = settings?.autoRefreshInterval ? settings.autoRefreshInterval * 1000 : 10000
    const t = setInterval(refresh, pollMs)
    return () => clearInterval(t)
  }, [refresh, settings?.autoRefreshActive, settings?.autoRefreshInterval])

  const successRate = stats?.successRate
  const rateColor   = successRate == null ? 'var(--muted)'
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

      {/* Stats grid */}
      <div className="stats-grid">
        {loading ? (
          Array.from({ length: 6 }).map((_, i) => <StatCardSkeleton key={i} />)
        ) : (
          <>
            <StatCard icon={<Send size={15} />} label="Enviados hoje" value={stats?.todaySent ?? null}
              sub={stats?.totalSentAllTime != null ? `${fmtNum(stats.totalSentAllTime)} no total` : null} color="var(--green)"
              trend={stats?.dailyTrend?.map(d => d.sent)} />
            <StatCard icon={<XCircle size={15} />} label="Falhas hoje" value={stats?.todayFailed ?? null} color="var(--red)"
              trend={stats?.dailyTrend?.map(d => d.failed)} />
            <StatCard icon={<TrendingUp size={15} />} label="Taxa de sucesso" value={successRate != null ? `${successRate}%` : '—'}
              sub={successRate != null ? (successRate >= 90 ? 'Excelente' : successRate >= 70 ? 'Regular' : 'Crítico') : 'Nenhum envio hoje'} color={rateColor}
              tooltip="% de envios de hoje que chegaram com sucesso (enviados / (enviados + falhas)). Campanhas de reengajamento não entram nessa conta." />
            <StatCard icon={<Activity size={15} />} label="Campanhas hoje" value={stats?.todayCampaigns ?? null} color="var(--accent)" />
            <StatCard icon={<Calendar size={15} />} label="Agendamentos ativos" value={stats?.activeSchedules ?? null} color="var(--yellow)" />
            <StatCard icon={<Bot size={15} />} label="Bots cadastrados" value={stats?.totalBots ?? null} color="var(--muted)" />
          </>
        )}
      </div>

      {/* Campanhas em andamento */}
      <div className="card">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <div className="card-title" style={{ margin: 0 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Zap size={14} style={{ color: 'var(--accent)' }} />
              Campanhas em andamento
            </span>
          </div>
          {campaigns.length > 0 && (
            <span style={{ fontSize: 11, background: 'rgba(99,179,237,.15)', color: 'var(--accent)', padding: '2px 10px', borderRadius: 999, fontWeight: 600 }}>
              {campaigns.length} ativa{campaigns.length > 1 ? 's' : ''}
            </span>
          )}
        </div>

        {campaigns.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--muted)' }}>
            <BarChart2 size={32} style={{ margin: '0 auto 10px', opacity: .35 }} />
            <div style={{ fontSize: 13 }}>Nenhuma campanha rodando agora</div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {campaigns.map(c => <ActiveCampaignRow key={c.id} campaign={c} bots={bots} />)}
          </div>
        )}
      </div>

      {/* Grid inferior */}
      <div className="dashboard-bottom-grid">

        {/* Próximos agendamentos */}
        <NextScheduleCard items={stats?.nextScheduledList || []} loading={loading} />

        {/* Histórico recente */}
        <div className="card">
          <div className="card-title" style={{ marginBottom: 16 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <CheckCircle2 size={14} style={{ color: 'var(--green)' }} />
              Últimas campanhas
            </span>
          </div>
          {loading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {Array.from({ length: 3 }).map((_, i) => <CardRowSkeleton key={i} />)}
            </div>
          ) : stats?.recentCampaigns?.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {stats.recentCampaigns.map(c => {
                const successPct = (c.sent + c.failed) > 0
                  ? Math.round((c.sent / (c.sent + c.failed)) * 100)
                  : 0
                const barColor = successPct >= 90 ? 'var(--green)' : successPct >= 70 ? 'var(--yellow)' : 'var(--red)'
                const pct = c.leads_count > 0
                  ? Math.round(((c.sent + c.failed) / c.leads_count) * 100)
                  : 0
                return (
                  <div key={c.id} style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '8px 10px', borderRadius: 8,
                    background: 'var(--bg2)', border: '1px solid var(--border)',
                  }}>
                    <StatusBadge status={c.status} />
                    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: 12, color: 'var(--text)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                          {c.message
                            ? c.message.replace(/<[^>]+>/g, '').slice(0, 55) + (c.message.replace(/<[^>]+>/g, '').length > 55 ? '…' : '')
                            : c.id?.slice(0, 12) + '…'}
                        </span>
                        <span className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>
                          {fmtNum(c.sent)}/{fmtNum(c.leads_count)}
                        </span>
                      </div>
                      <ProgressBar pct={pct} color={barColor} />
                    </div>
                    <span style={{ fontSize: 11, color: 'var(--muted)', fontFamily: 'var(--mono)', flexShrink: 0 }}>
                      {fmtDuration(c.duration_sec)}
                    </span>
                  </div>
                )
              })}
            </div>
          ) : (
            <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--muted)' }}>
              <CheckCircle2 size={28} style={{ margin: '0 auto 8px', opacity: .3 }} />
              <div style={{ fontSize: 13 }}>Nenhuma campanha concluída hoje</div>
            </div>
          )}
        </div>
      </div>

      {/* Saúde por workspace */}
      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-title" style={{ marginBottom: 4 }}>
          Saúde por workspace <span style={{ fontWeight: 400, color: 'var(--muted)', fontSize: 12 }}>(últimos 30 dias)</span>
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--muted)', marginBottom: 16 }}>
          "Sucesso nos envios" mede as campanhas recentes. "Base bloqueada" mede a base de contatos como um todo — são métricas independentes.
        </div>
        {wsHealth === null ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {Array.from({ length: 3 }).map((_, i) => <CardRowSkeleton key={i} />)}
          </div>
        ) : wsHealth.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--muted)', fontSize: 13 }}>
            Sem dados suficientes ainda
          </div>
        ) : (
          <div className={`table-wrap${settings?.tableDensity === 'compact' ? ' density-compact' : ''}`}>
            <table>
              <thead>
                <tr>
                  <th>Workspace</th>
                  <th title="% de mensagens enviadas nos últimos 30 dias que chegaram com sucesso. Baseado em envios recentes — não inclui campanhas de reengajamento.">
                    Sucesso nos envios ⓘ
                  </th>
                  <th title="% da base de contatos deste workspace que já bloqueou o bot. Não tem relação com os envios recentes — é sobre a base toda.">
                    Base bloqueada ⓘ
                  </th>
                  <th>Enviados/Falhas</th>
                  <th>Contatos</th>
                </tr>
              </thead>
              <tbody>
                {wsHealth.map(w => {
                  const scColor = w.successRate == null ? 'var(--muted)'
                    : w.successRate >= 90 ? 'var(--green)' : w.successRate >= 70 ? 'var(--yellow)' : 'var(--red)'
                  const bkColor = w.blockRate == null ? 'var(--muted)'
                    : w.blockRate <= 5 ? 'var(--green)' : w.blockRate <= 15 ? 'var(--yellow)' : 'var(--red)'
                  return (
                    <tr key={w.workspace_id}>
                      <td style={{ fontWeight: 600 }}>
                        {w.label ? `@${w.label}` : w.workspace_id}
                        <div style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 400 }}>{w.workspace_id}</div>
                      </td>
                      <td style={{ color: scColor, fontWeight: 600 }}>
                        {w.successRate != null ? `${w.successRate}%` : '—'}
                      </td>
                      <td style={{ color: bkColor, fontWeight: 600 }}>
                        {w.blockRate != null ? `${w.blockRate}%` : '—'}
                      </td>
                      <td className="mono" style={{ fontSize: 12, color: 'var(--muted)' }}>
                        {fmtNum(w.sent)}/{fmtNum(w.failed)}
                      </td>
                      <td className="mono" style={{ fontSize: 12, color: 'var(--muted)' }}>
                        {fmtNum(w.totalContacts)}
                        {w.blockedCount > 0 && (
                          <span style={{ color: 'var(--red)', marginLeft: 6 }}>({fmtNum(w.blockedCount)} bloq.)</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
