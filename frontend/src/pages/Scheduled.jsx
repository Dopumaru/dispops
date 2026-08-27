import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../lib/api'
import { Calendar, Plus, X, Trash2, RefreshCw, History, Zap, Image, FileText, Mic, Video, Eye, Clock, Copy, Pencil, Database, Pause, Play, BarChart2, CheckCircle, AlertCircle, Loader, StopCircle, BookTemplate, ChevronLeft, ChevronRight, Users } from 'lucide-react'
import { MsgEditor, TestSender } from '../components/MessageEditor'
import { MessagePreviewModal, ClickBreakdownModal, CancelCampaignModal, FILE_TYPE_LABEL, DELETE_MESSAGES_WINDOW_MS } from './Campaigns'
import { SpeedSlider, getDefaultRate, getLimits } from '../components/SpeedSlider'
import { TemplatePickerModal } from './Templates'
import { ConfirmLaunchModal } from '../components/ConfirmLaunchModal'
import { ComplianceWarning, useComplianceFindings, DisclaimerAutoAttachNotice } from '../components/ComplianceWarning'
import { LinkUrlInput } from '../components/LinkUrlInput'
import { getBotColor } from '../lib/botColor'
import { TableSkeleton } from '../components/TableSkeleton'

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

function MessagePreview({ type, message, buttons, fileUrl, selectedFile, botUsername }) {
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
                {buttons.filter(b => b.text).map((b, i) => {
                  const href = b.type === 'start'
                    ? (botUsername ? `https://t.me/${botUsername}?start=${encodeURIComponent(b.value || '')}` : null)
                    : (b.value && /^https?:\/\//i.test(b.value) ? b.value : null)
                  const style = {
                    background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 8,
                    padding: '6px 12px', fontSize: 12, color: 'var(--accent)', textAlign: 'center',
                    fontWeight: 500, textDecoration: 'none', display: 'block',
                  }
                  return href
                    ? <a key={i} href={href} target="_blank" rel="noreferrer" style={{ ...style, cursor: 'pointer' }}>{b.text}</a>
                    : <div key={i} style={{ ...style, opacity: 0.5, cursor: 'not-allowed' }} title="Link inválido ou bot desconhecido — não é possível testar este botão">{b.text}</div>
                })}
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
  const [showCancelModal, setShowCancelModal] = useState(false)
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

  // Poll rápido (5s) enquanto running/paused, mais lento quando aguardando início
  useEffect(() => {
    fetchStats()
    intervalRef.current = setInterval(fetchStats, 5000)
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

  // Série recorrente: mostra o modal com a escolha de continuar ou não a
  // série (ver CancelCampaignModal). Disparo avulso: mantém a confirmação
  // simples de sempre — não tem série pra escolher continuar ou não.
  function handleCancel() {
    if (schedule.is_recurring) { setShowCancelModal(true); return }
    if (!confirm('Cancelar este disparo? Essa ação não pode ser desfeita.')) return
    doCancel(true)
  }

  async function doCancel(continueSeries) {
    setShowCancelModal(false)
    setLoading(true)
    try {
      await api.cancelCampaign(campaignId, { continueSeries })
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

  return <>
    {createPortal(
    <div className="modal-backdrop">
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
    )}
    {showCancelModal && (
      <CancelCampaignModal
        confirming={loading}
        onClose={() => setShowCancelModal(false)}
        onConfirm={doCancel}
      />
    )}
  </>
}

function AdjustTimeModal({ schedule, onClose, onSave, toast }) {
  const existing  = schedule.delay_minutes || 0
  const [direction, setDirection] = useState(existing < 0 ? 'advance' : 'delay')
  const [minutes, setMinutes]     = useState(String(Math.abs(existing)))
  const [saving, setSaving]       = useState(false)

  const mins          = parseInt(minutes) || 0
  const effectiveMins = direction === 'delay' ? mins : -mins
  const effectiveTime = new Date(new Date(schedule.scheduled_at).getTime() + effectiveMins * 60 * 1000)

  const fmtTime = (d) => d.toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  })

  const isAdvance = direction === 'advance'

  async function save() {
    if (isNaN(mins) || mins < 0) { toast('Valor inválido', 'err'); return }
    setSaving(true)
    try {
      await api.updateScheduled(schedule.id, { delay_minutes: effectiveMins })
      toast(
        effectiveMins === 0 ? 'Horário resetado'
          : effectiveMins > 0 ? `Atraso de ${mins} min configurado`
          : `Adiantamento de ${mins} min configurado`,
        'ok'
      )
      onSave(effectiveMins)
      onClose()
    } catch (e) { toast(e.message, 'err') }
    finally { setSaving(false) }
  }

  return createPortal(
    <div className="modal-backdrop">
      <div className="modal" style={{ maxWidth: 380 }}>
        <div className="modal-header">
          <span className="modal-title">Ajustar horário do disparo</span>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} /></button>
        </div>
        <div style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>

          <div style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Clock size={11} />
            Horário agendado: <strong style={{ color: 'var(--text)' }}>{fmtTime(new Date(schedule.scheduled_at))}</strong>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <button type="button" onClick={() => setDirection('advance')} style={{
              padding: '10px 0', borderRadius: 8, border: '1px solid',
              borderColor: isAdvance ? 'var(--accent)' : 'var(--border)',
              background: isAdvance ? 'rgba(99,179,237,.1)' : 'transparent',
              color: isAdvance ? 'var(--accent)' : 'var(--muted)',
              cursor: 'pointer', fontSize: 13, fontWeight: 600,
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
              transition: 'all 0.15s',
            }}>↑ Adiantar</button>
            <button type="button" onClick={() => setDirection('delay')} style={{
              padding: '10px 0', borderRadius: 8, border: '1px solid',
              borderColor: !isAdvance ? 'var(--yellow)' : 'var(--border)',
              background: !isAdvance ? 'rgba(250,204,21,.1)' : 'transparent',
              color: !isAdvance ? 'var(--yellow)' : 'var(--muted)',
              cursor: 'pointer', fontSize: 13, fontWeight: 600,
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
              transition: 'all 0.15s',
            }}>↓ Atrasar</button>
          </div>

          <div>
            <label className="label">Minutos</label>
            <input className="input" type="number" min="0" step="1"
              value={minutes} onChange={e => setMinutes(e.target.value)} autoFocus />
          </div>

          {mins > 0 ? (
            <div style={{
              padding: '10px 12px', borderRadius: 8,
              background: isAdvance ? 'rgba(99,179,237,.08)' : 'rgba(250,204,21,.08)',
              border: `1px solid ${isAdvance ? 'rgba(99,179,237,.25)' : 'rgba(250,204,21,.25)'}`,
              fontSize: 12, lineHeight: 1.6,
              color: isAdvance ? 'var(--accent)' : 'var(--yellow)',
            }}>
              <div style={{ fontWeight: 600, marginBottom: 2 }}>
                {isAdvance ? `↑ ${mins} min antes do horário agendado` : `↓ ${mins} min após o horário agendado`}
              </div>
              <div>Disparo efetivo: <strong>{fmtTime(effectiveTime)}</strong></div>
            </div>
          ) : (
            <div style={{ fontSize: 12, color: 'var(--muted)', textAlign: 'center' }}>
              Disparará exatamente no horário agendado
            </div>
          )}

        </div>
        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

function EditMessageModal({ schedule, bots, onClose, onSave, toast }) {
  const [label, setLabel] = useState(schedule.label || '')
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
        label,
        message,
        buttons: vb.length ? JSON.stringify(vb) : '[]',
      })
      toast('Agendamento atualizado', 'ok')
      onSave({ label, message, buttons: vb })
      onClose()
    } catch (e) { toast(e.message, 'err') }
    finally { setSaving(false) }
  }

  return createPortal(
    <div className="modal-backdrop">
      <div className="modal" style={{ maxWidth: 860, width: '100%' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Pencil size={15} color="var(--accent)" />
            <span className="modal-title">Editar agendamento</span>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} /></button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 0 }}>
          <div style={{ padding: '20px 20px', borderRight: '1px solid var(--border)' }}>
            <div className="form-group">
              <label className="label">Label / nome</label>
              <input className="input" placeholder="Ex: live 21 vip" value={label} onChange={e => setLabel(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="label">{fileType === 'text' ? 'Mensagem' : 'Legenda'}</label>
              <MsgEditor
                value={message}
                onChange={setMessage}
                placeholder="Texto da mensagem..."
                minHeight={140}
                botId={schedule.bot_id}
                onSuggestButton={btn => setButtons(b => b.length < 3 ? [...b, btn] : b)}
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
                {b.type === 'url'
                  ? <LinkUrlInput botId={schedule.bot_id} value={b.value} onChange={v => setBtn(i, 'value', v)} />
                  : <input className="input" placeholder="param" value={b.value} onChange={e => setBtn(i, 'value', e.target.value)} />
                }
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeBtn(i)} style={{ padding: '0 6px' }}><X size={11} /></button>
              </div>
            ))}

            <div style={{ marginTop: 12, padding: '10px 12px', background: 'rgba(245,158,11,0.07)', border: '1px solid rgba(245,158,11,0.2)', borderRadius: 8, fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 }}>
              ⚠️ Apenas o nome, a mensagem e os botões são alterados. Bot, leads e horário permanecem os mesmos.
            </div>
          </div>

          <div style={{ padding: '20px 20px', background: 'var(--bg3)' }}>
            <MessagePreview
              type={fileType}
              message={message}
              buttons={buttons}
              fileUrl={schedule.file_url || ''}
              botUsername={bots.find(b => b.id === schedule.bot_id)?.username}
            />
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? 'Salvando...' : <><Pencil size={13} /> Salvar alterações</>}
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
  let hash = 5381
  for (let i = 0; i < botId.length; i++) hash = ((hash << 5) + hash) + botId.charCodeAt(i)
  return Math.abs(hash) % BOT_PALETTE.length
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
  // Cor de fundo sólida: custom ou cor da paleta diretamente
  const bgColor   = customColor || palette.color
  const textColor = '#000'

  if (s._projected) {
    return {
      background: 'transparent',
      color: bgColor,
      border: `1.5px dashed ${bgColor}`,
      opacity: 0.8,
    }
  }
  if (s.status === 'running' || s.status === 'fetching_leads')
    return { background: '#10b981', color: '#000', border: 'none' }
  if (s.status === 'paused')
    return { background: '#f59e0b', color: '#000', border: 'none' }
  return { background: bgColor, color: textColor, border: 'none' }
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
const BRT_OFFSET_MS = 3 * 60 * 60 * 1000 // BRT = UTC-3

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
    const [h, m] = timeStr.split(':').map(Number)
    // Faz a aritmética de dias num referencial "BRT ingênuo" (desfaz o
    // deslocamento do fuso embutido no scheduled_at uma vez, soma os dias, e só
    // converte pra UTC de novo ao publicar cada ocorrência). Aplicar "+3h" direto
    // em cima de um timestamp que já é UTC fazia a data estourar 24h duas vezes
    // pra qualquer horário >= 21:00 BRT, pulando um dia inteiro da recorrência.
    let cursorBRT = new Date(new Date(s.scheduled_at).getTime() - BRT_OFFSET_MS)
    let safety = 0
    while (safety < 400) {
      safety++
      let nextBRT = null
      if (s.recurrence_type === 'daily') {
        nextBRT = new Date(cursorBRT); nextBRT.setUTCDate(nextBRT.getUTCDate() + 1); nextBRT.setUTCHours(h, m, 0, 0)
      } else {
        // Normaliza recurrence_days — pode vir como strings do banco ("1","2") ou números
        const days = (s.recurrence_days || []).map(d => parseInt(String(d), 10)).filter(d => !isNaN(d))
        if (!days.length) break
        for (let i = 1; i <= 7; i++) {
          const c = new Date(cursorBRT); c.setUTCDate(cursorBRT.getUTCDate() + i); c.setUTCHours(h, m, 0, 0)
          if (days.includes(c.getUTCDay())) { nextBRT = c; break }
        }
      }
      if (!nextBRT) break
      const next = new Date(nextBRT.getTime() + BRT_OFFSET_MS)
      if (endDate && next >= endDate) break
      if (next > hardStop) break
      if (next >= windowStart && next <= windowEnd) {
        projected.push({ ...s, id: `proj_${s.id}_${next.getTime()}`, scheduled_at: next.toISOString(), _projected: true, _parentId: s.recurring_parent_id || s.id })
      }
      cursorBRT = nextBRT
    }
  }
  return projected
}

