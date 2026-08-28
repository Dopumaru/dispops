import { useState, useEffect, useRef, lazy, Suspense } from 'react'
import { api } from './lib/api'
import { Login } from './pages/Login'
import { Dashboard } from './pages/Dashboard'
import { DeskPet } from './components/DeskPet'
import { ErrorBoundary } from './components/ErrorBoundary'

// Code-splitting: só Login e Dashboard (a página inicial de todo mundo depois
// do login) vão no bundle principal — o resto só é baixado quando a pessoa
// realmente navega até aquela página, em vez de carregar tudo de uma vez.
const Bots      = lazy(() => import('./pages/Bots').then(m => ({ default: m.Bots })))
const Campaigns = lazy(() => import('./pages/Campaigns').then(m => ({ default: m.Campaigns })))
const Scheduled = lazy(() => import('./pages/Scheduled').then(m => ({ default: m.Scheduled })))
const Sequences = lazy(() => import('./pages/Sequences').then(m => ({ default: m.Sequences })))
const Templates = lazy(() => import('./pages/Templates').then(m => ({ default: m.Templates })))
const Links     = lazy(() => import('./pages/Links').then(m => ({ default: m.Links })))
const ImageGen  = lazy(() => import('./pages/ImageGen').then(m => ({ default: m.ImageGen })))
const History   = lazy(() => import('./pages/History').then(m => ({ default: m.History })))
const Lists     = lazy(() => import('./pages/Lists').then(m => ({ default: m.Lists })))
const Groups    = lazy(() => import('./pages/Groups').then(m => ({ default: m.Groups })))
const Settings  = lazy(() => import('./pages/Settings').then(m => ({ default: m.Settings })))
import { ToastList } from './components/Toast'
import { CommandPalette } from './components/CommandPalette'
import { AnimatedNumber } from './components/AnimatedNumber'
import { NotificationBell } from './components/NotificationCenter'
import { useToast } from './hooks/useToast'
import { useActiveCampaigns } from './hooks/useActiveCampaigns'
import { useScheduleHealth } from './hooks/useScheduleHealth'
import { useSettings } from './hooks/useSettings'
import {
  LayoutDashboard, Bot, Send, Calendar, LogOut, Zap, Menu, X, BookTemplate, Database, GitBranch, ImageIcon, SlidersHorizontal, Search, History as HistoryIcon, Link2, Users, ShieldAlert, ArrowLeftRight
} from 'lucide-react'

const PAGES = [
  { id: 'dashboard', label: 'Dashboard',    icon: LayoutDashboard },
  { id: 'campaigns', label: 'Disparos',     icon: Send },
  { id: 'sequences', label: 'Sequências',   icon: GitBranch },
  { id: 'scheduled', label: 'Agendamentos', icon: Calendar },
  { id: 'lists',     label: 'Listas',       icon: Database },
  { id: 'bots',      label: 'Bots',         icon: Bot },
  { id: 'templates', label: 'Templates',    icon: BookTemplate },
  { id: 'links',     label: 'Links',        icon: Link2 },
  { id: 'images',    label: 'Imagens',      icon: ImageIcon },
  { id: 'history',   label: 'Histórico',    icon: HistoryIcon },
  { id: 'settings',  label: 'Configurações', icon: SlidersHorizontal },
]

// DisparosAdm — visão à parte (disparo pra grupos/canais + moderação), com
// sidebar e topbar próprios. Cada item aqui é uma das abas internas que a
// página Groups já tinha; a troca de visualização é feita via botão no
// topbar (ver toggleView) e persiste em qual aba interna está aberta.
const ADM_PAGES = [
  { id: 'new',        label: 'Novo disparo',       icon: Send },
  { id: 'groups',     label: 'Grupos cadastrados', icon: Users },
  { id: 'history',    label: 'Histórico',          icon: HistoryIcon },
  { id: 'calendar',   label: 'Calendário',         icon: Calendar },
  { id: 'moderation', label: 'Moderação',          icon: ShieldAlert },
  { id: 'settings',   label: 'Configurações',      icon: SlidersHorizontal },
]

const SHORTCUT_N_PAGES = new Set(['campaigns', 'scheduled', 'templates', 'sequences'])

