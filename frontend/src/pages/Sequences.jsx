import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../lib/api'
import { MsgEditor } from '../components/MessageEditor'
import { LinkUrlInput } from '../components/LinkUrlInput'
import { SpeedSlider, getDefaultRate } from '../components/SpeedSlider'
import {
  GitBranch, Plus, Trash2, Send, Upload, X,
  Image, Video, Mic, FileText, ArrowDown,
  CheckCircle2, AlertCircle, Eye, Clock, Link,
} from 'lucide-react'

// ── Helpers ───────────────────────────────────────────────────────────────────

function renderTelegramHtml(t) {
  if (!t) return ''
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/&lt;b&gt;(.*?)&lt;\/b&gt;/gs, '<strong>$1</strong>')
    .replace(/&lt;strong&gt;(.*?)&lt;\/strong&gt;/gs, '<strong>$1</strong>')
    .replace(/&lt;i&gt;(.*?)&lt;\/i&gt;/gs, '<em>$1</em>')
    .replace(/&lt;em&gt;(.*?)&lt;\/em&gt;/gs, '<em>$1</em>')
    .replace(/&lt;u&gt;(.*?)&lt;\/u&gt;/gs, '<u>$1</u>')
    .replace(/&lt;s&gt;(.*?)&lt;\/s&gt;/gs, '<s>$1</s>')
    .replace(/&lt;code&gt;(.*?)&lt;\/code&gt;/gs, '<code style="background:rgba(255,255,255,0.08);padding:1px 6px;border-radius:4px;font-family:var(--mono);font-size:12px">$1</code>')
    .replace(/\n/g, '<br/>')
}

function fmtEta(sec) {
  if (!sec || sec <= 0) return null
  if (sec < 60)   return `${sec}s`
  if (sec < 3600) { const m = Math.floor(sec / 60), s = sec % 60; return s > 0 ? `${m}m ${s}s` : `${m}m` }
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60)
  return m > 0 ? `${h}h ${m}m` : `${h}h`
}

// ── Constantes ────────────────────────────────────────────────────────────────

const FILE_TYPES  = [
  { value: 'text',     label: 'Texto'   },
  { value: 'photo',    label: 'Foto'    },
  { value: 'video',    label: 'Vídeo'   },
  { value: 'audio',    label: 'Áudio'   },
  { value: 'voice',    label: 'Voz'     },
  { value: 'document', label: 'Arquivo' },
]
const ACCEPT_MAP  = { photo: 'image/*', video: 'video/*', audio: 'audio/*', voice: 'audio/*', document: '*/*' }
const METHOD_MAP  = { photo: 'sendPhoto', video: 'sendVideo', audio: 'sendAudio', voice: 'sendVoice', document: 'sendDocument' }
const FIELD_MAP   = { photo: 'photo', video: 'video', audio: 'audio', voice: 'voice', document: 'document' }
const STEP_COLORS = ['var(--accent)', 'var(--green)', 'var(--yellow)']
const MEDIA_ICON  = { photo: Image, video: Video, audio: Mic, voice: Mic, document: FileText }

const EMPTY_STEP = (idx) => ({
  fileType: 'text', message: '', fileUrl: '',
  caption: '', buttons: [], parseMode: null,
  delay: idx === 0 ? 0 : 5,
})

// ── Editor de botões inline ───────────────────────────────────────────────────

