import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../lib/api'
import { Send, Upload, X, StopCircle, History, Zap, Table2, Pause, Play, Eye, Image, Video, Mic, FileText, Clock, BookTemplate, Copy, Database, Users, Trash2 } from 'lucide-react'
import { MsgEditor } from '../components/MessageEditor'
import { AnimatedNumber } from '../components/AnimatedNumber'
import { SpeedSlider, getDefaultRate, getLimits } from '../components/SpeedSlider'
import { ConfirmLaunchModal } from '../components/ConfirmLaunchModal'
import { ComplianceWarning, useComplianceFindings, DisclaimerAutoAttachNotice } from '../components/ComplianceWarning'
import { TemplatePickerModal } from './Templates'
import { LinkUrlInput } from '../components/LinkUrlInput'
import { getBotColor, botBadgeStyle } from '../lib/botColor'
import { TableSkeleton } from '../components/TableSkeleton'
import { Toggle } from './Settings'

export const FILE_TYPE_LABEL = {
  text: 'Texto', photo: 'Foto', video: 'Vídeo', audio: 'Áudio',
  document: 'Documento', video_note: 'Vídeo circular', voice: 'Voz',
}

// Mesma margem usada no backend (47h) — evita mostrar o botão de apagar
// mensagens numa campanha que a API já vai recusar por estar fora da janela.
export const DELETE_MESSAGES_WINDOW_MS = 47 * 60 * 60 * 1000

/* ── StatusBadge ───────────────────────────────────────────────────────────────────────── */
function StatusBadge({ status }) {
  const map = {
    pending:        ['badge-yellow', 'Pendente'],
    fetching_leads: ['badge-blue',   'Buscando leads'],
    running:        ['badge-blue',   'Rodando'],
    paused:         ['badge-yellow', 'Pausado'],
    completed:      ['badge-green',  'Concluído'],
    done:           ['badge-green',  'Concluído'],
    canceled:       ['badge-gray',   'Cancelado'],
    interrupted:    ['badge-gray',   'Interrompido'],
    failed:         ['badge-red',    'Falhou'],
  }
  const [cls, label] = map[status] || ['badge-gray', status]
  return <span className={`badge ${cls}`}>{label}</span>
}

function ReengageBadge() {
  return (
    <span className="badge" style={{
      background: 'rgba(168,85,247,0.12)', color: '#a855f7',
      display: 'inline-flex', alignItems: 'center', gap: 4,
    }} title="Disparo de reengajamento — não entra nas métricas de sucesso">
      🔁 Reengajamento
    </span>
  )
}

function fmtDur(sec) {
  if (!sec) return '—'
  if (sec < 60) return `${sec}s`
  const m = Math.floor(sec / 60), s = sec % 60
  return s > 0 ? `${m}m ${s}s` : `${m}m`
}

function fmtEta(sec) {
  if (!sec || sec <= 0) return 'concluído'
  if (sec < 60)  return `${sec}s`
  if (sec < 3600) {
    const m = Math.floor(sec / 60), s = sec % 60
    return s > 0 ? `${m}m ${s}s` : `${m}m`
  }
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60)
  return m > 0 ? `${h}h ${m}m` : `${h}h`
}

/** Parseia uma linha CSV respeitando campos entre aspas (RFC 4180 básico) */
function parseCsvLine(line) {
  const cols = []
  let cur = '', inQuote = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inQuote) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ }
      else if (ch === '"') inQuote = false
      else cur += ch
    } else {
      if (ch === '"') inQuote = true
      else if (ch === ',') { cols.push(cur); cur = '' }
      else cur += ch
    }
  }
  cols.push(cur)
  return cols
}

// Nomes de coluna aceitos como ID de Telegram (ordem de prioridade)
const ID_COLUMN_NAMES = ['id', 'chat_id', 'user_id', 'telegram_id', 'userid', 'chatid']

function countCsvIds(text) {
  // Strip BOM (U+FEFF) que aparece em CSVs salvos pelo Excel
  const clean = text.replace(/^\uFEFF/, '')
  const lines = clean.split(/\r?\n/).filter(l => l.trim())
  if (lines.length < 2) return 0
  const headers = parseCsvLine(lines[0]).map(h => h.trim().toLowerCase().replace(/^\uFEFF/, ''))
  const idCol = (() => {
    for (const name of ID_COLUMN_NAMES) {
      const idx = headers.indexOf(name)
      if (idx !== -1) return idx
    }
    return 0
  })()
  let count = 0
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i])
    const val  = (cols[idCol] || '').trim().replace(/^"|"$/g, '')
    if (/^\d+$/.test(val)) count++
  }
  return count
}

/**
 * Lê um File como texto tentando UTF-8 primeiro.
 * Se o resultado contiver replacement chars (U+FFFD), indica falha de decodificação
 * e relê com Latin-1 (Windows-1252), que cobre a maioria das bases brasileiras.
 */
function readCsvText(file) {
  return new Promise((resolve, reject) => {
    const tryEncoding = (enc) => {
      const r = new FileReader()
      r.onerror = () => reject(r.error)
      r.onload  = (e) => {
        const text = e.target.result
        if (enc === 'utf-8' && text.includes('\uFFFD')) {
          // Falhou silenciosamente — relê como Latin-1
          tryEncoding('latin-1')
        } else {
          resolve(text)
        }
      }
      r.readAsText(file, enc)
    }
    tryEncoding('utf-8')
  })
}

function EtaEstimate({ leadsCount, ratePerSecond }) {
  if (!leadsCount || leadsCount <= 0 || !ratePerSecond) return null
  const estimatedSeconds = Math.ceil(leadsCount / ratePerSecond)
  const finishAt = new Date(Date.now() + estimatedSeconds * 1000)
  const finishStr = finishAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: 8,
      background: 'rgba(99,102,241,0.07)', border: '1px solid rgba(99,102,241,0.18)', marginTop: 10 }}>
      <Clock size={14} color="var(--accent)" style={{ flexShrink: 0 }} />
      <div style={{ fontSize: 12, lineHeight: 1.5 }}>
        <span style={{ color: 'var(--text)', fontWeight: 600 }}>Estimativa: </span>
        <span style={{ color: 'var(--accent)', fontFamily: 'var(--mono)', fontWeight: 700 }}>{fmtEta(estimatedSeconds)}</span>
        <span style={{ color: 'var(--muted)' }}> · conclusão ~{finishStr} · </span>
        <span style={{ color: 'var(--muted)' }}>{leadsCount.toLocaleString('pt-BR')} leads @ </span>
        <span style={{ color: 'var(--muted)', fontFamily: 'var(--mono)' }}>{ratePerSecond} msg/s</span>
      </div>
    </div>
  )
}

function EtaCell({ campaignId, status }) {
  const [eta, setEta] = useState(null)
  const fetchEta = useCallback(async () => {
    if (status !== 'running' && status !== 'paused') return
    try {
      const d = await api.getCampaignStatus(campaignId)
      if (d?.eta) setEta(d.eta)
    } catch {}
  }, [campaignId, status])
  useEffect(() => {
    fetchEta()
    if (status !== 'running') return
    const t = setInterval(fetchEta, 8000)
    return () => clearInterval(t)
  }, [fetchEta, status])
  if (!eta) return <span style={{ color: 'var(--muted2)', fontSize: 11 }}>—</span>
  return (
    <div style={{ fontSize: 11, lineHeight: 1.6 }}>
      <div style={{ fontFamily: 'var(--mono)', fontWeight: 700, color: 'var(--accent)' }}>{eta.formatted || '—'}</div>
      {eta.currentRate > 0 && (
        <div style={{ color: 'var(--muted)', fontSize: 10 }}>{Number(eta.currentRate).toFixed(1)} msg/s</div>
      )}
    </div>
  )
}

function renderTelegramHtml(t) {
  if (!t) return ''
  // Normaliza: se veio pré-escapado do banco (&lt;b&gt;), desfaz antes de processar
  const norm = t.includes('&lt;')
    ? t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    : t
  // Escapa caracteres especiais que NÃO são tags Telegram conhecidas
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

function MediaChip({ icon, label }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: 'var(--bg3)', borderRadius: 8, marginBottom: 10, fontSize: 12, color: 'var(--muted)' }}>
      <span style={{ fontSize: 18 }}>{icon}</span>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
    </div>
  )
}

// ── Preview com template Telegram real ────────────────────────────────────────────────
// Nomes de exemplo para mostrar como {first_name} será substituído quando não há contato real
const SAMPLE_NAMES = ['João', 'Maria', 'Pedro', 'Ana', 'Lucas', 'Julia', 'Carlos', 'Fernanda']

function Preview({ message, buttons, fileType, selectedFile, botPhotoUrl, botUsername, previewContact }) {
  const [objUrl, setObjUrl] = useState(null)
  useEffect(() => {
    if (!selectedFile) { setObjUrl(null); return }
    const u = URL.createObjectURL(selectedFile)
    setObjUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [selectedFile])

  const validBtns = (buttons || []).filter(b => b.text && b.value)

  // Resolve o first_name: usa contato real se disponível, senão nome de exemplo
  const contactName = previewContact?.first_name || null
  const displayName = contactName || 'João'
  const resolvedMessage = message
    ? message.replace(/\{first_name\}/gi, `<b>${displayName}</b>`)
    : ''

  function MediaEl() {
    if (!selectedFile && !objUrl) return null
    if (fileType === 'photo')     return objUrl ? <img src={objUrl} alt="" style={{ width: '100%', borderRadius: 8, marginBottom: 10, maxHeight: 200, objectFit: 'cover', display: 'block' }} /> : <MediaChip icon="🖼" label={selectedFile?.name} />
    if (fileType === 'video' || fileType === 'video_note') return objUrl ? <video src={objUrl} controls style={{ width: '100%', borderRadius: 8, marginBottom: 10, maxHeight: 200, display: 'block' }} /> : <MediaChip icon="🎥" label={selectedFile?.name} />
    if (fileType === 'audio' || fileType === 'voice')     return objUrl ? <audio src={objUrl} controls style={{ width: '100%', marginBottom: 10, display: 'block' }} /> : <MediaChip icon="🎵" label={selectedFile?.name} />
    if (fileType === 'document') return <MediaChip icon="📄" label={selectedFile?.name} />
    return null
  }

  const hasFN = /\{first_name\}/i.test(message || '')
  const timeStr = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

  // Se nem bot foi selecionado, mostra placeholder minimalista
  const hasContent = resolvedMessage || selectedFile

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
      {/* Cabeçalho do chat — template Telegram */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 10,
        padding: '10px 14px',
        background: 'var(--bg3)',
        borderRadius: '12px 12px 0 0',
        borderBottom: '1px solid var(--border)',
      }}>
        {/* Avatar do bot */}
        {botPhotoUrl
          ? <img src={botPhotoUrl} alt="" style={{ width: 36, height: 36, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} />
          : <div style={{
              width: 36, height: 36, borderRadius: '50%', flexShrink: 0,
              background: botUsername ? 'var(--accent)' : 'var(--bg2)',
              border: botUsername ? 'none' : '1px dashed var(--border)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 15, color: botUsername ? '#fff' : 'var(--muted)', fontWeight: 700,
            }}>
              {botUsername ? botUsername[0].toUpperCase() : '🤖'}
            </div>
        }
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {botUsername ? `@${botUsername}` : <span style={{ color: 'var(--muted2)', fontStyle: 'italic', fontWeight: 400 }}>Selecione um bot...</span>}
          </div>
          {previewContact && (
            <div style={{ fontSize: 11, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              Prévia: <span style={{ color: 'var(--accent)' }}>{previewContact.first_name || ''}</span>
              {previewContact.id ? <span style={{ fontFamily: 'var(--mono)', marginLeft: 4, color: 'var(--muted2)' }}>{String(previewContact.id).slice(0, 10)}…</span> : null}
            </div>
          )}
          {!previewContact && hasFN && (
            <div style={{ fontSize: 11, color: 'var(--muted)' }}>Simulando <code style={{ color: 'var(--accent)', fontSize: 10 }}>{'{first_name}'}</code> = “{displayName}”</div>
          )}
        </div>
        {/* Indicador online */}
        {botUsername && <div style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--green, #10b981)', flexShrink: 0 }} />}
      </div>

      {/* Área do chat */}
      <div style={{
        background: 'var(--bg2)',
        borderRadius: '0 0 12px 12px',
        padding: '14px 14px 10px',
        minHeight: 80,
        border: '1px solid var(--border)',
        borderTop: 'none',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
      }}>
        {hasContent ? (
          <div style={{ maxWidth: '88%' }}>
            {/* Balão da mensagem */}
            <div style={{
              background: 'var(--bg3)',
              border: '1px solid var(--border)',
              borderRadius: '4px 14px 14px 14px',
              padding: fileType !== 'text' ? '6px' : '10px 14px',
              boxShadow: '0 1px 4px rgba(0,0,0,0.15)',
              minWidth: 80,
            }}>
              <MediaEl />
              {resolvedMessage
                ? <div style={{ fontSize: 13, color: 'var(--text)', lineHeight: 1.6, wordBreak: 'break-word', padding: fileType !== 'text' ? '4px 6px 2px' : 0 }}
                    dangerouslySetInnerHTML={{ __html: renderTelegramHtml(resolvedMessage) }} />
                : !selectedFile && <span style={{ fontSize: 12, color: 'var(--muted2)', fontStyle: 'italic' }}>Sem texto</span>
              }
              <div style={{ textAlign: 'right', fontSize: 10, color: 'var(--muted2)', marginTop: 4, paddingRight: 2 }}>
                {timeStr} ✓✓
              </div>
            </div>
            {/* Botões inline */}
            {validBtns.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4, width: '100%' }}>
                {validBtns.map((b, i) => {
                  const href = b.type === 'start'
                    ? (botUsername ? `https://t.me/${botUsername}?start=${encodeURIComponent(b.value || '')}` : null)
                    : (b.value && /^https?:\/\//i.test(b.value) ? b.value : null)
                  const style = {
                    background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 8,
                    padding: '7px 12px', fontSize: 12, color: 'var(--accent)', textAlign: 'center',
                    fontWeight: 500, textDecoration: 'none', display: 'block',
                  }
                  return href
                    ? <a key={i} href={href} target="_blank" rel="noreferrer" style={{ ...style, cursor: 'pointer' }}>{b.text}</a>
                    : <div key={i} style={{ ...style, opacity: 0.5, cursor: 'not-allowed' }} title="Link inválido ou bot desconhecido — não é possível testar este botão">{b.text}</div>
                })}
              </div>
            )}
          </div>
        ) : (
          <div style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: 60, opacity: 0.45, gap: 6 }}>
            <Send size={20} color="var(--muted)" />
            <span style={{ fontSize: 12, color: 'var(--muted2)' }}>Prévia aparecerá aqui...</span>
          </div>
        )}
      </div>
    </div>
  )
}

