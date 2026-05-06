import { useState, useEffect, useRef, useCallback } from 'react'
import { api } from '../lib/api'
import { Send, Upload, X, StopCircle, History, Zap, Table2, Pause, Play, Eye, Image, Video, Mic, FileText, Clock, BookTemplate, Copy, AlertTriangle, Users, Bot } from 'lucide-react'
import { SpeedSlider, getDefaultRate, getLimits } from '../components/SpeedSlider'
import { TemplatePickerModal } from './Templates'

/* ── StatusBadge ──────────────────────────────────────────────────────────────────────── */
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

function countCsvIds(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim())
  if (lines.length < 2) return 0
  const headers = lines[0].split(',').map(h => h.trim().toLowerCase())
  const idCol   = headers.indexOf('id') !== -1 ? headers.indexOf('id')
                : headers.indexOf('chat_id') !== -1 ? headers.indexOf('chat_id') : 0
  let count = 0
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',')
    const val  = (cols[idCol] || '').trim()
    if (/^\d+$/.test(val)) count++
  }
  return count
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
    const t = setInterval(fetchEta, 5000)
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
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/&lt;b&gt;(.*?)&lt;\/b&gt;/gs, '<strong>$1</strong>')
    .replace(/&lt;i&gt;(.*?)&lt;\/i&gt;/gs, '<em>$1</em>')
    .replace(/&lt;u&gt;(.*?)&lt;\/u&gt;/gs, '<u>$1</u>')
    .replace(/&lt;s&gt;(.*?)&lt;\/s&gt;/gs, '<s>$1</s>')
    .replace(/&lt;code&gt;(.*?)&lt;\/code&gt;/gs, '<code style="background:rgba(255,255,255,0.08);padding:1px 6px;border-radius:4px;font-family:var(--mono);font-size:12px">$1</code>')
    .replace(/\n/g, '<br/>')
}

// ... (resto do arquivo permanece igual até a função Campaigns)

