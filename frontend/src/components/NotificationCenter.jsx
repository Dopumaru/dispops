import { useState } from 'react'
import { Bell, X, Trash2 } from 'lucide-react'

function timeAgo(date) {
  const diffSec = Math.floor((Date.now() - new Date(date).getTime()) / 1000)
  if (diffSec < 10) return 'agora'
  if (diffSec < 60) return `${diffSec}s atrás`
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin} min atrás`
  const diffH = Math.floor(diffMin / 60)
  if (diffH < 24) return `${diffH}h atrás`
  const diffD = Math.floor(diffH / 24)
  return `${diffD}d atrás`
}

const TYPE_COLOR = {
  ok:   'var(--green)',
  err:  'var(--red)',
  warn: '#eab308',
}

export function NotificationBell({ notifications, unreadCount, onOpen, onClear }) {
  const [open, setOpen] = useState(false)

  function toggle() {
    const next = !open
    setOpen(next)
    if (next) onOpen?.()
  }

  return (
    <div style={{ position: 'relative' }}>
      <button
        className="btn btn-ghost btn-sm"
        onClick={toggle}
        title="Notificações"
        style={{ position: 'relative' }}
      >
        <Bell size={14} />
        {unreadCount > 0 && (
          <span style={{
            position: 'absolute', top: -3, right: -3,
            background: 'var(--red)', color: '#fff', fontSize: 9, fontWeight: 700,
            borderRadius: 999, minWidth: 15, height: 15, padding: '0 3px',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            border: '2px solid var(--bg1)', lineHeight: 1,
          }}>
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <>
          {/* Overlay invisível pra fechar ao clicar fora */}
          <div
            onClick={() => setOpen(false)}
            style={{ position: 'fixed', inset: 0, zIndex: 400 }}
          />
          <div style={{
            position: 'absolute', top: '100%', right: 0, marginTop: 8,
            width: 340, maxHeight: 420, overflowY: 'auto',
            background: 'var(--bg2)', border: '1px solid var(--border2)',
            borderRadius: 12, boxShadow: 'var(--shadow-lg)', zIndex: 401,
            animation: 'cmdkIn 0.15s cubic-bezier(0.16, 1, 0.3, 1)',
          }}>
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '12px 14px', borderBottom: '1px solid var(--border)',
            }}>
              <span style={{ fontSize: 13, fontWeight: 700 }}>Notificações</span>
              {notifications.length > 0 && (
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={onClear}
                  title="Limpar tudo"
                  style={{ fontSize: 11, color: 'var(--muted)', gap: 4 }}
                >
                  <Trash2 size={11} /> Limpar
                </button>
              )}
            </div>

            {notifications.length === 0 ? (
              <div style={{ padding: '32px 16px', textAlign: 'center', color: 'var(--muted)', fontSize: 12.5 }}>
                Nenhuma notificação ainda
              </div>
            ) : (
              <div>
                {notifications.map(n => (
                  <div
                    key={n.id}
                    style={{
                      display: 'flex', gap: 8, padding: '10px 14px',
                      borderBottom: '1px solid var(--border)', alignItems: 'flex-start',
                    }}
                  >
                    <div style={{
                      width: 6, height: 6, borderRadius: '50%', marginTop: 5, flexShrink: 0,
                      background: TYPE_COLOR[n.type] || 'var(--muted)',
                    }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, color: 'var(--text)', lineHeight: 1.4 }}>{n.msg}</div>
                      <div style={{ fontSize: 10.5, color: 'var(--muted2)', marginTop: 2 }}>{timeAgo(n.at)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
