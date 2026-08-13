// src/pages/ModerationOnly.jsx — visão de login separada, só pra moderação
// de grupos (ver requireModAuth/MOD_ADMIN_PASSWORD no backend). Serve pra
// dar acesso a um moderador de confiança sem expor nada de Disparos/
// Agendamentos/Campanhas — o backend recusa essa sessão em qualquer rota
// fora de /api/moderation/*, então mesmo alguém tentando burlar pela URL
// não consegue chegar em nada além disso. Renderizada a partir de
// main.jsx quando a URL é /moderacao, nunca dentro do App.jsx normal.
import { useState, useEffect } from 'react'
import { ShieldAlert, LogOut, BellRing, Volume2, VolumeX } from 'lucide-react'
import { api } from '../lib/api'
import { useToast } from '../hooks/useToast'
import { ToastList } from '../components/Toast'
import { ModerationPanel, OperatorNameGate } from './Groups'
import { SettingCard, Toggle, requestNotificationPermission } from './Settings'

function loadLocalSettings() {
  try { return JSON.parse(localStorage.getItem('dispops:settings') || '{}') } catch { return {} }
}

export function ModerationOnly() {
  const { toasts, toast } = useToast()
  const [authState, setAuthState] = useState('checking') // checking | out | in
  const [password, setPassword] = useState('')
  const [loggingIn, setLoggingIn] = useState(false)
  const [settings, setSettingsState] = useState(loadLocalSettings)

  function updateSetting(key, value) {
    setSettingsState(prev => {
      const next = { ...prev, [key]: value }
      try { localStorage.setItem('dispops:settings', JSON.stringify(next)) } catch {}
      return next
    })
  }

  useEffect(() => {
    api.checkModAuth().then(() => setAuthState('in')).catch(() => setAuthState('out'))
  }, [])

  async function submitLogin(e) {
    e.preventDefault()
    setLoggingIn(true)
    try {
      await api.modLogin(password)
      setAuthState('in')
    } catch (e) { toast(e.message, 'err') }
    finally { setLoggingIn(false) }
  }

  async function logout() {
    await api.logout().catch(() => {})
    setAuthState('out')
    setPassword('')
  }

  if (authState === 'checking') return null

  if (authState === 'out') {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <div className="card" style={{ maxWidth: 360, width: '100%' }}>
          <div style={{ textAlign: 'center', marginBottom: 18 }}>
            <ShieldAlert size={28} style={{ color: 'var(--accent)', marginBottom: 8 }} />
            <div style={{ fontWeight: 700, fontSize: 16 }}>Moderação de grupos</div>
            <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 4 }}>Acesso restrito só a essa área</div>
          </div>
          <form onSubmit={submitLogin} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input
              className="input" type="password" placeholder="Senha" autoFocus
              value={password} onChange={e => setPassword(e.target.value)}
            />
            <button className="btn btn-primary" type="submit" disabled={loggingIn || !password.trim()}>
              {loggingIn ? 'Entrando...' : 'Entrar'}
            </button>
          </form>
        </div>
        <ToastList toasts={toasts} />
      </div>
    )
  }

  return (
    <div className="page">
      <div className="page-header">
        <div className="page-title">Moderação de grupos</div>
        <button className="btn btn-ghost btn-sm" onClick={logout}><LogOut size={13} /> Sair</button>
      </div>
      {/* Preferências de notificação desta tela — únicas nesse acesso restrito
          (só existe alerta de moderação aqui, nada de disparo/agendamento),
          então "ligar notificações" aqui já é sempre só notificação de
          moderação, sem precisar de nenhum filtro extra. Mesma chave de
          localStorage (dispops:settings) do resto do app, então continua
          valendo se essa pessoa também usar a tela completa. */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 10, marginBottom: 16 }}>
        <SettingCard
          icon={BellRing}
          title="Notificações do navegador"
          description="Avisa de um novo alerta mesmo com a aba em segundo plano"
          control={<Toggle checked={!!settings.browserNotifications} onChange={v => requestNotificationPermission(v, updateSetting)} />}
        />
        <SettingCard
          icon={settings.soundEnabled === false ? VolumeX : Volume2}
          title="Som de alerta"
          description="Toca um alerta sonoro quando chega um novo alerta de moderação"
          control={<Toggle checked={settings.soundEnabled !== false} onChange={v => updateSetting('soundEnabled', v)} />}
        />
      </div>
      {!settings?.operatorName?.trim()
        ? <OperatorNameGate updateSetting={updateSetting} />
        : <ModerationPanel toast={toast} settings={settings} />}
      <ToastList toasts={toasts} />
    </div>
  )
}