function ButtonEditor({ buttons = [], onChange, botId }) {
  const [form, setForm] = useState({ text: '', type: 'url', value: '' })

  function add() {
    if (!form.text.trim() || !form.value.trim()) return
    if (buttons.length >= 4) return
    onChange([...buttons, { text: form.text.trim(), type: form.type, value: form.value.trim() }])
    setForm({ text: '', type: 'url', value: '' })
  }

  function remove(idx) { onChange(buttons.filter((_, i) => i !== idx)) }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {/* Botões existentes */}
      {buttons.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          {buttons.map((b, i) => (
            <div key={i} style={{
              display: 'flex', alignItems: 'center', gap: 8,
              padding: '6px 10px', borderRadius: 8,
              background: 'var(--bg3)', border: '1px solid var(--border)',
            }}>
              <Link size={11} color="var(--accent)" style={{ flexShrink: 0 }} />
              <span style={{ fontSize: 12, flex: 1, fontWeight: 500 }}>{b.text}</span>
              <span style={{ fontSize: 11, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 120 }}>
                {b.value}
              </span>
              <button type="button" onClick={() => remove(i)}
                style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', padding: 0, flexShrink: 0 }}>
                <X size={11} />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Formulário para novo botão */}
      {buttons.length < 4 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', gap: 6 }}>
            <input className="input" placeholder="Texto do botão"
              value={form.text} onChange={e => setForm(f => ({ ...f, text: e.target.value }))}
              style={{ flex: 1, fontSize: 12 }} />
            <select className="select" value={form.type}
              onChange={e => setForm(f => ({ ...f, type: e.target.value }))}
              style={{ width: 80, fontSize: 12, flexShrink: 0 }}>
              <option value="url">URL</option>
              <option value="start">Start</option>
            </select>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {form.type === 'url'
              ? <LinkUrlInput botId={botId} value={form.value} onChange={v => setForm(f => ({ ...f, value: v }))} className="input" />
              : <input className="input"
                  placeholder="parâmetro start"
                  value={form.value} onChange={e => setForm(f => ({ ...f, value: e.target.value }))}
                  style={{ flex: 1, fontSize: 12 }}
                  onKeyDown={e => e.key === 'Enter' && add()} />
            }
            <button type="button" className="btn btn-ghost btn-sm" onClick={add}
              disabled={!form.text.trim() || !form.value.trim()}>
              <Plus size={12} />
            </button>
          </div>
        </div>
      )}

      {buttons.length === 0 && (
        <div style={{ fontSize: 11, color: 'var(--muted2)' }}>Nenhum botão adicionado</div>
      )}
    </div>
  )
}

// ── Modal de prévia ───────────────────────────────────────────────────────────

function SequencePreviewModal({ steps, onClose, botUsername }) {
  const now = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  const isText = (step) => !step.fileType || step.fileType === 'text'
  const text   = (step) => isText(step) ? step.message : step.caption

  function MediaBlock({ step }) {
    if (isText(step)) return null
    const Icon = MEDIA_ICON[step.fileType] || FileText
    return (
      <div style={{ borderRadius: 8, overflow: 'hidden', marginBottom: text(step) ? 8 : 0, background: 'var(--bg3)', display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 90 }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, opacity: 0.6 }}>
          <Icon size={28} color="var(--muted)" />
          <span style={{ fontSize: 11, color: 'var(--muted)' }}>
            {FILE_TYPES.find(t => t.value === step.fileType)?.label}{step.fileUrl ? ' ✓' : ''}
          </span>
        </div>
      </div>
    )
  }

  return createPortal(
    <div className="modal-backdrop">
      <div className="modal" style={{ maxWidth: 400, width: '100%' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Eye size={15} color="var(--accent)" />
            <span className="modal-title">Prévia da sequência</span>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} /></button>
        </div>
        <div style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 0, maxHeight: '70vh', overflowY: 'auto' }}>
          {steps.map((step, idx) => {
            const validBtns = (step.buttons || []).filter(b => b.text && b.value)
            return (
              <div key={idx}>
                <div style={{ fontSize: 10, fontWeight: 700, color: STEP_COLORS[idx], marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Etapa {idx + 1} — {FILE_TYPES.find(t => t.value === step.fileType)?.label}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', marginBottom: 4, maxWidth: '92%' }}>
                  <div style={{ background: 'var(--bg2)', border: `1px solid ${STEP_COLORS[idx]}33`, borderRadius: '4px 14px 14px 14px', padding: isText(step) ? '10px 14px' : '6px', boxShadow: '0 1px 4px rgba(0,0,0,0.15)', minWidth: 80, width: '100%' }}>
                    <MediaBlock step={step} />
                    {text(step) ? (
                      <div style={{ fontSize: 13, color: 'var(--text)', lineHeight: 1.6, wordBreak: 'break-word', padding: !isText(step) ? '4px 6px 2px' : 0 }}
                        dangerouslySetInnerHTML={{ __html: renderTelegramHtml(text(step)) }} />
                    ) : !step.fileUrl && isText(step) ? (
                      <span style={{ fontSize: 12, color: 'var(--muted2)', fontStyle: 'italic' }}>Sem texto</span>
                    ) : null}
                    <div style={{ textAlign: 'right', fontSize: 10, color: 'var(--muted2)', marginTop: 4 }}>{now} ✓✓</div>
                  </div>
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
                {idx < steps.length - 1 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '10px 0', opacity: 0.7 }}>
                    <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--muted)' }}>
                      <Clock size={10} /><span>{steps[idx + 1].delay || 5}s de intervalo</span>
                    </div>
                    <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
                  </div>
                )}
              </div>
            )
          })}
        </div>
        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose}>Fechar</button>
        </div>
      </div>
    </div>,
    document.body
  )
}