export function Campaigns({ toast, registerNew }) {
  const [tab, setTab]         = useState('new')
  const [bots, setBots]       = useState([])
  const [sheets, setSheets]   = useState([])
  const [active, setActive]   = useState([])
  const [history, setHistory] = useState([])
  const [form, setForm]       = useState({ botId: '', message: '', fileUrl: '', fileType: 'text' })
  const [ratePerSecond, setRatePerSecond] = useState(getDefaultRate('text'))
  const [buttons, setButtons] = useState([])
  const [leadsSource, setLeadsSource] = useState('csv')
  const [csvFile, setCsvFile]           = useState(null)
  const [csvLeadsCount, setCsvLeadsCount] = useState(null)
  const [sheetsId, setSheetsId]         = useState('')
  const [sheetsTag, setSheetsTag]       = useState('')
  const [sheetsTotal, setSheetsTotal]   = useState(null)
  const [sheetsLoading, setSheetsLoading] = useState(false)
  const [selectedFile, setSelectedFile] = useState(null)
  const [loading, setLoading]     = useState(false)
  const [canceling, setCanceling] = useState(null)
  const [toggling, setToggling]   = useState(null)
  const [previewItem, setPreviewItem] = useState(null)
  const [launchEta, setLaunchEta] = useState(null)
  const [templatePicker, setTemplatePicker] = useState(false)
  const csvRef = useRef()

  const leadsCountForEta = leadsSource === 'csv' ? csvLeadsCount : sheetsTotal

  // Registra ação de ir para aba "novo disparo" no atalho N
  useEffect(() => {
    registerNew?.(() => setTab('new'))
    return () => registerNew?.(null)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function setF(k, v) { setForm(f => ({ ...f, [k]: v })) }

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
    const reader = new FileReader()
    reader.onload = e => {
      try {
        const count = countCsvIds(e.target.result)
        setCsvLeadsCount(count > 0 ? count : null)
      } catch { setCsvLeadsCount(null) }
    }
    reader.readAsText(file, 'utf-8')
  }

  useEffect(() => {
    api.listBots().then(d => setBots(d.bots || [])).catch(() => {})
    api.listSheets().then(d => setSheets(d.sheets || [])).catch(() => {})
    loadActive()
    loadHistory()
    const t = setInterval(async () => {
      try {
        const d = await api.getCampaigns()
        setActive(prev => {
          const next = d.active || []
          if (prev.length > 0 && next.length < prev.length) loadHistory()
          return next
        })
      } catch {}
    }, 5000)
    return () => clearInterval(t)
  }, [])

  async function loadActive()  { try { const d = await api.getCampaigns(); setActive(d.active || [])   } catch {} }
  async function loadHistory() { try { const d = await api.getCampaigns(); setHistory(d.history || []) } catch {} }

  function switchLeadsSource(src) {
    setLeadsSource(src)
    setSheetsTotal(null)
    setCsvFile(null)
    setCsvLeadsCount(null)
    setLaunchEta(null)
  }

  async function loadSheetsLeads() {
    if (!sheetsId) return
    const sheet = sheets.find(s => s.id === sheetsId)
    if (!sheet) return
    setSheetsLoading(true)
    setSheetsTotal(null)
    try {
      const d = await api.getSheetsLeads(sheet.url, sheetsTag)
      setSheetsTotal(d.total ?? 0)
      if (!d.total) toast('Nenhum lead encontrado', 'warn')
      else toast(`${d.total.toLocaleString('pt-BR')} leads carregados`, 'ok')
    } catch (e) {
      toast(e.message, 'err')
      setSheetsTotal(0)
    } finally { setSheetsLoading(false) }
  }

  function reuseFromHistory(c) {
    const fileType = c.file_type || c.type || 'text'
    const message  = c.message_override || c.message || c.caption || ''
    const fileUrl  = c.file_url || ''
    const parsedButtons = (() => {
      try { return Array.isArray(c.buttons) ? c.buttons : (c.buttons ? JSON.parse(c.buttons) : []) }
      catch { return [] }
    })()

    setForm({ botId: c.bot_id || '', message, fileUrl, fileType })
    setButtons(parsedButtons.filter(b => b && b.text))
    setRatePerSecond(getDefaultRate(fileType))
    setCsvFile(null)
    setCsvLeadsCount(null)
    setSheetsTotal(null)
    setSheetsId('')
    setSheetsTag('')
    setLaunchEta(null)
    setSelectedFile(null)
    setTab('new')
    toast('Campanha copiada — selecione os leads e dispare', 'ok')
  }

  async function submit() {
    if (!form.botId) {
      toast('Selecione um bot', 'err')
      return
    }

    if (leadsSource === 'csv') {
      if (!csvFile) {
        toast('Selecione um arquivo CSV', 'err')
        return
      }
    } else {
      if (!sheetsId) {
        toast('Selecione uma planilha', 'err')
        return
      }
      if (sheetsTotal === null) {
        toast('Clique em "Carregar leads" antes de disparar', 'warn')
        return
      }
      if (sheetsTotal === 0) {
        toast('Nenhum lead encontrado na planilha', 'err')
        return
      }
    }

    if (form.fileType !== 'text' && !form.fileUrl) {
      toast('Capture ou informe um file_id', 'err')
      return
    }

    setLoading(true)
    setLaunchEta(null)

    try {
      const sheet = sheets.find(s => s.id === sheetsId)
      const fd = new FormData()

      if (leadsSource === 'csv') {
        fd.append('csv', csvFile)
        fd.append('leadsSource', 'csv')
      } else {
        fd.append('leadsSource', 'sheets')
        fd.append('sheetsUrl', sheet?.url || '')
        if (sheetsTag) fd.append('sheetsTag', sheetsTag)
      }

      Object.entries(form).forEach(([k, v]) => fd.append(k, v))
      fd.append('ratePerSecond', String(ratePerSecond))

      const vb = buttons.filter(b => b.text && b.value)
      if (vb.length) fd.append('buttons', JSON.stringify(vb))

      const d = await api.createCampaign(fd)
      const etaFormatted = d.eta?.formatted

      toast(
        `Campanha iniciada — ${d.total?.toLocaleString('pt-BR')} leads${etaFormatted ? ` · ETA ${etaFormatted}` : ''}`,
        'ok',
      )

      if (d.eta) setLaunchEta(d.eta)

      setCsvFile(null); setCsvLeadsCount(null)
      setSheetsTotal(null); setSheetsId(''); setSheetsTag('')
      setTab('active'); loadActive()
    } catch (e) {
      toast(e.message, 'err')
    } finally {
      setLoading(false)
    }
  }

  async function cancel(id) {
    if (canceling) return
    setCanceling(id)
    try {
      await api.cancelCampaign(id)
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

  function applyTemplate(tpl) {
    setF('message', tpl.message || '')
    if (tpl.fileType) {
      handleFileTypeChange(tpl.fileType)
      if (tpl.fileUrl) setF('fileUrl', tpl.fileUrl)
    }
    if (tpl.buttons && tpl.buttons.length > 0) setButtons(tpl.buttons)
    setTemplatePicker(false)
    toast(`Template "${tpl.name}" aplicado`, 'ok')
  }

  const addBtn    = ()        => setButtons(b => b.length < 3 ? [...b, { text: '', type: 'url', value: '' }] : b)
  const removeBtn = i         => setButtons(b => b.filter((_, j) => j !== i))
  const setBtn    = (i, k, v) => setButtons(b => b.map((x, j) => j === i ? { ...x, [k]: v } : x))
  const { min: rMin, max: rMax } = getLimits(form.fileType)

  const leadsSummary = (() => {
    const total = leadsCountForEta || 0
    const srcLabel = leadsSource === 'csv' ? 'CSV' : 'Google Sheets'
    if (total <= 0) return `Nenhum lead carregado ainda (${srcLabel})`
    return `${total.toLocaleString('pt-BR')} leads (${srcLabel})`
  })()

  const riskLevel = (() => {
    const total = leadsCountForEta || 0
    if (!total) return null
    if (total > 100000) return 'alto'
    if (total > 20000)  return 'medio'
    return 'baixo'
  })()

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
      </div>

      {tab === 'new' && (
        <div className="campaigns-new-grid">

          {/* Coluna esquerda — fluxo em passos mentais */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

            {/* Passo 1: Bot e tipo de mensagem */}
            <div className="card" style={{ padding: '16px 20px' }}>
              <div className="step-label">
                <span className="step-dot">1</span>
                <div className="step-text">
                  <div className="step-title">Escolha o bot e o tipo de mensagem</div>
                  <div className="step-sub">O bot define de qual @usuario as mensagens sairão.</div>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr)', gap: 12, marginTop: 12 }}>
                <div>
                  <label className="label">Bot *</label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Bot size={14} color="var(--muted)" />
                    <select className="select" value={form.botId} onChange={e => setF('botId', e.target.value)}>
                      <option value="">Selecionar bot</option>
                      {bots.map(b => (
                        <option key={b.id} value={b.id}>
                          {b.name}{b.username ? ` (@${b.username})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  {!form.botId && (
                    <div style={{ fontSize: 11, color: 'var(--muted2)', marginTop: 4 }}>
                      Nenhum bot selecionado. Vá em <strong>Bots</strong> para cadastrar.
                    </div>
                  )}
                </div>

                <div>
                  <label className="label">Tipo de mensagem</label>
                  <select className="select" value={form.fileType} onChange={e => handleFileTypeChange(e.target.value)}>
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
            </div>

            {/* Passo 2: Origem dos leads */}
            <div className="card" style={{ padding: '16px 20px' }}>
              <div className="step-label">
                <span className="step-dot">2</span>
                <div className="step-text">
                  <div className="step-title">Escolha de onde vêm os leads</div>
                  <div className="step-sub">Use um CSV ou uma planilha do Google Sheets já cadastrada.</div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 6, margin: '12px 0 16px', background: 'var(--bg3)', borderRadius: 8, padding: 4 }}>
                {[['csv', Upload, 'CSV'], ['sheets', Table2, 'Google Sheets']].map(([v, Icon, l]) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => switchLeadsSource(v)}
                    style={{
                      flex: 1,
                      padding: '6px 10px',
                      borderRadius: 6,
                      border: 'none',
                      cursor: 'pointer',
                      fontSize: 12,
                      fontWeight: 600,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 6,
                      transition: 'all 0.15s',
                      background: leadsSource === v ? 'var(--bg2)' : 'transparent',
                      color: leadsSource === v ? 'var(--text)' : 'var(--muted)',
                      boxShadow: leadsSource === v ? 'var(--shadow-sm, 0 1px 3px rgba(0,0,0,.15))' : 'none',
                    }}
                  >
                    <Icon size={12} /> {l}
                  </button>
                ))}
              </div>

              {leadsSource === 'csv' ? (
                <div style={{ marginBottom: 8 }}>
                  <label className="label">Arquivo CSV *</label>
                  <input
                    ref={csvRef}
                    type="file"
                    accept=".csv"
                    style={{ display: 'none' }}
                    onChange={e => handleCsvSelect(e.target.files[0] || null)}
                  />

                  {csvFile ? (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '8px 12px',
                        background: 'var(--bg2)',
                        border: '1px solid var(--border)',
                        borderRadius: 8,
                        height: 38,
                      }}
                    >
                      <Upload size={13} color="var(--accent)" style={{ flexShrink: 0 }} />
                      <span
                        style={{
                          fontSize: 12,
                          flex: 1,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {csvFile.name}
                      </span>
                      {csvLeadsCount !== null && (
                        <span
                          style={{
                            fontSize: 11,
                            color: 'var(--green)',
                            fontFamily: 'var(--mono)',
                            whiteSpace: 'nowrap',
                            marginRight: 4,
                          }}
                        >
                          {csvLeadsCount.toLocaleString('pt-BR')} ids
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setCsvFile(null)
                          setCsvLeadsCount(null)
                          setLaunchEta(null)
                        }}
                        style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', padding: 0 }}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-ghost w-full"
                      style={{ justifyContent: 'center' }}
                      onClick={() => csvRef.current?.click()}
                    >
                      <Upload size={13} /> Selecionar CSV
                    </button>
                  )}

                  <div style={{ fontSize: 11, color: 'var(--muted2)', marginTop: 4 }}>
                    Coluna obrigatória: <span className="mono">id</span>. Outras colunas (como <span className="mono">first_name</span>) são opcionais.
                  </div>
                </div>
              ) : (
                <div style={{ marginBottom: 8 }}>
                  <SheetsLeadsPicker
                    sheets={sheets}
                    sheetsId={sheetsId}
                    onSheetsId={id => {
                      setSheetsId(id)
                      setSheetsTotal(null)
                    }}
                    sheetsTag={sheetsTag}
                    onSheetsTag={setSheetsTag}
                    sheetsTotal={sheetsTotal}
                    onLoad={loadSheetsLeads}
                    loading={sheetsLoading}
                  />
                </div>
              )}

              <div
                style={{
                  marginTop: 10,
                  padding: '8px 10px',
                  borderRadius: 8,
                  background: 'var(--bg3)',
                  fontSize: 11,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  color: 'var(--muted)',
                }}
              >
                <Users size={12} />
                <span>{leadsSummary}</span>
              </div>

              {riskLevel && (
                <div
                  style={{
                    marginTop: 8,
                    padding: '6px 10px',
                    borderRadius: 8,
                    fontSize: 11,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    background:
                      riskLevel === 'alto'
                        ? 'rgba(248,113,113,0.1)'
                        : riskLevel === 'medio'
                        ? 'rgba(245,158,11,0.08)'
                        : 'rgba(16,185,129,0.06)',
                    color:
                      riskLevel === 'alto'
                        ? 'var(--red)'
                        : riskLevel === 'medio'
                        ? 'var(--yellow)'
                        : 'var(--green)',
                  }}
                >
                  <AlertTriangle size={11} />
                  <span>
                    Volume {riskLevel === 'alto' ? 'alto' : riskLevel === 'medio' ? 'médio' : 'baixo'} de leads. Ajuste a velocidade se necessário.
                  </span>
                </div>
              )}
            </div>

            {/* Passo 3: Texto e botões */}
            <div className="card">
              <div className="step-label">
                <span className="step-dot">3</span>
                <div className="step-text">
                  <div className="step-title">Escreva a mensagem e os botões</div>
                  <div className="step-sub">Use variáveis como {'{first_name}'} para personalizar.</div>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '12px 0 10px' }}>
                <span className="card-title" style={{ marginBottom: 0 }}>{form.fileType === 'text' ? 'Mensagem' : 'Legenda'}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 11, color: 'var(--muted2)', fontFamily: 'var(--mono)' }}>
                    {(form.message || '').replace(/<[^>]+>/g, '').length} chars
                  </span>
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
              />

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  margin: '16px 0 10px',
                }}
              >
                <span className="card-title" style={{ marginBottom: 0 }}>Botões inline</span>
                {buttons.length < 3 && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={addBtn}>
                    + Adicionar
                  </button>
                )}
              </div>

              {buttons.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--muted2)', padding: '8px 0' }}>
                  Nenhum botão adicionado
                </div>
              ) : (
                buttons.map((b, i) => (
                  <div
                    key={i}
                    className="btn-row-mobile"
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 90px 1fr 32px',
                      gap: 6,
                      marginBottom: 6,
                    }}
                  >
                    <input
                      className="input"
                      placeholder="Texto"
                      value={b.text}
                      onChange={e => setBtn(i, 'text', e.target.value)}
                    />
                    <select
                      className="select"
                      value={b.type}
                      onChange={e => setBtn(i, 'type', e.target.value)}
                    >
                      <option value="url">URL</option>
                      <option value="start">START</option>
                    </select>
                    <input
                      className="input"
                      placeholder={b.type === 'url' ? 'https://...' : 'param'}
                      value={b.value}
                      onChange={e => setBtn(i, 'value', e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => removeBtn(i)}
                      style={{ padding: '0 8px' }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))
              )}
            </div>

            {/* Passo 4: Velocidade e confirmação */}
            <div className="card" style={{ padding: '16px 20px' }}>
              <div className="step-label">
                <span className="step-dot">4</span>
                <div className="step-text">
                  <div className="step-title">Defina a velocidade e confirme</div>
                  <div className="step-sub">Ajuste para equilibrar tempo de envio e segurança do bot.</div>
                </div>
              </div>

              <div style={{ padding: '14px 0 0' }}>
                <SpeedSlider
                  fileType={form.fileType}
                  value={ratePerSecond}
                  onChange={v => {
                    setRatePerSecond(v)
                    setLaunchEta(null)
                  }}
                />
                <div style={{ fontSize: 11, color: 'var(--muted2)', marginTop: 20 }}>
                  Intervalo: {rMin}–{rMax} msg/s para tipo <strong>{form.fileType}</strong>
                </div>

                {leadsCountForEta > 0 && !launchEta && (
                  <EtaEstimate leadsCount={leadsCountForEta} ratePerSecond={ratePerSecond} />
                )}

                {launchEta && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '10px 14px',
                      borderRadius: 8,
                      marginTop: 10,
                      background: 'rgba(16,185,129,0.07)',
                      border: '1px solid rgba(16,185,129,0.2)',
                    }}
                  >
                    <Clock size={14} color="var(--green)" style={{ flexShrink: 0 }} />
                    <div style={{ fontSize: 12, lineHeight: 1.5 }}>
                      <span style={{ color: 'var(--green)', fontWeight: 700 }}>Campanha em andamento · </span>
                      <span
                        style={{
                          color: 'var(--accent)',
                          fontFamily: 'var(--mono)',
                          fontWeight: 700,
                        }}
                      >
                        {launchEta.formatted}
                      </span>
                      <span style={{ color: 'var(--muted)' }}>
                        {' '}
                        restantes @ {Number(launchEta.currentRate).toFixed(1)} msg/s
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div
                style={{
                  marginTop: 16,
                  marginBottom: 10,
                  padding: '8px 10px',
                  borderRadius: 8,
                  background: 'var(--bg3)',
                  fontSize: 11,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <AlertTriangle size={11} color="var(--yellow)" />
                <span>
                  Revise o bot, origem dos leads e mensagem antes de disparar. Esse envio não pode ser desfeito.
                </span>
              </div>

              <button
                type="button"
                className="btn btn-primary w-full"
                style={{ justifyContent: 'center', padding: '10px 16px', fontSize: 14 }}
                disabled={loading}
                onClick={submit}
              >
                {loading ? 'Enfileirando...' : (
                  <>
                    <Send size={14} /> Disparar agora
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Coluna direita — Prévia + Teste */}
          {/* ... parte direita permanece igual ao original ... */}
        </div>
      )}

      {/* resto das abas (active/history) permanece igual */}
    </div>
  )
}