function AbTestModal({ form, leadsSource, listId, contactStatuses, csvFile, sheetsId, sheets, ratePerSecond, onClose, toast, onSuccess }) {
  const [label, setLabel] = useState('')
  const [variants, setVariants] = useState([
    { message: '', buttons: [] },
    { message: '', buttons: [] },
  ])
  const [submitting, setSubmitting] = useState(false)

  function updateMessage(i, value) {
    setVariants(v => v.map((x, idx) => idx === i ? { ...x, message: value } : x))
  }
  function addButton(i) {
    setVariants(v => v.map((x, idx) => idx === i && x.buttons.length < 3 ? { ...x, buttons: [...x.buttons, { text: '', type: 'url', value: '' }] } : x))
  }
  function updateButton(i, bi, field, value) {
    setVariants(v => v.map((x, idx) => idx === i
      ? { ...x, buttons: x.buttons.map((b, j) => j === bi ? { ...b, [field]: value } : b) }
      : x))
  }
  function removeButton(i, bi) {
    setVariants(v => v.map((x, idx) => idx === i ? { ...x, buttons: x.buttons.filter((_, j) => j !== bi) } : x))
  }
  function addVariant() {
    if (variants.length >= 6) return
    setVariants(v => [...v, { message: '', buttons: [] }])
  }
  function removeVariant(i) {
    if (variants.length <= 2) return
    setVariants(v => v.filter((_, idx) => idx !== i))
  }

  async function submit() {
    if (!form.botId) { toast('Selecione um bot no formulário principal primeiro', 'err'); return }
    if (variants.some(v => !v.message.trim())) { toast('Preencha a mensagem de todas as variantes', 'err'); return }

    setSubmitting(true)
    try {
      const fd = new FormData()
      fd.append('botId', form.botId)
      fd.append('leadsSource', leadsSource)
      fd.append('ratePerSecond', String(ratePerSecond))
      if (label) fd.append('label', label)

      if (leadsSource === 'list' && listId) fd.append('listId', listId)
      if (leadsSource === 'contacts' && Array.isArray(contactStatuses) && contactStatuses.length > 0) {
        fd.append('contactStatuses', JSON.stringify(contactStatuses))
      }
      if (leadsSource === 'csv' && csvFile) fd.append('csv', csvFile)
      if (leadsSource === 'sheets' && sheetsId) {
        const sheet = sheets.find(s => s.id === sheetsId)
        if (sheet) fd.append('sheetsUrl', sheet.url)
      }

      fd.append('variants', JSON.stringify(variants.map(v => ({
        message: v.message,
        buttons: v.buttons.filter(b => b.text && b.value),
      }))))

      const r = await fetch('/api/campaigns/ab-test', { method: 'POST', body: fd, credentials: 'include' })
      const d = await r.json()
      if (!r.ok || !d.ok) throw new Error(d.error || 'Falha ao criar teste A/B')

      toast(`Teste A/B iniciado — variante A rodando (${variants.length} variantes no total)`, 'ok')
      onSuccess()
    } catch (e) {
      toast(e.message, 'err')
    } finally {
      setSubmitting(false)
    }
  }

  return createPortal(
    <div className="modal-backdrop">
      <div className="modal" style={{ maxWidth: 640, width: '100%', maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}>
        <div className="modal-header">
          <span className="modal-title">Testar variantes (A/B)</span>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} /></button>
        </div>
        <div style={{ padding: '20px 24px', overflowY: 'auto', flex: 1 }}>
          <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 16 }}>
            Usa o mesmo bot e a mesma fonte de leads já selecionados no formulário. A base é dividida
            igualmente entre as variantes e elas rodam <strong>uma de cada vez</strong>, na ordem A, B, C...
            — cada variante só começa quando a anterior termina. Rastreio de cliques é ativado automaticamente.
          </div>

          <div className="form-group">
            <label className="label">Nome do teste (opcional)</label>
            <input className="input" value={label} onChange={e => setLabel(e.target.value)} placeholder="Ex: Frase de abertura — versão direta vs casual" />
          </div>

          {variants.map((v, i) => (
            <div key={i} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 14, marginTop: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontWeight: 700, fontSize: 13 }}>Variante {String.fromCharCode(65 + i)}</span>
                {variants.length > 2 && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeVariant(i)}><X size={12} /></button>
                )}
              </div>
              <MsgEditor
                value={v.message}
                onChange={val => updateMessage(i, val)}
                placeholder="Digite a mensagem desta variante..."
                botId={form.botId}
                onSuggestButton={btn => setVariants(vs => vs.map((x, idx) => idx === i && x.buttons.length < 3 ? { ...x, buttons: [...x.buttons, btn] } : x))}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '10px 0 6px' }}>
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>Botões inline</span>
                {v.buttons.length < 3 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => addButton(i)}>+ Adicionar</button>}
              </div>
              {v.buttons.map((b, bi) => (
                <div key={bi} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 32px', gap: 6, marginBottom: 6 }}>
                  <input className="input" placeholder="Texto" value={b.text} onChange={e => updateButton(i, bi, 'text', e.target.value)} />
                  <LinkUrlInput botId={form.botId} value={b.value} onChange={v => updateButton(i, bi, 'value', v)} />
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeButton(i, bi)}><X size={12} /></button>
                </div>
              ))}
            </div>
          ))}

          {variants.length < 6 && (
            <button type="button" className="btn btn-ghost w-full" style={{ justifyContent: 'center', marginTop: 12 }} onClick={addVariant}>
              + Adicionar variante
            </button>
          )}
        </div>
        <div style={{ padding: '14px 24px', borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" disabled={submitting} onClick={submit}>
            {submitting ? 'Iniciando...' : 'Iniciar teste A/B'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

export function ClickBreakdownModal({ campaignId, onClose, toast }) {
  const [breakdown, setBreakdown] = useState(null)
  const [totals, setTotals] = useState({ total: 0, unique: 0 })
  const [loading, setLoading]     = useState(true)
  const [listName, setListName]   = useState('')
  const [creating, setCreating]   = useState(false)

  useEffect(() => {
    fetch(`/api/campaigns/${campaignId}/clicks`, { credentials: 'include' })
      .then(r => r.json())
      .then(d => {
        setBreakdown(d.breakdown || [])
        setTotals({ total: d.total || 0, unique: d.unique || 0 })
        setListName(`Cliques - ${new Date().toLocaleDateString('pt-BR')}`)
      })
      .catch(() => setBreakdown([]))
      .finally(() => setLoading(false))
  }, [campaignId])

  async function createListFromClicks() {
    if (!listName.trim()) { toast?.('Dá um nome pra lista', 'err'); return }
    setCreating(true)
    try {
      const r = await fetch(`/api/campaigns/${campaignId}/clicks/create-list`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ name: listName.trim() }),
      })
      const d = await r.json()
      if (!r.ok || !d.ok) throw new Error(d.error || 'Falha ao criar lista')
      toast?.(`Lista "${listName.trim()}" criada com ${d.count.toLocaleString('pt-BR')} contato${d.count !== 1 ? 's' : ''}`, 'ok')
      onClose()
    } catch (e) {
      toast?.(e.message, 'err')
    } finally {
      setCreating(false)
    }
  }

  const maxTotal = Math.max(1, ...(breakdown || []).map(b => b.total))

  return createPortal(
    <div className="modal-backdrop">
      <div className="modal" style={{ maxWidth: 420, width: '100%' }}>
        <div className="modal-header">
          <span className="modal-title">Cliques por botão</span>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} /></button>
        </div>
        <div style={{ padding: '20px 24px' }}>
          {loading ? (
            <div style={{ color: 'var(--muted)', fontSize: 13 }}>Carregando...</div>
          ) : !breakdown || breakdown.length === 0 ? (
            <div style={{ color: 'var(--muted)', fontSize: 13 }}>Nenhum clique registrado ainda.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {breakdown.map(b => (
                <div key={b.label}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
                    <span>{b.label}</span>
                    <span className="mono" style={{ color: 'var(--muted)' }}>
                      <strong style={{ color: 'var(--text)' }}>{b.total}</strong> clique{b.total !== 1 ? 's' : ''} · {b.unique} único{b.unique !== 1 ? 's' : ''}
                    </span>
                  </div>
                  <div style={{ height: 6, borderRadius: 3, background: 'var(--bg3)', overflow: 'hidden' }}>
                    <div style={{ height: '100%', borderRadius: 3, background: 'var(--accent)', width: `${(b.total / maxTotal) * 100}%` }} />
                  </div>
                </div>
              ))}
              <div style={{ marginTop: 4, paddingTop: 12, borderTop: '1px solid var(--border)', fontSize: 12.5, color: 'var(--muted)' }}>
                <strong style={{ color: 'var(--text)' }}>{totals.total}</strong> clique{totals.total !== 1 ? 's' : ''} no total ·{' '}
                <strong style={{ color: 'var(--text)' }}>{totals.unique}</strong> contato{totals.unique !== 1 ? 's' : ''} único{totals.unique !== 1 ? 's' : ''}
                {totals.total > totals.unique && (
                  <span> — {(totals.total - totals.unique)} clique{(totals.total - totals.unique) !== 1 ? 's' : ''} repetido{(totals.total - totals.unique) !== 1 ? 's' : ''}</span>
                )}
              </div>

              {totals.unique > 0 && (
                <div style={{ paddingTop: 12, borderTop: '1px solid var(--border)' }}>
                  <label className="label" style={{ marginBottom: 6, display: 'block' }}>
                    Criar lista com quem clicou ({totals.unique} contato{totals.unique !== 1 ? 's' : ''})
                  </label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="input"
                      value={listName}
                      onChange={e => setListName(e.target.value)}
                      placeholder="Nome da lista"
                      style={{ flex: 1 }}
                    />
                    <button className="btn btn-primary btn-sm" disabled={creating} onClick={createListFromClicks}>
                      {creating ? 'Criando...' : 'Criar lista'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}

// Confirmação de cancelamento de um disparo em andamento — troca o
// window.confirm() simples de antes por um modal, porque agora precisa
// oferecer a escolha de continuar ou não a série recorrente (ver
// rescheduleAfterManualCancel em api/server.js). Não sabe de antemão se o
// disparo é de uma série recorrente ou avulso (a lista de campanhas ativas
// não carrega esse dado) — por isso o texto é genérico o bastante pra fazer
// sentido nos dois casos; num disparo avulso, marcar/desmarcar o toggle não
// tem efeito nenhum (o backend já ignora reagendamento pra quem não é
// recorrente).
export function CancelCampaignModal({ onClose, onConfirm, confirming }) {
  const [continueSeries, setContinueSeries] = useState(true)
  return createPortal(
    <div className="modal-backdrop">
      <div className="modal" style={{ maxWidth: 420 }}>
        <div className="modal-header">
          <span className="modal-title">Cancelar disparo</span>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} /></button>
        </div>
        <div style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ fontSize: 13, color: 'var(--muted)' }}>
            Tem certeza que deseja cancelar este disparo? Essa ação não pode ser desfeita.
          </div>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
            <Toggle checked={continueSeries} onChange={setContinueSeries} />
            <span style={{ fontSize: 12.5, lineHeight: 1.4 }}>
              Se esse disparo fizer parte de uma série recorrente, continuar criando a próxima ocorrência automaticamente
            </span>
          </label>
        </div>
        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose}>Voltar</button>
          <button className="btn btn-danger" onClick={() => onConfirm(continueSeries)} disabled={confirming}>
            {confirming ? 'Cancelando...' : 'Cancelar disparo'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

export function MessagePreviewModal({ item, onClose }) {
  if (!item) return null

  const [sampleName, setSampleName]       = useState('João')
  const [botPhotoUrl, setBotPhotoUrl]     = useState(null)
  const [showFirstName, setShowFirstName] = useState(false)

  useEffect(() => {
    if (!item.bot_id) return
    api.getBotPhoto(item.bot_id).then(d => { if (d?.url) setBotPhotoUrl(d.url) }).catch(() => {})
  }, [item.bot_id])

  const rawMessage = item.message_override || item.message || item.caption || ''
  const message  = showFirstName
    ? rawMessage.replace(/\{first_name\}/gi, `<b>${sampleName}</b>`)
    : rawMessage
  const hasFN    = /\{first_name\}/i.test(rawMessage)
  const fileType = item.type || item.file_type || 'text'
  const fileUrl  = item.file_url || ''
  const buttons  = (() => {
    try { return Array.isArray(item.buttons) ? item.buttons : (item.buttons ? JSON.parse(item.buttons) : []) }
    catch { return [] }
  })()
  const validBtns = buttons.filter(b => b && b.text)
  const botColor = item.bot_username ? getBotColor({ id: item.bot_id, color: item.bot_color }) : null
  const isUrl = fileUrl && (fileUrl.startsWith('http://') || fileUrl.startsWith('https://'))
  const isFileId = fileUrl && !isUrl // é um file_id do Telegram

  // Resolve file_id para URL pública via backend
  const [resolvedUrl, setResolvedUrl] = useState(null)
  const [resolving, setResolving]     = useState(false)

  useEffect(() => {
    if (!isFileId || !item.bot_id) return
    setResolving(true)
    api.getFileUrl(item.bot_id, fileUrl)
      .then(d => setResolvedUrl(d.url))
      .catch(() => setResolvedUrl(null))
      .finally(() => setResolving(false))
  }, [fileUrl, item.bot_id])

  // URL efetiva para exibir
  const effectiveUrl = isUrl ? fileUrl : resolvedUrl

  const mediaIconMap = {
    photo: <Image size={36} color="var(--muted)" />, video: <Video size={36} color="var(--muted)" />,
    video_note: <Video size={36} color="var(--muted)" />, audio: <Mic size={36} color="var(--muted)" />,
    voice: <Mic size={36} color="var(--muted)" />, document: <FileText size={36} color="var(--muted)" />,
  }
  function MediaBlock() {
    if (fileType === 'text' || !fileType) return null
    return (
      <div style={{ borderRadius: 10, overflow: 'hidden', marginBottom: message ? 8 : 0, background: 'var(--bg3)', display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 110 }}>
        {/* Carregando file_id */}
        {isFileId && resolving && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: 20, opacity: 0.6 }}>
            {mediaIconMap[fileType] || <Image size={36} color="var(--muted)" />}
            <span style={{ fontSize: 11, color: 'var(--muted)' }}>Carregando prévia…</span>
          </div>
        )}
        {/* Arquivo resolvido — foto */}
        {effectiveUrl && !resolving && fileType === 'photo' && <img src={effectiveUrl} alt="" style={{ maxWidth: '100%', maxHeight: 260, display: 'block', borderRadius: 10 }} />}
        {/* Vídeo */}
        {effectiveUrl && !resolving && (fileType === 'video' || fileType === 'video_note') && (
          <video src={effectiveUrl} controls muted style={{ maxWidth: '100%', maxHeight: 260, borderRadius: 10, display: 'block' }} />
        )}
        {/* Áudio/voz */}
        {effectiveUrl && !resolving && (fileType === 'audio' || fileType === 'voice') && (
          <div style={{ padding: '12px 16px', width: '100%' }}>
            <audio controls src={effectiveUrl} style={{ width: '100%' }} />
          </div>
        )}
        {/* Documento */}
        {effectiveUrl && !resolving && fileType === 'document' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', width: '100%' }}>
            <FileText size={22} color="var(--accent)" />
            <a href={effectiveUrl} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: 'var(--accent)', wordBreak: 'break-all' }}>
              {effectiveUrl.split('/').pop()?.split('?')[0] || 'Documento'}
            </a>
          </div>
        )}
        {/* file_id sem bot_id — não consegue resolver */}
        {isFileId && !resolving && !effectiveUrl && !item.bot_id && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: 20 }}>
            {mediaIconMap[fileType] || <Image size={36} color="var(--muted)" />}
            <span style={{ fontSize: 11, color: 'var(--muted)', textAlign: 'center' }}>Selecione o bot para ver a prévia</span>
          </div>
        )}
        {/* file_id com bot_id mas falhou na resolução */}
        {isFileId && !resolving && !effectiveUrl && item.bot_id && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: 20 }}>
            {mediaIconMap[fileType] || <Image size={36} color="var(--muted)" />}
            <span style={{ fontSize: 11, color: 'var(--muted)', textAlign: 'center' }}>Não foi possível carregar o arquivo</span>
          </div>
        )}
        {!fileUrl && !resolving && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: 20, opacity: 0.45 }}>
            {mediaIconMap[fileType] || <Image size={36} color="var(--muted)" />}
            <span style={{ fontSize: 11, color: 'var(--muted)' }}>Sem arquivo</span>
          </div>
        )}
      </div>
    )
  }
  return createPortal(
    <div className="modal-backdrop">
      <div className="modal" style={{ maxWidth: 420, width: '100%' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Eye size={16} color="var(--accent)" />
            <span className="modal-title">Prévia da mensagem</span>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} /></button>
        </div>
        <div style={{ padding: '20px 24px' }}>
          <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
            {item.label && <span style={{ fontSize: 11, fontWeight: 600, padding: '2px 8px', background: 'var(--bg3)', borderRadius: 6, color: 'var(--text)' }}>{item.label}</span>}
            <span style={{ fontSize: 11, padding: '2px 8px', background: 'var(--bg3)', borderRadius: 6, color: 'var(--muted)' }}>{fileType}</span>
            {item.bot_username && <span style={{ fontSize: 11, padding: '2px 8px', background: `${botColor}22`, borderRadius: 6, color: botColor, fontFamily: 'var(--mono)' }}>@{item.bot_username}</span>}
            {item.leads_count > 0 && <span style={{ fontSize: 11, padding: '2px 8px', background: 'var(--bg3)', borderRadius: 6, color: 'var(--muted)' }}>{item.leads_count?.toLocaleString('pt-BR')} leads</span>}
          </div>
          {/* Toggle first_name */}
          {hasFN && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, padding: '8px 12px', background: 'rgba(59,130,246,0.06)', border: '1px solid rgba(59,130,246,0.15)', borderRadius: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)', flex: 1 }}>Simular <code style={{ color: 'var(--accent)' }}>{'{first_name}'}</code> como:</span>
              <select value={sampleName} onChange={e => setSampleName(e.target.value)}
                style={{ fontSize: 12, padding: '2px 6px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg2)', color: 'var(--text)', cursor: 'pointer' }}>
                {SAMPLE_NAMES.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
              <button type="button" onClick={() => setShowFirstName(v => !v)}
                style={{ fontSize: 11, padding: '3px 10px', borderRadius: 6, border: '1px solid var(--border)', background: showFirstName ? 'var(--accent)' : 'var(--bg2)', color: showFirstName ? '#fff' : 'var(--muted)', cursor: 'pointer' }}>
                {showFirstName ? 'Aplicado ✓' : 'Aplicar'}
              </button>
            </div>
          )}

          <div style={{ background: 'var(--bg3)', borderRadius: 14, padding: '12px 14px', display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
            {item.bot_username && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                {botPhotoUrl
                  ? <img src={botPhotoUrl} alt="" style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover' }} />
                  : <div style={{ width: 32, height: 32, borderRadius: '50%', background: botColor, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, color: '#fff', fontWeight: 700 }}>{item.bot_username[0].toUpperCase()}</div>
                }
                <span style={{ fontSize: 12, fontWeight: 700, color: botColor }}>@{item.bot_username}</span>
              </div>
            )}
            <div style={{ maxWidth: '92%' }}>
              <div style={{ background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: '4px 14px 14px 14px', padding: (message && fileType === 'text') ? '10px 14px' : '6px', boxShadow: '0 1px 4px rgba(0,0,0,0.15)', minWidth: 80 }}>
                <MediaBlock />
                {message
                  ? <div style={{ fontSize: 13, color: 'var(--text)', lineHeight: 1.6, wordBreak: 'break-word', padding: fileType !== 'text' ? '4px 6px 2px' : 0 }} dangerouslySetInnerHTML={{ __html: renderTelegramHtml(message) }} />
                  : !fileUrl && <span style={{ fontSize: 12, color: 'var(--muted2)', fontStyle: 'italic' }}>Sem texto</span>
                }
                <div style={{ textAlign: 'right', fontSize: 10, color: 'var(--muted2)', marginTop: 4, paddingRight: 2 }}>
                  {new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} ✓✓
                </div>
              </div>
              {validBtns.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4, width: '100%' }}>
                  {validBtns.map((b, i) => {
                    const href = b.type === 'start'
                      ? (item.bot_username ? `https://t.me/${item.bot_username}?start=${encodeURIComponent(b.value || '')}` : null)
                      : (b.value && /^https?:\/\//i.test(b.value) ? b.value : null)
                    const style = {
                      background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 8,
                      padding: '7px 12px', fontSize: 12, color: 'var(--accent)', textAlign: 'center',
                      fontWeight: 500, textDecoration: 'none', display: 'block',
                    }
                    return href
                      ? <a key={i} href={href} target="_blank" rel="noreferrer" style={{ ...style, cursor: 'pointer' }}>{b.text}</a>
                      : <div key={i} style={{ ...style, opacity: 0.5, cursor: 'not-allowed' }} title="Link inválido ou bot desconhecido — não é possível testar este botão">{b.text}</div>
                  })}
                </div>
              )}
            </div>
          </div>
          {item.message_override && item.message && item.message_override !== item.message && (
            <div style={{ marginTop: 12, padding: '8px 12px', background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.2)', borderRadius: 8 }}>
              <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 4, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Mensagem original</div>
              <div style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 }} dangerouslySetInnerHTML={{ __html: renderTelegramHtml(item.message) }} />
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

export function TestSender({ botId, bots, fileType, fileUrl, onFileUrl, selectedFile, onSelectedFile, message, buttons, toast }) {
  const [telegramId, setTelegramId] = useState('')
  const [sending, setSending] = useState(false)
  const fileRef = useRef()
  const onSelectedFileRef = useRef(onSelectedFile)
  const acceptMap = { photo: 'image/*', video: 'video/*', audio: 'audio/*', voice: 'audio/*', document: '*/*', video_note: 'video/*' }

  // Mantém ref atualizada sem re-executar o efeito de reset
  useEffect(() => { onSelectedFileRef.current = onSelectedFile })

  // Reseta o arquivo selecionado apenas quando o tipo de mensagem mudar
  const prevFileTypeRef = useRef(fileType)
  useEffect(() => {
    if (prevFileTypeRef.current === fileType) return
    prevFileTypeRef.current = fileType
    onSelectedFileRef.current?.(null)
  }, [fileType])

  async function sendTest() {
    if (!botId)      { toast('Selecione um bot', 'err'); return }
    if (!telegramId) { toast('Informe seu Telegram ID', 'err'); return }
    if (fileType !== 'text' && !selectedFile && !fileUrl) { toast('Selecione um arquivo ou informe um file_id', 'err'); return }
    setSending(true)
    try {
      const bot = bots.find(b => b.id === botId)
      if (!bot) throw new Error('Bot não encontrado')
      const validBtns = (buttons || []).filter(b => b.text && b.value)
      const reply_markup = validBtns.length > 0
        ? JSON.stringify({ inline_keyboard: validBtns.map(b => ([{ text: b.text, url: b.type === 'url' ? b.value : `https://t.me/${b.value}` }])) })
        : null
      if (fileType === 'text') {
        const params = new URLSearchParams({ chat_id: telegramId, text: message || 'Teste', parse_mode: 'HTML' })
        if (reply_markup) params.append('reply_markup', reply_markup)
        const res = await fetch(`https://api.telegram.org/bot${bot.token}/sendMessage`, { method: 'POST', body: params })
        const data = await res.json()
        if (!data.ok) throw new Error(data.description || 'Erro')
        toast('Teste enviado!', 'ok')
      } else {
        const methodMap = { photo: 'sendPhoto', video: 'sendVideo', audio: 'sendAudio', document: 'sendDocument', voice: 'sendVoice', video_note: 'sendVideoNote' }
        const fieldMap  = { photo: 'photo', video: 'video', audio: 'audio', document: 'document', voice: 'voice', video_note: 'video_note' }
        const method = methodMap[fileType] || 'sendDocument'
        const field  = fieldMap[fileType]  || 'document'
        const fd = new FormData()
        fd.append('chat_id', telegramId)
        if (selectedFile) fd.append(field, selectedFile); else fd.append(field, fileUrl)
        if (message && fileType !== 'video_note') fd.append('caption', message)
        if (reply_markup) fd.append('reply_markup', reply_markup)
        if (['photo', 'video', 'audio', 'document', 'voice'].includes(fileType)) fd.append('parse_mode', 'HTML')
        const res  = await fetch(`https://api.telegram.org/bot${bot.token}/${method}`, { method: 'POST', body: fd })
        const data = await res.json()
        if (!data.ok) throw new Error(data.description || 'Erro')
        const msg = data.result
        const cid = msg.photo ? msg.photo[msg.photo.length - 1].file_id
          : msg.video?.file_id || msg.audio?.file_id || msg.document?.file_id || msg.voice?.file_id || msg.video_note?.file_id || null
        if (cid) { onFileUrl(cid); toast('Teste enviado e file_id capturado!', 'ok') }
        else toast('Teste enviado!', 'ok')
      }
    } catch (e) { toast(e.message, 'err') }
    finally { setSending(false) }
  }
  return (
    <div className="card">
      <div className="card-title">Enviar teste</div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
        <div style={{ flex: 1 }}>
          <label className="label">Telegram ID</label>
          <input className="input" placeholder="123456789" value={telegramId} onChange={e => setTelegramId(e.target.value)} />
        </div>
        <button type="button" className="btn btn-primary" disabled={sending} onClick={sendTest} style={{ flexShrink: 0 }}>
          <Send size={13} /> {sending ? 'Enviando...' : 'Enviar'}
        </button>
      </div>
      <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>Use @userinfobot para descobrir seu ID</div>
      {fileType !== 'text' && (
        <div style={{ marginTop: 14 }}>
          <div className="divider" style={{ margin: '0 0 14px' }} />
          <input ref={fileRef} type="file" accept={acceptMap[fileType] || '*/*'} style={{ display: 'none' }}
            onChange={e => { if (e.target.files[0] && onSelectedFile) onSelectedFile(e.target.files[0]) }} />
          {selectedFile ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 8, marginBottom: 8 }}>
              <Upload size={13} color="var(--accent)" style={{ flexShrink: 0 }} />
              <span style={{ fontSize: 12, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{selectedFile.name}</span>
              <button type="button" onClick={() => onSelectedFile && onSelectedFile(null)} style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', padding: 0, lineHeight: 1 }}><X size={13} /></button>
            </div>
          ) : fileUrl ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: 'rgba(16,185,129,0.06)', borderRadius: 8, border: '1px solid rgba(16,185,129,0.2)', marginBottom: 8 }}>
              <span style={{ fontSize: 11, color: 'var(--green)', flex: 1, fontFamily: 'var(--mono)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>✓ {fileUrl.slice(0, 28)}…</span>
              <button type="button" onClick={() => onFileUrl('')} style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', padding: 0, lineHeight: 1 }}><X size={13} /></button>
            </div>
          ) : null}
          <button type="button" className="btn btn-ghost w-full" style={{ justifyContent: 'center', marginBottom: 12 }}
            onClick={() => fileRef.current.click()}>
            <Upload size={13} /> {selectedFile ? 'Trocar arquivo' : 'Selecionar arquivo'}
          </button>
          <div>
            <label className="label">Ou cole um file_id</label>
            <input className="input" placeholder="AgACAgIAAxk..." value={fileUrl} onChange={e => onFileUrl(e.target.value)} />
          </div>
        </div>
      )}
    </div>
  )
}

