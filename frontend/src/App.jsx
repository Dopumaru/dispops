import { useState, useEffect } from 'react'
import { api } from './lib/api'
import { Login } from './pages/Login'
import { Dashboard } from './pages/Dashboard'
import { Bots } from './pages/Bots'
import { Campaigns } from './pages/Campaigns'
import { Scheduled } from './pages/Scheduled'
import { Sheets } from './pages/Sheets'
import { ToastList } from './components/Toast'
import { useToast } from './hooks/useToast'
import {
  LayoutDashboard, Bot, Send, Calendar, FileSpreadsheet, LogOut, Zap
} from 'lucide-react'

const PAGES = [
  { id: 'dashboard', label: 'Dashboard',    icon: LayoutDashboard },
  { id: 'campaigns', label: 'Disparos',     icon: Send },
  { id: 'scheduled', label: 'Agendamentos', icon: Calendar },
  { id: 'bots',      label: 'Bots',         icon: Bot },
  { id: 'sheets',    label: 'Planilhas',    icon: FileSpreadsheet },
]

export default function App() {
  const [auth, setAuth]   = useState(null)
  const [page, setPage]   = useState('dashboard')
  const { toasts, toast } = useToast()

  useEffect(() => {
    api.checkAuth()
      .then(() => setAuth(true))
      .catch(() => setAuth(false))
  }, [])

  async function logout() {
    await api.logout().catch(() => {})
    setAuth(false)
  }

  if (auth === null) {
    return (
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        height: '100vh', background: 'var(--bg)', color: 'var(--muted)', fontSize: 13,
        gap: 10, flexDirection: 'column'
      }}>
        <div style={{
          width: 32, height: 32, borderRadius: 8,
          background: 'linear-gradient(135deg, #3B7EFF 0%, #6B5EFF 100%)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          boxShadow: '0 0 20px rgba(59,126,255,0.4)'
        }}>
          <Zap size={16} color="#fff" strokeWidth={2.5} />
        </div>
        <span style={{ fontFamily: 'var(--mono)', fontSize: 12, color: 'var(--muted2)' }}>carregando…</span>
      </div>
    )
  }

  if (!auth) return <Login onLogin={() => setAuth(true)} />

  return (
    <div className="layout">

      {/* Topbar */}
      <header className="topbar">
        <div className="topbar-brand">
          <div className="topbar-logo-icon">
            <Zap size={14} color="#fff" strokeWidth={2.5} />
          </div>
          <span className="topbar-logo-text">
            Disparos<span>Ops</span>
          </span>
        </div>

        <div className="topbar-right">
          <span className="topbar-info" style={{ display: 'none' }} id="topbar-page-label" />
          <button className="btn btn-ghost btn-sm" onClick={logout} style={{ gap: 6 }}>
            <LogOut size={13} /> Sair
          </button>
        </div>
      </header>

      {/* Sidebar */}
      <nav className="sidebar">
        <div className="nav-section">Menu</div>

        {PAGES.map(p => {
          const Icon = p.icon
          return (
            <button
              key={p.id}
              className={`nav-item ${page === p.id ? 'active' : ''}`}
              onClick={() => setPage(p.id)}
            >
              <Icon size={15} />
              {p.label}
            </button>
          )
        })}

        <div className="sidebar-spacer" />

        <div className="sidebar-footer">
          <div className="sidebar-version">dispops v1.0</div>
        </div>
      </nav>

      {/* Content */}
      <main className="main">
        {page === 'dashboard' && <Dashboard />}
        {page === 'campaigns' && <Campaigns toast={toast} />}
        {page === 'scheduled' && <Scheduled toast={toast} />}
        {page === 'bots'      && <Bots toast={toast} />}
        {page === 'sheets'    && <Sheets toast={toast} />}
      </main>

      <ToastList toasts={toasts} />
    </div>
  )
}
