import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../lib/api'
import { Calendar, Plus, X, Trash2, RefreshCw, History, Zap, Image, FileText, Mic, Video, Eye, Clock, Copy, Pencil, Database, Pause, Play, BarChart2, CheckCircle, AlertCircle, Loader, StopCircle, BookTemplate, ChevronLeft, ChevronRight, Users } from 'lucide-react'
import { TestSender } from '../components/MessageEditor'
import { MessagePreviewModal } from './Campaigns'
import { SpeedSlider, getDefaultRate, getLimits } from '../components/SpeedSlider'
import { TemplatePickerModal } from './Templates'

function StatusBadge({ status }) {
  const map = {
    pending:        ['badge-yellow', 'Pendente'],
    fetching_leads: ['badge-blue',   'Buscando leads'],
    running:        ['badge-blue',   'Rodando'],
    paused:         ['badge-yellow', 'Pausado'],
    completed:      ['badge-green',  'Concluído'],
    done:           ['badge-green',  'Concluído'],
    canceled:       ['badge-gray',   'Cancelado'],
    failed:         ['badge-red',    'Falhou'],
  }
  const [cls, label] = map[status] || ['badge-gray', status]
  return <span className={`badge ${cls}`}>{label}</span>
}

function MsgEditor({ value, onChange, placeholder, minHeight = 90 }) {
  const ref = useRef()
  function wrap(open, close) {
    const el = ref.current; if (!el) return
    const s = el.selectionStart, e = el.selectionEnd, sel = el.value.slice(s, e)
    onChange(el.value.slice(0, s) + open + sel + close + el.value.slice(e))
    setTimeout(() => { el.focus(); el.selectionStart = s + open.length; el.selectionEnd = s + open.length + sel.length }, 0)
  }
  const btns = [
    { l: 'B',  o: '<b>',    c: '</b>',    s: { fontWeight: 700 } },
    { l: 'I',  o: '<i>',    c: '</i>',    s: { fontStyle: 'italic' } },
    { l: 'U',  o: '<u>',    c: '</u>',    s: { textDecoration: 'underline' } },
    { l: 'S',  o: '<s>',    c: '</s>',    s: { textDecoration: 'line-through' } },
    { l: '<>', o: '<code>', c: '</code>', s: { fontFamily: 'var(--mono)', fontSize: 11 } },
  ]
  return (
    <div style={{ borderRadius: 10, overflow: 'hidden', border: '1px solid var(--border)' }}>
      <div style={{ display: 'flex', gap: 2, padding: '5px 8px', background: 'var(--bg3)', borderBottom: '1px solid var(--border)' }}>
        {btns.map(b => (
          <button key={b.l} type="button"
            onMouseDown={e => { e.preventDefault(); wrap(b.o, b.c) }}
            style={{ ...b.s, background: 'transparent', border: 'none', borderRadius: 6, padding: '3px 7px', cursor: 'pointer', color: 'var(--muted)', fontSize: 12 }}
            onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg2)'; e.currentTarget.style.color = 'var(--text)' }}
            onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--muted)' }}
          >{b.l}</button>
        ))}
      </div>
      <textarea ref={ref} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
        style={{ width: '100%', minHeight, padding: '9px 12px', background: 'var(--bg2)', border: 'none', color: 'var(--text)', fontSize: 13, lineHeight: 1.6, outline: 'none', fontFamily: 'var(--font)', resize: 'vertical', boxSizing: 'border-box', display: 'block' }}
      />
    </div>
  )
}

function renderTelegramHtml(t) {
  if (!t) return ''
  return t.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/&lt;b&gt;(.*?)&lt;\/b&gt;/gs,'<strong>$1</strong>')
    .replace(/&lt;i&gt;(.*?)&lt;\/i&gt;/gs,'<em>$1</em>')
    .replace(/&lt;u&gt;(.*?)&lt;\/u&gt;/gs,'<u>$1</u>')
    .replace(/&lt;s&gt;(.*?)&lt;\/s&gt;/gs,'<s>$1</s>')
    .replace(/&lt;code&gt;(.*?)&lt;\/code&gt;/gs,'<code style="background:rgba(255,255,255,0.08);padding:1px 6px;border-radius:4px;font-family:var(--mono);font-size:12px">$1</code>')
    .replace(/\n/g,'<br/>')
}

function isHttpUrl(url) {
  return url && (url.startsWith('http://') || url.startsWith('https://'))
}