function ListLeadsPicker({ lists, listId, onListId, botId }) {
  // Listas sem vínculo (bot_id null) aparecem para todos.
  // Listas vinculadas a um bot aparecem apenas quando esse bot está selecionado.
  const filtered = lists.filter(l => !l.bot_id || !botId || l.bot_id === botId)
  const selected = filtered.find(l => l.id === listId) || lists.find(l => l.id === listId) || null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div>
        <label className="label">Lista *</label>
        {filtered.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--muted)', padding: '8px 12px', background: 'var(--bg3)', borderRadius: 8, border: '1px solid var(--border)' }}>
            {lists.length === 0 ? <>Nenhuma lista cadastrada. Adicione em <strong>Listas</strong>.</> : 'Nenhuma lista disponível para o bot selecionado.'}
          </div>
        ) : (
          <select className="select" value={listId} onChange={e => onListId(e.target.value)}>
            <option value="">Selecionar lista...</option>
            {filtered.map(l => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
        )}
      </div>
      {selected && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px',
          background: 'rgba(16,185,129,0.06)', border: '1px solid rgba(16,185,129,0.2)',
          borderRadius: 8, fontSize: 12, color: 'var(--green)',
        }}>
          <Database size={12} />
          <span>
            <strong>{selected.leads_count?.toLocaleString('pt-BR') ?? '?'}</strong> leads disponíveis
          </span>
          {selected.created_at && (
            <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--muted)' }}>
              {new Date(selected.created_at).toLocaleDateString('pt-BR')}
            </span>
          )}
        </div>
      )}
    </div>
  )
}