// Preview de "próximas ocorrências" pro formulário de criação/edição — mesma
// lógica BRT-safe do projectOccurrences acima, mas a partir de valores do
// formulário ainda não salvos (não depende de um schedule já existir no banco).
// Ajuda a pegar erro de configuração (dia da semana errado, horário trocado)
// antes de salvar, sem precisar olhar o calendário depois.
function previewNextOccurrences({ scheduledAt, recurrenceType, recurrenceTime, recurrenceDays, recurrenceEndDate }, count = 3) {
  if (!scheduledAt || !recurrenceTime) return []
  const base = new Date(scheduledAt)
  if (isNaN(base.getTime())) return []
  const endDate = recurrenceEndDate ? new Date(recurrenceEndDate) : null
  const [h, m] = recurrenceTime.split(':').map(Number)
  const days = (recurrenceDays || []).map(d => parseInt(String(d), 10)).filter(d => !isNaN(d))
  if (recurrenceType === 'weekly' && !days.length) return []

  const results = []
  let cursorBRT = new Date(base.getTime() - BRT_OFFSET_MS)
  let safety = 0
  while (results.length < count && safety < 400) {
    safety++
    let nextBRT = null
    if (recurrenceType === 'daily') {
      nextBRT = new Date(cursorBRT); nextBRT.setUTCDate(nextBRT.getUTCDate() + 1); nextBRT.setUTCHours(h, m, 0, 0)
    } else {
      for (let i = 1; i <= 7; i++) {
        const c = new Date(cursorBRT); c.setUTCDate(cursorBRT.getUTCDate() + i); c.setUTCHours(h, m, 0, 0)
        if (days.includes(c.getUTCDay())) { nextBRT = c; break }
      }
    }
    if (!nextBRT) break
    const next = new Date(nextBRT.getTime() + BRT_OFFSET_MS)
    if (endDate && next >= endDate) break
    results.push(next)
    cursorBRT = nextBRT
  }
  return results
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
    <div style={{ marginTop: 16, background: 'var(--surface, var(--bg2))', border: '1px solid var(--border)', borderRadius: 14, padding: '20px 22px', boxShadow: '0 4px 16px rgba(0,0,0,0.25)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={{ fontWeight: 700, fontSize: 17, color: 'var(--text)' }}>{s.label || '—'}</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <StatusBadge status={s.status} />
            {s.is_recurring && <span className="badge badge-blue">{s.recurrence_type === 'weekly' ? '↺ Semanal' : '↺ Diário'}</span>}
          </div>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={15} /></button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px 24px', fontSize: 13, color: 'var(--muted)', marginBottom: 18 }}>
        <div><span style={{ marginRight: 7 }}>🤖</span><span style={{ color: 'var(--accent)' }}>{s.bot_username ? `@${s.bot_username}` : '—'}</span></div>
        <div><span style={{ marginRight: 7 }}>🕐</span>{new Date(s.scheduled_at).toLocaleString('pt-BR')}</div>
        <div><span style={{ marginRight: 7 }}>📎</span><span className="badge badge-gray" style={{ fontSize: 12 }}>{s.type}</span></div>
        {s.delay_minutes > 0 && <div><span style={{ marginRight: 7 }}>⏱</span>atraso +{s.delay_minutes}min</div>}
        {s.delay_minutes < 0 && <div><span style={{ marginRight: 7 }}>⚡</span>adiantado {Math.abs(s.delay_minutes)}min</div>}
        {s.leads_count > 0 && <div><span style={{ marginRight: 7 }}>👥</span>{Number(s.leads_count).toLocaleString('pt-BR')} leads</div>}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {isActive && <button className="btn btn-ghost btn-sm" onClick={() => onMonitor(s)} style={{ color: s.status === 'paused' ? 'var(--warning, #f59e0b)' : 'var(--accent)' }}><BarChart2 size={13} /> Monitor</button>}
        <button className="btn btn-ghost btn-sm" onClick={() => onPreview(s)}><Eye size={13} /> Prévia</button>
        {s.status === 'pending' && <button className="btn btn-ghost btn-sm" onClick={() => onEdit(s)}><Pencil size={13} /> Editar</button>}
        <button className="btn btn-ghost btn-sm" onClick={() => onDelay(s)}><Clock size={13} /> Horário</button>
        <button className="btn btn-ghost btn-sm" onClick={() => onDuplicate(s)}><Copy size={13} /> Duplicar</button>
        {s.is_recurring && <button className="btn btn-ghost btn-sm" onClick={() => onCancelSeries(s.recurring_parent_id || s.id)}><RefreshCw size={12} /> Cancelar série</button>}
        <button className="btn btn-danger btn-sm" onClick={() => onCancelOne(s.id)}><Trash2 size={12} /> Cancelar</button>
      </div>
    </div>
  )
}

function ScheduleCalendar({
  list, bots, calDate, setCalDate,
  calSelected, setCalSelected,
  onMonitor, onPreview, onEdit, onDelay, onDuplicate, onCancelOne, onCancelSeries, onSkipOccurrence,
}) {
  const today = new Date()

  // Janela: semana atual (7 dias a partir de domingo)
  const weekStart = new Date(calDate)
  weekStart.setDate(calDate.getDate() - calDate.getDay())
  weekStart.setHours(0, 0, 0, 0)

  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart)
    d.setDate(weekStart.getDate() + i)
    return d
  })

  const windowEnd = new Date(weekStart)
  windowEnd.setDate(weekStart.getDate() + 6)
  windowEnd.setHours(23, 59, 59, 999)

  // Projeções dentro da semana
  const projections = projectOccurrences(list, weekStart, windowEnd)
  const realKeys = new Set(list.map(s => `${s.recurring_parent_id || s.id}_${new Date(s.scheduled_at).toDateString()}`))
  const filteredProj = projections.filter(p => !realKeys.has(`${p._parentId}_${new Date(p.scheduled_at).toDateString()}`))
  // Enriquece com cor do bot
  const enrich = evs => evs.map(s => ({ ...s, _botColor: (bots || []).find(b => b.id === s.bot_id)?.color || null }))
  const allEvents = enrich([...list, ...filteredProj])

  const selected = calSelected ? (allEvents.find(s => s.id === calSelected) || null) : null

  function navPrev() {
    const d = new Date(calDate)
    d.setDate(d.getDate() - 7)
    setCalDate(d)
  }
  function navNext() {
    const d = new Date(calDate)
    d.setDate(d.getDate() + 7)
    setCalDate(d)
  }
  function goToday() { setCalDate(new Date()) }

  const weekLabel = (() => {
    const s = days[0], e = days[6]
    const fmt = d => `${d.getDate()} ${CAL_MONTHS[d.getMonth()].slice(0,3)}`
    return `${fmt(s)} – ${fmt(e)} ${e.getFullYear()}`
  })()

  return (
    <div className="tab-panel">
      {/* Cabeçalho */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 8 }}>
        {/* Legenda bots */}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {[...new Map(list.map(s => [s.bot_id, s])).values()].map(s => {
            const botColor = (bots || []).find(b => b.id === s.bot_id)?.color
            const palette  = BOT_PALETTE[botColorIndex(s.bot_id)]
            const color    = botColor || palette.color
            return (
              <div key={s.bot_id} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--muted)' }}>
                <div style={{ width: 10, height: 10, borderRadius: 3, background: color }} />
                <span style={{ color }}>@{s.bot_username || String(s.bot_id ?? '').slice(0,8)}</span>
              </div>
            )
          })}
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--muted)', marginLeft: 4, paddingLeft: 8, borderLeft: '1px solid var(--border)' }}>
            <div style={{ width: 10, height: 10, borderRadius: 3, background: 'transparent', border: '1px dashed var(--muted)' }} />
            Previsto
          </div>
        </div>
        {/* Navegação */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button className="btn btn-ghost btn-sm" onClick={navPrev}><ChevronLeft size={15} /></button>
          <span style={{ fontSize: 15, fontWeight: 600, minWidth: 190, textAlign: 'center', color: 'var(--text)' }}>{weekLabel}</span>
          <button className="btn btn-ghost btn-sm" onClick={navNext}><ChevronRight size={15} /></button>
          <button className="btn btn-ghost btn-sm" onClick={goToday} style={{ fontSize: 12 }}>Hoje</button>
        </div>
      </div>

      {/* Resumo da semana — quantos disparos (reais, não previstos) e total de leads
          na janela visível. Preenche o espaço que sobrava acima da grade quando há
          poucos itens na semana, com informação útil em vez de vazio. */}
      {(() => {
        const weekReal = allEvents.filter(s => !s._projected)
        if (!weekReal.length) return null
        const totalLeads = weekReal.reduce((sum, s) => sum + (s.leads_count || 0), 0)
        return (
          <div style={{ display: 'flex', gap: 16, fontSize: 12, color: 'var(--muted)', marginBottom: 14 }}>
            <span>{weekReal.length} disparo{weekReal.length > 1 ? 's' : ''} essa semana</span>
            {totalLeads > 0 && <span>{totalLeads.toLocaleString('pt-BR')} leads no total</span>}
          </div>
        )
      })()}

      {/* Grid de dias — rola na horizontal se a tela for estreita demais pras 7 colunas
          (cada dia tem um conteúdo mínimo: círculo da data + rótulo, não dá pra espremer
          mais que isso sem cortar, então vira scroll em vez de estourar a página). */}
      <div className="cal-week-scroll">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(100px, 1fr))', gap: 10, minWidth: 700 }}>
        {days.map((day, di) => {
          const isToday  = calSameDay(day, today)
          const isPast   = day < today && !isToday
          const dayEvs   = calEventsForDay(allEvents, day)
            .sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at))

          return (
            <div key={di} style={{
              background: isToday ? 'rgba(59,130,246,0.08)' : 'var(--bg1)',
              border: isToday ? '1px solid rgba(59,130,246,0.35)' : '1px solid var(--border)',
              borderRadius: 14,
              padding: 10,
              minHeight: 120,
              opacity: isPast ? 0.55 : 1,
              transition: 'opacity 0.15s',
            }}>
              {/* Header do dia */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                <div style={{
                  width: 26, height: 26, borderRadius: '50%',
                  background: isToday ? 'var(--accent)' : 'transparent',
                  color: isToday ? '#fff' : 'var(--text)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 14, fontWeight: 700,
                }}>{day.getDate()}</div>
                <span style={{ fontSize: 12, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.06em', fontWeight: 600 }}>
                  {CAL_DOWS[day.getDay()]}
                </span>
              </div>

              {/* Eventos do dia */}
              {dayEvs.length === 0
                ? <div style={{ fontSize: 12, color: 'var(--muted2)', textAlign: 'center', paddingTop: 12 }}>—</div>
                : dayEvs.map(s => (
                  // Hora e nome numa linha só (em vez de duas) — num dia cheio (comum,
                  // vários bots com várias lives por dia) isso quase dobra quantos
                  // cartões cabem na tela sem precisar rolar, reduzindo altura de
                  // ~56px pra ~28px por cartão. O texto completo ainda dá pra ver no
                  // hover (title) e no painel de detalhe ao clicar.
                  <div
                    key={s.id}
                    onClick={() => setCalSelected(calSelected === s.id ? null : s.id)}
                    style={{
                      ...calChipStyle(s),
                      borderRadius: 7,
                      padding: '5px 8px',
                      marginBottom: 4,
                      cursor: 'pointer',
                      fontSize: 12,
                      fontWeight: s._projected ? 400 : 700,
                      outline: calSelected === s.id ? '2px solid white' : 'none',
                      outlineOffset: 1,
                      boxShadow: s._projected ? 'none' : '0 3px 8px rgba(0,0,0,0.45)',
                      transition: 'transform 0.1s',
                      display: 'flex',
                      alignItems: 'baseline',
                      gap: 6,
                      overflow: 'hidden',
                    }}
                    onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-1px)' }}
                    onMouseLeave={e => { e.currentTarget.style.transform = 'translateY(0)' }}
                    title={s._projected ? `${s.label} (previsto)` : s.label}
                  >
                    <span style={{ fontWeight: 700, opacity: 0.85, flexShrink: 0 }}>{fmt2(s.scheduled_at)}</span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.label}</span>
                  </div>
                ))
              }
            </div>
          )
        })}
        </div>
      </div>

      {/* Painel de detalhes */}
      {selected && (
        <CalDetailPanel
          s={selected}
          onClose={() => setCalSelected(null)}
          onMonitor={onMonitor}
          onPreview={onPreview}
          onEdit={onEdit}
          onDelay={onDelay}
          onDuplicate={onDuplicate}
          onCancelOne={onCancelOne}
          onCancelSeries={onCancelSeries}
          onSkipOccurrence={onSkipOccurrence}
        />
      )}
    </div>
  )
}