function MessagePreview({ type, message, buttons, fileUrl, selectedFile }) {
  const [objectUrl, setObjectUrl] = useState(null)

  // Cria e revoga objectUrl corretamente para evitar memory leak
  useEffect(() => {
    if (!selectedFile) { setObjectUrl(null); return }
    const url = URL.createObjectURL(selectedFile)
    setObjectUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [selectedFile])

  const mediaHttpUrl = objectUrl || (isHttpUrl(fileUrl) ? fileUrl : null)
  const hasFileId = !objectUrl && fileUrl && !isHttpUrl(fileUrl)
  const hasContent = message || mediaHttpUrl || hasFileId || (buttons && buttons.length > 0)

  const mediaIcon = {
    photo: <Image size={32} color="var(--muted)" />,
    video: <Video size={32} color="var(--muted)" />,
    video_note: <Video size={32} color="var(--muted)" />,
    audio: <Mic size={32} color="var(--muted)" />,
    voice: <Mic size={32} color="var(--muted)" />,
    document: <FileText size={32} color="var(--muted)" />,
  }

  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
        <Eye size={13} color="var(--muted)" />
        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Prévia</span>
      </div>
      <div style={{ background: 'var(--bg3)', borderRadius: 12, padding: '14px 12px', minHeight: 80, display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
        {!hasContent ? (
          <div style={{ width: '100%', textAlign: 'center', color: 'var(--muted2)', fontSize: 12, padding: '16px 0' }}>
            Preencha a mensagem para ver a prévia
          </div>
        ) : (
          <div style={{ maxWidth: '92%' }}>
            <div style={{ background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: '4px 14px 14px 14px', padding: message && !mediaHttpUrl && !hasFileId ? '8px 12px' : '6px', boxShadow: '0 1px 3px rgba(0,0,0,0.12)', minWidth: 80 }}>
              {(type !== 'text') && (
                <div style={{ borderRadius: 10, overflow: 'hidden', marginBottom: message ? 6 : 0, background: 'var(--bg3)', display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 90 }}>
                  {mediaHttpUrl && type === 'photo' && <img src={mediaHttpUrl} alt="preview" style={{ maxWidth: '100%', maxHeight: 200, display: 'block', borderRadius: 10 }} />}
                  {mediaHttpUrl && (type === 'video' || type === 'video_note') && <video src={mediaHttpUrl} style={{ maxWidth: '100%', maxHeight: 200, borderRadius: 10 }} controls={false} muted />}
                  {mediaHttpUrl && (type === 'audio' || type === 'voice') && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', width: '100%' }}>
                      <Mic size={18} color="var(--accent)" />
                      <div style={{ flex: 1, height: 3, background: 'var(--border)', borderRadius: 4 }}>
                        <div style={{ width: '35%', height: '100%', background: 'var(--accent)', borderRadius: 4 }} />
                      </div>
                      <span style={{ fontSize: 11, color: 'var(--muted)' }}>0:00</span>
                    </div>
                  )}
                  {mediaHttpUrl && type === 'document' && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', width: '100%' }}>
                      <FileText size={20} color="var(--accent)" />
                      <span style={{ fontSize: 12, color: 'var(--text)', wordBreak: 'break-all' }}>{selectedFile ? selectedFile.name : 'documento'}</span>
                    </div>
                  )}
                  {hasFileId && (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: 16 }}>
                      {mediaIcon[type] || <Image size={32} color="var(--muted)" />}
                      <span style={{ fontSize: 11, color: 'var(--muted)', fontFamily: 'var(--mono)', wordBreak: 'break-all', textAlign: 'center', maxWidth: 200 }}>
                        {fileUrl.slice(0, 36)}…
                      </span>
                      <span style={{ fontSize: 10, color: 'var(--muted2)' }}>file_id capturado ✓</span>
                    </div>
                  )}
                  {!mediaHttpUrl && !hasFileId && (
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: 20, opacity: 0.5 }}>
                      {mediaIcon[type] || <Image size={32} color="var(--muted)" />}
                      <span style={{ fontSize: 11, color: 'var(--muted)' }}>Sem arquivo</span>
                    </div>
                  )}
                </div>
              )}
              {message && (
                <div
                  style={{ fontSize: 13, color: 'var(--text)', lineHeight: 1.55, wordBreak: 'break-word', padding: type !== 'text' ? '4px 6px 2px' : 0 }}
                  dangerouslySetInnerHTML={{ __html: renderTelegramHtml(message) }}
                />
              )}
              <div style={{ textAlign: 'right', fontSize: 10, color: 'var(--muted2)', marginTop: 4, paddingRight: 2 }}>
                {new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} ✓✓
              </div>
            </div>
            {buttons && buttons.filter(b => b.text).length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4, width: '100%' }}>
                {buttons.filter(b => b.text).map((b, i) => (
                  <div key={i} style={{ background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 8, padding: '6px 12px', fontSize: 12, color: 'var(--accent)', textAlign: 'center', fontWeight: 500 }}>
                    {b.text}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// ── Monitor Modal ──────────────────────────────────────────────────────────────
function MonitorModal({ schedule, onClose, onCanceled, toast }) {
  const campaignId = schedule.campaign_id
  const [stats, setStats]     = useState(null)
  const [loading, setLoading] = useState(false)
  const [waitingStart, setWaitingStart] = useState(!campaignId)
  const intervalRef           = useRef(null)

  const fetchStats = useCallback(async () => {
    if (!campaignId) return
    try {
      const d = await api.getCampaignStatus(campaignId)
      setStats(d)
      setWaitingStart(false)
    } catch {
      // silencia erros de poll
    }
  }, [campaignId])

  // Poll rápido (3s) enquanto running/paused, mais lento quando aguardando início
  useEffect(() => {
    fetchStats()
    intervalRef.current = setInterval(fetchStats, 3000)
    return () => clearInterval(intervalRef.current)
  }, [fetchStats])

  // Para o poll quando concluído/cancelado/falhou
  useEffect(() => {
    if (stats && !['running', 'paused'].includes(stats.status)) {
      clearInterval(intervalRef.current)
    }
  }, [stats])

  async function handlePause() {
    setLoading(true)
    try {
      await api.pauseCampaign(campaignId)
      toast('Disparo pausado', 'ok')
      await fetchStats()
    } catch (e) { toast(e.message, 'err') }
    finally { setLoading(false) }
  }

  async function handleResume() {
    setLoading(true)
    try {
      await api.resumeCampaign(campaignId)
      toast('Disparo retomado', 'ok')
      await fetchStats()
    } catch (e) { toast(e.message, 'err') }
    finally { setLoading(false) }
  }

  async function handleCancel() {
    if (!confirm('Cancelar este disparo? Essa ação não pode ser desfeita.')) return
    setLoading(true)
    try {
      await api.cancelCampaign(campaignId)
      toast('Disparo cancelado', 'ok')
      onCanceled?.()
      onClose()
    } catch (e) { toast(e.message, 'err') }
    finally { setLoading(false) }
  }

  const isRunning = stats?.status === 'running'
  const isPaused  = stats?.status === 'paused'
  const isDone    = stats && !isRunning && !isPaused

  const sent     = stats?.sent     ?? 0
  const failed   = stats?.failed   ?? 0
  const canceled = stats?.canceled ?? 0
  const total    = stats?.total    ?? schedule.leads_count ?? 0
  const progress = stats?.progress ?? (total > 0 ? Math.round(((sent + failed + canceled) / total) * 100) : 0)
  const rate     = stats?.eta?.currentRate ?? 0
  const eta      = stats?.eta?.formatted ?? '—'
  const failRate = (sent + failed) > 0 ? ((failed / (sent + failed)) * 100).toFixed(1) : '0.0'
  const barColor = isPaused ? 'var(--warning, #f59e0b)' : isDone ? 'var(--success, #22c55e)' : 'var(--accent)'

  return createPortal(
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 520, width: '100%' }}>

        {/* Header */}
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BarChart2 size={15} color="var(--accent)" />
            <span className="modal-title">Monitor de disparo</span>
            {schedule.label && (
              <span style={{ fontSize: 11, padding: '2px 8px', background: 'var(--bg3)', borderRadius: 6, color: 'var(--muted)' }}>
                {schedule.label}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {stats && <StatusBadge status={stats.status} />}
            {!stats && !waitingStart && <Loader size={13} style={{ animation: 'spin 1s linear infinite', color: 'var(--muted)' }} />}
            <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} /></button>
          </div>
        </div>

        <div style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 20 }}>

          {/* Aguardando início do worker */}
          {!campaignId && (
            <div style={{ padding: '16px 14px', background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.2)', borderRadius: 8, display: 'flex', alignItems: 'center', gap: 10 }}>
              <Loader size={14} style={{ animation: 'spin 1s linear infinite', color: '#f59e0b', flexShrink: 0 }} />
              <span style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.5 }}>
                Aguardando o worker iniciar o disparo…
              </span>
            </div>
          )}

          {/* Aguardando stats chegarem (campaign_id existe mas stats ainda null) */}
          {campaignId && !stats && (
            <div style={{ padding: '16px 14px', background: 'var(--bg3)', borderRadius: 8, display: 'flex', alignItems: 'center', gap: 10 }}>
              <Loader size={14} style={{ animation: 'spin 1s linear infinite', color: 'var(--accent)', flexShrink: 0 }} />
              <span style={{ fontSize: 13, color: 'var(--muted)' }}>Carregando estatísticas…</span>
            </div>
          )}

          {/* Barra de progresso */}
          {stats && (
            <>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>Progresso</span>
                  <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent)', fontFamily: 'var(--mono)' }}>{progress}%</span>
                </div>
                <div style={{ height: 10, background: 'var(--bg3)', borderRadius: 99, overflow: 'hidden' }}>
                  <div style={{
                    height: '100%',
                    width: `${progress}%`,
                    background: barColor,
                    borderRadius: 99,
                    transition: 'width 0.6s ease',
                  }} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 5, fontSize: 11, color: 'var(--muted)' }}>
                  <span>{(sent + failed + canceled).toLocaleString('pt-BR')} / {total.toLocaleString('pt-BR')} processados</span>
                  {!isDone && isRunning && (
                    <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <Loader size={10} style={{ animation: 'spin 1s linear infinite' }} />
                      {rate.toFixed(1)} msg/s
                    </span>
                  )}
                  {isPaused && <span style={{ color: 'var(--warning, #f59e0b)' }}>⏸ Pausado</span>}
                </div>
              </div>

              {/* Cards de stats */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                <div style={{ background: 'var(--bg3)', borderRadius: 10, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <CheckCircle size={13} color="#22c55e" />
                    <span style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Enviados</span>
                  </div>
                  <span style={{ fontSize: 22, fontWeight: 700, color: '#22c55e', fontFamily: 'var(--mono)' }}>
                    {sent.toLocaleString('pt-BR')}
                  </span>
                </div>
                <div style={{ background: 'var(--bg3)', borderRadius: 10, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <AlertCircle size={13} color="#ef4444" />
                    <span style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Falhas</span>
                  </div>
                  <span style={{ fontSize: 22, fontWeight: 700, color: '#ef4444', fontFamily: 'var(--mono)' }}>
                    {failed.toLocaleString('pt-BR')}
                  </span>
                  {failed > 0 && (
                    <span style={{ fontSize: 10, color: 'var(--muted)' }}>{failRate}% da taxa</span>
                  )}
                </div>
                <div style={{ background: 'var(--bg3)', borderRadius: 10, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Clock size={13} color="var(--muted)" />
                    <span style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>ETA</span>
                  </div>
                  <span style={{ fontSize: 18, fontWeight: 700, color: 'var(--text)', fontFamily: 'var(--mono)' }}>
                    {isDone ? '—' : eta}
                  </span>
                  {!isDone && isRunning && stats?.eta?.estimatedFinishAt && (
                    <span style={{ fontSize: 10, color: 'var(--muted)' }}>
                      {new Date(stats.eta.estimatedFinishAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  )}
                </div>
              </div>

              {/* Mensagem de conclusão */}
              {isDone && (
                <div style={{
                  padding: '12px 14px',
                  background: stats.status === 'canceled' ? 'rgba(107,114,128,0.1)' : stats.status === 'completed' ? 'rgba(34,197,94,0.08)' : 'rgba(239,68,68,0.08)',
                  border: `1px solid ${stats.status === 'canceled' ? 'rgba(107,114,128,0.2)' : stats.status === 'completed' ? 'rgba(34,197,94,0.2)' : 'rgba(239,68,68,0.2)'}`,
                  borderRadius: 8,
                  fontSize: 13,
                  color: 'var(--muted)',
                }}>
                  {stats.status === 'completed' ? '✅ Disparo concluído com sucesso.' : stats.status === 'canceled' ? '⛔ Disparo cancelado.' : '❌ Disparo finalizado com falha.'}
                </div>
              )}
            </>
          )}

          {/* Info do bot/campanha — sempre visível */}
          <div style={{ background: 'var(--bg3)', borderRadius: 10, padding: '10px 14px', display: 'flex', gap: 20, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontSize: 10, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 2 }}>Bot</div>
              <div style={{ fontSize: 12, color: 'var(--accent)', fontFamily: 'var(--mono)' }}>
                {schedule.bot_username ? `@${schedule.bot_username}` : '—'}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 10, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 2 }}>Total de leads</div>
              <div style={{ fontSize: 12, color: 'var(--text)', fontFamily: 'var(--mono)' }}>
                {total.toLocaleString('pt-BR')}
              </div>
            </div>
            {campaignId && (
              <div>
                <div style={{ fontSize: 10, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 2 }}>Campaign ID</div>
                <div style={{ fontSize: 11, color: 'var(--muted)', fontFamily: 'var(--mono)' }}>
                  {campaignId.slice(0, 12)}…
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose}>Fechar</button>
          {campaignId && (isRunning || isPaused) && (
            <>
              {isRunning ? (
                <button className="btn btn-ghost" onClick={handlePause} disabled={loading} style={{ color: 'var(--warning, #f59e0b)', borderColor: 'rgba(245,158,11,0.3)' }}>
                  <Pause size={13} /> Pausar
                </button>
              ) : (
                <button className="btn btn-ghost" onClick={handleResume} disabled={loading} style={{ color: '#22c55e', borderColor: 'rgba(34,197,94,0.3)' }}>
                  <Play size={13} /> Retomar
                </button>
              )}
              <button className="btn btn-danger btn-sm" onClick={handleCancel} disabled={loading}>
                <StopCircle size={13} /> Cancelar disparo
              </button>
            </>
          )}
        </div>

      </div>
    </div>,
    document.body
  )
}

function DelayModal({ schedule, onClose, onSave, toast }) {
  const [minutes, setMinutes] = useState(String(schedule.delay_minutes || 0))
  const [saving, setSaving]   = useState(false)

  async function save() {
    const mins = parseInt(minutes)
    if (isNaN(mins) || mins < 0) { toast('Valor inválido', 'err'); return }
    setSaving(true)
    try {
      await api.updateScheduled(schedule.id, { delay_minutes: mins })
      toast('Delay atualizado', 'ok')
      onSave(mins)
      onClose()
    } catch (e) { toast(e.message, 'err') }
    finally { setSaving(false) }
  }

  return createPortal(
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 360 }}>
        <div className="modal-header">
          <span className="modal-title">Delay do agendamento</span>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} /></button>
        </div>
        <div style={{ padding: '20px 24px' }}>
          <p style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 16, lineHeight: 1.5 }}>
            Minutos a aguardar <strong>após o horário agendado</strong> antes de iniciar o disparo.
            Útil para atrasar um agendamento já criado sem precisar editá-lo.
          </p>
          <div className="form-group">
            <label className="label">Minutos de delay</label>
            <input className="input" type="number" min="0" step="1" value={minutes} onChange={e => setMinutes(e.target.value)} autoFocus />
          </div>
          {parseInt(minutes) > 0 && (
            <div style={{ fontSize: 12, color: 'var(--accent)', marginTop: -8, marginBottom: 8 }}>
              Disparará {parseInt(minutes)} min após o horário agendado
            </div>
          )}
        </div>
        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Salvando...' : 'Salvar'}</button>
        </div>
      </div>
    </div>,
    document.body
  )
}

