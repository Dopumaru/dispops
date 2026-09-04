import { useState } from 'react'
import { api } from '../lib/api'

export function Login({ onLogin }) {
  const [pw, setPw]     = useState('')
  const [err, setErr]   = useState('')
  const [loading, setLoading] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setErr('')
    setLoading(true)
    try {
      await api.login(pw)
      onLogin()
    } catch (e) {
      setErr(e.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      height: '100vh', background: 'var(--bg)',
      backgroundImage: `
        radial-gradient(900px 500px at 12% -10%, rgba(59,126,255,0.16), transparent 60%),
        radial-gradient(700px 420px at 90% 100%, rgba(34,211,160,0.10), transparent 55%)
      `,
      backgroundRepeat: 'no-repeat',
    }}>
      <div className="card" style={{ width: 340, padding: 32 }}>
        {/* Logo */}
        <div style={{ textAlign: 'center', marginBottom: 32 }}>
          <div style={{
            display: 'inline-flex', alignItems: 'center', gap: 10,
            fontSize: 20, fontWeight: 800, letterSpacing: '-0.5px',
          }}>
            <div style={{
              width: 32, height: 32, borderRadius: 8,
              background: 'var(--accent)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5">
                <path d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07A19.5 19.5 0 013.07 9.81a19.79 19.79 0 01-3.07-8.67A2 2 0 012 0h3a2 2 0 012 1.72c.127.96.361 1.903.7 2.81a2 2 0 01-.45 2.11L6.09 7.91a16 16 0 006 6l1.27-1.27a2 2 0 012.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0122 14.92z"/>
              </svg>
            </div>
            Disparos<span style={{ color: 'var(--accent)' }}>Ops</span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 8 }}>
            Acesso restrito
          </div>
        </div>

        <form onSubmit={submit}>
          <div className="form-group">
            <label className="label">Senha de acesso</label>
            <input
              className="input"
              type="password"
              placeholder="••••••••"
              value={pw}
              onChange={e => setPw(e.target.value)}
              autoFocus
            />
          </div>
          {err && (
            <div style={{
              padding: '8px 12px', borderRadius: 8, marginBottom: 16,
              background: 'rgba(239,68,68,0.1)', color: 'var(--red)',
              fontSize: 12, fontWeight: 500,
            }}>
              {err}
            </div>
          )}
          <button className="btn btn-primary w-full" style={{ justifyContent: 'center' }} disabled={loading}>
            {loading ? 'Entrando...' : 'Entrar'}
          </button>
        </form>
      </div>
    </div>
  )
}
