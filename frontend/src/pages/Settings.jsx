import { useState } from 'react'
import {
  Volume2, VolumeX, Video, VideoOff, Bot as PetIcon, BellRing,
  StopCircle, Gauge, RefreshCw, Table2, Zap, User, Trophy,
} from 'lucide-react'
import { DeskPetPanel } from '../components/DeskPetPanel'

// Peças reaproveitadas pela aba Configurações da visão DisparosAdm (ver
// Groups.jsx) — só o subconjunto que faz sentido lá é exportado daqui, pra
// não duplicar esses componentes de UI.
export function Toggle({ checked, onChange }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      style={{
        width: 42, height: 24, borderRadius: 999, border: 'none', cursor: 'pointer',
        background: checked ? 'var(--accent)' : 'var(--bg3)',
        position: 'relative', transition: 'background 0.15s', flexShrink: 0,
      }}
    >
      <div style={{
        position: 'absolute', top: 2, left: checked ? 20 : 2,
        width: 20, height: 20, borderRadius: '50%', background: '#fff',
        transition: 'left 0.15s',
      }} />
    </button>
  )
}

export function Select({ value, onChange, options }) {
  return (
    <select
      className="input"
      value={value}
      onChange={e => onChange(e.target.value)}
      style={{ width: 'auto', minWidth: 110, fontSize: 12.5, padding: '6px 10px', flexShrink: 0 }}
    >
      {options.map(o => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  )
}

export function SettingCard({ icon: Icon, title, description, control }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
      flexWrap: 'wrap', padding: '16px 18px', borderRadius: 10, background: 'var(--bg2)',
      border: '1px solid var(--border)', minHeight: 76,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 200, flex: '1 1 200px' }}>
        <div style={{
          width: 34, height: 34, borderRadius: 8, background: 'var(--bg3)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        }}>
          <Icon size={16} style={{ color: 'var(--muted)' }} />
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>{title}</div>
          {description && (
            <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 2 }}>{description}</div>
          )}
        </div>
      </div>
      {control}
    </div>
  )
}

export function TextInput({ value, onChange, placeholder }) {
  return (
    <input
      className="input"
      type="text"
      value={value}
      placeholder={placeholder}
      onChange={e => onChange(e.target.value)}
      maxLength={60}
      style={{ width: 180, fontSize: 12.5, padding: '6px 10px', flexShrink: 0 }}
    />
  )
}

export function SectionTitle({ children }) {
  return (
    <div style={{
      fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase',
      color: 'var(--muted2)', margin: '28px 0 12px', ':first-child': { marginTop: 0 },
    }}>
      {children}
    </div>
  )
}

export const GRID_STYLE = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
  gap: 12,
}

export function requestNotificationPermission(enable, updateSetting) {
  if (!enable) {
    updateSetting('browserNotifications', false)
    return
  }
  if (typeof Notification === 'undefined') {
    updateSetting('browserNotifications', false)
    return
  }
  if (Notification.permission === 'granted') {
    updateSetting('browserNotifications', true)
    return
  }
  Notification.requestPermission().then(perm => {
    updateSetting('browserNotifications', perm === 'granted')
  })
}