/* ── Campaigns ──────────────────────────────────────────────────────────────────────── */
export function Campaigns({ toast, registerNew, settings, showActiveRequest }) {
  const [tab, setTab]         = useState('new')

  // Contador (não booleano) — muda a cada clique na badge de campanhas ativas
  // da topbar, mesmo que já estejamos na página de Disparos numa aba
  // diferente. Um valor fixo tipo initialTab só funcionaria na primeira
  // navegação; um contador sempre dispara o efeito de novo.
  useEffect(() => {
    if (showActiveRequest) setTab('active')
  }, [showActiveRequest])
  const [historySearch, setHistorySearch] = useState('')
  const [bots, setBots]       = useState([])
  const [sheets, setSheets]   = useState([])
  const [lists, setLists]     = useState([])
  const [active, setActive]   = useState([])
  const [history, setHistory] = useState([])
  const [retentionDays, setRetentionDays] = useState(null)
  const [form, setForm]       = useState({ botId: '', message: '', fileUrl: '', fileType: 'text', probeOnly: false })
  // Só mostra os erros de validação (campo obrigatório etc.) depois que o usuário
  // mexeu em algo — evita que um formulário em branco, recém-aberto, já apareça
  // com "Selecione um bot" / "Mensagem obrigatória" em vermelho sem ele ter feito nada.
  const [formTouched, setFormTouched] = useState(false)
  const [ratePerSecond, setRatePerSecond] = useState(settings?.defaultRatePerSecond ?? getDefaultRate('text'))
  const [trackClicks, setTrackClicks]     = useState(false)
  const [buttons, setButtons] = useState([])
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [checkingBotHealth, setCheckingBotHealth] = useState(false)
  const [botHealthWarning, setBotHealthWarning] = useState(null)

  // leads source: 'csv' | 'sheets' | 'list'
  const [leadsSource, setLeadsSource]   = useState('list')
  const [contactStatuses, setContactStatuses]     = useState([])    // [] = todos
  const [availableStatuses, setAvailableStatuses] = useState([])    // carregado da API
  const [contactsTotal, setContactsTotal] = useState(null)
  const [contactsLoading, setContactsLoading] = useState(false)
  const [blockedCount, setBlockedCount] = useState(null)

  // CSV
  const [sheetsId, setSheetsId]         = useState('')
  const [csvFile, setCsvFile]           = useState(null)
  const [csvLeadsCount, setCsvLeadsCount] = useState(null)

  // Lista
  const [listId, setListId] = useState('')

  const [selectedFile, setSelectedFile] = useState(null)
  const [loading, setLoading]     = useState(false)
  const [canceling, setCanceling] = useState(null)
  const [cancelTargetId, setCancelTargetId] = useState(null)
  const [toggling, setToggling]   = useState(null)
  const [deleteMsgState, setDeleteMsgState] = useState({}) // campaignId -> { total, deleted, failed, done, progress }
  const deleteMsgTimers = useRef({})
  const [previewItem, setPreviewItem] = useState(null)
  const [clickBreakdownId, setClickBreakdownId] = useState(null)
  const [abModalOpen, setAbModalOpen] = useState(false)
  const [abTests, setAbTests] = useState([])
  const [abTestsLoading, setAbTestsLoading] = useState(false)
  const [expandedAbTest, setExpandedAbTest] = useState(null)
  const [abTestDetail, setAbTestDetail] = useState(null)

  async function loadAbTests() {
    setAbTestsLoading(true)
    try {
      const r = await fetch('/api/ab-tests', { credentials: 'include' })
      const d = await r.json()
      setAbTests(d.tests || [])
    } catch {} finally { setAbTestsLoading(false) }
  }

  async function toggleAbTestDetail(id) {
    if (expandedAbTest === id) { setExpandedAbTest(null); setAbTestDetail(null); return }
    setExpandedAbTest(id)
    setAbTestDetail(null)
    try {
      const r = await fetch(`/api/ab-tests/${id}`, { credentials: 'include' })
      const d = await r.json()
      setAbTestDetail(d.test || null)
    } catch { setAbTestDetail(null) }
  }
  const [launchEta, setLaunchEta] = useState(null)
  const [templatePicker, setTemplatePicker] = useState(false)
  const csvRef = useRef()

  // ── Estado da prévia real ───────────────────────────────────────────────────
  const [previewContact, setPreviewContact] = useState(null)   // primeiro contato real
  const [previewBotPhoto, setPreviewBotPhoto] = useState(null) // foto do bot selecionado

  const selectedList = lists.find(l => l.id === listId) || null
  const complianceFindings = useComplianceFindings(form.message, buttons)
  const leadsCountForEta = leadsSource === 'contacts' ? contactsTotal
    : selectedList?.leads_count ?? null

  // Busca foto do bot ao mudar bot selecionado
  useEffect(() => {
    if (!form.botId) { setPreviewBotPhoto(null); return }
    api.getBotPhoto(form.botId).then(d => { if (d?.url) setPreviewBotPhoto(d.url) }).catch(() => setPreviewBotPhoto(null))
  }, [form.botId])

  // Busca primeiro lead da lista ao mudar lista
  useEffect(() => {
    if (leadsSource !== 'list' || !listId) { setPreviewContact(null); return }
    api.getListLeads(listId, 0, 1)
      .then(d => {
        const leads = d.leads || d.rows || d.data || []
        const first = leads[0] || null
        setPreviewContact(first ? { id: first.id || first.chat_id || first.user_id, first_name: first.first_name || first.name || '' } : null)
      })
      .catch(() => setPreviewContact(null))
  }, [listId, leadsSource])

  // Busca primeiro contato do workspace ao mudar para fonte 'contacts'
useEffect(() => {
  if (leadsSource !== 'contacts') { setPreviewContact(null); return }
  if (!form.botId || bots.length === 0) return
  const bot = bots.find(b => b.id === form.botId)
  if (!bot?.workspace_id) { setPreviewContact(null); return }
  api.listContacts(bot.workspace_id, { limit: 1 })
    .then(d => {
      const contacts = d.contacts || d.rows || d.data || []
      const first = contacts[0] || null
      setPreviewContact(first ? { id: first.telegram_id || first.id, first_name: first.first_name || first.name || '' } : null)
    })
    .catch(() => setPreviewContact(null))
}, [leadsSource, form.botId, bots])

  const selectedBot = bots.find(b => b.id === form.botId) || null

  useEffect(() => {
    registerNew?.(() => setTab('new'))
    return () => registerNew?.(null)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function handleFileTypeChange(newType) {
    setF('fileType', newType)
    setF('fileUrl', '')
    setSelectedFile(null)
    setRatePerSecond(getDefaultRate(newType))
  }

  function handleCsvSelect(file) {
    setCsvFile(file)
    setCsvLeadsCount(null)
    setLaunchEta(null)
    if (!file) return
    readCsvText(file)
      .then(text => {
        const count = countCsvIds(text)
        setCsvLeadsCount(count > 0 ? count : null)
      })
      .catch(() => setCsvLeadsCount(null))
  }

  useEffect(() => {
    api.listBots().then(d => setBots(d.bots || [])).catch(() => {})
    api.listSheets().then(d => setSheets(d.sheets || [])).catch(() => {})
    api.listLists().then(d => setLists(d.lists || [])).catch(() => {})
    loadActive()
    loadHistory()
  }, [])

  useEffect(() => {
    if (settings?.autoRefreshActive === false) return
    const pollMs = (settings?.autoRefreshInterval ? settings.autoRefreshInterval * 1000 : 3000)
    const t = setInterval(async () => {
      try {
        // Primeiro atualiza a lista de campanhas ativas (status, novas/concluídas)
        const d = await api.getCampaigns()
        const next = d.active || []

        // Para cada campanha ativa, busca contadores em tempo real do Redis
        const withCounters = await Promise.all(
          next.map(async c => {
            try {
              const s = await api.getCampaignStatus(c.id)
              return {
                ...c,
                sent:   s.sent   ?? c.sent,
                failed: s.failed ?? c.failed,
              }
            } catch {
              return c
            }
          })
        )

        setActive(prev => {
          if (prev.length > 0 && next.length < prev.length) loadHistory()
          return withCounters
        })
      } catch {}
    }, pollMs)
    return () => clearInterval(t)
  }, [settings?.autoRefreshActive, settings?.autoRefreshInterval])

  // Mantém o histórico (e a contagem de cliques) atualizado enquanto a aba
  // estiver aberta — sem isso, os números ficavam presos no snapshot do
  // carregamento inicial e destoavam do total "ao vivo" mostrado no modal.
  useEffect(() => {
    if (tab !== 'history') return
    if (settings?.autoRefreshActive === false) return
    const pollMs = settings?.autoRefreshInterval ? settings.autoRefreshInterval * 1000 : 8000
    const t = setInterval(loadHistory, pollMs)
    return () => clearInterval(t)
  }, [tab, settings?.autoRefreshActive, settings?.autoRefreshInterval])

  useEffect(() => {
    if (tab !== 'abtests') return
    if (settings?.autoRefreshActive === false) return
    const pollMs = settings?.autoRefreshInterval ? settings.autoRefreshInterval * 1000 : 8000
    const t = setInterval(loadAbTests, pollMs)
    return () => clearInterval(t)
  }, [tab, settings?.autoRefreshActive, settings?.autoRefreshInterval])

  async function loadActive() {
    try {
      const d = await api.getCampaigns()
      const next = d.active || []
      // Busca contadores Redis já no load inicial também
      const withCounters = await Promise.all(
        next.map(async c => {
          try {
            const s = await api.getCampaignStatus(c.id)
            return { ...c, sent: s.sent ?? c.sent, failed: s.failed ?? c.failed }
          } catch { return c }
        })
      )
      setActive(withCounters)
    } catch {}
  }
  async function loadHistory() {
    try {
      const d = await api.getCampaigns()
      setHistory(d.history || [])
      if (d.retentionDays) setRetentionDays(d.retentionDays)
    } catch {}
  }
  function setF(k, v) {
    setFormTouched(true)
    setForm(f => ({ ...f, [k]: v }))
    if (k === 'botId' && leadsSource === 'contacts') {
      fetchContactsTotal(contactStatuses, v)
      loadAvailableStatuses(v)
    }
  }

  function switchLeadsSource(src) {
    setLeadsSource(src)
    if (src !== 'contacts') { setContactStatuses([]); setAvailableStatuses([]); setContactsTotal(null) }
    else { fetchContactsTotal([], form.botId); loadAvailableStatuses(form.botId) }
    setListId('')
    setLaunchEta(null)
  }

  async function fetchContactsTotal(statuses, botId) {
    const bot = bots.find(b => b.id === botId)
    if (!bot?.workspace_id) { setContactsTotal(null); return }
    setContactsLoading(true)
    try {
      const d = await api.countContacts(bot.workspace_id, statuses?.length ? statuses : null)
      setContactsTotal(d.ok ? d.count : null)
    } catch { setContactsTotal(null) }
    finally { setContactsLoading(false) }
  }

  async function loadAvailableStatuses(botId) {
    const bot = bots.find(b => b.id === botId)
    if (!bot?.workspace_id) { setBlockedCount(null); return }
    try {
      const d = await api.getContactStatuses(bot.workspace_id)
      if (d.ok) {
        setAvailableStatuses(d.statuses.map(s => s.status).filter(Boolean))
        setBlockedCount(d.statuses.find(s => s.status === 'bloqueado')?.total || 0)
      }
    } catch {}
  }

  function startReengageDraft() {
    setLeadsSource('contacts')
    setContactStatuses(['bloqueado'])
    fetchContactsTotal(['bloqueado'], form.botId)
    setF('probeOnly', false)
  }

  // "Só verificar" — não manda mensagem nenhuma, só confirma quem ainda tem o
  // bot bloqueado (ver sendChatAction em worker.js). Ideal pra limpar a base
  // sem gastar a advertência obrigatória de aposta numa mensagem que o
  // contato provavelmente nem vai receber (ainda bloqueado) — ver conversa
  // que motivou essa feature: reengajamento de verdade continua existindo
  // (startReengageDraft, acima), essa é só a checagem silenciosa.
  function startProbeDraft() {
    setLeadsSource('contacts')
    setContactStatuses(['bloqueado'])
    fetchContactsTotal(['bloqueado'], form.botId)
    setF('probeOnly', true)
    setF('fileType', 'text')
    setF('message', '')
    setF('fileUrl', '')
  }

  function reuseFromHistory(c) {
    const fileType = c.file_type || c.type || 'text'
    const message  = c.message_override || c.message || c.caption || ''
    const fileUrl  = c.file_url || ''
    const parsedButtons = (() => {
      try { return Array.isArray(c.buttons) ? c.buttons : (c.buttons ? JSON.parse(c.buttons) : []) }
      catch { return [] }
    })()
    setForm({ botId: c.bot_id || '', message, fileUrl, fileType, probeOnly: false })
    setButtons(parsedButtons.filter(b => b && b.text))
    setRatePerSecond(getDefaultRate(fileType))
    setListId('')
    setContactStatuses([])
    setContactsTotal(null)
    setLaunchEta(null)
    setSelectedFile(null)
    setTab('new')
    toast('Campanha copiada — selecione os leads e dispare', 'ok')
  }

  const formErrors = useMemo(() => {
    const errs = {}
    if (!form.botId) errs.botId = 'Selecione um bot'
    // "Só verificar" não entrega mensagem nenhuma — mensagem/mídia não fazem
    // sentido nesse modo (ver startProbeDraft).
    if (!form.probeOnly) {
      if (form.fileType === 'text' && !(form.message || '').trim()) errs.message = 'Mensagem obrigatória'
      if (form.fileType !== 'text' && !form.fileUrl) errs.fileUrl = 'Capture ou informe um file_id'
    }
    if (leadsSource === 'list') {
      if (!listId) errs.listId = 'Selecione uma lista'
      else if (selectedList && (selectedList.leads_count ?? 0) === 0) errs.listId = 'Lista vazia'
    }
    return errs
  }, [form.botId, form.fileType, form.message, form.fileUrl, form.probeOnly, leadsSource, listId, selectedList])
  const hasBlockingErrors = Object.keys(formErrors).length > 0

  async function openConfirm() {
    if (!form.botId) { toast('Selecione um bot', 'err'); return }
    if (leadsSource === 'list') {
      if (!listId) { toast('Selecione uma lista', 'err'); return }
      if (!selectedList) { toast('Lista não encontrada', 'err'); return }
      if ((selectedList.leads_count ?? 0) === 0) { toast('A lista selecionada está vazia', 'err'); return }
    }
    if (!form.probeOnly && form.fileType !== 'text' && !form.fileUrl) { toast('Capture ou informe um file_id', 'err'); return }

    // Verifica se o token do bot ainda está válido ANTES de abrir a confirmação —
    // evita descobrir um token revogado/bloqueado só depois de já ter começado o
    // envio. Se a checagem falhar por qualquer motivo (rede, timeout), não bloqueia
    // o disparo — é só um alerta a mais, não uma trava.
    setBotHealthWarning(null)
    setCheckingBotHealth(true)
    try {
      const health = await api.getBotHealth(form.botId)
      if (!health.healthy) {
        setBotHealthWarning(`O Telegram recusou o bot (${health.reason || 'motivo desconhecido'}) — o token pode estar revogado ou o bot removido. Confira antes de disparar.`)
      }
    } catch { /* checagem é best-effort, não impede o disparo */ }
    finally { setCheckingBotHealth(false) }

    setConfirmOpen(true)
  }

  async function confirmAndSubmit() {
    setConfirmOpen(false)
    await submit()
  }

  async function submit() {
    if (!form.botId) { toast('Selecione um bot', 'err'); return }

    if (leadsSource === 'list') {
      if (!listId) { toast('Selecione uma lista', 'err'); return }
      if (!selectedList) { toast('Lista não encontrada', 'err'); return }
      if ((selectedList.leads_count ?? 0) === 0) { toast('A lista selecionada está vazia', 'err'); return }
    }

    if (!form.probeOnly && form.fileType !== 'text' && !form.fileUrl) { toast('Capture ou informe um file_id', 'err'); return }
    setLoading(true)
    setLaunchEta(null)
    try {
      const sheet = sheets.find(s => s.id === sheetsId)
      const fd = new FormData()

      if (leadsSource === 'contacts') {
        fd.append('leadsSource', 'contacts')
        if (contactStatuses.length > 0) fd.append('contactStatuses', JSON.stringify(contactStatuses))
      } else {
        fd.append('leadsSource', 'list')
        fd.append('listId', listId)
      }

      Object.entries(form).forEach(([k, v]) => fd.append(k, v))
      fd.append('ratePerSecond', String(ratePerSecond))
      if (trackClicks) fd.append('trackClicks', 'true')
      const vb = buttons.filter(b => b.text && b.value)
      if (vb.length) fd.append('buttons', JSON.stringify(vb))

      const d = await api.createCampaign(fd)
      const etaFormatted = d.eta?.formatted
      toast(`Campanha iniciada — ${d.total?.toLocaleString('pt-BR')} leads${etaFormatted ? ` · ETA ${etaFormatted}` : ''}`, 'ok')
      if (d.eta) setLaunchEta(d.eta)

      setCsvFile(null); setCsvLeadsCount(null)
      setSheetsId('')
      setListId('')
      setTrackClicks(false)
      setTab('active'); loadActive()
    } catch (e) { toast(e.message, 'err') }
    finally { setLoading(false) }
  }

  // Pede confirmação via modal (pra oferecer a escolha de continuar ou não a
  // série recorrente) — a menos que o operador já tenha desligado a
  // confirmação nas Configurações, aí cancela direto sem perguntar nada
  // (mesmo atalho de antes, continueSeries fica no padrão true).
  function cancel(id) {
    if (canceling) return
    if (settings?.confirmBeforeCancel === false) { doCancel(id, true); return }
    setCancelTargetId(id)
  }

  async function doCancel(id, continueSeries) {
    setCancelTargetId(null)
    setCanceling(id)
    try {
      await api.cancelCampaign(id, { continueSeries })
      try { await api.drainQueue(); toast('Campanha cancelada e fila limpa', 'ok') }
      catch { toast('Campanha cancelada (fila pode demorar a limpar)', 'warn') }
      loadActive(); loadHistory()
    } catch (e) { toast(e.message, 'err') }
    finally { setCanceling(null) }
  }

  async function pause(id) {
    if (toggling) return
    setToggling(id)
    try { await api.pauseCampaign(id); toast('Campanha pausada', 'ok'); loadActive() }
    catch (e) { toast(e.message, 'err') }
    finally { setToggling(null) }
  }

  async function resume(id) {
    if (toggling) return
    setToggling(id)
    try { await api.resumeCampaign(id); toast('Campanha retomada', 'ok'); loadActive() }
    catch (e) { toast(e.message, 'err') }
    finally { setToggling(null) }
  }

  function pollDeleteStatus(id) {
    clearTimeout(deleteMsgTimers.current[id])
    deleteMsgTimers.current[id] = setTimeout(async () => {
      try {
        const s = await api.getDeleteMessagesStatus(id)
        if (!s.active && s.done === undefined) return // sem job ativo (nunca deveria acontecer aqui)
        setDeleteMsgState(prev => ({
          ...prev,
          [id]: { total: s.total, deleted: s.deleted, failed: s.failed, done: s.done, progress: s.progress },
        }))
        if (s.active) {
          pollDeleteStatus(id)
        } else {
          toast(`Apagamento concluído — ${s.deleted} apagada(s)${s.failed ? `, ${s.failed} falha(s)` : ''}`, s.failed ? 'warn' : 'ok')
        }
      } catch {
        // erro transitório de rede — tenta de novo no próximo tick
        pollDeleteStatus(id)
      }
    }, 1500)
  }

  async function deleteMessages(c) {
    if (deleteMsgState[c.id]) return
    if (!window.confirm('Apagar todas as mensagens enviadas nessa campanha? Essa ação usa o bot do Telegram para apagar cada mensagem e não pode ser desfeita.')) return
    try {
      const d = await api.deleteMessages(c.id)
      setDeleteMsgState(prev => ({ ...prev, [c.id]: { total: d.total, deleted: 0, failed: 0, done: 0, progress: 0 } }))
      pollDeleteStatus(c.id)
    } catch (e) { toast(e.message, 'err') }
  }

  useEffect(() => {
    const timers = deleteMsgTimers.current
    return () => { Object.values(timers).forEach(clearTimeout) }
  }, [])

  function applyTemplate(tpl) {
    setF('message', tpl.message || '')
    if (tpl.fileType) {
      handleFileTypeChange(tpl.fileType)
      if (tpl.fileUrl) setF('fileUrl', tpl.fileUrl)
    }
    if (tpl.buttons && tpl.buttons.length > 0) setButtons(tpl.buttons)
    setF('templateId', tpl.id || '')
    setTemplatePicker(false)
    toast(`Template "${tpl.name}" aplicado`, 'ok')
  }

  const addBtn    = ()        => setButtons(b => b.length < 3 ? [...b, { text: '', type: 'url', value: '' }] : b)
  const removeBtn = i         => setButtons(b => b.filter((_, j) => j !== i))
  const setBtn    = (i, k, v) => setButtons(b => b.map((x, j) => j === i ? { ...x, [k]: v } : x))
  const { min: rMin, max: rMax } = getLimits(form.fileType)

  return (
    <div className="page">
      <div className="page-header">
        <div className="page-title">Disparos</div>
        <div className="page-sub">Envio imediato</div>
      </div>

      <div className="tabs">
        <button className={`tab ${tab === 'new' ? 'active' : ''}`} onClick={() => setTab('new')}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Zap size={13} /> Novo disparo</span>
        </button>
        <button className={`tab ${tab === 'active' ? 'active' : ''}`} onClick={() => { setTab('active'); loadActive() }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Send size={13} /> Ativos
            {active.length > 0 && <span className="badge badge-blue" style={{ padding: '1px 6px' }}>{active.length}</span>}
          </span>
        </button>
        <button className={`tab ${tab === 'history' ? 'active' : ''}`} onClick={() => { setTab('history'); loadHistory() }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><History size={13} /> Histórico</span>
        </button>
        <button className={`tab ${tab === 'abtests' ? 'active' : ''}`} onClick={() => { setTab('abtests'); loadAbTests() }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Table2 size={13} /> Testes A/B</span>
        </button>
      </div>

      {tab === 'new' && (
        <div className="campaigns-new-grid tab-panel">

          {/* Coluna esquerda */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

            <div className="card" style={{ padding: '16px 20px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div>
                  <label className="label">Bot *</label>
                  <select
                    className="select"
                    value={form.botId}
                    onChange={e => setF('botId', e.target.value)}
                    style={formTouched && formErrors.botId ? { borderColor: 'var(--red)' } : undefined}
                  >
                    <option value="">Selecionar bot</option>
                    {bots.map(b => <option key={b.id} value={b.id}>{b.name}{b.username ? ` (@${b.username})` : ''}</option>)}
                  </select>
                  {formTouched && formErrors.botId && <div style={{ fontSize: 11, color: 'var(--red)', marginTop: 4 }}>{formErrors.botId}</div>}
                </div>
                <div>
                  <label className="label">Tipo de mensagem</label>
                  <select
                    className="select"
                    value={form.fileType}
                    onChange={e => handleFileTypeChange(e.target.value)}
                    disabled={form.probeOnly}
                    title={form.probeOnly ? 'Não se aplica — "Só verificar" não envia mensagem nenhuma' : undefined}
                  >
                    <option value="text">Texto</option>
                    <option value="photo">Foto</option>
                    <option value="video">Vídeo</option>
                    <option value="audio">Áudio</option>
                    <option value="document">Documento</option>
                    <option value="video_note">Vídeo circular</option>
                    <option value="voice">Voz</option>
                  </select>
                </div>
              </div>
              {blockedCount > 0 && (
                <div style={{
                  marginTop: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '10px 12px', borderRadius: 8, background: 'var(--bg2)', border: '1px solid var(--border)',
                }}>
                  <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                    <strong style={{ color: 'var(--text)' }}>{blockedCount.toLocaleString('pt-BR')}</strong> contatos bloqueados
                  </span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      title="Não envia nenhuma mensagem — só confirma quem ainda tem o bot bloqueado, sem gastar a advertência obrigatória de aposta à toa"
                      onClick={startProbeDraft}
                    >
                      Só verificar (sem enviar)
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={startReengageDraft}>
                      Montar disparo de reengajamento
                    </button>
                  </div>
                </div>
              )}
            </div>

            {form.probeOnly ? (
              <div className="card" style={{ background: 'var(--bg2)' }}>
                <div className="card-title">Só verificar (sem enviar)</div>
                <p style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.6, margin: 0 }}>
                  Nenhuma mensagem será entregue — o disparo só confirma, contato por contato,
                  se o bot ainda está bloqueado. Quem responder com sucesso (desbloqueou) volta
                  automaticamente pro status anterior; quem continuar bloqueado não é alterado.
                </p>
                <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={startReengageDraft}>
                  Prefiro montar um reengajamento de verdade
                </button>
              </div>
            ) : (
            <div className="card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span className="card-title" style={{ marginBottom: 0 }}>{form.fileType === 'text' ? 'Mensagem' : 'Legenda'}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 11, color: 'var(--muted2)', fontFamily: 'var(--mono)' }}>{(form.message || '').replace(/<[^>]+>/g, '').length} chars</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    title="Usar template de mensagem"
                    onClick={() => setTemplatePicker(true)}
                    style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}
                  >
                    <BookTemplate size={13} /> Templates
                  </button>
                </div>
              </div>
              <MsgEditor
                value={form.message}
                onChange={v => setF('message', v)}
                placeholder="Digite a mensagem... Use {first_name} para variáveis"
                botId={form.botId}
                onSuggestButton={btn => setButtons(b => b.length < 3 ? [...b, btn] : b)}
              />
              {formTouched && formErrors.message && <div style={{ fontSize: 11, color: 'var(--red)', marginTop: 6 }}>{formErrors.message}</div>}
              <ComplianceWarning findings={complianceFindings} compact />

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '16px 0 10px' }}>
                <span className="card-title" style={{ marginBottom: 0 }}>Botões inline</span>
                {buttons.length < 3 && <button type="button" className="btn btn-ghost btn-sm" onClick={addBtn}>+ Adicionar</button>}
              </div>
              {buttons.length === 0
                ? <div style={{ fontSize: 12, color: 'var(--muted2)', padding: '8px 0' }}>Nenhum botão adicionado</div>
                : buttons.map((b, i) => (
                  <div key={i} className="btn-row-mobile" style={{ display: 'grid', gridTemplateColumns: '1fr 90px 1fr 32px', gap: 6, marginBottom: 6 }}>
                    <input className="input" placeholder="Texto" value={b.text} onChange={e => setBtn(i, 'text', e.target.value)} />
                    <select className="select" value={b.type} onChange={e => setBtn(i, 'type', e.target.value)}>
                      <option value="url">URL</option>
                      <option value="start">START</option>
                    </select>
                    {b.type === 'url'
                      ? <LinkUrlInput botId={form.botId} value={b.value} onChange={v => setBtn(i, 'value', v)} />
                      : <input className="input" placeholder="param" value={b.value} onChange={e => setBtn(i, 'value', e.target.value)} />
                    }
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeBtn(i)} style={{ padding: '0 8px' }}><X size={12} /></button>
                  </div>
                ))
              }
            </div>
            )}

            {/* Card de leads */}
            <div className="card" style={{ padding: '16px 20px' }}>
              {/* Seletor de fonte */}
              <div style={{ display: 'flex', gap: 6, marginBottom: 16, background: 'var(--bg3)', borderRadius: 8, padding: 4 }}>
                {[
                  ['list',     Database, 'Lista'],
                  ['contacts', Users,    'Contatos'],
                ].map(([v, Icon, l]) => (
                  <button key={v} type="button" onClick={() => switchLeadsSource(v)}
                    style={{
                      flex: 1, padding: '6px 10px', borderRadius: 6, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 600,
                      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, transition: 'all 0.15s',
                      background: leadsSource === v ? 'var(--bg2)' : 'transparent',
                      color:      leadsSource === v ? 'var(--text)' : 'var(--muted)',
                      boxShadow:  leadsSource === v ? 'var(--shadow-sm, 0 1px 3px rgba(0,0,0,.15))' : 'none',
                    }}
                  >
                    <Icon size={12} /> {l}
                  </button>
                ))}
              </div>

              {/* Lista */}
              {leadsSource === 'list' && (
                <div style={{ marginBottom: 16 }}>
                  <ListLeadsPicker
                    lists={lists}
                    listId={listId}
                    onListId={id => { setFormTouched(true); setListId(id); setLaunchEta(null) }}
                    botId={form.botId}
                  />
                  {formTouched && formErrors.listId && <div style={{ fontSize: 11, color: 'var(--red)', marginTop: 6 }}>{formErrors.listId}</div>}
                </div>
              )}

              {/* Contatos */}
              {leadsSource === 'contacts' && (
                <div style={{ marginBottom: 16 }}>
                  {!form.botId ? (
                    <div style={{ fontSize: 12, color: 'var(--muted)', padding: '10px 0' }}>Selecione um bot primeiro.</div>
                  ) : (() => {
                    const bot = bots.find(b => b.id === form.botId)
                    if (!bot?.workspace_id) return (
                      <div style={{ fontSize: 12, color: 'var(--warning, #f59e0b)', padding: '8px 12px', background: 'rgba(245,158,11,0.08)', borderRadius: 8 }}>
                        Este bot não tem workspace vinculado. Edite o bot e defina o workspace_id.
                      </div>
                    )
                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <div style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                            <Users size={12} />
                            Workspace <span style={{ color: 'var(--accent)', fontFamily: 'var(--mono)' }}>{bot.workspace_id}</span>
                          </div>
                          <div style={{ fontSize: 12, fontWeight: 600 }}>
                            {contactsLoading
                              ? <span style={{ color: 'var(--muted)' }}>Carregando...</span>
                              : contactsTotal !== null
                                ? <span style={{ color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: 4 }}>
                                    <Users size={12} />{contactsTotal.toLocaleString('pt-BR')} contatos
                                  </span>
                                : null
                            }
                          </div>
                        </div>
                        <div>
                          <label className="label">
                            Filtrar por status <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(opcional — múltiplos)</span>
                          </label>
                          {availableStatuses.length > 0 ? (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                              {availableStatuses.map(s => {
                                const active = contactStatuses.includes(s)
                                return (
                                  <button key={s} type="button"
                                    className={`btn btn-sm ${active ? 'btn-primary' : 'btn-ghost'}`}
                                    onClick={() => {
                                      const next = active
                                        ? contactStatuses.filter(x => x !== s)
                                        : [...contactStatuses, s]
                                      setContactStatuses(next)
                                      fetchContactsTotal(next, form.botId)
                                      setLaunchEta(null)
                                    }}>
                                    {s}
                                  </button>
                                )
                              })}
                            </div>
                          ) : (
                            <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                              Selecione uma base primeiro para carregar os status disponíveis.
                            </div>
                          )}
                          {contactStatuses.length === 0 && availableStatuses.length > 0 && (
                            <div style={{ fontSize: 11, color: 'var(--muted2)', marginTop: 4 }}>
                              Nenhum selecionado = todos os contatos (exceto bloqueados)
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  })()}
                </div>
              )}

              <div style={{ padding: '14px 0', borderTop: '1px solid var(--border)', marginBottom: 14 }}>
                <SpeedSlider fileType={form.fileType} value={ratePerSecond} onChange={v => { setRatePerSecond(v); setLaunchEta(null) }} />
                <div style={{ fontSize: 11, color: 'var(--muted2)', marginTop: 20 }}>
                  Intervalo: {rMin}–{rMax} msg/s para tipo <strong>{form.fileType}</strong>
                </div>
                {leadsCountForEta > 0 && !launchEta && (
                  <EtaEstimate leadsCount={leadsCountForEta} ratePerSecond={ratePerSecond} />
                )}
                {launchEta && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: 8, marginTop: 10,
                    background: 'rgba(16,185,129,0.07)', border: '1px solid rgba(16,185,129,0.2)' }}>
                    <Clock size={14} color="var(--green)" style={{ flexShrink: 0 }} />
                    <div style={{ fontSize: 12, lineHeight: 1.5 }}>
                      <span style={{ color: 'var(--green)', fontWeight: 700 }}>Campanha em andamento · </span>
                      <span style={{ color: 'var(--accent)', fontFamily: 'var(--mono)', fontWeight: 700 }}>{launchEta.formatted}</span>
                      <span style={{ color: 'var(--muted)' }}> restantes @ {Number(launchEta.currentRate).toFixed(1)} msg/s</span>
                    </div>
                  </div>
                )}
              </div>

              {!form.probeOnly && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14, cursor: 'pointer', fontSize: 13 }}>
                <input type="checkbox" checked={trackClicks} onChange={e => setTrackClicks(e.target.checked)} />
                Rastrear cliques nos botões
                <span style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 400 }}>(opcional)</span>
              </label>
              )}

              {!form.probeOnly && (
              <button
                type="button"
                className="btn btn-ghost w-full"
                style={{ justifyContent: 'center', padding: '9px 16px', fontSize: 13, marginBottom: 10 }}
                disabled={!form.botId}
                onClick={() => setAbModalOpen(true)}
              >
                Testar variantes (A/B)
              </button>
              )}

              <button type="button" className="btn btn-primary w-full" style={{ justifyContent: 'center', padding: '10px 16px', fontSize: 14 }} disabled={loading || hasBlockingErrors || checkingBotHealth} onClick={openConfirm}>
                {loading ? 'Enfileirando...' : checkingBotHealth ? 'Verificando bot...' : <><Send size={14} /> {form.probeOnly ? 'Verificar agora' : 'Disparar agora'}</>}
              </button>

              {confirmOpen && (
                <ConfirmLaunchModal
                  title={form.probeOnly ? 'Confirmar verificação (sem envio)' : 'Confirmar disparo'}
                  confirmLabel={<><Send size={14} /> {form.probeOnly ? 'Verificar agora' : 'Disparar agora'}</>}
                  confirming={loading}
                  onConfirm={confirmAndSubmit}
                  onClose={() => setConfirmOpen(false)}
                  warning={botHealthWarning}
                  rows={[
                    { label: 'Bot', value: selectedBot ? `${selectedBot.name}${selectedBot.username ? ` (@${selectedBot.username})` : ''}` : '—' },
                    ...(form.probeOnly
                      ? [{ label: 'Modo', value: 'Só verificar — nenhuma mensagem será enviada' }]
                      : [{ label: 'Tipo de mensagem', value: FILE_TYPE_LABEL[form.fileType] || form.fileType }]),
                    leadsSource === 'list'
                      ? { label: 'Base de leads', value: `Lista "${selectedList?.name || '—'}" · ${(selectedList?.leads_count ?? 0).toLocaleString('pt-BR')} leads` }
                      : { label: 'Base de leads', value: `Contatos · ${contactsTotal != null ? contactsTotal.toLocaleString('pt-BR') : '—'} leads${contactStatuses.length > 0 ? ` (${contactStatuses.join(', ')})` : ''}` },
                    { label: 'Velocidade', value: `${ratePerSecond} msg/s` },
                    ...(form.probeOnly ? [] : [{ label: 'Rastrear cliques', value: trackClicks ? 'Sim' : 'Não' }]),
                  ]}
                >
                  {!form.probeOnly && <ComplianceWarning findings={complianceFindings} compact />}
                </ConfirmLaunchModal>
              )}
            </div>
          </div>

          {/* Coluna direita — Prévia + Teste (não faz sentido em "Só verificar": nada é enviado) */}
          {!form.probeOnly && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="card">
              <div className="card-title">Prévia</div>
              <DisclaimerAutoAttachNotice fileType={form.fileType} />
              <Preview
               message={form.message} buttons={buttons}
               fileType={form.fileType} selectedFile={selectedFile}
               botPhotoUrl={previewBotPhoto}
               botUsername={selectedBot?.username}
               previewContact={previewContact}
               />
            </div>
            <TestSender
              botId={form.botId} bots={bots}
              fileType={form.fileType} fileUrl={form.fileUrl} onFileUrl={v => setF('fileUrl', v)}
              selectedFile={selectedFile} onSelectedFile={setSelectedFile}
              message={form.message} buttons={buttons} toast={toast}
            />
            {formTouched && formErrors.fileUrl && <div style={{ fontSize: 11, color: 'var(--red)', marginTop: 6 }}>{formErrors.fileUrl}</div>}
          </div>
          )}
        </div>
      )}

      {/* Aba Ativos */}
      {tab === 'active' && (
        <div className="card tab-panel">
          {active.length === 0
            ? <div className="empty"><Send size={32} /><div className="empty-title">Nenhuma campanha ativa</div></div>
            : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {active.map(c => {
                  const pct        = c.leads_count > 0 ? Math.round(((c.sent + c.failed) / c.leads_count) * 100) : 0
                  const isPaused   = c.status === 'paused'
                  const isCanceling = canceling === c.id
                  const isToggling  = toggling  === c.id
                  return (
                    <div key={c.id} className="active-campaign-card">
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, overflow: 'hidden' }}>
                          {(() => {
                            const bot = bots.find(b => b.id === c.bot_id)
                            return bot
                              ? <span style={{ fontSize: 12, color: getBotColor(bot), fontFamily: 'var(--mono)', fontWeight: 600 }}>@{bot.username || bot.name}</span>
                              : <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>{c.id.slice(0, 16)}…</span>
                          })()}
                          <span className="mono" style={{ fontSize: 10, color: 'var(--muted2)', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.id.slice(0, 8)}…</span>
                        </div>
                        <StatusBadge status={c.status} />
                      </div>
                      {(c.created_by || (isPaused && c.paused_by)) && (
                        <div style={{ fontSize: 10.5, color: 'var(--muted)', marginBottom: 6 }}>
                          {c.created_by && <>criada por {c.created_by}</>}
                          {isPaused && c.paused_by && <>{c.created_by ? ' · ' : ''}pausada por {c.paused_by}</>}
                        </div>
                      )}
                      {c.is_reengage && (
                        <div style={{ marginBottom: 8 }}><ReengageBadge /></div>
                      )}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                        <div className="progress" style={{ flex: 1 }}><div className="progress-fill" style={{ width: `${pct}%` }} /></div>
                        <span className="mono" style={{ fontSize: 11, color: 'var(--muted)', minWidth: 32, textAlign: 'right' }}>{pct}%</span>
                      </div>
                      <div style={{ display: 'flex', gap: 12, marginBottom: 10, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 11, fontFamily: 'var(--mono)' }}>
                          <span style={{ color: 'var(--muted)' }}>Total: </span>
                          <span style={{ color: 'var(--text)' }}>{c.leads_count?.toLocaleString('pt-BR')}</span>
                        </span>
                        <span style={{ fontSize: 11, fontFamily: 'var(--mono)' }}>
                          <span style={{ color: 'var(--muted)' }}>✓ </span>
                          <span style={{ color: 'var(--green)' }}><AnimatedNumber value={c.sent ?? 0} /></span>
                        </span>
                        <span style={{ fontSize: 11, fontFamily: 'var(--mono)' }}>
                          <span style={{ color: 'var(--muted)' }}>✗ </span>
                          <span style={{ color: 'var(--red)' }}><AnimatedNumber value={c.failed ?? 0} /></span>
                        </span>
                        <EtaCell campaignId={c.id} status={c.status} />
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button className="btn btn-ghost btn-sm" title="Ver mensagem" onClick={() => setPreviewItem({ ...c, bot_username: bots.find(b => b.id === c.bot_id)?.username, bot_color: bots.find(b => b.id === c.bot_id)?.color })}><Eye size={12} /></button>
                        {isPaused
                          ? <button className="btn btn-ghost btn-sm" onClick={() => resume(c.id)} disabled={isToggling}><Play size={12} /> {isToggling ? '…' : 'Retomar'}</button>
                          : <button className="btn btn-ghost btn-sm" onClick={() => pause(c.id)} disabled={isToggling}><Pause size={12} /> {isToggling ? '…' : 'Pausar'}</button>
                        }
                        <button className="btn btn-danger btn-sm" onClick={() => cancel(c.id)} disabled={isCanceling || isToggling}>
                          <StopCircle size={12} /> {isCanceling ? 'Cancelando...' : 'Cancelar'}
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )
          }
        </div>
      )}

      {/* Aba Histórico */}
      {tab === 'history' && (
        <div className="card tab-panel">
          {(() => {
            // Sem filtro por data: o purge deixa aqui no máximo a janela de
            // retenção (~30 dias), curta demais pra justificar recorte por
            // período. Filtrar por bot/status já dá conta.
            const q = historySearch.trim().toLowerCase()

            const filteredHistory = history.filter(c => {
              if (!q) return true
              const bot = bots.find(b => b.id === c.bot_id)
              const haystack = `${bot?.username || ''} ${bot?.name || ''} ${c.status || ''}`.toLowerCase()
              return haystack.includes(q)
            })

            return (
              <>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
                  <input
                    className="input"
                    placeholder="Buscar por bot ou status..."
                    value={historySearch}
                    onChange={e => setHistorySearch(e.target.value)}
                    style={{ maxWidth: 260 }}
                  />
                  {historySearch && (
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => setHistorySearch('')}
                    >
                      Limpar filtro
                    </button>
                  )}
                  {historySearch && (
                    <span style={{ fontSize: 12, color: 'var(--muted)', alignSelf: 'center' }}>
                      {filteredHistory.length} de {history.length}
                    </span>
                  )}
                </div>

                {retentionDays && (
                  <div style={{ fontSize: 11, color: 'var(--muted2)', marginBottom: 12 }}>
                    Campanhas e cliques são mantidos por {retentionDays} dias — registros mais antigos que isso são removidos automaticamente.
                  </div>
                )}

                {filteredHistory.length === 0
                  ? <div className="empty"><History size={32} /><div className="empty-title">{history.length === 0 ? 'Sem histórico' : 'Nenhum resultado para esse filtro'}</div></div>
                  : (
              <div className={`table-wrap${settings?.tableDensity === 'compact' ? ' density-compact' : ''}`}>
                <table>
                  <thead><tr><th>Bot</th><th>Status</th><th>Total</th><th>Enviados</th><th>Falhas</th><th>Cliques</th><th>Duração</th><th>Data</th><th>Por</th><th></th></tr></thead>
                  <tbody>
                    {filteredHistory.map(c => (
                      <tr key={c.id}>
                        <td>
                          {(() => {
                            const bot = bots.find(b => b.id === c.bot_id)
                            return bot
                              ? <span style={{ fontSize: 12, color: getBotColor(bot), fontFamily: 'var(--mono)', fontWeight: 600 }}>@{bot.username || bot.name}</span>
                              : <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>{c.id.slice(0, 14)}…</span>
                          })()}
                        </td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <StatusBadge status={c.status} />
                            {c.is_reengage && <ReengageBadge />}
                          </div>
                        </td>
                        <td className="mono">{c.leads_count?.toLocaleString('pt-BR')}</td>
                        <td className="mono text-green">{c.sent?.toLocaleString('pt-BR')}</td>
                        <td className="mono text-red">{c.failed?.toLocaleString('pt-BR')}</td>
                        <td className="mono" style={{ color: c.track_clicks ? 'var(--accent)' : 'var(--muted2)' }}>
                          {c.track_clicks
                            ? (
                              <button
                                className="btn btn-ghost btn-sm"
                                style={{ padding: '2px 6px', color: 'var(--accent)', fontFamily: 'inherit' }}
                                onClick={() => setClickBreakdownId(c.id)}
                                title={`${c.click_count ?? 0} cliques · ${c.click_unique ?? 0} contatos únicos — ver por botão`}
                              >
                                {(c.click_count ?? 0).toLocaleString('pt-BR')}
                                <span style={{ color: 'var(--muted)', fontWeight: 400 }}> ({c.click_unique ?? 0} ún.)</span>
                              </button>
                            )
                            : '—'}
                        </td>
                        <td className="mono" style={{ color: 'var(--muted)', fontSize: 12 }}>{fmtDur(c.duration_sec)}</td>
                        <td style={{ color: 'var(--muted)', fontSize: 12 }}>{new Date(c.created_at).toLocaleString('pt-BR')}</td>
                        <td style={{ color: 'var(--muted)', fontSize: 12 }}
                          title={c.status === 'canceled' && c.canceled_by ? `Cancelada por ${c.canceled_by}` : undefined}>
                          {c.created_by || '—'}
                          {c.status === 'canceled' && c.canceled_by && (
                            <div style={{ fontSize: 10.5, color: 'var(--red)' }}>cancelada por {c.canceled_by}</div>
                          )}
                        </td>
                        <td>
                          {(() => {
                            const delState = deleteMsgState[c.id]
                            // c.messages_deleted_at vem do histórico (Supabase) — gravado pelo
                            // worker quando o apagamento termina, então sobrevive a reload e
                            // aparece igual pra qualquer usuário, diferente de deleteMsgState
                            // (que só existe na memória de quem clicou nesta sessão).
                            const persistedDeleted = c.messages_deleted_at
                            const canDelete = ['completed', 'canceled', 'failed'].includes(c.status)
                              && (Date.now() - new Date(c.created_at).getTime()) < DELETE_MESSAGES_WINDOW_MS
                            return (
                              <div className="row-actions" style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                                <button className="btn btn-ghost btn-sm" title="Ver mensagem" onClick={() => setPreviewItem({ ...c, bot_username: bots.find(b => b.id === c.bot_id)?.username, bot_color: bots.find(b => b.id === c.bot_id)?.color })}><Eye size={12} /></button>
                                <button className="btn btn-ghost btn-sm" title="Reusar campanha" onClick={() => reuseFromHistory(c)}><Copy size={12} /></button>
                                {delState ? (
                                  <span style={{ fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap' }} title={`${delState.deleted} apagada(s), ${delState.failed} falha(s) de ${delState.total}`}>
                                    {delState.progress < 100 ? `Apagando... ${delState.progress}%` : `Concluído — ${delState.deleted}/${delState.total}${delState.failed ? ` (${delState.failed} falhas)` : ''}`}
                                  </span>
                                ) : persistedDeleted ? (
                                  <span
                                    style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap' }}
                                    title={`${c.messages_deleted_count ?? 0} mensagem(ns) apagada(s)${c.messages_delete_failed_count ? `, ${c.messages_delete_failed_count} falha(s)` : ''}${c.messages_deleted_by ? ` — por ${c.messages_deleted_by}` : ''}`}
                                  >
                                    <Trash2 size={11} />
                                    Apagadas {new Date(persistedDeleted).toLocaleDateString('pt-BR')}
                                  </span>
                                ) : canDelete && (
                                  <button className="btn btn-ghost btn-sm" title="Apagar mensagens enviadas nessa campanha" onClick={() => deleteMessages(c)}><Trash2 size={12} /></button>
                                )}
                              </div>
                            )
                          })()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
                  )}
              </>
            )
          })()}
        </div>
      )}

      {tab === 'abtests' && (
        <div className="card tab-panel">
          {abTestsLoading ? (
            <TableSkeleton rows={3} />
          ) : abTests.length === 0 ? (
            <div className="empty"><Table2 size={32} /><div className="empty-title">Nenhum teste A/B ainda</div></div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {abTests.map(t => {
                const bot = bots.find(b => b.id === t.bot_id)
                const isOpen = expandedAbTest === t.id
                return (
                  <div key={t.id} style={{ border: '1px solid var(--border)', borderRadius: 10, overflow: 'hidden' }}>
                    <button
                      onClick={() => toggleAbTestDetail(t.id)}
                      style={{
                        width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                        padding: '12px 16px', background: 'var(--bg2)', border: 'none', cursor: 'pointer', textAlign: 'left',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ fontWeight: 600, fontSize: 13 }}>{t.label || `Teste ${t.id.slice(0, 8)}…`}</span>
                        {bot && <span className="mono" style={{ fontSize: 12, color: getBotColor(bot) }}>@{bot.username || bot.name}</span>}
                        <span className={`badge ${t.status === 'completed' ? 'badge-green' : 'badge-blue'}`}>
                          {t.status === 'completed' ? 'Concluído' : `Rodando — variante ${(t.variants || [])[t.current_variant_index]?.variant || '?'}`}
                        </span>
                      </div>
                      <span style={{ fontSize: 12, color: 'var(--muted)' }}>{new Date(t.created_at).toLocaleString('pt-BR')}</span>
                    </button>

                    {isOpen && (
                      <div style={{ padding: '14px 16px' }}>
                        {!abTestDetail ? (
                          <div style={{ color: 'var(--muted)', fontSize: 13 }}>Carregando...</div>
                        ) : (
                          (() => {
                            const campaigns = abTestDetail.campaigns || []
                            const withRate = campaigns.map(c => ({
                              ...c,
                              rate: c.sent > 0 ? (c.click_count / c.sent) * 100 : null,
                            }))
                            const best = withRate.reduce((a, b) => (b.rate ?? -1) > (a?.rate ?? -1) ? b : a, null)
                            return (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                {withRate.map(c => (
                                  <div key={c.id} style={{
                                    display: 'grid', gridTemplateColumns: '40px 1fr 90px 90px 90px 90px', gap: 10,
                                    alignItems: 'center', padding: '8px 10px', borderRadius: 8,
                                    background: best && c.id === best.id ? 'rgba(59,130,246,0.08)' : 'transparent',
                                    border: best && c.id === best.id ? '1px solid var(--accent)' : '1px solid transparent',
                                  }}>
                                    <div style={{ fontWeight: 700 }}>{c.ab_variant}{best && c.id === best.id ? ' 🏆' : ''}</div>
                                    <div><StatusBadge status={c.status} /></div>
                                    <div className="mono" style={{ fontSize: 12 }}>{c.leads_count} leads</div>
                                    <div className="mono text-green" style={{ fontSize: 12 }}>{c.sent} env.</div>
                                    <div className="mono" style={{ fontSize: 12, color: 'var(--accent)' }}>{c.click_count} cliq. ({c.click_unique ?? 0} ún.)</div>
                                    <div className="mono" style={{ fontSize: 12, fontWeight: 600 }}>{c.rate != null ? `${c.rate.toFixed(1)}%` : '—'}</div>
                                  </div>
                                ))}
                              </div>
                            )
                          })()
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {previewItem && <MessagePreviewModal item={previewItem} onClose={() => setPreviewItem(null)} />}
      {clickBreakdownId && <ClickBreakdownModal campaignId={clickBreakdownId} onClose={() => setClickBreakdownId(null)} toast={toast} />}
      {cancelTargetId && (
        <CancelCampaignModal
          confirming={canceling === cancelTargetId}
          onClose={() => setCancelTargetId(null)}
          onConfirm={(continueSeries) => doCancel(cancelTargetId, continueSeries)}
        />
      )}
      {abModalOpen && (
        <AbTestModal
          form={form} leadsSource={leadsSource} listId={listId} contactStatuses={contactStatuses}
          csvFile={csvFile} sheetsId={sheetsId} sheets={sheets} ratePerSecond={ratePerSecond}
          onClose={() => setAbModalOpen(false)}
          toast={toast}
          onSuccess={() => { setAbModalOpen(false); setTab('abtests'); loadAbTests() }}
        />
      )}

      {templatePicker && (
        <TemplatePickerModal
          botId={form.botId || null}
          onApply={applyTemplate}
          onClose={() => setTemplatePicker(false)}
        />
      )}
    </div>
  )
}
