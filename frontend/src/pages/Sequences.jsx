import { useState, useEffect, useRef, useCallback } from 'react'
import { api } from '../lib/api'
import { MsgEditor } from '../components/MessageEditor'
import { SpeedSlider, getDefaultRate, getLimits } from '../components/SpeedSlider'
import {
  GitBranch, Plus, Trash2, Send, Upload, X,
  Image, Video, Mic, FileText, ArrowDown, CheckCircle2, AlertCircle,
} from 'lucide-react'

// ── Constantes ────────────────────────────────────────────────────────────────

const FILE_TYPES = [
  { value: 'text',     label: 'Texto'   },
  { value: 'photo',    label: 'Foto'    },
  { value: 'video',    label: 'Vídeo'   },
  { value: 'audio',    label: 'Áudio'   },
  { value: 'voice',    label: 'Voz'     },
  { value: 'document', label: 'Arquivo' },
]

const ACCEPT_MAP = {
  photo: 'image/*', video: 'video/*',
  audio: 'audio/*', voice: 'audio/*', document: '*/*',
}

const METHOD_MAP = {
  photo: 'sendPhoto', video: 'sendVideo', audio: 'sendAudio',
  voice: 'sendVoice', document: 'sendDocument',
}

const FIELD_MAP = {
  photo: 'photo', video: 'video', audio: 'audio',
  voice: 'voice', document: 'document',
}

const STEP_COLORS = ['var(--accent)', 'var(--green)', 'var(--yellow)']

const EMPTY_STEP = (idx) => ({
  fileType: 'text', message: '', fileUrl: '',
  caption: '', parseMode: null,
  delay: idx === 0 ? 0 : 5,
})

// ── Captura inline de file_id ─────────────────────────────────────────────────

function FileCapture({ step, botId, bots, onCapture, onClear }) {
  const [telegramId, setTelegramId] = useState('')
  const [file, setFile]             = useState(null)
  const [status, setStatus]         = useState(null) // null | 'sending' | 'ok' | 'err'
  const [errMsg, setErrMsg]         = useState('')
  const fileRef = useRef()

  async function capture() {
    if (!botId)      { setErrMsg('Selecione um bot primeiro'); setStatus('err'); return }
    if (!file)       { setErrMsg('Selecione um arquivo');      setStatus('err'); return }
    if (!telegramId) { setErrMsg('Informe seu Telegram ID');   setStatus('err'); return }

    const bot = bots.find(b => b.id === botId)
    if (!bot) { setErrMsg('Bot não encontrado'); setStatus('err'); return }

    setStatus('sending')
    setErrMsg('')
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
      const fid =
        msg.photo?.[msg.photo.length - 1]?.file_id ||
        msg.video?.file_id || msg.audio?.file_id   ||
        msg.document?.file_id || msg.voice?.file_id || null

      if (!fid) throw new Error('file_id não encontrado na resposta')
      setStatus('ok')
      onCapture(fid)
    } catch (e) {
      setStatus('err')
      setErrMsg(e.message)
    }
  }

  // Se já tem file_id capturado
  if (step.fileUrl) {
    return (
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8,
        padding: '8px 12px', borderRadius: 8,
        background: 'rgba(74,222,128,.08)', border: '1px solid rgba(74,222,128,.2)',
      }}>
        <CheckCircle2 size={13} color="var(--green)" style={{ flexShrink: 0 }} />
        <span style={{ fontSize: 11, color: 'var(--green)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'var(--mono)' }}>
          {step.fileUrl.slice(0, 36)}…
        </span>
        <button type="button" onClick={onClear}
          style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', padding: 0 }}>
          <X size={12} />
        </button>
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {/* Seleção de arquivo */}
      <input ref={fileRef} type="file" accept={ACCEPT_MAP[step.fileType] || '*/*'}
        style={{ display: 'none' }}
        onChange={e => { setFile(e.target.files[0] || null); setStatus(null) }} />

      {file ? (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8,
          padding: '7px 10px', borderRadius: 8,
          background: 'var(--bg3)', border: '1px solid var(--border)',
        }}>
          <FileText size={12} color="var(--accent)" />
          <span style={{ fontSize: 12, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.name}</span>
          <button type="button" onClick={() => { setFile(null); setStatus(null) }}
            style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', padding: 0 }}>
            <X size={12} />
          </button>
        </div>
      ) : (
        <button type="button" className="btn btn-ghost btn-sm" style={{ width: '100%' }}
          onClick={() => fileRef.current?.click()}>
          <Upload size={12} /> Selecionar arquivo
        </button>
      )}

      {/* Telegram ID para envio de teste */}
      {file && (
        <div style={{ display: 'flex', gap: 8 }}>
          <input className="input" placeholder="Seu Telegram ID (ex: 123456789)"
            value={telegramId} onChange={e => setTelegramId(e.target.value)}
            style={{ fontSize: 12 }} />
          <button type="button" className="btn btn-primary btn-sm"
            disabled={status === 'sending'} onClick={capture}
            style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
            {status === 'sending' ? 'Enviando…' : 'Capturar'}
          </button>
        </div>
      )}

      {/* Feedback */}
      {status === 'err' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--red)' }}>
          <AlertCircle size={11} /> {errMsg}
        </div>
      )}
      {!file && (
        <div style={{ fontSize: 11, color: 'var(--muted2)' }}>
          O arquivo será enviado via Telegram para capturar o file_id — use @userinfobot para descobrir seu ID
        </div>
      )}
    </div>
  )
}

