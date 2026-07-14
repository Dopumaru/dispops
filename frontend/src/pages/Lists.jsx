import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../lib/api'
import { useUndoableDelete, UndoBar } from '../hooks/useUndoableDelete'
import { Database, Plus, Trash2, X, Upload, Users, Eye, ChevronLeft, ChevronRight } from 'lucide-react'

// ── Formata número com separador de milhar ──────────────────────────────────
function fmt(n) {
  return Number(n || 0).toLocaleString('pt-BR')
}

// ── Modal de preview de leads ───────────────────────────────────────────────
function PreviewModal({ list, onClose }) {
  const [leads, setLeads]   = useState([])
  const [page, setPage]     = useState(0)
  const [loading, setLoading] = useState(true)
  const pageSize = 50
  const totalPages = Math.ceil((list.leads_count || 0) / pageSize)

  useEffect(() => {
    load(page)
  }, [page])

  async function load(p) {
    setLoading(true)
    try {
      const d = await api.getListLeads(list.id, p, pageSize)
      setLeads(d.leads || [])
    } catch {}
    finally { setLoading(false) }
  }

  return createPortal(
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width: '100%', maxWidth: 560 }}>
        <div className="modal-header">
          <span className="modal-title">
            <Database size={14} style={{ marginRight: 6, verticalAlign: 'middle' }} />
            {list.name}
          </span>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} /></button>
        </div>

        <div className="modal-body" style={{ padding: 0 }}>
          {loading ? (
            <div style={{ padding: '32px 0', textAlign: 'center', color: 'var(--muted)', fontSize: 13 }}>Carregando…</div>
          ) : leads.length === 0 ? (
            <div style={{ padding: '32px 0', textAlign: 'center', color: 'var(--muted)', fontSize: 13 }}>Nenhum lead encontrado</div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>User ID</th>
                    <th>Nome</th>
                  </tr>
                </thead>
                <tbody>
                  {leads.map((l, i) => (
                    <tr key={l.user_id + i}>
                      <td style={{ color: 'var(--muted)', fontSize: 12 }}>{page * pageSize + i + 1}</td>
                      <td className="mono" style={{ fontSize: 12 }}>{l.user_id}</td>
                      <td style={{ fontSize: 13 }}>{l.first_name || <span style={{ color: 'var(--muted)' }}>—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {totalPages > 1 && (
          <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>
              Página {page + 1} de {totalPages} · {fmt(list.leads_count)} leads
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                className="btn btn-ghost btn-sm"
                disabled={page === 0}
                onClick={() => setPage(p => p - 1)}
              >
                <ChevronLeft size={13} />
              </button>
              <button
                className="btn btn-ghost btn-sm"
                disabled={page >= totalPages - 1}
                onClick={() => setPage(p => p + 1)}
              >
                <ChevronRight size={13} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}

// ── Modal de criação de lista ────────────────────────────────────────────────
function CreateModal({ bots, onClose, onCreated, toast }) {
  const [name, setName]         = useState('')
  const [botId, setBotId]       = useState('')
  const [file, setFile]         = useState(null)
  const [loading, setLoading]   = useState(false)
  const fileRef = useRef()

  async function submit(e) {
    e.preventDefault()
    if (!file) return toast('Selecione um arquivo CSV', 'err')
    setLoading(true)
    try {
      const form = new FormData()
      form.append('name', name.trim())
      if (botId) form.append('botId', botId)
      form.append('csv', file)
      const d = await api.createList(form)
      toast(`Lista "${d.list.name}" criada com ${fmt(d.list.leads_count)} leads`, 'ok')
      onCreated()
      onClose()
    } catch (err) { toast(err.message, 'err') }
    finally { setLoading(false) }
  }

  return createPortal(
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && !loading && onClose()}>
      <div className="modal">
        <div className="modal-header">
          <span className="modal-title">Nova lista</span>
          <button className="btn btn-ghost btn-sm" onClick={onClose} disabled={loading}><X size={14} /></button>
        </div>
        <form onSubmit={submit}>
          <div className="modal-body">

            <div className="form-group">
              <label className="label">Nome *</label>
              <input
                className="input"
                placeholder="Ex: Base WhatsApp Março"
                value={name}
                onChange={e => setName(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label className="label">Bot vinculado <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(opcional)</span></label>
              <select className="input" value={botId} onChange={e => setBotId(e.target.value)}>
                <option value="">Sem vínculo</option>
                {bots.map(b => (
                  <option key={b.id} value={b.id}>{b.name}{b.username ? ` (@${b.username})` : ''}</option>
                ))}
              </select>
              <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                Vincular facilita filtrar listas ao criar um disparo
              </div>
            </div>

            <div className="form-group">
              <label className="label">Arquivo CSV *</label>
              <div
                className="csv-drop-zone"
                onClick={() => fileRef.current?.click()}
                onDragOver={e => e.preventDefault()}
                onDrop={e => {
                  e.preventDefault()
                  const f = e.dataTransfer.files[0]
                  if (f) setFile(f)
                }}
                style={{
                  border: '2px dashed var(--border)',
                  borderRadius: 8,
                  padding: '20px 16px',
                  textAlign: 'center',
                  cursor: 'pointer',
                  background: file ? 'rgba(34,197,94,0.06)' : 'var(--surface)',
                  transition: 'background 0.15s',
                }}
              >
                <Upload size={20} style={{ color: file ? 'var(--accent)' : 'var(--muted)', marginBottom: 6 }} />
                <div style={{ fontSize: 13, color: file ? 'var(--accent)' : 'var(--muted)', fontWeight: 500 }}>
                  {file ? file.name : 'Clique ou arraste o CSV aqui'}
                </div>
                {file && (
                  <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                    {(file.size / 1024).toFixed(1)} KB
                  </div>
                )}
              </div>
              <input
                ref={fileRef}
                type="file"
                accept=".csv,text/csv"
                style={{ display: 'none' }}
                onChange={e => setFile(e.target.files[0] || null)}
              />
              <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>
                Colunas aceitas para ID: <code style={{ fontFamily: 'monospace' }}>user_id</code>, <code style={{ fontFamily: 'monospace' }}>id</code> ou <code style={{ fontFamily: 'monospace' }}>chat_id</code>.
                Nome: <code style={{ fontFamily: 'monospace' }}>first_name</code>, <code style={{ fontFamily: 'monospace' }}>name</code> ou <code style={{ fontFamily: 'monospace' }}>nome</code>.
              </div>
            </div>

          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={loading}>Cancelar</button>
            <button type="submit" className="btn btn-primary" disabled={loading || !name.trim() || !file}>
              {loading ? 'Criando…' : 'Criar lista'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  )
}

// ── Página principal ─────────────────────────────────────────────────────────
export function Lists({ toast }) {
  const [lists, setLists]       = useState([])
  const [bots, setBots]         = useState([])
  const [creating, setCreating] = useState(false)
  const [preview, setPreview]   = useState(null) // list object
  const { pending, scheduleDelete, undo } = useUndoableDelete()

  useEffect(() => { load() }, [])

  async function load() {
    try {
      const [ld, bd] = await Promise.all([api.listLists(), api.listBots()])
      setLists(ld.lists || [])
      setBots(bd.bots  || [])
    } catch {}
  }

  function remove(list) {
    setLists(prev => prev.filter(l => l.id !== list.id))
    scheduleDelete(
      `Lista "${list.name}"`,
      async () => {
        try { await api.deleteList(list.id); toast(`Lista "${list.name}" removida`, 'ok') }
        catch (err) { toast(err.message, 'err'); load() }
      },
      () => load() // desfazer — nunca foi apagada no servidor, só recarrega
    )
  }

  function botName(botId) {
    if (!botId) return null
    const b = bots.find(b => b.id === botId)
    if (!b) return null
    return b.username ? `@${b.username}` : b.name
  }

  return (
    <div className="page">
      <div className="page-header flex justify-between items-center">
        <div>
          <div className="page-title">Listas</div>
          <div className="page-sub">Bases de leads persistidas para disparos e agendamentos</div>
        </div>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>
          <Plus size={14} /> Nova lista
        </button>
      </div>

      <div className="card">
        {lists.length === 0 ? (
          <div className="empty">
            <Database size={32} />
            <div className="empty-title">Nenhuma lista cadastrada</div>
            <div className="empty-sub">Importe um CSV para criar uma base de leads reutilizável</div>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Leads</th>
                  <th>Bot vinculado</th>
                  <th>Criada em</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {lists.map(l => (
                  <tr key={l.id}>
                    <td style={{ fontWeight: 600 }}>{l.name}</td>
                    <td>
                      <span style={{
                        display: 'inline-flex', alignItems: 'center', gap: 5,
                        fontSize: 12, fontWeight: 600,
                        color: 'var(--accent)',
                      }}>
                        <Users size={12} />
                        {fmt(l.leads_count)}
                      </span>
                    </td>
                    <td style={{ fontSize: 12, color: 'var(--muted)' }}>
                      {botName(l.bot_id) || <span style={{ opacity: 0.5 }}>—</span>}
                    </td>
                    <td style={{ fontSize: 12, color: 'var(--muted)' }}>
                      {new Date(l.created_at).toLocaleDateString('pt-BR')}
                    </td>
                    <td style={{ display: 'flex', gap: 6 }}>
                      <button
                        className="btn btn-ghost btn-sm"
                        title="Visualizar leads"
                        onClick={() => setPreview(l)}
                      >
                        <Eye size={12} />
                      </button>
                      <button
                        className="btn btn-danger btn-sm"
                        title="Remover lista"
                        onClick={() => remove(l)}
                      >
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

      {creating && (
        <CreateModal
          bots={bots}
          toast={toast}
          onClose={() => setCreating(false)}
          onCreated={load}
        />
      )}

      {preview && (
        <PreviewModal
          list={preview}
          onClose={() => setPreview(null)}
        />
      )}
      <UndoBar pending={pending} onUndo={undo} />
    </div>
  )
}
