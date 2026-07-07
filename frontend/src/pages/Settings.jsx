import { Volume2, VolumeX, Video, VideoOff, Bot as PetIcon } from 'lucide-react'

function Toggle({ checked, onChange }) {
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

function SettingRow({ icon: Icon, title, description, checked, onChange }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '14px 16px', borderRadius: 10, background: 'var(--bg2)',
      border: '1px solid var(--border)', marginBottom: 10,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <Icon size={17} style={{ color: 'var(--muted)', flexShrink: 0 }} />
        <div>
          <div style={{ fontSize: 13, fontWeight: 600 }}>{title}</div>
          {description && (
            <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 2 }}>{description}</div>
          )}
        </div>
      </div>
      <Toggle checked={checked} onChange={onChange} />
    </div>
  )
}

export function Settings({ settings, updateSetting }) {
  return (
    <div style={{ maxWidth: 560 }}>
      <div className="section-header">
        <div className="section-title">Configurações do sistema</div>
      </div>

      <SettingRow
        icon={PetIcon}
        title="DeskPet"
        description="Bichinho decorativo que anda pela tela"
        checked={settings.deskpetEnabled}
        onChange={v => updateSetting('deskpetEnabled', v)}
      />
      <SettingRow
        icon={settings.soundEnabled ? Volume2 : VolumeX}
        title="Sons do sistema"
        description="Alertas sonoros de notificações e ações"
        checked={settings.soundEnabled}
        onChange={v => updateSetting('soundEnabled', v)}
      />
      <SettingRow
        icon={settings.videoPreviewEnabled ? Video : VideoOff}
        title="Prévia de vídeo"
        description="Carrega automaticamente preview de vídeos anexados"
        checked={settings.videoPreviewEnabled}
        onChange={v => updateSetting('videoPreviewEnabled', v)}
      />
    </div>
  )
}
