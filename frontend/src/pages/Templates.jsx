import { useState, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { BookTemplate, Plus, Pencil, Trash2, X, Eye, Check, Loader2, BarChart2 } from 'lucide-react'
import { MsgEditor } from '../components/MessageEditor'
import { LinkUrlInput } from '../components/LinkUrlInput'
import { botBadgeStyle } from '../lib/botColor'
import { MessagePreviewModal } from './Campaigns'
import { api } from '../lib/api'
import { useUndoableDelete, UndoBar } from '../hooks/useUndoableDelete'

const EMPTY_FORM = { name: '', message: '', fileType: 'text', fileUrl: '', buttons: [], bot_id: '' }

function TemplateFormModal({ initial, onSave, onClose, toast }) {
  const [form, setForm]       = useState(initial || EMPTY_FORM)
  const [buttons, setButtons] = useState(initial?.buttons || [])
  const [bots, setBots]       = useState([])
  const [saving, setSaving]   = useState(false)

  useEffect(() => {
    api.listBots().then(d => setBots(d.bots || [])).catch(() => {})
  }, [])

  function setF(k, v) { setForm(f => ({ ...f, [k]: v })) }
  const addBtn    = ()        => setButtons(b => b.length < 3 ? [...b, { text: '', type: 'url', value: '' }] : b)
  const removeBtn = i         => setButtons(b => b.filter((_, j) => j !== i))
  const setBtn    = (i, k, v) => setButtons(b => b.map((x, j) => j === i ? { ...x, [k]: v } : x))

  async function save() {
    if (!form.name.trim())    { toast('Informe um nome para o template', 'err'); return }
    if (!form.message.trim() && form.fileType === 'text') {
      toast('A mensagem não pode estar vazia', 'err'); return
    }
    setSaving(true)
    try {
      await onSave({ ...form, buttons })
    } finally {
      setSaving(false)
    }
  }

  return createPortal(
    <div className="modal-backdrop">
      <div className="modal" style={{ maxWidth: 560, width: '100%' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BookTemplate size={15} color="var(--accent)" />
            <span className="modal-title">{initial?.id ? 'Editar template' : 'Novo template'}</span>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} /></button>
        </div>

        <div style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 16, overflowY: 'auto', maxHeight: 'calc(90vh - 130px)' }}>

          <div>
            <label className="label">Nome do template *</label>
            <input className="input" placeholder="Ex: Promoção semanal" value={form.name} onChange={e => setF('name', e.target.value)} />
          </div>

          <div>
            <label className="label">Vincular a um bot <span style={{ color: 'var(--muted2)', fontWeight: 400 }}>(opcional)</span></label>
            <select className="select" value={form.bot_id || ''} onChange={e => setF('bot_id', e.target.value)}>
              <option value="">Global (qualquer bot)</option>
              {bots.map(b => <option key={b.id} value={b.id}>{b.name}{b.username ? ` (@${b.username})` : ''}</option>)}
            </select>
            <div style={{ fontSize: 11, color: 'var(--muted2)', marginTop: 4 }}>
              Templates vinculados a um bot aparecem primeiro ao selecionar aquele bot no disparo.
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <label className="label">Tipo de mensagem</label>
              <select className="select" value={form.fileType} onChange={e => { setF('fileType', e.target.value); setF('fileUrl', '') }}>
                <option value="text">Texto</option>
                <option value="photo">Foto</option>
                <option value="video">Vídeo</option>
                <option value="audio">Áudio</option>
                <option value="document">Documento</option>
                <option value="video_note">Vídeo circular</option>
                <option value="voice">Voz</option>
              </select>
            </div>
            {form.fileType !== 'text' && (
              <div>
                <label className="label">File ID (Telegram)</label>
                <input className="input" placeholder="AgACAgIAAxk..." value={form.fileUrl} onChange={e => setF('fileUrl', e.target.value)} />
              </div>
            )}
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <label className="label" style={{ margin: 0 }}>{form.fileType === 'text' ? 'Mensagem *' : 'Legenda'}</label>
              <span style={{ fontSize: 11, color: 'var(--muted2)', fontFamily: 'var(--mono)' }}>
                {(form.message || '').replace(/<[^>]+>/g, '').length} chars
              </span>
            </div>
            <MsgEditor
              value={form.message}
              onChange={v => setF('message', v)}
              placeholder="Digite o texto... Use {first_name} para variáveis"
            />
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span className="label" style={{ margin: 0 }}>Botões inline</span>
              {buttons.length < 3 && <button type="button" className="btn btn-ghost btn-sm" onClick={addBtn}>+ Adicionar</button>}
            </div>
            {buttons.length === 0
              ? <div style={{ fontSize: 12, color: 'var(--muted2)', padding: '6px 0' }}>Nenhum botão adicionado</div>
              : buttons.map((b, i) => (
                <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 90px 1fr 32px', gap: 6, marginBottom: 6 }}>
                  <input className="input" placeholder="Texto" value={b.text} onChange={e => setBtn(i, 'text', e.target.value)} />
                  <select className="select" value={b.type} onChange={e => setBtn(i, 'type', e.target.value)}>
                    <option value="url">URL</option>
                    <option value="start">START</option>
                  </select>
                  {b.type === 'url'
                    ? <LinkUrlInput botId={form.bot_id} value={b.value} onChange={v => setBtn(i, 'value', v)} />
                    : <input className="input" placeholder="param" value={b.value} onChange={e => setBtn(i, 'value', e.target.value)} />
                  }
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeBtn(i)} style={{ padding: '0 8px' }}><X size={12} /></button>
                </div>
              ))
            }
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose} disabled={saving}>Cancelar</button>
          <button className="btn btn-primary" onClick={save} disabled={saving}>
            {saving
              ? <><Loader2 size={13} className="spin" /> Salvando…</>
              : <><Check size={13} /> {initial?.id ? 'Salvar alterações' : 'Criar template'}</>
            }
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