function EditMessageModal({ schedule, bots, onClose, onSave, toast }) {
  const [message, setMessage] = useState(schedule.message || '')
  const [buttons, setButtons] = useState(() => {
    try { return typeof schedule.buttons === 'string' ? JSON.parse(schedule.buttons) : (schedule.buttons || []) }
    catch { return [] }
  })
  const [saving, setSaving] = useState(false)

  const fileType = schedule.type || schedule.file_type || 'text'

  const addBtn    = ()        => setButtons(b => b.length < 3 ? [...b, { text: '', type: 'url', value: '' }] : b)
  const removeBtn = i         => setButtons(b => b.filter((_, j) => j !== i))
  const setBtn    = (i, k, v) => setButtons(b => b.map((x, j) => j === i ? { ...x, [k]: v } : x))

  async function save() {
    setSaving(true)
    try {
      const vb = buttons.filter(b => b.text && b.value)
      await api.updateScheduled(schedule.id, {
        message,
        buttons: vb.length ? JSON.stringify(vb) : '[]',
      })
      toast('Mensagem atualizada', 'ok')
      onSave({ message, buttons: vb })
      onClose()
    } catch (e) { toast(e.message, 'err') }
    finally { setSaving(false) }
  }

  return createPortal(
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 580, width: '100%' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Pencil size={15} color="var(--accent)" />
            <span className="modal-title">Editar mensagem</span>
            {schedule.label && (
              <span style={{ fontSize: 11, padding: '2px 8px', background: 'var(--bg3)', borderRadius: 6, color: 'var(--muted)' }}>
                {schedule.label}
              </span>
            )}
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} /></button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 0 }}>
          <div style={{ padding: '20px 20px', borderRight: '1px solid var(--border)' }}>
            <div className="form-group">
              <label className="label">{fileType === 'text' ? 'Mensagem' : 'Legenda'}</label>
              <MsgEditor
                value={message}
                onChange={setMessage}
                placeholder="Texto da mensagem..."
                minHeight={140}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span className="label" style={{ margin: 0 }}>Botões inline</span>
              {buttons.length < 3 && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={addBtn}>+ Botão</button>
              )}
            </div>
            {buttons.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--muted2)', marginBottom: 8 }}>Nenhum botão</div>
            ) : buttons.map((b, i) => (
              <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 76px 1fr 28px', gap: 5, marginBottom: 6 }}>
                <input className="input" placeholder="Texto" value={b.text} onChange={e => setBtn(i, 'text', e.target.value)} />
                <select className="select" value={b.type} onChange={e => setBtn(i, 'type', e.target.value)}>
                  <option value="url">URL</option>
                  <option value="start">START</option>
                </select>
                <input className="input" placeholder={b.type === 'url' ? 'https://...' : 'param'} value={b.value} onChange={e => setBtn(i, 'value', e.target.value)} />
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeBtn(i)} style={{ padding: '0 6px' }}><X size={11} /></button>
              </div>
            ))}

            <div style={{ marginTop: 12, padding: '10px 12px', background: 'rgba(245,158,11,0.07)', border: '1px solid rgba(245,158,11,0.2)', borderRadius: 8, fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 }}>
              ⚠️ Apenas a mensagem e os botões são alterados. Bot, leads e horário permanecem os mesmos.
            </div>
          </div>

          <div style={{ padding: '20px 20px', background: 'var(--bg3)' }}>
            <MessagePreview
              type={fileType}
              message={message}
              buttons={buttons}
              fileUrl={schedule.file_url || ''}
            />
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? 'Salvando...' : <><Pencil size={13} /> Salvar mensagem</>}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}


// ── Helpers de calendário ─────────────────────────────────────────────────────
const CAL_MONTHS = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro']
const CAL_DOWS   = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb']

function calSameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

function calEventsForDay(list, day) {
  return list
    .filter(s => calSameDay(new Date(s.scheduled_at), day))
    .sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at))
}

// Paleta de cores para bots — 12 cores distintas e legíveis no tema escuro
const BOT_PALETTE = [
  { bg: 'rgba(59,130,246,0.15)',  color: '#60a5fa' }, // azul
  { bg: 'rgba(139,92,246,0.15)', color: '#a78bfa' }, // roxo
  { bg: 'rgba(16,185,129,0.15)', color: '#34d399' }, // verde
  { bg: 'rgba(245,158,11,0.15)', color: '#fbbf24' }, // amarelo
  { bg: 'rgba(239,68,68,0.15)',  color: '#f87171' }, // vermelho
  { bg: 'rgba(20,184,166,0.15)', color: '#2dd4bf' }, // teal
  { bg: 'rgba(249,115,22,0.15)', color: '#fb923c' }, // laranja
  { bg: 'rgba(236,72,153,0.15)', color: '#f472b6' }, // rosa
  { bg: 'rgba(99,102,241,0.15)', color: '#818cf8' }, // indigo
  { bg: 'rgba(234,179,8,0.15)',  color: '#facc15' }, // ouro
  { bg: 'rgba(6,182,212,0.15)',  color: '#22d3ee' }, // ciano
  { bg: 'rgba(168,85,247,0.15)', color: '#c084fc' }, // violeta
]