// ── Captura inline de file_id ─────────────────────────────────────────────────

function FileCapture({ step, botId, bots, onCapture, onClear }) {
  const [telegramId, setTelegramId] = useState('')
  const [file, setFile]             = useState(null)
  const [status, setStatus]         = useState(null)
  const [errMsg, setErrMsg]         = useState('')
  const fileRef = useRef()

  async function capture() {
    if (!botId)      { setErrMsg('Selecione um bot primeiro'); setStatus('err'); return }
    if (!file)       { setErrMsg('Selecione um arquivo');      setStatus('err'); return }
    if (!telegramId) { setErrMsg('Informe seu Telegram ID');   setStatus('err'); return }
    const bot = bots.find(b => b.id === botId)
    if (!bot) { setErrMsg('Bot não encontrado'); setStatus('err'); return }
    setStatus('sending'); setErrMsg('')
    try {
      const method = METHOD_MAP[step.fileType] || 'sendDocument'
      const field  = FIELD_MAP[step.fileType]  || 'document'
      const fd = new FormData()
      fd.append('chat_id', telegramId)
      fd.append(field, file)
      if (step.caption) fd.append('caption', step.caption)
      const res  = await fetch(`https://api.telegram.org/bot${bot.token}/${method}`, { method: 'POST', body: fd })
      const data = await res.json()
      if (!data.ok) throw new Error(data.description || 'Erro do Telegram')
      const msg = data.result
      const fid = msg.photo?.[msg.photo.length - 1]?.file_id || msg.video?.file_id || msg.audio?.file_id || msg.document?.file_id || msg.voice?.file_id || null
      if (!fid) throw new Error('file_id não encontrado na resposta')
      setStatus('ok'); onCapture(fid)
    } catch (e) { setStatus('err'); setErrMsg(e.message) }
  }

  if (step.fileUrl) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderRadius: 8, background: 'rgba(74,222,128,.08)', border: '1px solid rgba(74,222,128,.2)' }}>
        <CheckCircle2 size={13} color="var(--green)" style={{ flexShrink: 0 }} />
        <span style={{ fontSize: 11, color: 'var(--green)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'var(--mono)' }}>{step.fileUrl.slice(0, 36)}…</span>
        <button type="button" onClick={onClear} style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', padding: 0 }}><X size={12} /></button>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <input ref={fileRef} type="file" accept={ACCEPT_MAP[step.fileType] || '*/*'} style={{ display: 'none' }}
        onChange={e => { setFile(e.target.files[0] || null); setStatus(null) }} />
      {file ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px', borderRadius: 8, background: 'var(--bg3)', border: '1px solid var(--border)' }}>
          <FileText size={12} color="var(--accent)" />
          <span style={{ fontSize: 12, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.name}</span>
          <button type="button" onClick={() => { setFile(null); setStatus(null) }} style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', padding: 0 }}><X size={12} /></button>
        </div>
      ) : (
        <button type="button" className="btn btn-ghost btn-sm" style={{ width: '100%' }} onClick={() => fileRef.current?.click()}>
          <Upload size={12} /> Selecionar arquivo
        </button>
      )}
      {file && (
        <div style={{ display: 'flex', gap: 8 }}>
          <input className="input" placeholder="Seu Telegram ID (ex: 123456789)" value={telegramId}
            onChange={e => setTelegramId(e.target.value)} style={{ fontSize: 12 }} />
          <button type="button" className="btn btn-primary btn-sm" disabled={status === 'sending'} onClick={capture} style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
            {status === 'sending' ? 'Enviando…' : 'Capturar'}
          </button>
        </div>
      )}
      {status === 'err' && <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--red)' }}><AlertCircle size={11} /> {errMsg}</div>}
      {!file && <div style={{ fontSize: 11, color: 'var(--muted2)' }}>Arquivo enviado via Telegram para capturar o file_id — use @userinfobot para seu ID</div>}
    </div>
  )
}

// ── Card de uma etapa ─────────────────────────────────────────────────────────

function StepCard({ step, index, total, botId, bots, onChange, onRemove }) {
  const isText = !step.fileType || step.fileType === 'text'
  const color  = STEP_COLORS[index] || 'var(--muted)'
  function set(k, v) { onChange({ ...step, [k]: v }) }

  return (
    <div style={{ border: `1px solid ${color}33`, borderRadius: 12, overflow: 'hidden', background: 'var(--bg2)' }}>
      {/* Cabeçalho */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', background: `${color}10`, borderBottom: `1px solid ${color}22` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ width: 22, height: 22, borderRadius: '50%', background: color, color: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700 }}>{index + 1}</div>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>Etapa {index + 1}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <select className="select" value={step.fileType} onChange={e => set('fileType', e.target.value)} style={{ fontSize: 12, padding: '4px 28px 4px 8px', height: 28 }}>
            {FILE_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
          {total > 1 && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onRemove} style={{ padding: '4px 6px', color: 'var(--red)' }}>
              <Trash2 size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Corpo */}
      <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* Arquivo (mídia) */}
        {!isText && (
          <div>
            <label className="label" style={{ marginBottom: 6 }}>Arquivo <span style={{ color: 'var(--red)', fontWeight: 700 }}>*</span></label>
            <FileCapture step={step} botId={botId} bots={bots} onCapture={fid => set('fileUrl', fid)} onClear={() => set('fileUrl', '')} />
          </div>
        )}

        {/* Mensagem / Legenda */}
        <div>
          <label className="label">
            {isText ? 'Mensagem' : 'Legenda'}
            {isText  && <span style={{ color: 'var(--red)',    fontWeight: 700 }}> *</span>}
            {!isText && <span style={{ color: 'var(--muted2)', fontWeight: 400 }}> (opcional)</span>}
          </label>
          <MsgEditor
            value={isText ? step.message : step.caption}
            onChange={v => set(isText ? 'message' : 'caption', v)}
            placeholder={isText ? 'Texto da mensagem... Use {first_name} para personalizar' : 'Legenda opcional...'}
            minHeight={80}
          />
        </div>

        {/* Botões inline */}
        <div>
          <label className="label" style={{ marginBottom: 6 }}>
            Botões <span style={{ color: 'var(--muted2)', fontWeight: 400 }}>(opcional, máx 4)</span>
          </label>
          <ButtonEditor buttons={step.buttons || []} onChange={btns => set('buttons', btns)} botId={botId} />
        </div>
      </div>
    </div>
  )
}