export default function App() {
  const [auth, setAuth]           = useState(null)
  const [page, setPage]           = useState('dashboard')
  const [pageKey, setPageKey]     = useState(0)
  const [sidebarOpen, setSidebar] = useState(false)
  const [view, setView]           = useState('ops')
  const [admTab, setAdmTab]       = useState('new')
  const { toasts, toast, notifications, unreadCount, markAllRead, clearNotifications } = useToast()
  const { settings, updateSetting } = useSettings()
  const activeCampaigns           = useActiveCampaigns(
    settings.autoRefreshActive === false ? null : (settings.autoRefreshInterval || 8) * 1000,
    settings.browserNotifications,
  )
  // Alerta quando uma série recorrente para de gerar próxima ocorrência sem
  // motivo esperado (nem fim de recorrência, nem cancelamento) — problema que
  // antes só aparecia se alguém notasse uma linha "Falhou" perdida no
  // histórico. Intervalo mais longo que o de campanhas: não é algo que muda
  // segundo a segundo.
  const stoppedSchedules = useScheduleHealth(60000, sc => {
    toast(`Agendamento "${sc.label || 'sem nome'}" parou de se repetir — confira em Agendamentos`, 'err')
  })

  const newActionRef = useRef(null)
  const [showActiveRequest, setShowActiveRequest] = useState(0)
  const navRefs = useRef({})
  const [navIndicator, setNavIndicator] = useState({ top: 0, height: 0, opacity: 0 })

  useEffect(() => {
    const el = navRefs.current[view === 'ops' ? page : admTab]
    if (el) {
      setNavIndicator({ top: el.offsetTop, height: el.offsetHeight, opacity: 1 })
    }
  }, [page, admTab, view, sidebarOpen, auth])

  useEffect(() => {
    api.checkAuth()
      .then(() => setAuth(true))
      .catch(() => setAuth(false))
  }, [])

  useEffect(() => {
    function onKeyDown(e) {
      if (view !== 'ops' || !SHORTCUT_N_PAGES.has(page)) return
      if (e.key !== 'n' && e.key !== 'N') return
      const tag = document.activeElement?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return
      if (document.activeElement?.isContentEditable) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (document.querySelector('.modal-backdrop')) return
      e.preventDefault()
      newActionRef.current?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [page, view])

  async function logout() {
    await api.logout().catch(() => {})
    setAuth(false)
  }

  function navigate(id) {
    setView('ops')
    if (id !== page) {
      setPage(id)
      setPageKey(k => k + 1)
      newActionRef.current = null
    }
    setSidebar(false)
  }

  function admNavigate(id) {
    if (id !== admTab) { setAdmTab(id); setPageKey(k => k + 1) }
    setSidebar(false)
  }

  function toggleView() {
    setView(v => v === 'ops' ? 'adm' : 'ops')
    setPageKey(k => k + 1)
    setSidebar(false)
  }

  const currentPage = view === 'ops' ? PAGES.find(p => p.id === page) : ADM_PAGES.find(p => p.id === admTab)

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

      <header className="topbar">
        <button className="topbar-hamburger" onClick={() => setSidebar(v => !v)}
          aria-label={sidebarOpen ? 'Fechar menu' : 'Abrir menu'}>
          {sidebarOpen ? <X size={18} /> : <Menu size={18} />}
        </button>

        <div className="topbar-brand">
          <div className="topbar-logo-icon">
            <Zap size={14} color="#fff" strokeWidth={2.5} />
          </div>
          <span className="topbar-logo-text">Disparos<span>{view === 'adm' ? 'Adm' : 'Ops'}</span></span>
        </div>

        <div className="topbar-right">
          <button
            className="btn btn-ghost btn-sm"
            onClick={toggleView}
            style={{ gap: 6 }}
            title={view === 'ops' ? 'Ir para DisparosAdm (grupos e moderação)' : 'Voltar pra DisparosOps'}
          >
            <ArrowLeftRight size={13} /> <span className="topbar-btn-label">{view === 'ops' ? 'Administração' : 'Operações'}</span>
          </button>
          {view === 'ops' && activeCampaigns > 0 && (
            <button className="topbar-campaign-badge"
              onClick={() => { setShowActiveRequest(n => n + 1); navigate('campaigns') }}
              title="Ver campanhas em andamento">
              <span className="topbar-campaign-dot" />
              <AnimatedNumber value={activeCampaigns} /> rodando
            </button>
          )}
          {currentPage && <span className="topbar-page-label">{currentPage.label}</span>}
          <NotificationBell
            notifications={notifications}
            unreadCount={unreadCount}
            onOpen={markAllRead}
            onClear={clearNotifications}
          />
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => window.dispatchEvent(new Event('dispops:open-command-palette'))}
            style={{ gap: 6 }}
            title="Buscar (Ctrl+K)"
          >
            <Search size={13} /> <span className="cmdk-hint">Ctrl K</span>
          </button>
          <button className="btn btn-ghost btn-sm" onClick={logout} style={{ gap: 6 }}>
            <LogOut size={13} /> <span className="topbar-btn-label">Sair</span>
          </button>
        </div>
      </header>

      {sidebarOpen && (
        <div className="sidebar-overlay open" onClick={() => setSidebar(false)} aria-hidden="true" />
      )}

      <nav className={`sidebar${sidebarOpen ? ' open' : ''}`}>
        <div className="nav-section">{view === 'ops' ? 'Navegação' : 'DisparosAdm'}</div>
        <div
          className="nav-active-indicator"
          style={{ transform: `translateY(${navIndicator.top}px)`, height: navIndicator.height, opacity: navIndicator.opacity }}
        />
        {(view === 'ops' ? PAGES : ADM_PAGES).map(p => {
          const Icon = p.icon
          const active = view === 'ops' ? page === p.id : admTab === p.id
          return (
            <button
              key={p.id}
              ref={el => { navRefs.current[p.id] = el }}
              className={`nav-item ${active ? 'active' : ''}`}
              onClick={() => view === 'ops' ? navigate(p.id) : admNavigate(p.id)}
            >
              <Icon size={15} />
              {p.label}
              {view === 'ops' && p.id === 'campaigns' && activeCampaigns > 0 && (
                <span className="nav-badge">{activeCampaigns}</span>
              )}
              {view === 'ops' && p.id === 'scheduled' && stoppedSchedules > 0 && (
                <span className="nav-badge nav-badge-danger" title="Série(s) recorrente(s) parada(s) — veja Agendamentos">
                  {stoppedSchedules}
                </span>
              )}
            </button>
          )
        })}
        <div className="sidebar-spacer" />
        <div className="sidebar-footer">
          <div className="sidebar-version" title={`Build ${new Date(__BUILD_TIME__).toLocaleString('pt-BR')}`}>
            dispops v1.0 · {__BUILD_SHA__}
          </div>
        </div>
      </nav>

      <main className="main">
        <div key={pageKey} className="page-transition">
          <ErrorBoundary>
            <Suspense fallback={<div className="page-loading"><div className="skeleton skeleton-title" style={{ width: 220 }} /></div>}>
              {view === 'ops' && page === 'dashboard' && <Dashboard settings={settings} />}
              {view === 'ops' && page === 'campaigns' && <Campaigns toast={toast} registerNew={fn => { newActionRef.current = fn }} settings={settings} showActiveRequest={showActiveRequest} />}
              {view === 'ops' && page === 'sequences' && <Sequences toast={toast} registerNew={fn => { newActionRef.current = fn }} />}
              {view === 'ops' && page === 'scheduled' && <Scheduled toast={toast} registerNew={fn => { newActionRef.current = fn }} />}
              {view === 'ops' && page === 'lists'     && <Lists toast={toast} />}
              {view === 'ops' && page === 'bots'      && <Bots toast={toast} />}
              {view === 'ops' && page === 'templates' && <Templates toast={toast} registerNew={fn => { newActionRef.current = fn }} />}
              {view === 'ops' && page === 'links'     && <Links toast={toast} />}
              {view === 'ops' && page === 'images'    && <ImageGen toast={toast} />}
              {view === 'ops' && page === 'history'   && <History toast={toast} />}
              {view === 'ops' && page === 'settings'  && <Settings settings={settings} updateSetting={updateSetting} />}
              {view === 'adm' && <Groups toast={toast} activeTab={admTab} hideTabs settings={settings} updateSetting={updateSetting} />}
            </Suspense>
          </ErrorBoundary>
        </div>
      </main>

      <ToastList toasts={toasts} />
      <CommandPalette pages={view === 'ops' ? PAGES : ADM_PAGES} onNavigate={view === 'ops' ? navigate : admNavigate} />
      {settings.deskpetEnabled && <DeskPet frequency={settings.deskpetFrequency} difficulty={settings.pingpongDifficulty} notifications={notifications} />}
    </div>
  )
}