function botColorIndex(botId) {
  if (!botId) return 0
  let hash = 0
  for (let i = 0; i < botId.length; i++) hash = (hash * 31 + botId.charCodeAt(i)) >>> 0
  return hash % BOT_PALETTE.length
}

function hexToRgba(hex, alpha) {
  const r = parseInt(hex.slice(1,3),16)
  const g = parseInt(hex.slice(3,5),16)
  const b = parseInt(hex.slice(5,7),16)
  return `rgba(${r},${g},${b},${alpha})`
}

function calChipStyle(s) {
  const customColor = s._botColor
  const palette = BOT_PALETTE[botColorIndex(s.bot_id)]
  const color = customColor || palette.color

  if (s._projected) {
    return {
      background: 'transparent',
      color,
      border: `1.5px dashed ${color}`,
      opacity: 0.7,
    }
  }
  if (s.status === 'running' || s.status === 'fetching_leads')
    return { background: '#10b981', color: '#000', border: 'none' }
  if (s.status === 'paused')
    return { background: '#f59e0b', color: '#000', border: 'none' }
  return { background: color, color: '#000', border: 'none' }
}
function calStatusIcon(s) {
  if (s.status === 'running' || s.status === 'fetching_leads') return '▶'
  if (s.status === 'paused') return '⏸'
  if (s.is_recurring) return '↺'
  return '●'
}

function fmt2(iso) {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}
function projectOccurrences(list, windowStart, windowEnd) {
  const projected = []
  const MAX_MS = 90 * 86400 * 1000
  const recurringItems = list.filter(s =>
    s.is_recurring && s.status === 'pending' &&
    (s.recurrence_type === 'daily' || s.recurrence_type === 'weekly')
  )
  for (const s of recurringItems) {
    const endDate  = s.recurrence_end_date ? new Date(s.recurrence_end_date) : null
    const hardStop = new Date(Math.min(windowEnd.getTime(), Date.now() + MAX_MS))
    const timeStr  = s.recurrence_time || `${String(new Date(s.scheduled_at).getUTCHours()).padStart(2,'0')}:${String(new Date(s.scheduled_at).getUTCMinutes()).padStart(2,'0')}`
  const [h, m]   = timeStr.split(':').map(Number)
    let cursor = new Date(s.scheduled_at)
    let safety = 0
    while (cursor <= hardStop && safety < 400) {
      safety++
      let next
      if (s.recurrence_type === 'daily') {
        next = new Date(cursor); next.setDate(next.getDate() + 1); next.setHours(h, m, 0, 0)
      } else {
        // Normaliza recurrence_days — pode vir como strings do banco ("1","2") ou números
        const days = (s.recurrence_days || []).map(d => parseInt(String(d), 10)).filter(d => !isNaN(d))
        if (!days.length) break
        for (let i = 1; i <= 7; i++) {
          const c = new Date(cursor); c.setDate(cursor.getDate() + i); c.setHours(h, m, 0, 0)
          if (days.includes(c.getDay())) { next = c; break }
        }
      }
      if (!next) break
      if (endDate && next >= endDate) break
      if (next > hardStop) break
      if (next >= windowStart && next <= windowEnd) {
        projected.push({ ...s, id: `proj_${s.id}_${next.getTime()}`, scheduled_at: next.toISOString(), _projected: true, _parentId: s.recurring_parent_id || s.id })
      }
      cursor = next
    }
  }
  return projected
}

