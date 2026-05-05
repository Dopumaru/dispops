import { useState, useEffect, useCallback } from 'react'
import { api } from '../lib/api'
import { FileText, Plus, Trash2, Copy, Image, Video, Music, File, Mic, Clapperboard, CircleDot } from 'lucide-react'

const TYPE_LABELS = {
  text:       { label: 'Texto',       icon: FileText },
  photo:      { label: 'Foto',        icon: Image },
  video:      { label: 'Vídeo',       icon: Video },
  audio:      { label: 'Áudio',       icon: Music },
  voice:      { label: 'Voz',         icon: Mic },
  document:   { label: 'Documento',   icon: File },
  animation:  { label: 'Animação',    icon: Clapperboard },
  video_note: { label: 'Vídeo Nota',  icon: CircleDot },
}

const EMPTY_FORM = {
  name:      '',
  file_type: 'text',
  message:   '',
  file_url:  '',
  buttons:   '',
}

export function Templates({ toast }) {
  const [templates, setTemplates] = useState([])
  const [loading, setLoading]     = useState(true)
  const [showForm, setShowForm]   = useState(false)
  const [form, setForm]           = useState(EMPTY_FORM)
  const [saving, setSaving]       = useState(false)
  const [deletingId, setDeletingId] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const { templates } = await api.listTemplates()
      setTemplates(templates)
    } catch (e) {
      toast?.('error', e.message)
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => { load() }, [load])

  function set(field, value) {
    setForm(f => ({ ...f, [field]: value }))
  }

  async function handleSave(e) {
    e.preventDefault()
    if (!form.name.trim()) return toast?.('error', 'Nome é obrigatório')
    setSaving(true)
    try {
      let parsedButtons = []
      if (form.buttons.trim()) {
        try { parsedButtons = JSON.parse(form.buttons) }
        catch { return toast?.('error', 'Botões: JSON inválido') }
      }
      await api.saveTemplate({
        name:      form.name.trim(),
        file_type: form.file_type,
        message:   form.message,
        file_url:  form.file_url || null,
        buttons:   parsedButtons,
      })
      toast?.('success', 'Template salvo!')
      setForm(EMPTY_FORM)
      setShowForm(false)
      load()
    } catch (e) {
      toast?.('error', e.message)
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(id) {
    if (!confirm('Remover este template?')) return
    setDeletingId(id)
    try {
      await api.deleteTemplate(id)
      toast?.('success', 'Template removido')
      setTemplates(t => t.filter(x => x.id !== id))
    } catch (e) {
      toast?.('error', e.message)
    } finally {
      setDeletingId(null)
    }
  }

  function copyToClipboard(text) {
    navigator.clipboard.writeText(text).then(
      () => toast?.('success', 'Mensagem copiada!'),
      () => toast?.('error', 'Não foi possível copiar'),
    )
  }

  return (
    <div className="page-container">

      {/* Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Templates</h1>
          <p className="page-subtitle">Salve mensagens reutilizáveis para disparos e agendamentos</p>
        </div>
        <button
          className="btn btn-primary"
          onClick={() => { setShowForm(v => !v); setForm(EMPTY_FORM) }}
        >
          <Plus size={14} />
          {showForm ? 'Cancelar' : 'Novo template'}
        </button>
      </div>

      {/* Formulário */}
      {showForm && (
        <form className="card" onSubmit={handleSave} style={{ marginBottom: 'var(--space-6)' }}>
          <h2 className="card-title" style={{ marginBottom: 'var(--space-5)' }}>Novo template</h2>

          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Nome *</label>
              <input
                className="form-input"
                placeholder="Ex: Boas-vindas, Promoção junho…"
                value={form.name}
                onChange={e => set('name', e.target.value)}
              />
            </div>

            <div className="form-group">
              <label className="form-label">Tipo de mídia</label>
              <select className="form-select" value={form.file_type} onChange={e => set('file_type', e.target.value)}>
                {Object.entries(TYPE_LABELS).map(([v, { label }]) => (
                  <option key={v} value={v}>{label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">Mensagem</label>
            <textarea
              className="form-textarea"
              rows={5}
              placeholder="Texto da mensagem. Use {first_name} para personalizar."
              value={form.message}
              onChange={e => set('message', e.target.value)}
            />
          </div>

          {form.file_type !== 'text' && (
            <div className="form-group">
              <label className="form-label">URL do arquivo</label>
              <input
                className="form-input"
                placeholder="https://…"
                value={form.file_url}
                onChange={e => set('file_url', e.target.value)}
              />
            </div>
          )}

          <div className="form-group">
            <label className="form-label">Botões (JSON, opcional)</label>
            <textarea
              className="form-textarea"
              rows={3}
              placeholder={'[{"text":"Acesse","type":"url","value":"https://…"}]'}
              value={form.buttons}
              onChange={e => set('buttons', e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', gap: 'var(--space-3)', justifyContent: 'flex-end', marginTop: 'var(--space-4)' }}>
            <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Cancelar</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Salvando…' : 'Salvar template'}
            </button>
          </div>
        </form>
      )}

      {/* Lista */}
      {loading ? (
        <div className="empty-state">
          <div className="spinner" />
          <span>Carregando templates…</span>
        </div>
      ) : templates.length === 0 ? (
        <div className="empty-state">
          <FileText size={32} className="empty-state-icon" />
          <p className="empty-state-text">Nenhum template salvo ainda.</p>
          <p className="empty-state-sub">Crie seu primeiro template para reutilizar mensagens rapidamente.</p>
        </div>
      ) : (
        <div className="templates-grid">
          {templates.map(t => {
            const meta = TYPE_LABELS[t.file_type] || TYPE_LABELS.text
            const Icon = meta.icon
            const btns = (() => { try { return Array.isArray(t.buttons) ? t.buttons : JSON.parse(t.buttons || '[]') } catch { return [] } })()
            return (
              <div key={t.id} className="template-card">
                <div className="template-card-header">
                  <div className="template-card-title">
                    <span className="template-type-badge">
                      <Icon size={11} />
                      {meta.label}
                    </span>
                    <span className="template-name">{t.name}</span>
                  </div>
                  <div className="template-card-actions">
                    {t.message && (
                      <button
                        className="btn btn-ghost btn-icon"
                        title="Copiar mensagem"
                        onClick={() => copyToClipboard(t.message)}
                      >
                        <Copy size={13} />
                      </button>
                    )}
                    <button
                      className="btn btn-ghost btn-icon btn-danger"
                      title="Remover template"
                      onClick={() => handleDelete(t.id)}
                      disabled={deletingId === t.id}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                {t.message && (
                  <p className="template-message">{t.message}</p>
                )}

                {t.file_url && (
                  <p className="template-url">
                    <a href={t.file_url} target="_blank" rel="noopener noreferrer">{t.file_url}</a>
                  </p>
                )}

                {btns.length > 0 && (
                  <div className="template-buttons-preview">
                    {btns.map((b, i) => (
                      <span key={i} className="template-btn-chip">{b.text}</span>
                    ))}
                  </div>
                )}

                <div className="template-card-footer">
                  {new Date(t.created_at).toLocaleDateString('pt-BR')}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