export function Settings({ settings, updateSetting }) {
  const [showDeskPetPanel, setShowDeskPetPanel] = useState(false)
  return (
    <div className="page">
      {showDeskPetPanel && <DeskPetPanel onClose={() => setShowDeskPetPanel(false)} />}
      <div className="page-header">
        <div className="page-header-left">
          <div className="page-title">Configurações</div>
          <div className="page-sub">Preferências do sistema, DeskPet e disparos</div>
        </div>
      </div>

      <div style={{ marginTop: 4 }}>
        <SectionTitle>Identificação</SectionTitle>
        <div style={GRID_STYLE}>
          <SettingCard
            icon={User}
            title="Seu nome"
            description="Mostrado como autor das suas ações — não é login"
            control={
              <TextInput
                value={settings.operatorName || ''}
                onChange={v => updateSetting('operatorName', v)}
                placeholder="Ex: Maria"
              />
            }
          />
        </div>

        <SectionTitle>Geral</SectionTitle>
        <div style={GRID_STYLE}>
          <SettingCard
            icon={PetIcon}
            title="DeskPet"
            description="Bichinho decorativo que anda pela tela"
            control={<Toggle checked={settings.deskpetEnabled} onChange={v => updateSetting('deskpetEnabled', v)} />}
          />
          <SettingCard
            icon={Trophy}
            title="Conquistas e placares do DeskPet"
            description="Acessórios desbloqueáveis e ranking dos minigames"
            control={
              <button className="btn btn-ghost btn-sm" onClick={() => setShowDeskPetPanel(true)}>
                Ver
              </button>
            }
          />
          <SettingCard
            icon={Zap}
            title="Frequência do DeskPet"
            description="Com que frequência ele troca de veículo/acessório"
            control={
              <Select
                value={settings.deskpetFrequency}
                onChange={v => updateSetting('deskpetFrequency', v)}
                options={[
                  { value: 'raro', label: 'Raro' },
                  { value: 'normal', label: 'Normal' },
                  { value: 'frequente', label: 'Frequente' },
                ]}
              />
            }
          />
          <SettingCard
            icon={Zap}
            title="Dificuldade do pingue-pongue"
            description="Velocidade da bolinha e do DeskPet no minigame (clique duplo nele)"
            control={
              <Select
                value={settings.pingpongDifficulty}
                onChange={v => updateSetting('pingpongDifficulty', v)}
                options={[
                  { value: 'facil', label: 'Fácil' },
                  { value: 'normal', label: 'Normal' },
                  { value: 'dificil', label: 'Difícil' },
                ]}
              />
            }
          />
          <SettingCard
            icon={settings.soundEnabled ? Volume2 : VolumeX}
            title="Sons do sistema"
            description="Alertas sonoros de notificações e ações"
            control={<Toggle checked={settings.soundEnabled} onChange={v => updateSetting('soundEnabled', v)} />}
          />
          <SettingCard
            icon={settings.videoPreviewEnabled ? Video : VideoOff}
            title="Prévia de vídeo"
            description="Carrega automaticamente preview de vídeos anexados"
            control={<Toggle checked={settings.videoPreviewEnabled} onChange={v => updateSetting('videoPreviewEnabled', v)} />}
          />
          <SettingCard
            icon={BellRing}
            title="Notificações do navegador"
            description="Avisa quando um disparo termina, mesmo com a aba em segundo plano"
            control={<Toggle checked={settings.browserNotifications} onChange={v => requestNotificationPermission(v, updateSetting)} />}
          />
        </div>

        <SectionTitle>Disparos</SectionTitle>
        <div style={GRID_STYLE}>
          <SettingCard
            icon={StopCircle}
            title="Confirmar antes de cancelar"
            description="Pede confirmação ao cancelar um disparo em andamento"
            control={<Toggle checked={settings.confirmBeforeCancel} onChange={v => updateSetting('confirmBeforeCancel', v)} />}
          />
          <SettingCard
            icon={Gauge}
            title="Velocidade padrão de envio"
            description="Usada ao criar um novo disparo, quando não ajustada"
            control={
              <Select
                value={String(settings.defaultRatePerSecond)}
                onChange={v => updateSetting('defaultRatePerSecond', parseInt(v))}
                options={[
                  { value: '5', label: '5 msg/s' },
                  { value: '10', label: '10 msg/s' },
                  { value: '20', label: '20 msg/s' },
                  { value: '30', label: '30 msg/s' },
                ]}
              />
            }
          />
          <SettingCard
            icon={RefreshCw}
            title="Atualização automática"
            description="Atualiza campanhas ativas e dashboard sozinho"
            control={<Toggle checked={settings.autoRefreshActive} onChange={v => updateSetting('autoRefreshActive', v)} />}
          />
          {settings.autoRefreshActive && (
            <SettingCard
              icon={RefreshCw}
              title="Intervalo de atualização"
              description="De quanto em quanto tempo os dados são atualizados"
              control={
                <Select
                  value={String(settings.autoRefreshInterval)}
                  onChange={v => updateSetting('autoRefreshInterval', parseInt(v))}
                  options={[
                    { value: '5', label: '5s' },
                    { value: '8', label: '8s' },
                    { value: '15', label: '15s' },
                    { value: '20', label: '20s' },
                    { value: '30', label: '30s' },
                    { value: '60', label: '60s' },
                  ]}
                />
              }
            />
          )}
        </div>

        <SectionTitle>Interface</SectionTitle>
        <div style={GRID_STYLE}>
          <SettingCard
            icon={Table2}
            title="Densidade das tabelas"
            description="Espaçamento das linhas em listas e históricos"
            control={
              <Select
                value={settings.tableDensity}
                onChange={v => updateSetting('tableDensity', v)}
                options={[
                  { value: 'comfortable', label: 'Confortável' },
                  { value: 'compact', label: 'Compacta' },
                ]}
              />
            }
          />
        </div>
      </div>
    </div>
  )
}