function CalDetailPanel({ s, onClose, onMonitor, onPreview, onEdit, onDelay, onDuplicate, onCancelOne, onCancelSeries, onSkipOccurrence }) {
  if (!s) return null
  const isProjected = !!s._projected
  if (!s) return null
  if (isProjected) return (
    <div style={{ marginTop: 10, background: 'var(--surface, var(--bg2))', border: '1px dashed var(--border)', borderRadius: 10, padding: '14px 16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontWeight: 600, fontSize: 14, color: 'var(--text)' }}>{s.label || '—'}</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <span style={{ fontSize: 11, color: 'var(--muted)', background: 'var(--bg3)', padding: '2px 8px', borderRadius: 99 }}>↺ Ocorrência prevista</span>
            <span className="badge badge-blue">{s.recurrence_type === 'weekly' ? 'Semanal' : 'Diário'}</span>
          </div>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={13} /></button>
      </div>
      <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 14 }}>
        <span style={{ marginRight: 6 }}>🕐</span>{new Date(s.scheduled_at).toLocaleString('pt-BR')}
      </div>
      <button className="btn btn-warning btn-sm" onClick={() => onSkipOccurrence(s._parentId, s.scheduled_at)} style={{ gap: 4 }}>
        <X size={11} /> Pular esta ocorrência
      </button>
    </div>
  )
  const isActive = s.status === 'running' || s.status === 'paused' || s.status === 'fetching_leads'
  return (
    <div style={{ marginTop: 10, background: 'var(--surface, var(--bg2))', border: '1px solid var(--border)', borderRadius: 10, padding: '14px 16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontWeight: 600, fontSize: 14, color: 'var(--text)' }}>{s.label || '—'}</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <StatusBadge status={s.status} />
            {s.is_recurring && <span className="badge badge-blue">{s.recurrence_type === 'weekly' ? '↺ Semanal' : '↺ Diário'}</span>}
          </div>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={13} /></button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 20px', fontSize: 12, color: 'var(--muted)', marginBottom: 14 }}>
        <div><span style={{ marginRight: 6 }}>🤖</span><span style={{ color: 'var(--accent)' }}>{s.bot_username ? `@${s.bot_username}` : '—'}</span></div>
        <div><span style={{ marginRight: 6 }}>🕐</span>{new Date(s.scheduled_at).toLocaleString('pt-BR')}</div>
        <div><span style={{ marginRight: 6 }}>📎</span><span className="badge badge-gray" style={{ fontSize: 11 }}>{s.type}</span></div>
        {s.delay_minutes > 0 && <div><span style={{ marginRight: 6 }}>⏱</span>delay +{s.delay_minutes}min</div>}
        {s.leads_count > 0 && <div><span style={{ marginRight: 6 }}>👥</span>{Number(s.leads_count).toLocaleString('pt-BR')} leads</div>}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {isActive && <button className="btn btn-ghost btn-sm" onClick={() => onMonitor(s)} style={{ color: s.status === 'paused' ? 'var(--warning, #f59e0b)' : 'var(--accent)' }}><BarChart2 size={12} /> Monitor</button>}
        <button className="btn btn-ghost btn-sm" onClick={() => onPreview(s)}><Eye size={12} /> Prévia</button>
        {s.status === 'pending' && <button className="btn btn-ghost btn-sm" onClick={() => onEdit(s)}><Pencil size={12} /> Editar</button>}
        <button className="btn btn-ghost btn-sm" onClick={() => onDelay(s)}><Clock size={12} /> Delay</button>
        <button className="btn btn-ghost btn-sm" onClick={() => onDuplicate(s)}><Copy size={12} /> Duplicar</button>
        {s.is_recurring && <button className="btn btn-ghost btn-sm" onClick={() => onCancelSeries(s.recurring_parent_id || s.id)}><RefreshCw size={11} /> Cancelar série</button>}
        <button className="btn btn-danger btn-sm" onClick={() => onCancelOne(s.id)}><Trash2 size={11} /> Cancelar</button>
      </div>
    </div>
  )
}

function ScheduleCalendar({
  list, bots, calView, setCalView, calDate, setCalDate,
  calSelected, setCalSelected,
  onMonitor, onPreview, onEdit, onDelay, onDuplicate, onCancelOne, onCancelSeries, onSkipOccurrence,
}) {
  const today = new Date()
  const getWindow = () => {
    if (calView === 'month') {
      const s = new Date(calDate.getFullYear(), calDate.getMonth(), 1); s.setDate(1 - s.getDay())
      const e = new Date(calDate.getFullYear(), calDate.getMonth() + 1, 0); e.setDate(e.getDate() + (6 - e.getDay())); e.setHours(23,59,59,999)
      return [s, e]
    }
    const s = new Date(calDate); s.setDate(calDate.getDate() - calDate.getDay()); s.setHours(0,0,0,0)
    const e = new Date(s); e.setDate(s.getDate() + 6); e.setHours(23,59,59,999)
    return [s, e]
  }
  const [windowStart, windowEnd] = getWindow()
  const projections = projectOccurrences(list, windowStart, windowEnd)
  const realKeys = new Set(list.map(s => `${s.recurring_parent_id || s.id}_${new Date(s.scheduled_at).toDateString()}`))
  const filteredProj = projections.filter(p => !realKeys.has(`${p._parentId}_${new Date(p.scheduled_at).toDateString()}`))
  // Enriquece eventos com a cor do bot (passada via prop)
  const enriched = (events) => events.map(s => ({
    ...s,
    _botColor: (bots || []).find(b => b.id === s.bot_id)?.color || null,
  }))
  const allEvents = enriched([...list, ...filteredProj])
  const selected = calSelected ? (allEvents.find(s => s.id === calSelected) || null) : null

  function navPrev() {
    const d = new Date(calDate)
    if (calView === 'month') d.setMonth(d.getMonth() - 1)
    else d.setDate(d.getDate() - 7)
    setCalDate(d)
  }
  function navNext() {
    const d = new Date(calDate)
    if (calView === 'month') d.setMonth(d.getMonth() + 1)
    else d.setDate(d.getDate() + 7)
    setCalDate(d)
  }
  function goToday() { setCalDate(new Date()) }

  function titleStr() {
    if (calView === 'month') return `${CAL_MONTHS[calDate.getMonth()]} ${calDate.getFullYear()}`
    const dow = calDate.getDay()
    const ws  = new Date(calDate); ws.setDate(calDate.getDate() - dow)
    const we  = new Date(ws);      we.setDate(ws.getDate() + 6)
    const fmt = d => `${d.getDate()} ${CAL_MONTHS[d.getMonth()].slice(0,3)}`
    return `${fmt(ws)} – ${fmt(we)} ${calDate.getFullYear()}`
  }

  function MonthView() {
    const year  = calDate.getFullYear()
    const month = calDate.getMonth()
    const firstDow = new Date(year, month, 1).getDay()
    const days = []
    for (let i = 0; i < 42; i++) {
      const d = new Date(year, month, 1 - firstDow + i)
      days.push(d)
    }
    return (
      <div style={{ border: '1px solid var(--border)', borderRadius: 10, overflow: 'hidden' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', background: 'var(--bg3)' }}>
          {CAL_DOWS.map(d => (
            <div key={d} style={{ padding: '7px 4px', textAlign: 'center', fontSize: 11, fontWeight: 500, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.04em', borderBottom: '1px solid var(--border)' }}>{d}</div>
          ))}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 1, background: 'var(--border)' }}>
          {days.map((day, i) => {
            const isOther = day.getMonth() !== month
            const isToday = calSameDay(day, today)
            const events  = calEventsForDay(allEvents, day)
            return (
              <div key={i} style={{ background: isToday ? 'rgba(59,130,246,0.06)' : 'var(--bg)', minHeight: 110, padding: 6 }}>
                <div style={{ fontSize: 12, marginBottom: 4, width: 20, height: 20, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '50%', background: isToday ? 'var(--accent)' : 'transparent', color: isToday ? '#fff' : isOther ? 'var(--muted2)' : 'var(--text)' }}>{day.getDate()}</div>
                {events.map(s => (
                  <div key={s.id} onClick={() => setCalSelected(calSelected === s.id ? null : s.id)}
                    style={{
                      ...calChipStyle(s),
                      borderRadius: 5,
                      padding: '5px 8px',
                      fontSize: 12,
                      fontWeight: 700,
                      marginBottom: 4,
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      outline: calSelected === s.id ? '3px solid white' : 'none',
                      outlineOffset: 1,
                      boxShadow: s._projected ? 'none' : '0 2px 6px rgba(0,0,0,0.6)',
                    }}
                    title={s._projected ? `${s.label} (previsto)` : s.label}
                  >
                    <span style={{ flexShrink: 0 }}>{calStatusIcon(s)}</span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: s._projected ? 400 : 600 }}>{fmt2(s.scheduled_at)} {s.label}</span>
                  </div>
                ))}
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  function WeekView() {
    const dow  = calDate.getDay()
    const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(calDate); d.setDate(calDate.getDate() - dow + i); return d })
    const hours = Array.from({ length: 17 }, (_, i) => i + 6)
    return (
      <div style={{ border: '1px solid var(--border)', borderRadius: 10, overflow: 'hidden' }}>
        <div style={{ display: 'grid', gridTemplateColumns: '44px repeat(7, 1fr)', background: 'var(--bg3)', borderBottom: '1px solid var(--border)' }}>
          <div />
          {days.map((d, i) => {
            const isT = calSameDay(d, today)
            return <div key={i} style={{ padding: '7px 4px', textAlign: 'center', fontSize: 11, fontWeight: isT ? 600 : 400, color: isT ? 'var(--accent)' : 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.04em' }}>{CAL_DOWS[d.getDay()]} {d.getDate()}</div>
          })}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '44px repeat(7, 1fr)' }}>
          <div style={{ borderRight: '1px solid var(--border)' }}>
            {hours.map(h => <div key={h} style={{ height: 48, padding: '3px 6px', fontSize: 10, color: 'var(--muted2)', borderBottom: '1px solid var(--border)' }}>{String(h).padStart(2,'0')}h</div>)}
          </div>
          {days.map((day, di) => {
            const isT = calSameDay(day, today)
            const evs = calEventsForDay(allEvents, day).filter(s => {
              const h = new Date(s.scheduled_at).getHours()
              return h >= 6 && h < 23
            })

            // Detecta colisões e distribui horizontalmente
            // Agrupa eventos que ocorrem no mesmo horário (mesma hora)
            const groups = []
            evs.forEach(s => {
              const sd = new Date(s.scheduled_at)
              const slotKey = `${sd.getHours()}:${sd.getMinutes()}`
              const existing = groups.find(g => g.key === slotKey)
              if (existing) existing.items.push(s)
              else groups.push({ key: slotKey, items: [s] })
            })

            return (
              <div key={di} style={{ position: 'relative', borderRight: di < 6 ? '1px solid var(--border)' : 'none', background: isT ? 'rgba(59,130,246,0.04)' : 'transparent' }}>
                {hours.map(h => <div key={h} style={{ height: 48, borderBottom: '1px solid var(--border)' }} />)}
                {groups.map(({ items }) =>
                  items.map((s, idx) => {
                    const sd  = new Date(s.scheduled_at)
                    const h   = sd.getHours(); const m = sd.getMinutes()
                    const top = (h - 6) * 48 + (m / 60) * 48
                    const n   = items.length
                    const w   = Math.floor(100 / n)
                    const left  = `calc(${idx * w}% + 2px)`
                    const right = idx === n - 1 ? '2px' : `calc(${100 - (idx + 1) * w}% + 2px)`
                    return (
                      <div
                        key={s.id}
                        onClick={() => setCalSelected(calSelected === s.id ? null : s.id)}
                        style={{
                          position: 'absolute', top,
                          left, right,
                          height: 42,
                          borderRadius: 5,
                          padding: '3px 5px',
                          fontSize: n > 2 ? 10 : 11,
                          fontWeight: 600,
                          cursor: 'pointer',
                          overflow: 'hidden',
                          zIndex: calSelected === s.id ? 10 : 1,
                          outline: calSelected === s.id ? '2px solid white' : 'none',
                          outlineOffset: 1,
                          boxShadow: s._projected ? 'none' : '0 2px 6px rgba(0,0,0,0.5)',
                          ...calChipStyle(s),
                        }}
                        title={s._projected ? `${s.label} (previsto)` : s.label}
                      >
                        <div style={{ fontWeight: 700, fontSize: 10 }}>{fmt2(s.scheduled_at)}</div>
                        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.label}</div>
                      </div>
                    )
                  })
                )}
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {[...new Map(list.map(s => [s.bot_id, s])).values()].map(s => {
            const botColor = (bots || []).find(b => b.id === s.bot_id)?.color
            const palette = BOT_PALETTE[botColorIndex(s.bot_id)]
            const color = botColor || palette.color
            const bg = botColor ? hexToRgba(botColor, 0.15) : palette.bg
            return (
              <div key={s.bot_id} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--muted)' }}>
                <div style={{ width: 10, height: 10, borderRadius: 3, background: bg, border: `1px solid ${color}` }} />
                <span style={{ color }}>@{s.bot_username || (s.bot_id || '').slice(0,8)}</span>
              </div>
            )
          })}
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--muted)', marginLeft: 4, paddingLeft: 8, borderLeft: '1px solid var(--border)' }}>
            <div style={{ width: 10, height: 10, borderRadius: 3, background: 'transparent', border: '1px dashed var(--muted)' }} />
            Previsto
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--muted)' }}>
            <div style={{ width: 10, height: 10, borderRadius: 3, background: 'rgba(16,185,129,0.15)', border: '2px solid rgba(16,185,129,0.4)' }} />
            Rodando
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button className="btn btn-ghost btn-sm" onClick={navPrev}><ChevronLeft size={13} /></button>
          <span style={{ fontSize: 13, fontWeight: 500, minWidth: 160, textAlign: 'center', color: 'var(--text)' }}>{titleStr()}</span>
          <button className="btn btn-ghost btn-sm" onClick={navNext}><ChevronRight size={13} /></button>
          <button className="btn btn-ghost btn-sm" onClick={goToday} style={{ fontSize: 11 }}>Hoje</button>
          <div style={{ display: 'flex', border: '1px solid var(--border)', borderRadius: 6, overflow: 'hidden', marginLeft: 4 }}>
            {['month','week'].map(v => (
              <button key={v} onClick={() => setCalView(v)} style={{ background: calView === v ? 'var(--bg3)' : 'transparent', border: 'none', padding: '4px 12px', fontSize: 12, cursor: 'pointer', color: calView === v ? 'var(--text)' : 'var(--muted)', fontWeight: calView === v ? 500 : 400 }}>{v === 'month' ? 'Mês' : 'Semana'}</button>
            ))}
          </div>
        </div>
      </div>
      {list.length === 0 ? (
        <div className="card"><div className="empty"><Calendar size={32} /><div className="empty-title">Nenhum agendamento ativo</div></div></div>
      ) : (
        <>
          {calView === 'month' ? <MonthView /> : <WeekView />}
          {selected && (
            <CalDetailPanel s={selected} onClose={() => setCalSelected(null)} onMonitor={onMonitor} onPreview={onPreview} onEdit={onEdit} onDelay={onDelay} onDuplicate={onDuplicate} onCancelOne={onCancelOne} onCancelSeries={onCancelSeries} onSkipOccurrence={onSkipOccurrence} />
          )}
        </>
      )}
    </div>
  )
}

export function Scheduled({ toast, registerNew }) {
  const [tab, setTab]         = useState('active')
  const [list, setList]       = useState([])
  const [history, setHistory] = useState([])
  const [bots, setBots]       = useState([])
  const [savedLists, setSavedLists] = useState([])
  const [modal, setModal]     = useState(false)
  const [loading, setLoading] = useState(false)
  const [selectedFile, setSelectedFile] = useState(null)
  const [delayTarget, setDelayTarget]   = useState(null)
  const [templatePicker, setTemplatePicker] = useState(false)
  const [previewItem, setPreviewItem]   = useState(null)
  const [editMsgTarget, setEditMsgTarget] = useState(null)
  const [monitorTarget, setMonitorTarget] = useState(null)
  const [calView, setCalView]   = useState('month')
  const [calDate, setCalDate]   = useState(new Date())
  const [calSelected, setCalSelected] = useState(null)
  const [contactsTotal, setContactsTotal]   = useState(null)
  const [contactsLoading, setContactsLoading] = useState(false)
  const fileRef    = useRef()
  const pollRef    = useRef()

  const initForm = {
    botId: '', label: '', type: 'text', message: '', fileUrl: '',
    scheduledAt: '',
    leadsSource: 'list', listId: '', contactStatus: '',
    isRecurring: false, recurrenceType: 'weekly', recurrenceTime: '',
    recurrenceDays: [], recurrenceEndDate: '',
  }
  const [form, setForm]         = useState(initForm)
  const [ratePerSecond, setRatePerSecond] = useState(getDefaultRate('text'))
  const [buttons, setButtons]   = useState([])
  const [csvFile, setCsvFile]   = useState(null)

  useEffect(() => {
    registerNew?.(openModal)
    return () => registerNew?.(null)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  async function loadList() {
    try {
      const d = await api.getScheduled()
      setList(d.scheduled || [])
    } catch {}
  }

  async function loadHistory() {
    try {
      const d = await api.getScheduledHistory(50)
      setHistory(d.history || [])
    } catch {}
  }

  // Poll adaptativo: 5s se tem itens ativos (running/paused/fetching_leads), 15s caso contrário
  useEffect(() => {
    api.listBots().then(d => setBots(d.bots || [])).catch(() => {})
    api.listLists().then(d => setSavedLists(d.lists || [])).catch(() => {})
    loadList()
    loadHistory()
  }, [])

  const prevListLengthRef = useRef(list.length)
  useEffect(() => {
    clearInterval(pollRef.current)
    const hasActive = list.some(s => ['running', 'paused', 'fetching_leads'].includes(s.status))
    const interval  = hasActive ? 5000 : 15000
    if (list.length < prevListLengthRef.current) loadHistory()
    prevListLengthRef.current = list.length
    pollRef.current = setInterval(async () => {
      await loadList()
    }, interval)
    return () => clearInterval(pollRef.current)
  }, [list])

  function setF(k, v) { setForm(f => ({ ...f, [k]: v })) }

  function handleTypeChange(newType) {
    setF('type', newType)
    setF('fileUrl', '')
    setSelectedFile(null)
    setRatePerSecond(getDefaultRate(newType))
  }

  function applyTemplate(tpl) {
    if (tpl.message)  setF('message', tpl.message)
    if (tpl.fileType) {
      handleTypeChange(tpl.fileType)
      if (tpl.fileUrl) setF('fileUrl', tpl.fileUrl)
    }
    if (tpl.buttons && tpl.buttons.length > 0) setButtons(tpl.buttons)
    setTemplatePicker(false)
    toast(`Template "${tpl.name}" aplicado`, 'ok')
  }

  async function fetchContactsTotal(status, botId) {
    const bot = bots.find(b => b.id === botId)
    if (!bot?.workspace_id) { setContactsTotal(null); return }
    setContactsLoading(true)
    try {
      const d = await api.countContacts(bot.workspace_id, status || null)
      setContactsTotal(d.ok ? d.count : null)
    } catch { setContactsTotal(null) }
    finally { setContactsLoading(false) }
  }

  function toggleDay(d) {
    setForm(f => ({ ...f, recurrenceDays: f.recurrenceDays.includes(d) ? f.recurrenceDays.filter(x => x !== d) : [...f.recurrenceDays, d] }))
  }

  const days = [{ v: '0', l: 'Dom' }, { v: '1', l: 'Seg' }, { v: '2', l: 'Ter' }, { v: '3', l: 'Qua' }, { v: '4', l: 'Qui' }, { v: '5', l: 'Sex' }, { v: '6', l: 'Sáb' }]

  function openModal() { setForm(initForm); setButtons([]); setCsvFile(null); setSelectedFile(null); setRatePerSecond(getDefaultRate('text')); setModal(true) }

  function duplicateSchedule(s) {
    const bot = bots.find(b => b.username === s.bot_username || b.token === s.bot_token)
    let parsedButtons = []
    try { parsedButtons = typeof s.buttons === 'string' ? JSON.parse(s.buttons) : (s.buttons || []) }
    catch { parsedButtons = [] }
    setForm({
      botId:             bot?.id || '',
      label:             s.label ? `${s.label} (cópia)` : '(cópia)',
      type:              s.type || s.file_type || 'text',
      message:           s.message || '',
      fileUrl:           s.file_url || '',
      scheduledAt:       '',
      leadsSource:       s.leads_source || 'csv',
      sheetsUrl:         s.sheets_url || '',
      sheetsTag:         s.sheets_tag || s.tag_filter || '',
      listId:            s.list_id || '',
      isRecurring:       s.is_recurring || false,
      recurrenceType:    s.recurrence_type || 'weekly',
      recurrenceTime:    s.recurrence_time || '',
      recurrenceDays:    s.recurrence_days || [],
      recurrenceEndDate: s.recurrence_end_date || '',
    })
    setButtons(parsedButtons)
    setCsvFile(null)
    setSelectedFile(null)
    setRatePerSecond(s.rate_per_sec || getDefaultRate(s.type || s.file_type || 'text'))
    setModal(true)
  }

  function handleEditMsgSave(id, updated) {
    setList(l => l.map(s => s.id === id ? { ...s, message: updated.message, buttons: updated.buttons } : s))
  }

  async function create(e) {
    e.preventDefault()
    if (form.leadsSource === 'list' && !form.listId) { toast('Selecione uma lista', 'err'); return }
    if (form.leadsSource === 'contacts' && !bots.find(b => b.id === form.botId)?.workspace_id) { toast('Bot sem workspace vinculado', 'err'); return }
    setLoading(true)
    try {
      const fd = new FormData()
      Object.entries(form).forEach(([k, v]) => {
        if (k === 'recurrenceDays') fd.append(k, JSON.stringify(v))
        else if (k === 'scheduledAt' && v) fd.append(k, new Date(v).toISOString())
        else if (typeof v === 'boolean') fd.append(k, String(v))
        else if (v !== '') fd.append(k, v)
      })
      fd.append('ratePerSecond', String(ratePerSecond))
      if (csvFile) fd.append('csv', csvFile)
      const vb = buttons.filter(b => b.text && b.value)
      if (vb.length) fd.append('buttons', JSON.stringify(vb))
      await api.createScheduled(fd)
      toast('Agendamento criado', 'ok')
      setModal(false); setForm(initForm); setButtons([]); setCsvFile(null); setSelectedFile(null); loadList()
    } catch (e) { toast(e.message, 'err') }
    finally { setLoading(false) }
  }

  async function cancelOne(id) {
    const item = list.find(s => s.id === id)
    const msg = item?.is_recurring
      ? 'Cancelar apenas esta ocorrência?\nPara cancelar toda a série use "Cancelar série".'
      : 'Cancelar este agendamento?'
    if (!confirm(msg)) return
    try { await api.cancelScheduled(id); toast('Cancelado', 'ok'); setCalSelected(null); loadList() } catch (e) { toast(e.message, 'err') }
  }
  async function cancelSeries(id) {
    if (!confirm('Cancelar toda a série?')) return
    try { await api.cancelSeries(id); toast('Série cancelada', 'ok'); loadList() } catch (e) { toast(e.message, 'err') }
  }

  async function skipOccurrence(parentId, scheduledAt) {
    if (!confirm(`Pular ocorrência de ${new Date(scheduledAt).toLocaleString('pt-BR')}?\nA série continua nas datas seguintes.`)) return
    try {
      await api.skipOccurrence(parentId, scheduledAt)
      toast('Ocorrência pulada', 'ok')
      setCalSelected(null)
      loadList()
    } catch (e) { toast(e.message, 'err') }
  }

  function updateDelayInList(id, mins) {
    setList(l => l.map(s => s.id === id ? { ...s, delay_minutes: mins } : s))
  }

  const addBtn    = ()        => setButtons(b => [...b, { text: '', type: 'url', value: '' }])
  const removeBtn = i         => setButtons(b => b.filter((_, j) => j !== i))
  const setBtn    = (i, k, v) => setButtons(b => b.map((x, j) => j === i ? { ...x, [k]: v } : x))

  const { min: rMin, max: rMax } = getLimits(form.type)
  const selectedList = savedLists.find(l => l.id === form.listId)

  const newScheduleModal = modal && createPortal(
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && setModal(false)}>
      <div className="modal modal-wide">
        <div className="modal-header">
          <span className="modal-title">Novo agendamento</span>
          <button className="btn btn-ghost btn-sm" onClick={() => setModal(false)}><X size={14} /></button>
        </div>

        <div className="modal-body" style={{ padding: 0 }}>
          <div className="sched-modal-grid" style={{ minHeight: 0 }}>
            <form id="sched-form" onSubmit={create} style={{ padding: '20px 20px' }}>

              <div className="sched-row-2">
                <div className="form-group">
                  <label className="label">Label / nome</label>
                  <input className="input" placeholder="Ex: Live segunda 22h" value={form.label} onChange={e => setF('label', e.target.value)} />
                </div>
                <div className="form-group">
                  <label className="label">Bot *</label>
                  <select className="select" value={form.botId} onChange={e => setF('botId', e.target.value)} required>
                    <option value="">Selecionar</option>
                    {bots.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </div>
              </div>

              <div className="sched-row-2">
                <div className="form-group">
                  <label className="label">Tipo de mensagem</label>
                  <select className="select" value={form.type} onChange={e => handleTypeChange(e.target.value)}>
                    <option value="text">Texto</option>
                    <option value="photo">Foto</option>
                    <option value="video">Vídeo</option>
                    <option value="audio">Áudio</option>
                    <option value="document">Documento</option>
                    <option value="video_note">Vídeo circular</option>
                    <option value="voice">Voz</option>
                  </select>
                </div>
                <div className="form-group">
                  <label className="label">Data e hora *</label>
                  <input className="input" type="datetime-local" value={form.scheduledAt} onChange={e => setF('scheduledAt', e.target.value)} required />
                </div>
              </div>

              <div className="form-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <label className="label" style={{ margin: 0 }}>Mensagem / Legenda</label>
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
                <MsgEditor value={form.message} onChange={v => setF('message', v)} placeholder="Texto da mensagem..." />
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span className="label" style={{ margin: 0 }}>Botões inline</span>
                {buttons.length < 3 && <button type="button" className="btn btn-ghost btn-sm" onClick={addBtn}>+ Botão</button>}
              </div>
              {buttons.length === 0
                ? <div style={{ fontSize: 12, color: 'var(--muted2)', marginBottom: 12 }}>Nenhum botão</div>
                : buttons.map((b, i) => (
                  <div key={i} className="sched-btn-row">
                    <input className="input" placeholder="Texto" value={b.text} onChange={e => setBtn(i, 'text', e.target.value)} />
                    <select className="select" value={b.type} onChange={e => setBtn(i, 'type', e.target.value)} style={{ minWidth: 76 }}>
                      <option value="url">URL</option>
                      <option value="start">START</option>
                    </select>
                    <input className="input" placeholder="https://..." value={b.value} onChange={e => setBtn(i, 'value', e.target.value)} />
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeBtn(i)} style={{ padding: '0 8px', flexShrink: 0 }}><X size={11} /></button>
                  </div>
                ))
              }

              <div className="divider" />

              {/* ── Fonte de leads ── */}
              <div className="form-group">
                <label className="label">Fonte de leads</label>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {[['list', 'Lista salva'], ['contacts', 'Contatos']].map(([v, l]) => (
                    <button key={v} type="button" className={`btn ${form.leadsSource === v ? 'btn-primary' : 'btn-ghost'} btn-sm`}
                      onClick={() => { setF('leadsSource', v); if (v === 'contacts') fetchContactsTotal(form.contactStatus, form.botId) }}>{l}</button>
                  ))}
                </div>
              </div>

              {form.leadsSource === 'csv' && (
                <div className="form-group">
                  <input ref={fileRef} type="file" accept=".csv" style={{ display: 'none' }} onChange={e => setCsvFile(e.target.files[0])} />
                  {csvFile ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 8 }}>
                      <span style={{ fontSize: 12, flex: 1, wordBreak: 'break-all' }}>{csvFile.name}</span>
                      <button type="button" onClick={() => setCsvFile(null)} style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', flexShrink: 0 }}><X size={12} /></button>
                    </div>
                  ) : (
                    <button type="button" className="btn btn-ghost w-full" style={{ justifyContent: 'center' }} onClick={() => fileRef.current.click()}>
                      <Plus size={13} /> Selecionar CSV
                    </button>
                  )}
                </div>
              )}

              {form.leadsSource === 'sheets' && (
                <div className="sched-row-2">
                  <div className="form-group">
                    <label className="label">URL da planilha</label>
                    <input className="input" placeholder="https://docs.google.com/..." value={form.sheetsUrl} onChange={e => setF('sheetsUrl', e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label className="label">Tag (filtro)</label>
                    <input className="input" placeholder="vip" value={form.sheetsTag} onChange={e => setF('sheetsTag', e.target.value)} />
                  </div>
                </div>
              )}

              {form.leadsSource === 'list' && (
                <div className="form-group">
                  {(() => {
                    const filteredLists = savedLists.filter(l => !l.bot_id || !form.botId || l.bot_id === form.botId)
                    return filteredLists.length === 0 ? (
                      <div style={{ fontSize: 13, color: 'var(--muted)', padding: '10px 0' }}>
                        {savedLists.length === 0
                          ? <>Nenhuma lista cadastrada. Crie uma em <strong>Listas</strong> primeiro.</>
                          : 'Nenhuma lista disponível para o bot selecionado.'}
                      </div>
                    ) : (
                      <>
                        <select
                          className="select"
                          value={form.listId}
                          onChange={e => setF('listId', e.target.value)}
                          required={form.leadsSource === 'list'}
                        >
                          <option value="">Selecionar lista…</option>
                          {filteredLists.map(l => (
                            <option key={l.id} value={l.id}>
                              {l.name} — {Number(l.leads_count || 0).toLocaleString('pt-BR')} leads
                            </option>
                          ))}
                        </select>
                        {selectedList && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 12, color: 'var(--accent)' }}>
                            <Database size={12} />
                            <span>{Number(selectedList.leads_count || 0).toLocaleString('pt-BR')} leads selecionados</span>
                          </div>
                        )}
                      </>
                    )
                  })()}
                </div>
              )}

              {form.leadsSource === 'contacts' && (
                <div className="form-group">
                  {(() => {
                    const bot = bots.find(b => b.id === form.botId)
                    if (!form.botId) return (
                      <div style={{ fontSize: 12, color: 'var(--muted)', padding: '8px 0' }}>Selecione um bot primeiro.</div>
                    )
                    if (!bot?.workspace_id) return (
                      <div style={{ fontSize: 12, color: 'var(--warning, #f59e0b)', padding: '8px 12px', background: 'rgba(245,158,11,0.08)', borderRadius: 8 }}>
                        Este bot não tem workspace vinculado. Edite o bot e defina o workspace_id.
                      </div>
                    )
                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <div style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 5 }}>
                            <Users size={12} />
                            Workspace <span style={{ color: 'var(--accent)', fontFamily: 'var(--mono)' }}>{bot.workspace_id}</span>
                          </div>
                          <div style={{ fontSize: 12, fontWeight: 600 }}>
                            {contactsLoading
                              ? <span style={{ color: 'var(--muted)' }}>Carregando...</span>
                              : contactsTotal !== null
                                ? <span style={{ color: 'var(--accent)' }}>{contactsTotal.toLocaleString('pt-BR')} contatos</span>
                                : null
                            }
                          </div>
                        </div>
                        <select
                          className="select"
                          value={form.contactStatus}
                          onChange={e => {
                            setF('contactStatus', e.target.value)
                            fetchContactsTotal(e.target.value, form.botId)
                          }}
                        >
                          <option value="">Todos os contatos (exceto bloqueados)</option>
                          <option value="frio">Somente frios</option>
                          <option value="vip">Somente VIP</option>
                        </select>
                      </div>
                    )
                  })()}
                </div>
              )}

              <div className="divider" />

              <div className="form-group">
                <SpeedSlider fileType={form.type} value={ratePerSecond} onChange={setRatePerSecond} />
                <div style={{ fontSize: 11, color: 'var(--muted2)', marginTop: 20 }}>
                  Intervalo: {rMin}–{rMax} msg/s para tipo <strong>{form.type}</strong>
                </div>
              </div>

              <div className="divider" />

              <div className="form-group">
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', userSelect: 'none' }}>
                  <input type="checkbox" checked={form.isRecurring} onChange={e => setF('isRecurring', e.target.checked)} />
                  <span style={{ fontSize: 13, fontWeight: 600 }}>Repetir automaticamente</span>
                </label>
              </div>

              {form.isRecurring && (
                <>
                  <div className="form-group">
                    <label className="label">Tipo</label>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {[['daily', 'Diário'], ['weekly', 'Semanal']].map(([v, l]) => (
                        <button key={v} type="button" className={`btn ${form.recurrenceType === v ? 'btn-primary' : 'btn-ghost'} btn-sm`}
                          onClick={() => setF('recurrenceType', v)}>{l}</button>
                      ))}
                    </div>
                  </div>
                  {form.recurrenceType === 'weekly' && (
                    <div className="form-group">
                      <label className="label">Dias da semana</label>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {days.map(d => (
                          <button key={d.v} type="button"
                            className={`btn ${form.recurrenceDays.includes(d.v) ? 'btn-primary' : 'btn-ghost'} btn-sm`}
                            onClick={() => toggleDay(d.v)}>{d.l}</button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="sched-row-2">
                    <div className="form-group">
                      <label className="label">Horário</label>
                      <input className="input" type="time" value={form.recurrenceTime} onChange={e => setF('recurrenceTime', e.target.value)} />
                    </div>
                    <div className="form-group">
                      <label className="label">Repetir até</label>
                      <input className="input" type="date" value={form.recurrenceEndDate} onChange={e => setF('recurrenceEndDate', e.target.value)} />
                    </div>
                  </div>
                </>
              )}
            </form>

            <div className="sched-preview-panel">
              <MessagePreview
                type={form.type}
                message={form.message}
                buttons={buttons}
                fileUrl={form.fileUrl}
                selectedFile={selectedFile}
              />
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 16 }}>
                <TestSender
                  botId={form.botId} bots={bots}
                  fileType={form.type} fileUrl={form.fileUrl} onFileUrl={v => setF('fileUrl', v)}
                  selectedFile={selectedFile} onSelectedFile={setSelectedFile}
                  message={form.message} buttons={buttons} toast={toast}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-ghost" onClick={() => setModal(false)}>Cancelar</button>
          <button type="submit" form="sched-form" className="btn btn-primary" disabled={loading}>
            {loading ? 'Salvando...' : <><Calendar size={14} /> Agendar</>}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )

  return (
    <div className="page">
      <div className="page-header flex justify-between items-center">
        <div>
          <div className="page-title">Agendamentos</div>
          <div className="page-sub">Disparos agendados e recorrentes</div>
        </div>
        <button className="btn btn-primary" onClick={openModal}><Plus size={14} /> Novo agendamento</button>
      </div>

      <div className="tabs">
        <button className={`tab ${tab === 'active' ? 'active' : ''}`} onClick={() => setTab('active')}>
          <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <Calendar size={13} /> Ativos
            {list.length > 0 && <span className="badge badge-blue" style={{ padding: '1px 6px' }}>{list.length}</span>}
          </span>
        </button>
        <button className={`tab ${tab === 'history' ? 'active' : ''}`} onClick={() => { setTab('history'); loadHistory() }}>
          <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><History size={13} /> Histórico</span>
        </button>
      </div>

      {tab === 'active' && (
        <ScheduleCalendar
          list={list}
          bots={bots}
          calView={calView}
          setCalView={setCalView}
          calDate={calDate}
          setCalDate={setCalDate}
          calSelected={calSelected}
          setCalSelected={setCalSelected}
          onMonitor={setMonitorTarget}
          onPreview={setPreviewItem}
          onEdit={setEditMsgTarget}
          onDelay={setDelayTarget}
          onDuplicate={duplicateSchedule}
          onCancelOne={cancelOne}
          onCancelSeries={cancelSeries}
          onSkipOccurrence={skipOccurrence}
        />
      )}

      {tab === 'history' && (
        <div className="card">
          {history.length === 0
            ? <div className="empty"><History size={32} /><div className="empty-title">Sem histórico</div></div>
            : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Label</th><th>Bot</th><th>Status</th><th>Leads</th><th>Agendado</th><th>Recorrência</th><th></th></tr></thead>
                  <tbody>
                    {history.map(s => (
                      <tr key={s.id}>
                        <td style={{ fontWeight: 600 }}>{s.label || <span style={{ color: 'var(--muted)' }}>—</span>}</td>
                        <td className="mono" style={{ color: 'var(--accent)', fontSize: 12 }}>{s.bot_username ? `@${s.bot_username}` : '—'}</td>
                        <td><StatusBadge status={s.status} /></td>
                        <td className="mono">{s.leads_count?.toLocaleString('pt-BR') || '—'}</td>
                        <td style={{ fontSize: 12 }}>{new Date(s.scheduled_at).toLocaleString('pt-BR')}</td>
                        <td>
                          {s.is_recurring
                            ? <span className="badge badge-blue">{s.recurrence_type === 'weekly' ? '↺ Semanal' : '↺ Diário'}</span>
                            : <span style={{ color: 'var(--muted)', fontSize: 12 }}>'Único'</span>}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button className="btn btn-ghost btn-sm" title="Ver mensagem" onClick={() => setPreviewItem(s)}>
                              <Eye size={12} />
                            </button>
                            <button className="btn btn-ghost btn-sm" title="Duplicar agendamento" onClick={() => duplicateSchedule(s)}>
                              <Copy size={12} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          }
        </div>
      )}

      {delayTarget && (
        <DelayModal
          schedule={delayTarget}
          onClose={() => setDelayTarget(null)}
          onSave={mins => updateDelayInList(delayTarget.id, mins)}
          toast={toast}
        />
      )}

      {editMsgTarget && (
        <EditMessageModal
          schedule={editMsgTarget}
          bots={bots}
          onClose={() => setEditMsgTarget(null)}
          onSave={updated => handleEditMsgSave(editMsgTarget.id, updated)}
          toast={toast}
        />
      )}

      {monitorTarget && (
        <MonitorModal
          schedule={monitorTarget}
          onClose={() => setMonitorTarget(null)}
          onCanceled={() => { setMonitorTarget(null); loadList() }}
          toast={toast}
        />
      )}

      {previewItem && <MessagePreviewModal item={previewItem} onClose={() => setPreviewItem(null)} />}

      {templatePicker && (
        <TemplatePickerModal
          botId={form.botId || null}
          onApply={applyTemplate}
          onClose={() => setTemplatePicker(false)}
        />
      )}

      {newScheduleModal}
    </div>
  )
}
