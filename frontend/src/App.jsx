import { useState, useEffect, useRef } from 'react'
import { api } from './lib/api'
import { Login } from './pages/Login'
import { Dashboard } from './pages/Dashboard'
import { Bots } from './pages/Bots'
import { Campaigns } from './pages/Campaigns'
import { Scheduled } from './pages/Scheduled'
import { Sheets } from './pages/Sheets'
import { Templates } from './pages/Templates'
import { Lists } from './pages/Lists'
import { ToastList } from './components/Toast'
import { useToast } from './hooks/useToast'
import { useActiveCampaigns } from './hooks/useActiveCampaigns'
import {
  LayoutDashboard, Bot, Send, Calendar, FileSpreadsheet, LogOut, Zap, Menu, X, BookTemplate, Database
} from 'lucide-react'

const PAGES = [
  { id: 'dashboard', label: 'Dashboard',    icon: LayoutDashboard },
  { id: 'campaigns', label: 'Disparos',     icon: Send },
  { id: 'scheduled', label: 'Agendamentos', icon: Calendar },
  { id: 'lists',     label: 'Listas',       icon: Database },
  { id: 'bots',      label: 'Bots',         icon: Bot },
  { id: 'sheets',    label: 'Planilhas',    icon: FileSpreadsheet },
  { id: 'templates', label: 'Templates',    icon: BookTemplate },
]

// Páginas que suportam o atalho N → abre modal de criação
const SHORTCUT_N_PAGES = new Set(['campaigns', 'scheduled', 'templates'])

export default function App() {
  const [auth, setAuth]           = useState(null)
  const [page, setPage]           = useState('dashboard')
  const [pageKey, setPageKey]     = useState(0)
  const [sidebarOpen, setSidebar] = useState(false)
  const { toasts, toast }         = useToast()
  const activeCampaigns           = useActiveCampaigns(8000)

  // Ref de callback exposto pela página ativa para o atalho N
  const newActionRef = useRef(null)

  useEffect(() => {
    api.checkAuth()
      .then(() => setAuth(true))
      .catch(() => setAuth(false))
  }, [])

  // Atalho global: tecla N (sem modificadores) fora de inputs/textareas
  useEffect(() => {
    function onKeyDown(e) {
      if (!SHORTCUT_N_PAGES.has(page)) return
      if (e.key !== 'n' && e.key !== 'N') return
      const tag = document.activeElement?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return
      if (document.activeElement?.isContentEditable) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      // Não aciona se já tiver um modal aberto
      if (document.querySelector('.modal-backdrop')) return
      e.preventDefault()
      newActionRef.current?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [page])

  async function logout() {
    await api.logout().catch(() => {})
    setAuth(false)
  }

  function navigate(id) {
    if (id !== page) {
      setPage(id)
      setPageKey(k => k + 1)
      newActionRef.current = null
    }
    setSidebar(false)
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

      {/* Content */}
      <main className="main">
        <div key={pageKey} className="page-transition">
          {page === 'dashboard' && <Dashboard />}
          {page === 'campaigns' && <Campaigns toast={toast} registerNew={fn => { newActionRef.current = fn }} />}
          {page === 'scheduled' && <Scheduled toast={toast} registerNew={fn => { newActionRef.current = fn }} />}
          {page === 'lists'     && <Lists toast={toast} />}
          {page === 'bots'      && <Bots toast={toast} />}
          {page === 'sheets'    && <Sheets toast={toast} />}
          {page === 'templates' && <Templates toast={toast} registerNew={fn => { newActionRef.current = fn }} />}
        </div>
      </main>

      <ToastList toasts={toasts} />
    </div>
  )
}
