import { useState, useEffect } from 'react'
import { api } from '../lib/api'
import { Activity, Bot, Calendar, Send } from 'lucide-react'

export function Dashboard() {
  const [stats, setStats] = useState(null)
  const [campaigns, setCampaigns] = useState([])

  useEffect(() => {
    api.getDashboard().then(d => setStats(d)).catch(() => {})
    api.getCampaigns().then(d => setCampaigns(d.active || [])).catch(() => {})
    const t = setInterval(() => {
      api.getDashboard().then(d => setStats(d)).catch(() => {})
      api.getCampaigns().then(d => setCampaigns(d.active || [])).catch(() => {})
    }, 10000)
    return () => clearInterval(t)
  }, [])

  return (
    <div className="page">
      <div className="page-header">
        <div className="page-title">Dashboard</div>
        <div className="page-sub">Visão geral de hoje</div>
      </div>

      <div className="stats-grid">
        <StatCard icon={<Send size={16} />} label="Enviados hoje" value={stats?.todaySent ?? '—'} color="var(--green)" />
        <StatCard icon={<Activity size={16} />} label="Campanhas hoje" value={stats?.todayCampaigns ?? '—'} color="var(--accent)" />
        <StatCard icon={<Calendar size={16} />} label="Agendamentos ativos" value={stats?.activeSchedules ?? '—'} color="var(--yellow)" />
        <StatCard icon={<Bot size={16} />} label="Bots cadastrados" value={stats?.totalBots ?? '—'} color="var(--muted)" />
      </div>

      {campaigns.length > 0 && (
        <div className="card">
          <div className="card-title">Campanhas em andamento</div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Total</th>
                  <th>Enviados</th>
                  <th>Falhas</th>
                  <th>Progresso</th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map(c => {
                  const pct = c.leads_count > 0
                    ? Math.round(((c.sent + c.failed) / c.leads_count) * 100)
                    : 0
                  return (
                    <tr key={c.id}>
                      <td><span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>{c.id.slice(0, 12)}…</span></td>
                      <td className="mono">{c.leads_count?.toLocaleString('pt-BR')}</td>
                      <td className="mono text-green">{c.sent?.toLocaleString('pt-BR')}</td>
                      <td className="mono text-red">{c.failed?.toLocaleString('pt-BR')}</td>
                      <td style={{ minWidth: 120 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <div className="progress" style={{ flex: 1 }}>
                            <div className="progress-fill" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>{pct}%</span>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

function StatCard({ icon, label, value, color }) {
  return (
    <div className="stat-card">
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 12, color }}>
        {icon}
        <span className="stat-label" style={{ margin: 0 }}>{label}</span>
      </div>
      <div className="stat-value">{typeof value === 'number' ? value.toLocaleString('pt-BR') : value}</div>
    </div>
  )
}
