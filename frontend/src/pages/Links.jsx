import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Link2, Plus, Pencil, Trash2, X } from 'lucide-react'
import { api } from '../lib/api'
import { useUndoableDelete, UndoBar } from '../hooks/useUndoableDelete'
import { botBadgeStyle } from '../lib/botColor'
import { TableSkeleton } from '../components/TableSkeleton'

export function Links({ toast }) {
  const [links, setLinks] = useState([])
  const [bots, setBots]   = useState([])
  const [loading, setLoading] = useState(true)
  const [modal, setModal] = useState(false)
  const [editTarget, setEditTarget] = useState(null)
  const [name, setName]   = useState('')
  const [url, setUrl]     = useState('')
  const [botId, setBotId] = useState('')
  const [saving, setSaving] = useState(false)
  const [botFilter, setBotFilter] = useState('all')
  const { pending, scheduleDelete, undo } = useUndoableDelete()

  async function load() {
    setLoading(true)
    try {
      const [ld, bd] = await Promise.all([api.listLinks(), api.listBots()])
      setLinks(ld.links || [])
      setBots(bd.bots || [])
    } catch (e) {
      toast(`Erro ao carregar links: ${e.message}`, 'err')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function openCreate() {
    setEditTarget(null); setName(''); setUrl(''); setBotId(''); setModal(true)
  }

  function openEdit(link) {
    setEditTarget(link)
    setName(link.name || '')
    setUrl(link.url || '')
    setBotId(link.bot_id || '')
    setModal(true)
  }

  async function save(e) {
    e.preventDefault()
    setSaving(true)
    try {
      if (editTarget) {
        await api.updateLink(editTarget.id, { name, url, bot_id: botId || null })
        toast('Link atualizado', 'ok')
      } else {
        await api.createLink({ name, url, bot_id: botId || null })
        toast('Link salvo', 'ok')
      }
      setModal(false)
      load()
    } catch (e) { toast(e.message, 'err') }
    finally { setSaving(false) }
  }

  function remove(link) {
    setLinks(prev => prev.filter(l => l.id !== link.id))
    scheduleDelete(
      `Link "${link.name}"`,
      async () => {
        try { await api.deleteLink(link.id); toast('Link excluído', 'ok') }
        catch (e) { toast(`Erro ao excluir link: ${e.message}`, 'err'); load() }
      },
      () => load()
    )
  }

  const filtered = links.filter(l => botFilter === 'all' || (botFilter === 'global' ? !l.bot_id : l.bot_id === botFilter))

  return (
    <div className="page">
      <div className="page-header flex justify-between items-center">
        <div>
          <div className="page-title">Links</div>
          <div className="page-sub">URLs com UTM/btag prontas pra usar nos botões, isoladas por bot</div>
        </div>
        <button className="btn btn-primary" onClick={openCreate}>
          <Plus size={14} /> Novo link
        </button>
      </div>

      {links.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <select className="select" value={botFilter} onChange={e => setBotFilter(e.target.value)} style={{ maxWidth: 240 }}>
            <option value="all">Todos os bots</option>
            <option value="global">Global (sem bot)</option>
            {bots.map(b => <option key={b.id} value={b.id}>{b.name}{b.username ? ` (@${b.username})` : ''}</option>)}
          </select>
        </div>
      )}

      <div className="card">
        {loading ? (
          <TableSkeleton rows={4} />
        ) : filtered.length === 0 ? (
          <div className="empty">
            <Link2 size={32} />
            <div className="empty-title">{links.length === 0 ? 'Nenhum link salvo' : 'Nenhum link com esse filtro'}</div>
            <div className="empty-sub">Salve aqui as URLs com UTM/btag que você usa nos botões dos disparos</div>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>URL</th>
                  <th>Bot</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(l => {
                  const bot = bots.find(b => b.id === l.bot_id)
                  return (
                    <tr key={l.id}>
                      <td style={{ fontWeight: 600 }}>{l.name}</td>
                      <td className="mono" style={{ fontSize: 12, color: 'var(--muted)', maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={l.url}>{l.url}</td>
                      <td>
                        {bot
                          ? <span className="badge" style={{ fontSize: 10, ...botBadgeStyle(bot) }}>{bot.name}</span>
                          : <span style={{ fontSize: 12, color: 'var(--muted)' }}>Global</span>}
                      </td>
                      <td style={{ display: 'flex', gap: 6 }}>
                        <button className="btn btn-ghost btn-sm" title="Editar link" onClick={() => openEdit(l)}><Pencil size={12} /></button>
                        <button className="btn btn-danger btn-sm" onClick={() => remove(l)}><Trash2 size={12} /></button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modal && createPortal(
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <span className="modal-title">{editTarget ? 'Editar link' : 'Novo link'}</span>
              <button className="btn btn-ghost btn-sm" onClick={() => setModal(false)}><X size={14} /></button>
            </div>
            <form onSubmit={save}>
              <div className="modal-body">
                <div className="form-group">
                  <label className="label">Nome *</label>
                  <input className="input" placeholder="Ex: Oferta relâmpago (UTM verão)" value={name} onChange={e => setName(e.target.value)} required />
                </div>
                <div className="form-group">
                  <label className="label">URL *</label>
                  <input className="input" placeholder="https://seusite.com/oferta?utm_source=..." value={url} onChange={e => setUrl(e.target.value)} required />
                </div>
                <div className="form-group">
                  <label className="label">Bot <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(opcional)</span></label>
                  <select className="select" value={botId} onChange={e => setBotId(e.target.value)}>
                    <option value="">Global (aparece pra qualquer bot)</option>
                    {bots.map(b => <option key={b.id} value={b.id}>{b.name}{b.username ? ` (@${b.username})` : ''}</option>)}
                  </select>
                  <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                    Vinculando a um bot, esse link só aparece como opção nos botões daquele bot
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-ghost" onClick={() => setModal(false)}>Cancelar</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Salvando...' : (editTarget ? 'Salvar alterações' : 'Salvar')}</button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
      <UndoBar pending={pending} onUndo={undo} />
    </div>
  )
}