// ── Card de uma etapa ─────────────────────────────────────────────────────────

function StepCard({ step, index, total, botId, bots, onChange, onRemove }) {
  const isText = !step.fileType || step.fileType === 'text'
  const color  = STEP_COLORS[index] || 'var(--muted)'

  function set(k, v) { onChange({ ...step, [k]: v }) }

  return (
    <div style={{
      border: `1px solid ${color}33`, borderRadius: 12,
      overflow: 'hidden', background: 'var(--bg2)',
    }}>
      {/* Cabeçalho */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '10px 14px',
        background: `${color}10`, borderBottom: `1px solid ${color}22`,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{
            width: 22, height: 22, borderRadius: '50%', background: color,
            color: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 11, fontWeight: 700,
          }}>{index + 1}</div>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>Etapa {index + 1}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <select className="select" value={step.fileType}
            onChange={e => set('fileType', e.target.value)}
            style={{ fontSize: 12, padding: '4px 28px 4px 8px', height: 28 }}>
            {FILE_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
          {total > 1 && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onRemove}
              style={{ padding: '4px 6px', color: 'var(--red)' }}>
              <Trash2 size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Corpo */}
      <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>

        {/* Arquivo com captura inline (para tipos não-texto) */}
        {!isText && (
          <div>
            <label className="label" style={{ marginBottom: 6 }}>
              Arquivo <span style={{ color: 'var(--red)', fontWeight: 700 }}>*</span>
            </label>
            <FileCapture
              step={step}
              botId={botId}
              bots={bots}
              onCapture={fid => set('fileUrl', fid)}
              onClear={() => set('fileUrl', '')}
            />
          </div>
        )}

        {/* Mensagem (texto) ou Legenda (mídia) */}
        <div>
          <label className="label">
            {isText ? 'Mensagem' : 'Legenda'}
            {isText && <span style={{ color: 'var(--red)', fontWeight: 700 }}> *</span>}
            {!isText && <span style={{ color: 'var(--muted2)', fontWeight: 400 }}> (opcional)</span>}
          </label>
          <MsgEditor
            value={isText ? step.message : step.caption}
            onChange={v => set(isText ? 'message' : 'caption', v)}
            placeholder={isText
              ? 'Texto da mensagem... Use {first_name} para personalizar'
              : 'Legenda opcional...'}
            minHeight={80}
          />
        </div>
      </div>
    </div>
  )
}

// ── Conector de delay entre etapas ────────────────────────────────────────────