// ── Detecção de conflito de agendamento ────────────────────────────────────
// Compara o horário-alvo (o que está sendo criado) contra os agendamentos já
// ativos do mesmo bot. Lida com recorrência: diário conflita com qualquer
// dia; semanal conflita só nos dias em comum. Horários são comparados em
// UTC (recurrence_time é guardado em BRT, então converte +3h antes).
function brtTimeToUtcMinutes(hhmm) {
  if (!hhmm) return null
  const [h, m] = hhmm.split(':').map(Number)
  if (isNaN(h) || isNaN(m)) return null
  return (((h * 60 + m) + 180) % 1440 + 1440) % 1440
}

function getOccurrenceProfile({ isRecurring, recurrenceType, recurrenceDays, recurrenceTime, scheduledAt }) {
  if (isRecurring) {
    const minutesUTC = brtTimeToUtcMinutes(recurrenceTime)
    if (minutesUTC == null) return null
    if (recurrenceType === 'daily') return { days: 'daily', minutesUTC }
    const days = new Set((recurrenceDays || []).map(d => parseInt(d, 10)).filter(d => !isNaN(d)))
    if (days.size === 0) return null
    return { days, minutesUTC }
  }
  if (!scheduledAt) return null
  const dt = new Date(scheduledAt)
  if (isNaN(dt.getTime())) return null
  return { days: new Set([dt.getUTCDay()]), minutesUTC: dt.getUTCHours() * 60 + dt.getUTCMinutes() }
}