// ── Conector de delay ─────────────────────────────────────────────────────────

function StepConnector({ delay, onChange }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, margin: '4px 0' }}>
      <ArrowDown size={13} color="var(--muted)" />
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input type="number" min="1" max="300" step="1" value={delay}
          onChange={e => onChange(Math.max(1, Math.min(300, parseInt(e.target.value) || 1)))}
          style={{ width: 52, padding: '3px 6px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg3)', color: 'var(--text)', fontSize: 12, textAlign: 'center' }} />
        <span style={{ fontSize: 11, color: 'var(--muted)' }}>seg de intervalo</span>
      </div>
      <ArrowDown size={13} color="var(--muted)" />
    </div>
  )
}

// ── Página principal ──────────────────────────────────────────────────────────

export function Sequences({ toast, registerNew }) {
  const [steps, setSteps]             = useState([EMPTY_STEP(0)])
  const [botId, setBotId]             = useState('')
  const [bots, setBots]               = useState([])
  const [lists, setLists]             = useState([])
  const [leadsSource, setLeadsSource] = useState('csv')
  const [csvFile, setCsvFile]         = useState(null)
  const [listId, setListId]           = useState('')
  const [contactStatus, setContactStatus] = useState('')
  const [ratePerSecond, setRatePerSecond] = useState(null)
  const [trackClicks, setTrackClicks]     = useState(false)
  const [dispatching, setDispatching] = useState(false)
  const [showPreview, setShowPreview] = useState(false)
  const csvRef = useRef()

  useEffect(() => {
    api.listBots().then(d => { setBots(d.bots || []); if (d.bots?.length === 1) setBotId(d.bots[0].id) }).catch(() => {})
    api.listLists().then(d => setLists(d.lists || [])).catch(() => {})
  }, [])

  useEffect(() => { if (registerNew) registerNew(resetForm) }, [registerNew])

  function resetForm() { setSteps([EMPTY_STEP(0)]); setCsvFile(null); setLeadsSource('csv'); setListId(''); setContactStatus(''); setTrackClicks(false) }

  const selectedBot    = bots.find(b => b.id === botId)
  const defaultRate    = getDefaultRate(steps[0]?.fileType)
  const effectiveRps   = ratePerSecond || defaultRate
  const stepDelaySec   = steps.length > 1 ? steps.slice(1).reduce((acc, s) => acc + (s.delay || 0), 0) : 0
  const estimatedLeads = leadsSource === 'list' ? (lists.find(l => l.id === listId)?.leads_count || 0) : null
  const etaSeconds     = estimatedLeads > 0 ? Math.ceil(estimatedLeads / effectiveRps) + stepDelaySec : null
  const etaFormatted   = fmtEta(etaSeconds)

  function updateStep(idx, updated) { setSteps(prev => prev.map((s, i) => i === idx ? updated : s)) }
  function addStep()       { if (steps.length < 3) setSteps(prev => [...prev, EMPTY_STEP(prev.length)]) }
  function removeStep(idx) { if (steps.length > 1) setSteps(prev => prev.filter((_, i) => i !== idx)) }
  function updateDelay(afterIdx, delay) { setSteps(prev => prev.map((s, i) => i === afterIdx + 1 ? { ...s, delay } : s)) }

  async function dispatch() {
    if (!botId) { toast('Selecione um bot', 'err'); return }
    if (leadsSource === 'csv' && !csvFile)  { toast('Selecione um CSV', 'err'); return }
    if (leadsSource === 'list' && !listId)  { toast('Selecione uma lista', 'err'); return }
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i], isText = !s.fileType || s.fileType === 'text'
      if (isText && !s.message.trim())  { toast(`Etapa ${i + 1}: mensagem obrigatória`, 'err'); return }
      if (!isText && !s.fileUrl.trim()) { toast(`Etapa ${i + 1}: capture o file_id do arquivo primeiro`, 'err'); return }
    }
    setDispatching(true)
    try {
      const fd = new FormData()
      fd.append('botId', botId)
      fd.append('leadsSource', leadsSource)
      fd.append('steps', JSON.stringify(steps.map(s => ({
        fileType:  s.fileType  || 'text',
        message:   !s.fileType || s.fileType === 'text' ? s.message : '',
        fileUrl:   s.fileType && s.fileType !== 'text'  ? s.fileUrl : '',
        caption:   s.fileType && s.fileType !== 'text'  ? s.caption : '',
        buttons:   s.buttons  || [],
        parseMode: null,
        delay:     s.delay    || 0,
      }))))
      if (leadsSource === 'csv' && csvFile) fd.append('csv', csvFile)
      if (leadsSource === 'list')           fd.append('listId', listId)
      if (leadsSource === 'contacts')       fd.append('contactStatus', contactStatus)
      if (ratePerSecond)                    fd.append('ratePerSecond', ratePerSecond)
      if (trackClicks)                      fd.append('trackClicks', 'true')
      const r = await api.createSequence(fd)
      toast(`Sequência disparada! ${r.total?.toLocaleString('pt-BR')} leads × ${r.steps} etapas — ETA: ${r.eta?.formatted || '?'}`, 'ok')
      resetForm()
    } catch (e) { toast(e.message, 'err') }
    finally { setDispatching(false) }
  }

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title">Sequências</div>
          <div className="page-sub">Fluxo de até 3 mensagens por lead com intervalo entre elas</div>
        </div>
      </div>

      <div className="campaigns-new-grid">

        {/* Coluna esquerda — builder */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
          <div className="card">
            <div className="card-title" style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
              <GitBranch size={14} color="var(--accent)" />
              Etapas da sequência
              <span style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 400 }}>{steps.length}/3</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {steps.map((step, idx) => (
                <div key={idx}>
                  <StepCard step={step} index={idx} total={steps.length} botId={botId} bots={bots}
                    onChange={updated => updateStep(idx, updated)} onRemove={() => removeStep(idx)} />
                  {idx < steps.length - 1 && (
                    <StepConnector delay={steps[idx + 1].delay || 5} onChange={delay => updateDelay(idx, delay)} />
                  )}
                </div>
              ))}
            </div>
            {steps.length < 3 && (
              <button type="button" className="btn btn-ghost" onClick={addStep} style={{ width: '100%', marginTop: 14, borderStyle: 'dashed' }}>
                <Plus size={13} /> Adicionar etapa
              </button>
            )}
          </div>
        </div>

        {/* Coluna direita */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

          <div className="card">
            <div className="card-title">Configuração</div>
            <div style={{ marginBottom: 14 }}>
              <label className="label">Bot</label>
              <select className="select" value={botId} onChange={e => setBotId(e.target.value)}>
                <option value="">Selecione um bot</option>
                {bots.map(b => <option key={b.id} value={b.id}>{b.username ? `@${b.username}` : b.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Velocidade</label>
              <SpeedSlider fileType={steps[0]?.fileType} value={ratePerSecond ?? defaultRate} onChange={setRatePerSecond} />
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, cursor: 'pointer', fontSize: 13 }}>
              <input type="checkbox" checked={trackClicks} onChange={e => setTrackClicks(e.target.checked)} />
              Rastrear cliques nos botões
              <span style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 400 }}>(opcional)</span>
            </label>
          </div>

          <div className="card">
            <div className="card-title" style={{ marginBottom: 12 }}>Leads</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
              {[['csv', 'CSV'], ['list', 'Lista'], ['contacts', 'Contatos']].map(([v, l]) => (
                <button key={v} type="button" className={`btn ${leadsSource === v ? 'btn-primary' : 'btn-ghost'} btn-sm`} onClick={() => setLeadsSource(v)}>{l}</button>
              ))}
            </div>
            {leadsSource === 'csv' && (
              <div>
                <input ref={csvRef} type="file" accept=".csv" style={{ display: 'none' }} onChange={e => setCsvFile(e.target.files[0] || null)} />
                {csvFile ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderRadius: 8, background: 'var(--bg3)', border: '1px solid var(--border)' }}>
                    <FileText size={13} color="var(--accent)" />
                    <span style={{ fontSize: 12, flex: 1 }}>{csvFile.name}</span>
                    <button type="button" onClick={() => setCsvFile(null)} style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer' }}><X size={13} /></button>
                  </div>
                ) : (
                  <button type="button" className="btn btn-ghost" style={{ width: '100%' }} onClick={() => csvRef.current?.click()}>
                    <Upload size={13} /> Selecionar CSV
                  </button>
                )}
              </div>
            )}
            {leadsSource === 'list' && (
              <select className="select" value={listId} onChange={e => setListId(e.target.value)}>
                <option value="">Selecione uma lista</option>
                {lists.map(l => <option key={l.id} value={l.id}>{l.name} ({Number(l.leads_count).toLocaleString('pt-BR')} leads)</option>)}
              </select>
            )}
            {leadsSource === 'contacts' && (
              selectedBot?.workspace_id ? (
                <select className="select" value={contactStatus} onChange={e => setContactStatus(e.target.value)}>
                  <option value="">Todos os contatos</option>
                  <option value="frio">Frio</option>
                  <option value="vip">VIP</option>
                </select>
              ) : (
                <div style={{ fontSize: 12, color: 'var(--red)', padding: '8px 0' }}>Bot sem workspace vinculado.</div>
              )
            )}
          </div>

          <div className="card">
            {/* Resumo do fluxo */}
            {steps.length > 1 && (
              <div style={{ padding: '10px 12px', borderRadius: 8, marginBottom: 14, background: 'rgba(99,179,237,.08)', border: '1px solid rgba(99,179,237,.2)', fontSize: 12, color: 'var(--accent)', lineHeight: 1.7 }}>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>Fluxo</div>
                {steps.map((s, i) => (
                  <div key={i}>
                    <span style={{ color: STEP_COLORS[i] }}>●</span>{' '}
                    Etapa {i + 1}: {FILE_TYPES.find(t => t.value === s.fileType)?.label}
                    {s.fileType === 'text' && s.message ? ` — "${s.message.replace(/<[^>]+>/g, '').slice(0, 28)}${s.message.length > 28 ? '…' : ''}"` : s.fileUrl ? ' ✓ file_id' : ''}
                    {(s.buttons || []).length > 0 && <span style={{ color: 'var(--muted)', fontSize: 11 }}> · {s.buttons.length} botão{s.buttons.length > 1 ? 'ões' : ''}</span>}
                    {i < steps.length - 1 && <div style={{ color: 'var(--muted)', paddingLeft: 14, fontSize: 11 }}>↓ {steps[i + 1].delay || 5}s</div>}
                  </div>
                ))}
              </div>
            )}

            {/* Estimativa de duração */}
            {etaFormatted && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px', borderRadius: 8, marginBottom: 8, background: 'var(--bg3)', border: '1px solid var(--border)', fontSize: 12 }}>
                <div style={{ color: 'var(--muted)' }}><span style={{ marginRight: 6 }}>⏱</span>Estimativa de duração</div>
                <div style={{ fontWeight: 700, color: 'var(--text)', fontFamily: 'var(--mono)' }}>{etaFormatted}</div>
              </div>
            )}
            {etaFormatted && estimatedLeads > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 12px', marginBottom: 8, fontSize: 11, color: 'var(--muted)' }}>
                <span>{estimatedLeads.toLocaleString('pt-BR')} leads × {steps.length} etapa{steps.length > 1 ? 's' : ''}</span>
                <span>{effectiveRps} msg/s{stepDelaySec > 0 ? ` + ${stepDelaySec}s` : ''}</span>
              </div>
            )}

            {/* Ações */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button type="button" className="btn btn-ghost" style={{ width: '100%', gap: 8 }} onClick={() => setShowPreview(true)}>
                <Eye size={13} /> Prévia da sequência
              </button>
              <button type="button" className="btn btn-primary" style={{ width: '100%', gap: 8 }} disabled={dispatching} onClick={dispatch}>
                <Send size={14} />
                {dispatching ? 'Disparando...' : `Disparar sequência${steps.length > 1 ? ` (${steps.length} etapas)` : ''}`}
              </button>
            </div>
          </div>
        </div>
      </div>

      {showPreview && <SequencePreviewModal steps={steps} botUsername={selectedBot?.username} onClose={() => setShowPreview(false)} />}
    </div>
  )
}
