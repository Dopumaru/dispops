import { useState, useEffect } from 'react'
import { api } from '../lib/api'
import { Sheet, Plus, Trash2, X, ExternalLink } from 'lucide-react'

export function Sheets({ toast }) {
  const [sheets, setSheets]   = useState([])
  const [modal, setModal]     = useState(false)
  const [url, setUrl]         = useState('')
  const [name, setName]       = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => { load() }, [])

  async function load() {
    try { const d = await api.listSheets(); setSheets(d.sheets) } catch {}
  }

  async function create(e) {
    e.preventDefault()
    setLoading(true)
    try {
      await api.createSheet({ name, url })
      toast('Planilha adicionada', 'ok')
      setModal(false); setUrl(''); setName('')
      load()
    } catch (e) { toast(e.message, 'err') }
    finally { setLoading(false) }
  }

  async function remove(id) {
    if (!confirm('Remover esta planilha?')) return
    try { await api.deleteSheet(id); toast('Planilha removida', 'ok'); load() }
    catch (e) { toast(e.message, 'err') }
  }

  // Extrai o sheet ID da URL para exibir resumido
  function extractSheetId(sheetUrl) {
    const match = sheetUrl?.match(/\/d\/([\w-]+)/)
    return match ? match[1].slice(0, 12) + '…' : sheetUrl
  }

  return (
    <div className="page">
      <div className="page-header flex justify-between items-center">
        <div>
          <div className="page-title">Planilhas</div>
          <div className="page-sub">Google Sheets cadastradas para uso nos disparos</div>
        </div>
        <button className="btn btn-primary" onClick={() => setModal(true)}>
          <Plus size={14} /> Adicionar planilha
        </button>
      </div>

      <div className="card">
        {sheets.length === 0 ? (
          <div className="empty">
            <Sheet size={32} />
            <div className="empty-title">Nenhuma planilha cadastrada</div>
            <div className="empty-sub">Adicione uma planilha do Google Sheets para usar como fonte de leads</div>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Sheet ID</th>
                  <th>Link</th>
                  <th>Cadastrada em</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {sheets.map(s => (
                  <tr key={s.id}>
                    <td style={{ fontWeight: 600 }}>{s.name}</td>
                    <td>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
                        {extractSheetId(s.url)}
                      </span>
                    </td>
                    <td>
                      <a
                        href={s.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-ghost btn-sm"
                        style={{ gap: 4, fontSize: 11 }}
                      >
                        <ExternalLink size={11} /> Abrir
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

      {modal && (
        <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && setModal(false)}>
          <div className="modal">
            <div className="modal-header">
              <span className="modal-title">Adicionar planilha</span>
              <button className="btn btn-ghost btn-sm" onClick={() => setModal(false)}><X size={14} /></button>
            </div>
            <form onSubmit={create}>
              <div className="modal-body">
                <div className="form-group">
                  <label className="label">Nome da planilha *</label>
                  <input
                    className="input"
                    placeholder="Ex: Base de leads maio"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    required
                  />
                </div>
                <div className="form-group">
                  <label className="label">URL do Google Sheets *</label>
                  <input
                    className="input"
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                    value={url}
                    onChange={e => setUrl(e.target.value)}
                    required
                  />
                  <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                    A planilha precisa estar pública ou acessível pela API key configurada
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-ghost" onClick={() => setModal(false)}>Cancelar</button>
                <button type="submit" className="btn btn-primary" disabled={loading}>
                  {loading ? 'Validando…' : 'Adicionar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