function daysOverlap(a, b) {
  if (a === 'daily' || b === 'daily') return true
  for (const d of a) if (b.has(d)) return true
  return false
}

// Retorna o primeiro agendamento em conflito (mesmo bot, dia em comum,
// e a janela de horário do alvo cai dentro da janela ESTIMADA de execução
// do outro — início até início+duração estimada, com uma margem de
// segurança nas duas pontas). Antes considerava só ±30min do horário de
// início, o que não pegava o caso real: campanha de 70min que ainda está
// rodando quando a próxima tenta começar 45min depois.
const CONFLICT_BUFFER_MIN = 15 // margem de segurança nas duas pontas

function estimateDurationMin(schedule) {
  const leads = Number(schedule.leads_count) || 0
  const rate  = Number(schedule.rate_per_sec) || 10
  if (!leads || !rate) return 20 // sem dado suficiente — assume um mínimo conservador
  return Math.ceil(leads / rate / 60)
}

function findScheduleConflict(target, candidates, excludeId) {
  const t = getOccurrenceProfile(target)
  if (!t) return null
  const targetDurationMin = estimateDurationMin(target)

  for (const c of candidates) {
    if (c.id === excludeId) continue
    if (c.bot_id !== target.botId) continue
    if (!['pending', 'running', 'paused', 'fetching_leads'].includes(c.status)) continue
    const p = getOccurrenceProfile({
      isRecurring: c.is_recurring, recurrenceType: c.recurrence_type,
      recurrenceDays: c.recurrence_days, recurrenceTime: c.recurrence_time,
      scheduledAt: c.scheduled_at,
    })
    if (!p) continue
    if (!daysOverlap(t.days, p.days)) continue

    const otherDurationMin = estimateDurationMin(c)

    // Constrói as duas janelas em minutos-do-dia (início até início+duração, com margem)
    // e verifica se elas se sobrepõem — considerando o giro circular da meia-noite.
    const winA = [t.minutesUTC - CONFLICT_BUFFER_MIN, t.minutesUTC + targetDurationMin + CONFLICT_BUFFER_MIN]
    const winB = [p.minutesUTC - CONFLICT_BUFFER_MIN, p.minutesUTC + otherDurationMin + CONFLICT_BUFFER_MIN]

    const overlaps = (a, b) => {
      // normaliza pra o range de B ficar dentro de [0, 1440) testando 3 posições (antes/igual/depois da meia-noite)
      for (const shift of [-1440, 0, 1440]) {
        const bStart = b[0] + shift, bEnd = b[1] + shift
        if (a[0] < bEnd && a[1] > bStart) return true
      }
      return false
    }

    if (overlaps(winA, winB)) {
      return { schedule: c, diffMinutes: Math.round(Math.min(Math.abs(t.minutesUTC - p.minutesUTC), 1440 - Math.abs(t.minutesUTC - p.minutesUTC))), estimatedDurationMin: otherDurationMin }
    }
  }
  return null
}