function StepConnector({ delay, onChange }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, margin: '4px 0' }}>
      <ArrowDown size={13} color="var(--muted)" />
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input type="number" min="1" max="300" step="1" value={delay}
          onChange={e => onChange(Math.max(1, Math.min(300, parseInt(e.target.value) || 1)))}
          style={{
            width: 52, padding: '3px 6px', borderRadius: 6,
            border: '1px solid var(--border)', background: 'var(--bg3)',
            color: 'var(--text)', fontSize: 12, textAlign: 'center',
          }} />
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
  const [dispatching, setDispatching] = useState(false)
  const csvRef = useRef()

  useEffect(() => {
    api.listBots().then(d => {
      setBots(d.bots || [])
      if (d.bots?.length === 1) setBotId(d.bots[0].id)
    }).catch(() => {})
    api.listLists().then(d => setLists(d.lists || [])).catch(() => {})
  }, [])

  useEffect(() => { if (registerNew) registerNew(resetForm) }, [registerNew])

  function resetForm() {
    setSteps([EMPTY_STEP(0)])
    setCsvFile(null)
    setLeadsSource('csv')
    setListId('')
    setContactStatus('')
  }

  const selectedBot = bots.find(b => b.id === botId)

  function updateStep(idx, updated) {
    setSteps(prev => prev.map((s, i) => i === idx ? updated : s))
  }

  function addStep() {
    if (steps.length >= 3) return
    setSteps(prev => [...prev, EMPTY_STEP(prev.length)])
  }

  function removeStep(idx) {
    if (steps.length <= 1) return
    setSteps(prev => prev.filter((_, i) => i !== idx))
  }

  function updateDelay(afterIdx, delay) {
    setSteps(prev => prev.map((s, i) => i === afterIdx + 1 ? { ...s, delay } : s))
  }

  async function dispatch() {
    if (!botId) { toast('Selecione um bot', 'err'); return }
    if (leadsSource === 'csv' && !csvFile)  { toast('Selecione um CSV', 'err'); return }
    if (leadsSource === 'list' && !listId)  { toast('Selecione uma lista', 'err'); return }

    // Validação frontend espelhando o servidor
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i]
      const isText = !s.fileType || s.fileType === 'text'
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
        message:   s.fileType === 'text' || !s.fileType ? s.message  : '',
        fileUrl:   s.fileType !== 'text' && s.fileType  ? s.fileUrl  : '',
        caption:   s.fileType !== 'text' && s.fileType  ? s.caption  : '',
        parseMode: null,
        delay:     s.delay || 0,
      }))))
      if (leadsSource === 'csv' && csvFile)  fd.append('csv', csvFile)
      if (leadsSource === 'list')            fd.append('listId', listId)
      if (leadsSource === 'contacts')        fd.append('contactStatus', contactStatus)
      if (ratePerSecond)                     fd.append('ratePerSecond', ratePerSecond)

      const r = await api.createSequence(fd)
      toast(
        `Sequência disparada! ${r.total?.toLocaleString('pt-BR')} leads × ${r.steps} etapas = ${(r.total * r.steps)?.toLocaleString('pt-BR')} mensagens`,
        'ok'
      )
      resetForm()
    } catch (e) {
      toast(e.message, 'err')
    } finally {
      setDispatching(false)
    }
  }

  const defaultRate = getDefaultRate(steps[0]?.fileType)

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
                  <StepCard
                    step={step} index={idx} total={steps.length}
                    botId={botId} bots={bots}
                    onChange={updated => updateStep(idx, updated)}
                    onRemove={() => removeStep(idx)}
                  />
                  {idx < steps.length - 1 && (
                    <StepConnector
                      delay={steps[idx + 1].delay || 5}
                      onChange={delay => updateDelay(idx, delay)}
                    />
                  )}
                </div>
              ))}
            </div>

            {steps.length < 3 && (
              <button type="button" className="btn btn-ghost" onClick={addStep}
                style={{ width: '100%', marginTop: 14, borderStyle: 'dashed' }}>
                <Plus size={13} /> Adicionar etapa
              </button>
            )}
          </div>
        </div>

        {/* Coluna direita — configuração + disparo */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

          <div className="card">
            <div className="card-title">Configuração</div>
            <div style={{ marginBottom: 14 }}>
              <label className="label">Bot</label>
              <select className="select" value={botId} onChange={e => setBotId(e.target.value)}>
                <option value="">Selecione um bot</option>
                {bots.map(b => (
                  <option key={b.id} value={b.id}>{b.username ? `@${b.username}` : b.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Velocidade</label>
              <SpeedSlider fileType={steps[0]?.fileType} value={ratePerSecond ?? defaultRate} onChange={setRatePerSecond} />
            </div>
          </div>

          <div className="card">
            <div className="card-title" style={{ marginBottom: 12 }}>Leads</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
              {[['csv', 'CSV'], ['list', 'Lista'], ['contacts', 'Contatos']].map(([v, l]) => (
                <button key={v} type="button"
                  className={`btn ${leadsSource === v ? 'btn-primary' : 'btn-ghost'} btn-sm`}
                  onClick={() => setLeadsSource(v)}>{l}</button>
              ))}
            </div>

            {leadsSource === 'csv' && (
              <div>
                <input ref={csvRef} type="file" accept=".csv" style={{ display: 'none' }}
                  onChange={e => setCsvFile(e.target.files[0] || null)} />
                {csvFile ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderRadius: 8, background: 'var(--bg3)', border: '1px solid var(--border)' }}>
                    <FileText size={13} color="var(--accent)" />
                    <span style={{ fontSize: 12, flex: 1 }}>{csvFile.name}</span>
                    <button type="button" onClick={() => setCsvFile(null)}
                      style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer' }}>
                      <X size={13} />
                    </button>
                  </div>
                ) : (
                  <button type="button" className="btn btn-ghost" style={{ width: '100%' }}
                    onClick={() => csvRef.current?.click()}>
                    <Upload size={13} /> Selecionar CSV
                  </button>
                )}
              </div>
            )}

            {leadsSource === 'list' && (
              <select className="select" value={listId} onChange={e => setListId(e.target.value)}>
                <option value="">Selecione uma lista</option>
                {lists.map(l => (
                  <option key={l.id} value={l.id}>{l.name} ({Number(l.leads_count).toLocaleString('pt-BR')} leads)</option>
                ))}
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
                <div style={{ fontSize: 12, color: 'var(--red)', padding: '8px 0' }}>
                  Bot sem workspace vinculado. Edite o bot e defina o workspace.
                </div>
              )
            )}
          </div>

          <div className="card">
            {steps.length > 1 && (
              <div style={{
                padding: '10px 12px', borderRadius: 8, marginBottom: 14,
                background: 'rgba(99,179,237,.08)', border: '1px solid rgba(99,179,237,.2)',
                fontSize: 12, color: 'var(--accent)', lineHeight: 1.7,
              }}>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>Fluxo</div>
                {steps.map((s, i) => (
                  <div key={i}>
                    <span style={{ color: STEP_COLORS[i] }}>●</span>{' '}
                    Etapa {i + 1}: {FILE_TYPES.find(t => t.value === s.fileType)?.label}
                    {s.fileType === 'text' && s.message
                      ? ` — "${s.message.replace(/<[^>]+>/g, '').slice(0, 28)}${s.message.length > 28 ? '…' : ''}"`
                      : s.fileUrl ? ' ✓ file_id' : ''}
                    {i < steps.length - 1 && (
                      <div style={{ color: 'var(--muted)', paddingLeft: 14, fontSize: 11 }}>
                        ↓ {steps[i + 1].delay || 5}s
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <button type="button" className="btn btn-primary" style={{ width: '100%', gap: 8 }}
              disabled={dispatching} onClick={dispatch}>
              <Send size={14} />
              {dispatching
                ? 'Disparando...'
                : `Disparar sequência${steps.length > 1 ? ` (${steps.length} etapas)` : ''}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