function renderTelegramHtml(t) {
  if (!t) return ''
  const norm = t.includes('&lt;')
    ? t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    : t
  const TAGS = /^\/?(b|i|u|s|code)$/
  const escaped = norm.replace(/&/g, '&amp;').replace(/<([^>]*)>/g, (match, inner) => {
    return TAGS.test(inner.trim()) ? match : '&lt;' + inner + '&gt;'
  })
  return escaped
    .replace(/<b>([\s\S]*?)<\/b>/g, '<strong>$1</strong>')
    .replace(/<i>([\s\S]*?)<\/i>/g, '<em>$1</em>')
    .replace(/<u>([\s\S]*?)<\/u>/g, '<u>$1</u>')
    .replace(/<s>([\s\S]*?)<\/s>/g, '<s>$1</s>')
    .replace(/<code>([\s\S]*?)<\/code>/g, '<code style="background:rgba(255,255,255,0.08);padding:1px 6px;border-radius:4px;font-family:var(--mono);font-size:12px">$1</code>')
    .replace(/\n/g, '<br/>')
}

function TemplateCard({ tpl, onEdit, onDelete, onPreview, bots }) {
  const validBtns = (tpl.buttons || []).filter(b => b.text)
  const bot = tpl.bot_id ? bots.find(b => b.id === tpl.bot_id) : null
  const fileType = tpl.fileType || tpl.file_type || 'text'
  const message  = tpl.message || ''
  return (
    <div className="card" style={{ padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text)', marginBottom: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {tpl.name}
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <span className="badge badge-gray" style={{ fontSize: 10 }}>{fileType}</span>
            {bot && <span className="badge" style={{ fontSize: 10, ...botBadgeStyle(bot) }}>{bot.name}</span>}
            {validBtns.length > 0 && <span className="badge badge-blue" style={{ fontSize: 10 }}>{validBtns.length} botão{validBtns.length > 1 ? 'ões' : ''}</span>}
            {tpl.created_by && <span style={{ fontSize: 10, color: 'var(--muted)' }}>por {tpl.created_by}</span>}
            <span style={{ fontSize: 10, color: 'var(--muted2)' }}>{message.replace(/<[^>]+>/g, '').slice(0, 60)}{message.length > 60 ? '…' : ''}</span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
          <button className="btn btn-ghost btn-sm" title="Prévia" onClick={() => onPreview(tpl)}><Eye size={13} /></button>
          <button className="btn btn-ghost btn-sm" title="Editar" onClick={() => onEdit(tpl)}><Pencil size={13} /></button>
          <button className="btn btn-danger btn-sm" title="Excluir" onClick={() => onDelete(tpl)}><Trash2 size={13} /></button>
        </div>
      </div>

      {message && (
        <div style={{ background: 'var(--bg3)', borderRadius: 10, padding: '10px 12px', fontSize: 12, color: 'var(--text)', lineHeight: 1.6, maxHeight: 80, overflow: 'hidden', position: 'relative' }}>
          <div dangerouslySetInnerHTML={{ __html: renderTelegramHtml(message) }} />
          <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 24, background: 'linear-gradient(transparent, var(--bg3))' }} />
        </div>
      )}
    </div>
  )
}

