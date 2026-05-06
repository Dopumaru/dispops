import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../lib/api'
import { FileSpreadsheet, Plus, Trash2, X, Tag, ExternalLink } from 'lucide-react'

export function Sheets({ toast }) {
  const [sheets, setSheets]   = useState([])
  const [modal, setModal]     = useState(false)
  const [loading, setLoading] = useState(false)
  const [form, setForm]       = useState({ name: '', url: '', tag_filter: '' })

  useEffect(() => { load() }, [])

  async function load() {
    try { const d = await api.listSheets(); setSheets(d.sheets) } catch {}
  }

  function setField(field, value) {
    setForm(f => ({ ...f, [field]: value }))
  }

  function openModal() {
    setForm({ name: '', url: '', tag_filter: '' })
    setModal(true)
  }

  async function create(e) {
    e.preventDefault()
    setLoading(true)
    try {
      await api.createSheet({
        name:       form.name,
        url:        form.url,
        tag_filter: form.tag_filter.trim() || null,
      })
      toast('Planilha cadastrada', 'ok')
      setModal(false)
      load()
    } catch (e) { toast(e.message, 'err') }
    finally { setLoading(false) }
  }

  async function remove(id) {
    if (!confirm('Remover esta planilha?')) return
    try { await api.deleteSheet(id); toast('Planilha removida', 'ok'); load() }
    catch (e) { toast(e.message, 'err') }
  }

  return (
    <div className="page">
      <div className="page-header flex justify-between items-center">
        <div>
          <div className="page-title">Planilhas</div>
          <div className="page-sub">Google Sheets cadastradas para uso nos disparos</div>
        </div>
        <button className="btn btn-primary" onClick={openModal}>
          <Plus size={14} /> Adicionar planilha
        </button>
      </div>

      <div className="card">
        {sheets.length === 0 ? (
          <div className="empty">
            <FileSpreadsheet size={32} />
            <div className="empty-title">Nenhuma planilha cadastrada</div>
            <div className="empty-sub">Cadastre um Google Sheets para usar como fonte de leads nos disparos</div>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Filtro de tag</th>
                  <th>URL</th>
                  <th>Criado em</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {sheets.map(s => (
                  <tr key={s.id}>
                    <td style={{ fontWeight: 600 }}>{s.name}</td>
                    <td>
                      {s.tag_filter ? (
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', gap: 4,
                          fontSize: 11, padding: '2px 8px', borderRadius: 99,
                          background: 'rgba(59,126,255,0.12)', color: 'var(--accent)'
                        }}>
                          <Tag size={10} /> {s.tag_filter}
                        </span>
                      ) : (
                        <span style={{ color: 'var(--muted2)', fontSize: 12 }}>—</span>
                      )}
                    </td>
                    <td>
                      <a
                        href={s.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          display: 'inline-flex', alignItems: 'center', gap: 4,
                          color: 'var(--accent)', fontSize: 12, textDecoration: 'none'
                        }}
                      >
                        <ExternalLink size={11} />
                        <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
                          {s.url.length > 48 ? s.url.slice(0, 48) + '…' : s.url}
                        </span>
                      </a>
                    </td>
                    <td style={{ color: 'var(--muted)', fontSize: 12 }}>
                      {new Date(s.created_at).toLocaleDateString('pt-BR')}
                    </td>
                    <td>
                      <button className="btn btn-danger btn-sm" onClick={() => remove(s.id)}>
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

      {modal && createPortal(
        <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && setModal(false)}>
          <div className="modal">
            <div className="modal-header">
              <span className="modal-title">Adicionar planilha</span>
              <button className="btn btn-ghost btn-sm" onClick={() => setModal(false)}><X size={14} /></button>
            </div>
            <form onSubmit={create}>
              <div className="modal-body">
                <div className="form-group">
                  <label className="label">Nome *</label>
                  <input
                    className="input"
                    placeholder="Ex: Leads ativos maio"
                    value={form.name}
                    onChange={e => setField('name', e.target.value)}
                    required
                  />
                </div>
                <div className="form-group">
                  <label className="label">URL do Google Sheets *</label>
                  <input
                    className="input"
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                    value={form.url}
                    onChange={e => setField('url', e.target.value)}
                    required
                  />
                  <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                    A planilha deve ser acessível pela chave de API configurada no servidor
                  </div>
                </div>
                <div className="form-group">
                  <label className="label">Filtro de tag <span style={{ color: 'var(--muted)' }}>(opcional)</span></label>
                  <input
                    className="input"
                    placeholder="Ex: vip, ativo, grupo-a"
                    value={form.tag_filter}
                    onChange={e => setField('tag_filter', e.target.value)}
                  />
                  <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                    Se preenchido, só serão usados leads cuja coluna <span style={{ fontFamily: 'var(--mono)' }}>tag</span> corresponda a este valor
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-ghost" onClick={() => setModal(false)}>Cancelar</button>
                <button type="submit" className="btn btn-primary" disabled={loading}>
                  {loading ? 'Salvando...' : 'Adicionar'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}
