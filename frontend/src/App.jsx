import { useState, useEffect } from 'react'
import { api } from './lib/api'
import { Login } from './pages/Login'
import { Dashboard } from './pages/Dashboard'
import { Bots } from './pages/Bots'
import { Campaigns } from './pages/Campaigns'
import { Scheduled } from './pages/Scheduled'
import { ToastList } from './components/Toast'
import { useToast } from './hooks/useToast'
import {
  LayoutDashboard, Bot, Send, Calendar, LogOut, Zap
} from 'lucide-react'

const PAGES = [
  { id: 'dashboard', label: 'Dashboard',    icon: LayoutDashboard },
  { id: 'campaigns', label: 'Disparos',     icon: Send },
  { id: 'scheduled', label: 'Agendamentos', icon: Calendar },
  { id: 'bots',      label: 'Bots',         icon: Bot },
]

export default function App() {
  const [auth, setAuth]   = useState(null) // null=loading, false=unauth, true=auth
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
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', background: 'var(--bg)', color: 'var(--muted)', fontSize: 13 }}>
        Carregando…
      </div>
    )
  }

  if (!auth) return <Login onLogin={() => setAuth(true)} />

  const PageComp = {
    dashboard: () => <Dashboard />,
    campaigns: () => <Campaigns toast={toast} />,
    scheduled: () => <Scheduled toast={toast} />,
    bots:      () => <Bots toast={toast} />,
  }[page] || (() => null)

  return (
    <div className="layout">
      {/* Topbar */}
      <header className="topbar">
        <div className="topbar-logo">
          <div style={{
            width: 26, height: 26, borderRadius: 6,
            background: 'var(--accent)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            flexShrink: 0,
          }}>
            <Zap size={14} color="#fff" strokeWidth={2.5} />
          </div>
          Disparos<span>Ops</span>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={logout} style={{ gap: 6 }}>
          <LogOut size={13} /> Sair
        </button>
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
      </nav>

      {/* Content */}
      <main className="main">
        <PageComp />
      </main>

      <ToastList toasts={toasts} />
    </div>
  )
}