function TemplateReportModal({ onClose }) {
  const [report, setReport]   = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState(null)
  const [retentionDays, setRetentionDays] = useState(null)

  useEffect(() => {
    api.getTemplateReport()
      .then(d => { setReport(d.report || []); if (d.retentionDays) setRetentionDays(d.retentionDays) })
      .catch(err => setError(err.message))
      .finally(() => setLoading(false))
  }, [])

  return createPortal(
    <div className="modal-backdrop">
      <div className="modal" style={{ maxWidth: 720, width: '100%' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BarChart2 size={15} color="var(--accent)" />
            <span className="modal-title">Conversão por template</span>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} /></button>
        </div>

        <div style={{ padding: '16px 24px', overflowY: 'auto', maxHeight: 'calc(90vh - 130px)' }}>
          <div style={{ fontSize: 12, color: 'var(--muted2)', marginBottom: 14 }}>
            Soma campanhas e agendamentos disparados a partir de cada template{retentionDays ? ` (últimos ${retentionDays} dias, janela de retenção do histórico)` : ''}.
            Sequências não entram aqui — cada passo pode vir de um template diferente.
          </div>

          {loading ? (
            <div className="empty">
              <Loader2 size={24} className="spin" style={{ opacity: 0.5 }} />
              <div className="empty-title" style={{ marginTop: 8 }}>Carregando relatório…</div>
            </div>
          ) : error ? (
            <div className="empty">
              <div className="empty-title">Erro ao carregar: {error}</div>
            </div>
          ) : report.length === 0 ? (
            <div className="empty">
              <BarChart2 size={28} style={{ opacity: 0.4 }} />
              <div className="empty-title">Nenhum dado ainda</div>
              <div style={{ fontSize: 12, color: 'var(--muted2)', marginTop: 4 }}>
                Dispare campanhas ou agendamentos usando um template para ver o relatório aqui.
              </div>
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Template</th>
                    <th>Disparos</th>
                    <th>Enviados</th>
                    <th>Cliques (únicos)</th>
                    <th>Taxa de clique</th>
                  </tr>
                </thead>
                <tbody>
                  {report.map(row => (
                    <tr key={row.template_id}>
                      <td>{row.template_name}</td>
                      <td>{row.campaigns_count}</td>
                      <td>{row.total_sent.toLocaleString('pt-BR')}</td>
                      <td>{row.unique_clicks.toLocaleString('pt-BR')}{row.total_clicks > row.unique_clicks ? ` (${row.total_clicks.toLocaleString('pt-BR')} totais)` : ''}</td>
                      <td>{(row.click_rate * 100).toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose}>Fechar</button>
        </div>
      </div>
    </div>,
    document.body
  )
}

function normalizeTemplate(t) {
  return {
    ...t,
    fileType: t.fileType || t.file_type || 'text',
    fileUrl:  t.fileUrl  || t.file_url  || '',
    buttons:  t.buttons  || [],
    bot_id:   t.bot_id   || '',
  }
}

export function Templates({ toast }) {
  const [templates, setTemplates] = useState([])
  const [loading, setLoading]     = useState(true)
  const [modal, setModal]         = useState(null)
  const [previewItem, setPreviewItem] = useState(null)
  const [search, setSearch]       = useState('')
  const [botFilter, setBotFilter] = useState('all')
  const [bots, setBots]           = useState([])
  const [showReport, setShowReport] = useState(false)
  const { pending, scheduleDelete, undo } = useUndoableDelete()

  const fetchTemplates = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api.listTemplates()
      setTemplates((data.templates || []).map(normalizeTemplate))
    } catch (err) {
      toast(`Erro ao carregar templates: ${err.message}`, 'err')
    } finally {
      setLoading(false)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    fetchTemplates()
    api.listBots().then(d => setBots(d.bots || [])).catch(() => {})
  }, [fetchTemplates])

  async function handleSave(data) {
    const payload = {
      name:      data.name,
      file_type: data.fileType || 'text',
      message:   data.message  || '',
      file_url:  data.fileUrl  || null,
      buttons:   data.buttons  || [],
      bot_id:    data.bot_id   || null,
    }

    try {
      if (data.id) {
        // Update in-place, não delete + create: recriar geraria um id novo e
        // apagaria o histórico de conversão do template (campanhas referenciam
        // template_id com ON DELETE SET NULL).
        await api.updateTemplate(data.id, payload)
        toast('Template atualizado', 'ok')
      } else {
        await api.saveTemplate(payload)
        toast('Template criado', 'ok')
      }
      setModal(null)
      await fetchTemplates()
    } catch (err) {
      toast(`Erro ao salvar template: ${err.message}`, 'err')
      throw err
    }
  }

  function handleDelete(tpl) {
    setTemplates(prev => prev.filter(t => t.id !== tpl.id))
    scheduleDelete(
      `Template "${tpl.name}"`,
      async () => {
        try { await api.deleteTemplate(tpl.id); toast('Template excluído', 'ok') }
        catch (err) { toast(`Erro ao excluir template: ${err.message}`, 'err'); fetchTemplates() }
      },
      () => fetchTemplates() // desfazer — nunca foi apagado no servidor, só recarrega
    )
  }

  const filtered = templates.filter(t =>
    (t.name.toLowerCase().includes(search.toLowerCase()) ||
      (t.message || '').toLowerCase().includes(search.toLowerCase())) &&
    (botFilter === 'all' || (botFilter === 'global' ? !t.bot_id : t.bot_id === botFilter))
  )

  return (
    <div className="page">
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <div className="page-title">Templates</div>
          <div className="page-sub">Mensagens reutilizáveis para disparos e agendamentos</div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-ghost" onClick={() => setShowReport(true)}>
            <BarChart2 size={14} /> Relatório de conversão
          </button>
          <button className="btn btn-primary" onClick={() => setModal('new')}>
            <Plus size={14} /> Novo template
          </button>
        </div>
      </div>

      {templates.length > 0 && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
          <input
            className="input"
            placeholder="Buscar por nome ou conteúdo..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            style={{ maxWidth: 360, flex: 1, minWidth: 200 }}
          />
          <select
            className="select"
            value={botFilter}
            onChange={e => setBotFilter(e.target.value)}
            style={{ maxWidth: 220 }}
          >
            <option value="all">Todos os bots</option>
            <option value="global">Global (sem bot)</option>
            {bots.map(b => <option key={b.id} value={b.id}>{b.name}{b.username ? ` (@${b.username})` : ''}</option>)}
          </select>
        </div>
      )}

      {loading ? (
        <div className="card">
          <div className="empty">
            <Loader2 size={28} className="spin" style={{ opacity: 0.5 }} />
            <div className="empty-title" style={{ marginTop: 12 }}>Carregando templates…</div>
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="card">
          <div className="empty">
            <BookTemplate size={32} />
            <div className="empty-title">
              {search || botFilter !== 'all' ? 'Nenhum template encontrado' : 'Nenhum template criado'}
            </div>
            {!search && botFilter === 'all' && (
              <div style={{ marginTop: 8 }}>
                <button className="btn btn-primary" onClick={() => setModal('new')}>
                  <Plus size={13} /> Criar primeiro template
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 12 }}>
          {filtered.map(tpl => (
            <TemplateCard
              key={tpl.id}
              tpl={tpl}
              bots={bots}
              onEdit={t => setModal(t)}
              onDelete={handleDelete}
              onPreview={setPreviewItem}
            />
          ))}
        </div>
      )}

      {(modal === 'new' || (modal && modal.id)) && (
        <TemplateFormModal
          initial={modal === 'new' ? null : modal}
          onSave={handleSave}
          onClose={() => setModal(null)}
          toast={toast}
        />
      )}

      {previewItem && createPortal(
        <MessagePreviewModal
          item={{
            message:  previewItem.message,
            type:     previewItem.fileType || previewItem.file_type,
            file_url: previewItem.fileUrl  || previewItem.file_url,
            buttons:      previewItem.buttons,
            label:        previewItem.name,
            bot_id:       previewItem.bot_id || null,
            bot_username: bots.find(b => b.id === previewItem.bot_id)?.username,
            bot_color:    bots.find(b => b.id === previewItem.bot_id)?.color,
          }}
          onClose={() => setPreviewItem(null)}
        />,
        document.body
      )}
      {showReport && <TemplateReportModal onClose={() => setShowReport(false)} />}

      <UndoBar pending={pending} onUndo={undo} />
    </div>
  )
}

/* ── TemplatePickerModal ──────────────────────────────────────────────────── */
export function TemplatePickerModal({ botId, onApply, onClose }) {
  const [allTemplates, setAllTemplates] = useState([])
  const [loading, setLoading]           = useState(true)
  const [search, setSearch]             = useState('')
  const [hovered, setHovered]           = useState(null)

  useEffect(() => {
    api.listTemplates(botId || undefined)
      .then(d => setAllTemplates((d.templates || []).map(normalizeTemplate)))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [botId])

  const sorted = botId
    ? [
        ...allTemplates.filter(t => t.bot_id === botId),
        ...allTemplates.filter(t => !t.bot_id),
      ]
    : allTemplates

  const filtered = sorted.filter(t =>
    t.name.toLowerCase().includes(search.toLowerCase()) ||
    (t.message || '').toLowerCase().includes(search.toLowerCase())
  )

  const hasBotTemplates    = botId && sorted.some(t => t.bot_id === botId)
  const hasGlobalTemplates = sorted.some(t => !t.bot_id)

  function renderList(list) {
    return list.map(tpl => (
      <button
        key={tpl.id}
        type="button"
        onClick={() => onApply(tpl)}
        onMouseEnter={() => setHovered(tpl.id)}
        onMouseLeave={() => setHovered(null)}
        style={{
          display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4,
          padding: '10px 14px', borderRadius: 10, border: '1px solid',
          borderColor: hovered === tpl.id ? 'var(--accent)' : 'var(--border)',
          background: hovered === tpl.id ? 'rgba(99,102,241,0.06)' : 'var(--bg2)',
          cursor: 'pointer', textAlign: 'left', transition: 'all 0.15s', width: '100%',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%' }}>
          <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--text)', flex: 1 }}>{tpl.name}</span>
          <span className="badge badge-gray" style={{ fontSize: 10 }}>{tpl.fileType || tpl.file_type}</span>
          {tpl.bot_id && <span className="badge badge-blue" style={{ fontSize: 10 }}>Este bot</span>}
        </div>
        {tpl.message && (
          <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>
            {tpl.message.replace(/<[^>]+>/g, '').slice(0, 80)}{tpl.message.length > 80 ? '…' : ''}
          </div>
        )}
      </button>
    ))
  }

  return createPortal(
    <div className="modal-backdrop" style={{ zIndex: 1100 }}>
      <div className="modal" style={{ maxWidth: 500, width: '100%' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BookTemplate size={15} color="var(--accent)" />
            <span className="modal-title">Usar template</span>
            {botId && <span className="badge badge-blue" style={{ fontSize: 10 }}>Filtrado por bot</span>}
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} /></button>
        </div>

        <div style={{ padding: '16px 24px 8px' }}>
          <input
            className="input"
            placeholder="Buscar template..."
            value={search}
            autoFocus
            onChange={e => setSearch(e.target.value)}
          />
        </div>

        <div style={{ maxHeight: 380, overflowY: 'auto', padding: '8px 24px 16px', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {loading ? (
            <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--muted)', fontSize: 13 }}>
              <Loader2 size={24} className="spin" style={{ margin: '0 auto 8px', opacity: 0.5 }} />
              <div>Carregando templates…</div>
            </div>
          ) : allTemplates.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--muted)', fontSize: 13 }}>
              <BookTemplate size={28} style={{ margin: '0 auto 8px', opacity: 0.4 }} />
              <div>Nenhum template criado ainda.</div>
              <div style={{ fontSize: 12, marginTop: 4, color: 'var(--muted2)' }}>Vá em <strong>Templates</strong> para criar.</div>
            </div>
          ) : filtered.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--muted)', fontSize: 13 }}>Nenhum resultado</div>
          ) : (
            botId && hasBotTemplates && hasGlobalTemplates && !search ? (
              <>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.06em', padding: '2px 0 4px' }}>Este bot</div>
                {renderList(filtered.filter(t => t.bot_id === botId))}
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.06em', padding: '10px 0 4px', borderTop: '1px solid var(--border)', marginTop: 4 }}>Globais</div>
                {renderList(filtered.filter(t => !t.bot_id))}
              </>
            ) : renderList(filtered)
          )}
        </div>

        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
        </div>
      </div>
    </div>,
    document.body
  )
}
