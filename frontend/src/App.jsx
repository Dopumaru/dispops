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
import { useActiveCampaigns } from './hooks/useActiveCampaigns'
import {
  LayoutDashboard, Bot, Send, Calendar, FileSpreadsheet, LogOut, Zap, Menu, X
} from 'lucide-react'

const PAGES = [
  { id: 'dashboard', label: 'Dashboard',    icon: LayoutDashboard },
  { id: 'campaigns', label: 'Disparos',     icon: Send },
  { id: 'scheduled', label: 'Agendamentos', icon: Calendar },
  { id: 'bots',      label: 'Bots',         icon: Bot },
  { id: 'sheets',    label: 'Planilhas',    icon: FileSpreadsheet },
]

export default function App() {
  const [auth, setAuth]           = useState(null)
  const [page, setPage]           = useState('dashboard')
  const [pageKey, setPageKey]     = useState(0)
  const [sidebarOpen, setSidebar] = useState(false)
  const { toasts, toast }         = useToast()
  const activeCampaigns           = useActiveCampaigns(8000)

  useEffect(() => {
    api.checkAuth()
      .then(() => setAuth(true))
      .catch(() => setAuth(false))
  }, [])

  async function logout() {
    await api.logout().catch(() => {})
    setAuth(false)
  }

  function navigate(id) {
    if (id !== page) {
      setPage(id)
      setPageKey(k => k + 1)
    }
    setSidebar(false) // fecha drawer ao navegar
  }

  const currentPage = PAGES.find(p => p.id === page)

  if (auth === null) {
    return (
      <div className="app-loading">
        <div className="app-loading-icon">
          <Zap size={20} color="#fff" strokeWidth={2.5} />
        </div>
        <span className="app-loading-label">carregando</span>
      </div>
    )
  }

  if (!auth) return <Login onLogin={() => setAuth(true)} />

  return (
    <div className="layout">

      {/* Topbar */}
      <header className="topbar">

        {/* Hambúrguer — só visível no mobile via CSS */}
        <button
          className="topbar-hamburger"
          onClick={() => setSidebar(v => !v)}
          aria-label={sidebarOpen ? 'Fechar menu' : 'Abrir menu'}
        >
          {sidebarOpen ? <X size={18} /> : <Menu size={18} />}
        </button>

        <div className="topbar-brand">
          <div className="topbar-logo-icon">
            <Zap size={14} color="#fff" strokeWidth={2.5} />
          </div>
          <span className="topbar-logo-text">
            Disparos<span>Ops</span>
          </span>
        </div>

        <div className="topbar-right">

          {/* Indicador de campanhas ativas */}
          {activeCampaigns > 0 && (
            <button
              className="topbar-campaign-badge"
              onClick={() => navigate('campaigns')}
              title="Ver campanhas em andamento"
            >
              <span className="topbar-campaign-dot" />
              {activeCampaigns} rodando
            </button>
          )}

          {/* Página atual */}
          {currentPage && (
            <span className="topbar-page-label">
              {currentPage.label}
            </span>
          )}

          <button className="btn btn-ghost btn-sm" onClick={logout} style={{ gap: 6 }}>
            <LogOut size={13} /> Sair
          </button>
        </div>
      </header>

      {/* Overlay backdrop — fecha sidebar ao clicar fora (mobile) */}
      {sidebarOpen && (
        <div
          className="sidebar-overlay open"
          onClick={() => setSidebar(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <nav className={`sidebar${sidebarOpen ? ' open' : ''}`}>
        <div className="nav-section">Navegação</div>

        {PAGES.map(p => {
          const Icon = p.icon
          return (
            <button
              key={p.id}
              className={`nav-item ${page === p.id ? 'active' : ''}`}
              onClick={() => navigate(p.id)}
            >
              <Icon size={15} />
              {p.label}
              {p.id === 'campaigns' && activeCampaigns > 0 && (
                <span className="nav-badge">{activeCampaigns}</span>
              )}
            </button>
          )
        })}

        <div className="sidebar-spacer" />

        <div className="sidebar-footer">
          <div className="sidebar-version">dispops v1.0</div>
        </div>
      </nav>

      {/* Content com fade-in a cada troca de página */}
      <main className="main">
        <div key={pageKey} className="page-transition">
          {page === 'dashboard' && <Dashboard />}
          {page === 'campaigns' && <Campaigns toast={toast} />}
          {page === 'scheduled' && <Scheduled toast={toast} />}
          {page === 'bots'      && <Bots toast={toast} />}
          {page === 'sheets'    && <Sheets toast={toast} />}
        </div>
      </main>

      <ToastList toasts={toasts} />
    </div>
  )
}