export function Scheduled({ toast, registerNew }) {
  const [tab, setTab]         = useState('active')
  const [historySearch, setHistorySearch] = useState('')
  const [historyDateFrom, setHistoryDateFrom] = useState('')
  const [historyDateTo, setHistoryDateTo]     = useState('')
  const [list, setList]       = useState([])
  const [history, setHistory] = useState([])
  const [healthSeries, setHealthSeries] = useState([])
  const [healthLoading, setHealthLoading] = useState(false)
  const [resumingFamilyId, setResumingFamilyId] = useState(null)
  const [bots, setBots]       = useState([])
  const [savedLists, setSavedLists] = useState([])
  const [modal, setModal]     = useState(false)
  const [loading, setLoading] = useState(false)
  const [selectedFile, setSelectedFile] = useState(null)
  const [delayTarget, setDelayTarget]   = useState(null)
  const [templatePicker, setTemplatePicker] = useState(false)
  const [previewItem, setPreviewItem]   = useState(null)
  const [clickBreakdownId, setClickBreakdownId] = useState(null)
  const [deleteMsgState, setDeleteMsgState] = useState({}) // campaignId -> { total, deleted, failed, done, progress }
  const deleteMsgTimers = useRef({})
  const [editMsgTarget, setEditMsgTarget] = useState(null)
  const [monitorTarget, setMonitorTarget] = useState(null)
  const [calView, setCalView]   = useState('month')
  const [calDate, setCalDate]   = useState(new Date())
  const [calSelected, setCalSelected] = useState(null)
  const [contactsTotal, setContactsTotal]     = useState(null)
  const [availableStatuses, setAvailableStatuses] = useState([])
  const [contactsLoading, setContactsLoading] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [checkingBotHealth, setCheckingBotHealth] = useState(false)
  const [botHealthWarning, setBotHealthWarning] = useState(null)
  const fileRef    = useRef()
  const pollRef    = useRef()

  const initForm = {
    botId: '', label: '', type: 'text', message: '', fileUrl: '',
    scheduledAt: '',
    leadsSource: 'list', listId: '', contactStatuses: [],
    isRecurring: false, recurrenceType: 'weekly', recurrenceTime: '',
    recurrenceDays: [], recurrenceEndDate: '',
    trackClicks: false,
  }
  const [form, setForm]         = useState(initForm)
  const [ratePerSecond, setRatePerSecond] = useState(getDefaultRate('text'))
  const [buttons, setButtons]   = useState([])
  const [csvFile, setCsvFile]   = useState(null)
  const complianceFindings = useComplianceFindings(form.message, buttons)

  // Recalcula sempre que os campos relevantes do form mudam — aviso não
  // bloqueia, só alerta antes de confirmar.
  const scheduleConflict = useMemo(() => {
    if (!form.botId) return null
    const listForEstimate = savedLists.find(l => l.id === form.listId)
    const estimatedLeads =
      form.leadsSource === 'list'     ? (listForEstimate?.leads_count ?? 0) :
      form.leadsSource === 'contacts' ? (contactsTotal ?? 0) : 0
    const target = { ...form, leads_count: estimatedLeads, rate_per_sec: ratePerSecond }
    return findScheduleConflict(target, list, null)
  }, [form.botId, form.scheduledAt, form.isRecurring, form.recurrenceType, form.recurrenceDays, form.recurrenceTime, form.leadsSource, form.listId, savedLists, contactsTotal, ratePerSecond, list])

  const nextOccurrencesPreview = useMemo(() => {
    if (!form.isRecurring) return []
    return previewNextOccurrences(form, 3)
  }, [form.isRecurring, form.scheduledAt, form.recurrenceType, form.recurrenceTime, form.recurrenceDays, form.recurrenceEndDate])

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

  async function loadHealth() {
    setHealthLoading(true)
    try {
      const d = await api.getScheduleHealth()
      setHealthSeries(d.series || [])
    } catch {}
    finally { setHealthLoading(false) }
  }

  async function handleResumeSeries(familyId) {
    setResumingFamilyId(familyId)
    try {
      const d = await api.resumeScheduleSeries(familyId)
      if (d.alreadyActive) {
        toast('Essa série já tem uma ocorrência ativa', 'ok')
      } else {
        toast('Série reagendada — próxima ocorrência criada', 'ok')
      }
      await loadHealth()
      await loadList()
    } catch (e) {
      toast(e.message || 'Não foi possível reagendar a série', 'err')
    } finally {
      setResumingFamilyId(null)
    }
  }

  async function handleDismissSeries(familyId) {
    if (!confirm('Descartar essa série parada? Ela sai da lista de alerta (vira "cancelada") e não volta sozinha — pra reativar depois seria preciso criar um agendamento novo.')) return
    setResumingFamilyId(familyId)
    try {
      await api.dismissScheduleSeries(familyId)
      toast('Série descartada', 'ok')
      await loadHealth()
    } catch (e) {
      toast(e.message || 'Não foi possível descartar a série', 'err')
    } finally {
      setResumingFamilyId(null)
    }
  }

  async function handleDismissAllStopped() {
    const count = healthSeries.filter(s => s.health === 'parada').length
    if (!count) return
    if (!confirm(`Descartar as ${count} séries paradas? Elas saem da lista de alerta (viram "canceladas") e não voltam sozinhas — pra reativar alguma depois seria preciso criar um agendamento novo.`)) return
    setHealthLoading(true)
    try {
      const d = await api.dismissAllStoppedSeries()
      toast(`${d.dismissed} série(s) descartada(s)`, 'ok')
      await loadHealth()
    } catch (e) {
      toast(e.message || 'Não foi possível descartar as séries', 'err')
      setHealthLoading(false)
    }
  }

  // Poll adaptativo: 5s se tem itens ativos (running/paused/fetching_leads), 15s caso contrário
  useEffect(() => {
    api.listBots().then(d => setBots(d.bots || [])).catch(() => {})
    api.listLists().then(d => setSavedLists(d.lists || [])).catch(() => {})
    loadList()
    loadHistory()
    loadHealth()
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

  // Mantém o histórico (e a contagem de cliques) atualizado enquanto a aba
  // estiver aberta — mesma correção aplicada em Disparos, pra evitar números
  // de clique presos no snapshot do carregamento inicial.
  useEffect(() => {
    if (tab !== 'history') return
    const t = setInterval(loadHistory, 8000)
    return () => clearInterval(t)
  }, [tab])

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
    setF('templateId', tpl.id || '')
    setTemplatePicker(false)
    toast(`Template "${tpl.name}" aplicado`, 'ok')
  }

  async function loadAvailableStatuses(botId) {
    const bot = bots.find(b => b.id === botId)
    if (!bot?.workspace_id) return
    try {
      const d = await api.getContactStatuses(bot.workspace_id)
      if (d.ok) setAvailableStatuses(d.statuses.map(s => s.status).filter(Boolean))
    } catch {}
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
      trackClicks:       s.track_clicks || false,
    })
    setButtons(parsedButtons)
    setCsvFile(null)
    setSelectedFile(null)
    setRatePerSecond(s.rate_per_sec || getDefaultRate(s.type || s.file_type || 'text'))
    setModal(true)
  }

  // Mesma lógica de Campaigns.jsx (histórico de Disparos) — reaproveitada
  // aqui porque uma campanha disparada por agendamento é uma campanha igual
  // a qualquer outra (mesma dops_campaigns), só que os dados de status/idade
  // reais vêm prefixados como campaign_* no histórico de agendamentos, pra
  // não colidir com o status/created_at do agendamento em si.
  function pollScheduleDeleteStatus(campaignId) {
    clearTimeout(deleteMsgTimers.current[campaignId])
    deleteMsgTimers.current[campaignId] = setTimeout(async () => {
      try {
        const s = await api.getDeleteMessagesStatus(campaignId)
        if (!s.active && s.done === undefined) return
        setDeleteMsgState(prev => ({
          ...prev,
          [campaignId]: { total: s.total, deleted: s.deleted, failed: s.failed, done: s.done, progress: s.progress },
        }))
        if (s.active) pollScheduleDeleteStatus(campaignId)
        else toast(`Apagamento concluído — ${s.deleted} apagada(s)${s.failed ? `, ${s.failed} falha(s)` : ''}`, s.failed ? 'warn' : 'ok')
      } catch {
        pollScheduleDeleteStatus(campaignId)
      }
    }, 1500)
  }

  async function deleteScheduleMessages(s) {
    const campaignId = s.campaign_id
    if (!campaignId || deleteMsgState[campaignId]) return
    if (!window.confirm('Apagar todas as mensagens enviadas nesse disparo? Essa ação usa o bot do Telegram para apagar cada mensagem e não pode ser desfeita.')) return
    try {
      const d = await api.deleteMessages(campaignId)
      setDeleteMsgState(prev => ({ ...prev, [campaignId]: { total: d.total, deleted: 0, failed: 0, done: 0, progress: 0 } }))
      pollScheduleDeleteStatus(campaignId)
    } catch (e) { toast(e.message, 'err') }
  }

  useEffect(() => {
    const timers = deleteMsgTimers.current
    return () => { Object.values(timers).forEach(clearTimeout) }
  }, [])

  function handleEditMsgSave(id, updated) {
    setList(l => l.map(s => s.id === id ? { ...s, label: updated.label, message: updated.message, buttons: updated.buttons } : s))
  }

  async function create(e) {
    e.preventDefault()
    if (form.leadsSource === 'list' && !form.listId) { toast('Selecione uma lista', 'err'); return }
    if (form.leadsSource === 'contacts' && !bots.find(b => b.id === form.botId)?.workspace_id) { toast('Bot sem workspace vinculado', 'err'); return }
    if (scheduleConflict) {
      const ok = window.confirm(
        `Esse bot já tem "${scheduleConflict.schedule.label || 'um agendamento'}" perto desse horário (~${scheduleConflict.estimatedDurationMin} min de duração estimada).\n\nSe ainda estiver rodando quando este tentar começar, ele vai FALHAR (bot ocupado não tenta de novo depois).\n\nCriar mesmo assim?`
      )
      if (!ok) return
    }

    // Mesma checagem feita em Disparos — detecta token revogado/bloqueado antes
    // de agendar. Best-effort: se a checagem falhar, não impede o agendamento.
    setBotHealthWarning(null)
    setCheckingBotHealth(true)
    try {
      const health = await api.getBotHealth(form.botId)
      if (!health.healthy) {
        setBotHealthWarning(`O Telegram recusou o bot (${health.reason || 'motivo desconhecido'}) — o token pode estar revogado ou o bot removido. Confira antes de agendar.`)
      }
    } catch { /* checagem é best-effort, não impede o agendamento */ }
    finally { setCheckingBotHealth(false) }

    setConfirmOpen(true)
  }

  async function confirmAndCreate() {
    setConfirmOpen(false)
    await doCreate()
  }

  async function doCreate() {
    setLoading(true)
    try {
      const fd = new FormData()
      Object.entries(form).forEach(([k, v]) => {
        if (k === 'recurrenceDays') fd.append(k, JSON.stringify(v))
        else if (k === 'contactStatuses') { if (Array.isArray(v) && v.length > 0) fd.append('contactStatuses', JSON.stringify(v)) }
        else if (k === 'scheduledAt' && v) fd.append(k, new Date(v).toISOString())
        else if (typeof v === 'boolean') fd.append(k, String(v))
        else if (v !== '' && !Array.isArray(v)) fd.append(k, v)
      })
      fd.append('ratePerSecond', String(ratePerSecond))
      if (csvFile) fd.append('csv', csvFile)
      const vb = buttons.filter(b => b.text && b.value)
      if (vb.length) fd.append('buttons', JSON.stringify(vb))
      await api.createScheduled(fd)
      toast('Agendamento criado', 'ok')
      // Depois de criar, some com o modal e mostra o calendário na aba/data
      // do agendamento recém-criado — em vez de deixar a pessoa numa aba
      // (ex: Histórico) onde o novo agendamento nem aparece.
      if (form.scheduledAt) setCalDate(new Date(form.scheduledAt))
      setTab('active')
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
    // Sem fechar ao clicar fora — formulário longo, clique acidental no fundo
    // não deve descartar o que já foi preenchido. Só fecha pelo X ou "Cancelar".
    <div className="modal-backdrop">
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
                  <label className="label">Data e hora * <span style={{ color: 'var(--muted2)', fontWeight: 400 }}>(horário de Brasília)</span></label>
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
                <MsgEditor
                  value={form.message}
                  onChange={v => setF('message', v)}
                  placeholder="Texto da mensagem..."
                  botId={form.botId}
                  onSuggestButton={btn => setButtons(b => b.length < 3 ? [...b, btn] : b)}
                />
                <ComplianceWarning findings={complianceFindings} compact />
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
                    {b.type === 'url'
                      ? <LinkUrlInput botId={form.botId} value={b.value} onChange={v => setBtn(i, 'value', v)} />
                      : <input className="input" placeholder="param" value={b.value} onChange={e => setBtn(i, 'value', e.target.value)} />
                    }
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
                      onClick={() => {
                      setF('leadsSource', v)
                      if (v === 'contacts') {
                        fetchContactsTotal(form.contactStatuses || [], form.botId)
                        loadAvailableStatuses(form.botId)
                      }
                    }}>{l}</button>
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
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          {availableStatuses.length > 0 ? (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                              {availableStatuses.map(s => {
                                const active = (form.contactStatuses || []).includes(s)
                                return (
                                  <button key={s} type="button"
                                    className={`btn btn-sm ${active ? 'btn-primary' : 'btn-ghost'}`}
                                    onClick={() => {
                                      const prev = form.contactStatuses || []
                                      const next = active ? prev.filter(x => x !== s) : [...prev, s]
                                      setF('contactStatuses', next)
                                      fetchContactsTotal(next, form.botId)
                                    }}>
                                    {s}
                                  </button>
                                )
                              })}
                            </div>
                          ) : (
                            <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                              Carregando status disponíveis...
                            </div>
                          )}
                          {!(form.contactStatuses?.length) && availableStatuses.length > 0 && (
                            <div style={{ fontSize: 11, color: 'var(--muted2)' }}>
                              Nenhum selecionado = todos (exceto bloqueados)
                            </div>
                          )}
                        </div>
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

              <div className="form-group">
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', userSelect: 'none' }}>
                  <input type="checkbox" checked={form.trackClicks} onChange={e => setF('trackClicks', e.target.checked)} />
                  <span style={{ fontSize: 13 }}>Rastrear cliques nos botões</span>
                  <span style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 400 }}>(opcional)</span>
                </label>
              </div>

              {scheduleConflict && (
                <div style={{
                  display: 'flex', alignItems: 'flex-start', gap: 8, padding: '10px 12px',
                  background: 'rgba(234,179,8,0.08)', border: '1px solid rgba(234,179,8,0.35)',
                  borderRadius: 10, fontSize: 12.5, color: '#eab308', lineHeight: 1.5, marginBottom: 4,
                }}>
                  <span style={{ marginTop: 1, flexShrink: 0 }}>⚠</span>
                  <span>
                    Esse bot já tem <strong>{scheduleConflict.schedule.label || 'um agendamento sem nome'}</strong>{' '}
                    {scheduleConflict.schedule.is_recurring ? 'recorrente ' : ''}
                    perto desse horário (~{scheduleConflict.estimatedDurationMin} min de duração estimada) — pode disparar rajada dupla ou falhar por bot ocupado.
                  </span>
                </div>
              )}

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
                      <label className="label">Horário <span style={{ color: 'var(--muted2)', fontWeight: 400 }}>(Brasília)</span></label>
                      <input className="input" type="time" value={form.recurrenceTime} onChange={e => setF('recurrenceTime', e.target.value)} />
                    </div>
                    <div className="form-group">
                      <label className="label">Repetir até</label>
                      <input className="input" type="date" value={form.recurrenceEndDate} onChange={e => setF('recurrenceEndDate', e.target.value)} />
                    </div>
                  </div>

                  {nextOccurrencesPreview.length > 0 ? (
                    <div className="form-group">
                      <label className="label">Próximas ocorrências</label>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {nextOccurrencesPreview.map((d, i) => (
                          <div key={i} style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ opacity: 0.6 }}>{i + 1}.</span>
                            {d.toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : form.scheduledAt && form.recurrenceTime && form.recurrenceType === 'weekly' && form.recurrenceDays.length === 0 ? (
                    <div style={{ fontSize: 12, color: 'var(--yellow, #f59e0b)' }}>
                      Selecione ao menos um dia da semana pra ver as próximas ocorrências.
                    </div>
                  ) : null}
                </>
              )}
            </form>

            <div className="sched-preview-panel">
              <DisclaimerAutoAttachNotice fileType={form.type} />
              <MessagePreview
                type={form.type}
                message={form.message}
                buttons={buttons}
                fileUrl={form.fileUrl}
                selectedFile={selectedFile}
                botUsername={bots.find(b => b.id === form.botId)?.username}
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
          <button type="submit" form="sched-form" className="btn btn-primary" disabled={loading || checkingBotHealth}>
            {loading ? 'Salvando...' : checkingBotHealth ? 'Verificando bot...' : <><Calendar size={14} /> Agendar</>}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )

  const leadsSourceLabel = () => {
    if (form.leadsSource === 'list') {
      return `Lista "${selectedList?.name || '—'}" · ${(selectedList?.leads_count ?? 0).toLocaleString('pt-BR')} leads`
    }
    if (form.leadsSource === 'contacts') {
      const statuses = form.contactStatuses || []
      return `Contatos · ${contactsTotal != null ? contactsTotal.toLocaleString('pt-BR') : '—'} leads${statuses.length > 0 ? ` (${statuses.join(', ')})` : ''}`
    }
    if (form.leadsSource === 'sheets') {
      return `Planilha Google${form.sheetsTag ? ` · tag "${form.sheetsTag}"` : ''}`
    }
    return csvFile ? `Arquivo CSV "${csvFile.name}"` : 'Arquivo CSV'
  }

  const scheduleTimeLabel = form.scheduledAt
    ? new Date(form.scheduledAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    : '—'

  const confirmLaunchModal = confirmOpen && (
    <ConfirmLaunchModal
      title="Confirmar agendamento"
      confirmLabel={<><Calendar size={14} /> Agendar</>}
      confirming={loading}
      onConfirm={confirmAndCreate}
      onClose={() => setConfirmOpen(false)}
      warning={botHealthWarning}
      rows={[
        { label: 'Bot', value: bots.find(b => b.id === form.botId)?.name || '—' },
        { label: 'Tipo de mensagem', value: FILE_TYPE_LABEL[form.type] || form.type },
        { label: 'Base de leads', value: leadsSourceLabel() },
        { label: 'Horário', value: form.isRecurring ? `Recorrente (${form.recurrenceType === 'weekly' ? 'semanal' : 'diário'}) às ${form.recurrenceTime || '—'}` : scheduleTimeLabel },
        { label: 'Velocidade', value: `${ratePerSecond} msg/s` },
      ]}
    >
      <ComplianceWarning findings={complianceFindings} compact />
    </ConfirmLaunchModal>
  )

  return (
    <div className="page">
      {confirmLaunchModal}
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
        <button className={`tab ${tab === 'health' ? 'active' : ''}`} onClick={() => { setTab('health'); loadHealth() }}>
          <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <AlertCircle size={13} /> Saúde
            {healthSeries.some(s => s.health === 'parada') && (
              <span className="badge" style={{ padding: '1px 6px', background: 'rgba(248,113,113,.15)', color: 'var(--red, #f87171)' }}>
                {healthSeries.filter(s => s.health === 'parada').length}
              </span>
            )}
          </span>
        </button>
      </div>

      {tab === 'active' && (
        <ScheduleCalendar
          list={list}
          bots={bots}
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
        <div className="card tab-panel">
          {(() => {
            const q = historySearch.trim().toLowerCase()
            const fromTs = historyDateFrom ? new Date(historyDateFrom + 'T00:00:00').getTime() : null
            const toTs   = historyDateTo   ? new Date(historyDateTo   + 'T23:59:59').getTime() : null

            const filteredHistory = history.filter(s => {
              if (q) {
                const haystack = `${s.bot_username || ''} ${s.label || ''} ${s.status || ''}`.toLowerCase()
                if (!haystack.includes(q)) return false
              }
              const at = new Date(s.scheduled_at).getTime()
              if (fromTs && at < fromTs) return false
              if (toTs && at > toTs) return false
              return true
            })

            return (
              <>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
                  <input
                    className="input"
                    placeholder="Buscar por label, bot ou status..."
                    value={historySearch}
                    onChange={e => setHistorySearch(e.target.value)}
                    style={{ maxWidth: 260 }}
                  />
                  <input
                    className="input" type="date" value={historyDateFrom}
                    onChange={e => setHistoryDateFrom(e.target.value)}
                    style={{ maxWidth: 160 }}
                    title="De"
                  />
                  <input
                    className="input" type="date" value={historyDateTo}
                    onChange={e => setHistoryDateTo(e.target.value)}
                    style={{ maxWidth: 160 }}
                    title="Até"
                  />
                  {(historySearch || historyDateFrom || historyDateTo) && (
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => { setHistorySearch(''); setHistoryDateFrom(''); setHistoryDateTo('') }}
                    >
                      Limpar filtro
                    </button>
                  )}
                  {(historySearch || historyDateFrom || historyDateTo) && (
                    <span style={{ fontSize: 12, color: 'var(--muted)', alignSelf: 'center' }}>
                      {filteredHistory.length} de {history.length}
                    </span>
                  )}
                </div>

                {filteredHistory.length === 0
                  ? <div className="empty"><History size={32} /><div className="empty-title">{history.length === 0 ? 'Sem histórico' : 'Nenhum resultado para esse filtro'}</div></div>
                  : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Label</th><th>Bot</th><th>Status</th><th>Leads</th><th>Cliques</th><th>Agendado</th><th>Recorrência</th><th>Por</th><th></th></tr></thead>
                  <tbody>
                    {filteredHistory.map(s => (
                      <tr key={s.id}>
                        <td style={{ fontWeight: 600 }}>{s.label || <span style={{ color: 'var(--muted)' }}>—</span>}</td>
                        <td className="mono" style={{ color: getBotColor(bots.find(b => b.id === s.bot_id) || { id: s.bot_id }), fontSize: 12 }}>{s.bot_username ? `@${s.bot_username}` : '—'}</td>
                        <td><StatusBadge status={s.status} /></td>
                        <td className="mono">{s.leads_count?.toLocaleString('pt-BR') || '—'}</td>
                        <td className="mono" style={{ color: s.track_clicks ? 'var(--accent)' : 'var(--muted2)' }}>
                          {s.track_clicks && s.campaign_id
                            ? (
                              <button
                                className="btn btn-ghost btn-sm"
                                style={{ padding: '2px 6px', color: 'var(--accent)', fontFamily: 'inherit' }}
                                onClick={() => setClickBreakdownId(s.campaign_id)}
                                title={`${s.click_count ?? 0} cliques · ${s.click_unique ?? 0} contatos únicos — ver por botão`}
                              >
                                {(s.click_count ?? 0).toLocaleString('pt-BR')}
                                <span style={{ color: 'var(--muted)', fontWeight: 400 }}> ({s.click_unique ?? 0} ún.)</span>
                              </button>
                            )
                            : '—'}
                        </td>
                        <td style={{ fontSize: 12 }}>{new Date(s.scheduled_at).toLocaleString('pt-BR')}</td>
                        <td>
                          {s.is_recurring
                            ? <span className="badge badge-blue">{s.recurrence_type === 'weekly' ? '↺ Semanal' : '↺ Diário'}</span>
                            : <span style={{ color: 'var(--muted)', fontSize: 12 }}>'Único'</span>}
                        </td>
                        <td style={{ color: 'var(--muted)', fontSize: 12 }}>
                          {s.created_by || '—'}
                          {s.status === 'canceled' && s.canceled_by && (
                            <div style={{ fontSize: 10.5, color: 'var(--red)' }}>cancelado por {s.canceled_by}</div>
                          )}
                        </td>
                        <td>
                          {(() => {
                            const campaignId = s.campaign_id
                            const delState = campaignId ? deleteMsgState[campaignId] : null
                            const persistedDeleted = s.messages_deleted_at
                            const canDelete = campaignId
                              && ['completed', 'canceled', 'failed'].includes(s.campaign_status)
                              && s.campaign_created_at
                              && (Date.now() - new Date(s.campaign_created_at).getTime()) < DELETE_MESSAGES_WINDOW_MS
                            return (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <button className="btn btn-ghost btn-sm" title="Ver mensagem" onClick={() => setPreviewItem({ ...s, bot_color: bots.find(b => b.id === s.bot_id)?.color })}>
                                  <Eye size={12} />
                                </button>
                                <button className="btn btn-ghost btn-sm" title="Duplicar agendamento" onClick={() => duplicateSchedule(s)}>
                                  <Copy size={12} />
                                </button>
                                {delState ? (
                                  <span style={{ fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap' }} title={`${delState.deleted} apagada(s), ${delState.failed} falha(s) de ${delState.total}`}>
                                    {delState.progress < 100 ? `Apagando... ${delState.progress}%` : `Concluído — ${delState.deleted}/${delState.total}${delState.failed ? ` (${delState.failed} falhas)` : ''}`}
                                  </span>
                                ) : persistedDeleted ? (
                                  <span
                                    style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap' }}
                                    title={`${s.messages_deleted_count ?? 0} mensagem(ns) apagada(s)${s.messages_delete_failed_count ? `, ${s.messages_delete_failed_count} falha(s)` : ''}${s.messages_deleted_by ? ` — por ${s.messages_deleted_by}` : ''}`}
                                  >
                                    <Trash2 size={11} />
                                    Apagadas {new Date(persistedDeleted).toLocaleDateString('pt-BR')}
                                  </span>
                                ) : canDelete && (
                                  <button className="btn btn-ghost btn-sm" title="Apagar mensagens enviadas nesse disparo" onClick={() => deleteScheduleMessages(s)}>
                                    <Trash2 size={12} />
                                  </button>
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

      {tab === 'health' && (
        <div className="card tab-panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 14 }}>
            <div style={{ fontSize: 11, color: 'var(--muted2)' }}>
              Uma série "parada" já deveria ter gerado a próxima ocorrência e não gerou — sem fim de recorrência
              configurado nem cancelamento, isso indica que algo travou no meio do caminho. Vale investigar.
            </div>
            {healthSeries.some(s => s.health === 'parada') && (
              <button className="btn btn-ghost btn-sm" style={{ whiteSpace: 'nowrap' }} onClick={handleDismissAllStopped}>
                Descartar todas as paradas ({healthSeries.filter(s => s.health === 'parada').length})
              </button>
            )}
          </div>

          {healthSeries.length > 0 && (() => {
            const HEALTH_STYLE = {
              parada:    { label: 'Parada',    bg: 'rgba(248,113,113,.15)', color: 'var(--red, #f87171)' },
              ativa:     { label: 'Ativa',     bg: 'rgba(34,211,160,.15)',  color: 'var(--green)' },
              cancelada: { label: 'Cancelada', bg: 'rgba(156,163,175,.15)', color: 'var(--muted)' },
              encerrada: { label: 'Encerrada', bg: 'rgba(156,163,175,.15)', color: 'var(--muted)' },
            }
            const ORDER = ['ativa', 'parada', 'cancelada', 'encerrada']
            const counts = ORDER.map(h => ({ h, n: healthSeries.filter(s => s.health === h).length })).filter(c => c.n > 0)
            return (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 18 }}>
                {counts.map(({ h, n }) => (
                  <span key={h} className="badge" style={{ background: HEALTH_STYLE[h].bg, color: HEALTH_STYLE[h].color, fontSize: 12 }}>
                    {n} {HEALTH_STYLE[h].label.toLowerCase()}{n > 1 ? 's' : ''}
                  </span>
                ))}
              </div>
            )
          })()}

          {healthLoading ? (
            <TableSkeleton rows={3} />
          ) : healthSeries.length === 0 ? (
            <div className="empty">
              <AlertCircle size={32} />
              <div className="empty-title">Nenhuma série recorrente encontrada</div>
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Label</th><th>Bot</th><th>Recorrência</th><th>Última ocorrência</th><th>Status</th><th></th></tr>
                </thead>
                <tbody>
                  {healthSeries.map(s => {
                    const HEALTH_STYLE = {
                      parada:    { label: 'Parada',    bg: 'rgba(248,113,113,.15)', color: 'var(--red, #f87171)' },
                      ativa:     { label: 'Ativa',     bg: 'rgba(34,211,160,.15)',  color: 'var(--green)' },
                      cancelada: { label: 'Cancelada', bg: 'rgba(156,163,175,.15)', color: 'var(--muted)' },
                      encerrada: { label: 'Encerrada', bg: 'rgba(156,163,175,.15)', color: 'var(--muted)' },
                    }
                    const st = HEALTH_STYLE[s.health] || HEALTH_STYLE.encerrada
                    return (
                      <tr key={s.familyId}>
                        <td style={{ fontWeight: 600 }}>{s.label || '(sem nome)'}</td>
                        <td>{s.botUsername ? `@${s.botUsername}` : '—'}</td>
                        <td>{s.recurrenceType === 'weekly' ? 'Semanal' : 'Diário'} às {s.recurrenceTime || '—'}</td>
                        <td className="mono" style={{ fontSize: 12 }}>{new Date(s.lastScheduledAt).toLocaleString('pt-BR')}</td>
                        <td>
                          <span className="badge" style={{ background: st.bg, color: st.color }}>{st.label}</span>
                        </td>
                        <td style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start', minWidth: 110 }}>
                          {s.health === 'parada' && (
                            <>
                              <button
                                className="btn btn-sm btn-ghost"
                                style={{ width: '100%' }}
                                disabled={resumingFamilyId === s.familyId}
                                onClick={() => handleResumeSeries(s.familyId)}
                              >
                                {resumingFamilyId === s.familyId ? '…' : 'Reagendar'}
                              </button>
                              <button
                                className="btn btn-sm btn-ghost"
                                style={{ width: '100%' }}
                                disabled={resumingFamilyId === s.familyId}
                                onClick={() => handleDismissSeries(s.familyId)}
                              >
                                Descartar
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {delayTarget && (
        <AdjustTimeModal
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
      {clickBreakdownId && <ClickBreakdownModal campaignId={clickBreakdownId} onClose={() => setClickBreakdownId(null)} toast={toast} />}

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
