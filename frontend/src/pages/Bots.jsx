import { useState, useEffect } from 'react'
import { api } from '../lib/api'
import { Bot, Plus, Trash2, X, Unlock, AlertTriangle } from 'lucide-react'

export function Bots({ toast }) {
  const [bots, setBots]       = useState([])
  const [modal, setModal]     = useState(false)
  const [token, setToken]     = useState('')
  const [name, setName]       = useState('')
  const [loading, setLoading] = useState(false)
  const [releasing, setReleasing] = useState(null)

  useEffect(() => { load() }, [])

  async function load() {
    try { const d = await api.listBots(); setBots(d.bots) } catch {}
  }

  async function create(e) {
    e.preventDefault()
    setLoading(true)
    try {
      await api.createBot({ token, name })
      toast('Bot adicionado', 'ok')
      setModal(false); setToken(''); setName('')
      load()
    } catch (e) { toast(e.message, 'err') }
    finally { setLoading(false) }
  }

  async function remove(id) {
    if (!confirm('Remover este bot?')) return
    try { await api.deleteBot(id); toast('Bot removido', 'ok'); load() }
    catch (e) { toast(e.message, 'err') }
  }

  async function releaseLock(bot) {
    if (!confirm(`Liberar o lock preso do bot @${bot.username || bot.name}?\n\nFaça isso apenas se tiver certeza que não há nenhuma campanha ativa usando este bot.`)) return
    setReleasing(bot.id)
    try {
      await api.post(`/api/bots/${bot.id}/release-lock`)
      toast(`Lock de @${bot.username || bot.name} liberado`, 'ok')
      load()
    } catch (e) { toast(e.message, 'err') }
    finally { setReleasing(null) }
  }

  return (
    <div className="page">
      <div className="page-header flex justify-between items-center">
        <div>
          <div className="page-title">Bots</div>
          <div className="page-sub">Tokens Telegram cadastrados</div>
        </div>
        <button className="btn btn-primary" onClick={() => setModal(true)}>
          <Plus size={14} /> Adicionar bot
        </button>
      </div>

      <div className="card">
        {bots.length === 0 ? (
          <div className="empty">
            <Bot size={32} />
            <div className="empty-title">Nenhum bot cadastrado</div>
            <div className="empty-sub">Adicione um token de bot Telegram para começar</div>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Username</th>
                  <th>Token</th>
                  <th>Status</th>
                  <th>Criado em</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {bots.map(b => (
                  <tr key={b.id}>
                    <td style={{ fontWeight: 600 }}>{b.name}</td>
                    <td className="mono" style={{ color: 'var(--accent)' }}>
                      {b.username ? `@${b.username}` : '—'}
                    </td>
                    <td>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
                        {b.token.slice(0, 10)}…{b.token.slice(-6)}
                      </span>
                    </td>
                    <td>
                      {b.locked ? (
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', gap: 4,
                          fontSize: 11, fontWeight: 600,
                          color: 'var(--color-warning, #b45309)',
                          background: 'oklch(from var(--color-warning, #b45309) l c h / 0.1)',
                          padding: '2px 8px', borderRadius: 99,
                        }}>
                          <AlertTriangle size={10} /> Lock ativo
                        </span>
                      ) : (
                        <span style={{
                          fontSize: 11, color: 'var(--muted)',
                        }}>Livre</span>
                      )}
                    </td>
                    <td style={{ color: 'var(--muted)', fontSize: 12 }}>
                      {new Date(b.created_at).toLocaleDateString('pt-BR')}
                    </td>
                    <td style={{ display: 'flex', gap: 6 }}>
                      {b.locked && (
                        <button
                          className="btn btn-warning btn-sm"
                          title="Liberar lock preso (emergência)"
                          disabled={releasing === b.id}
                          onClick={() => releaseLock(b)}
                          style={{ gap: 4 }}
                        >
                          <Unlock size={12} />
                          {releasing === b.id ? '…' : 'Lock'}
                        </button>
                      )}
                      <button className="btn btn-danger btn-sm" onClick={() => remove(b.id)}>
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modal && (
        <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && setModal(false)}>
          <div className="modal">
            <div className="modal-header">
              <span className="modal-title">Adicionar bot</span>
              <button className="btn btn-ghost btn-sm" onClick={() => setModal(false)}><X size={14} /></button>
            </div>
            <form onSubmit={create}>
              <div className="modal-body">
                <div className="form-group">
                  <label className="label">Token do bot *</label>
                  <input className="input" placeholder="123456:ABC-DEF..." value={token} onChange={e => setToken(e.target.value)} required />
                  <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                    Obtenha o token com @BotFather no Telegram
                  </div>
                </div>
                <div className="form-group">
                  <label className="label">Nome (opcional)</label>
                  <input className="input" placeholder="Ex: Bot Principal" value={name} onChange={e => setName(e.target.value)} />
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-ghost" onClick={() => setModal(false)}>Cancelar</button>
                <button type="submit" className="btn btn-primary" disabled={loading}>
                  {loading ? 'Validando...' : 'Adicionar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
