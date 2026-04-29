import { useState, useEffect, useRef } from 'react'
import { api } from '../lib/api'
import { Send, Upload, X, StopCircle, History, Zap } from 'lucide-react'

export function Campaigns({ toast }) {
  const [tab, setTab]           = useState('new')
  const [bots, setBots]         = useState([])
  const [active, setActive]     = useState([])
  const [history, setHistory]   = useState([])
  const [form, setForm]         = useState({
    botId: '', message: '', fileUrl: '', fileType: 'text',
    caption: '', parseMode: '', ratePerMin: '600',
  })
  const [buttons, setButtons]   = useState([{ text: '', type: 'url', value: '' }])
  const [csvFile, setCsvFile]   = useState(null)
  const [loading, setLoading]   = useState(false)
  const fileRef = useRef()

  useEffect(() => {
    api.listBots().then(d => setBots(d.bots)).catch(() => {})
    loadActive()
    loadHistory()
    const t = setInterval(async () => {
      const d = await api.getCampaigns().catch(() => null)
      if (!d) return
      setActive(d.active || [])
      // Se havia campanhas ativas e agora sumiram, recarrega histórico
      setActive(prev => {
        if (prev.length > 0 && (d.active || []).length < prev.length) {
          loadHistory()
        }
        return d.active || []
      })
    }, 5000)
    return () => clearInterval(t)
  }, [])

  async function loadActive() {
    try { const d = await api.getCampaigns(); setActive(d.active || []) } catch {}
  }

  async function loadHistory() {
    try { const d = await api.getCampaigns(); setHistory(d.history || []) } catch {}
  }

  // Renderiza HTML do Telegram (tags b, i, u, s, code, a) de forma segura
  function renderTelegramHtml(text) {
    if (!text) return ''
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/&lt;b&gt;(.*?)&lt;\/b&gt;/gs, '<strong>$1</strong>')
      .replace(/&lt;i&gt;(.*?)&lt;\/i&gt;/gs, '<em>$1</em>')
      .replace(/&lt;u&gt;(.*?)&lt;\/u&gt;/gs, '<u>$1</u>')
      .replace(/&lt;s&gt;(.*?)&lt;\/s&gt;/gs, '<s>$1</s>')
      .replace(/&lt;code&gt;(.*?)&lt;\/code&gt;/gs, '<code style="background:var(--bg3);padding:1px 4px;border-radius:3px;font-family:var(--mono);font-size:12px">$1</code>')
      .replace(/&lt;a href="(.*?)"&gt;(.*?)&lt;\/a&gt;/gs, '<span style="color:var(--accent);text-decoration:underline">$2</span>')
      .replace(/\n/g, '<br/>')
  }

  function setF(k, v) { setForm(f => ({ ...f, [k]: v })) }

  async function submit(e) {
    e.preventDefault()
    if (!csvFile) { toast('Selecione um arquivo CSV', 'err'); return }
    if (!form.botId) { toast('Selecione um bot', 'err'); return }
    setLoading(true)
    try {
      const fd = new FormData()
      fd.append('csv', csvFile)
      fd.append('botId', form.botId)
      fd.append('message', form.message)
      fd.append('fileUrl', form.fileUrl)
      fd.append('fileType', form.fileType)
      fd.append('caption', form.caption)
      fd.append('parseMode', form.parseMode)
      fd.append('ratePerMin', form.ratePerMin)
      const validBtns = buttons.filter(b => b.text && b.value)
      if (validBtns.length) fd.append('buttons', JSON.stringify(validBtns))
      const d = await api.createCampaign(fd)
      toast(`Campanha iniciada — ${d.total?.toLocaleString('pt-BR')} leads`, 'ok')
      setCsvFile(null); setTab('active'); loadActive()
    } catch (e) { toast(e.message, 'err') }
    finally { setLoading(false) }
  }

  async function cancel(id) {
    try { await api.cancelCampaign(id); toast('Campanha cancelada', 'ok'); loadActive() }
    catch (e) { toast(e.message, 'err') }
  }

  const addBtn = () => setButtons(b => [...b, { text: '', type: 'url', value: '' }])
  const removeBtn = (i) => setButtons(b => b.filter((_, j) => j !== i))
  const setBtn = (i, k, v) => setButtons(b => b.map((x, j) => j === i ? { ...x, [k]: v } : x))

  return (
    <div className="page">
      <div className="page-header">
        <div className="page-title">Disparos</div>
        <div className="page-sub">Envio imediato para CSV</div>
      </div>

      <div className="tabs">
        <button className={`tab ${tab === 'new' ? 'active' : ''}`} onClick={() => setTab('new')}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Zap size={13} /> Novo disparo</span>
        </button>
        <button className={`tab ${tab === 'active' ? 'active' : ''}`} onClick={() => { setTab('active'); loadActive() }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Send size={13} /> Ativos {active.length > 0 && <span className="badge badge-blue" style={{ padding: '1px 6px' }}>{active.length}</span>}</span>
        </button>
        <button className={`tab ${tab === 'history' ? 'active' : ''}`} onClick={() => { setTab('history'); loadHistory() }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><History size={13} /> Histórico</span>
        </button>
      </div>

      {tab === 'new' && (
        <form onSubmit={submit}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 360px', gap: 20, alignItems: 'start' }}>
            <div className="card">
              <div className="grid-2">
                <div className="form-group">
                  <label className="label">Bot *</label>
                  <select className="select" value={form.botId} onChange={e => setF('botId', e.target.value)} required>
                    <option value="">Selecionar bot</option>
                    {bots.map(b => <option key={b.id} value={b.id}>{b.name} {b.username ? `(@${b.username})` : ''}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="label">Tipo de mensagem</label>
                  <select className="select" value={form.fileType} onChange={e => setF('fileType', e.target.value)}>
                    <option value="text">Texto</option>
                    <option value="photo">Foto</option>
                    <option value="video">Vídeo</option>
                    <option value="audio">Áudio</option>
                    <option value="document">Documento</option>
                    <option value="video_note">Vídeo circular</option>
                  </select>
                </div>
              </div>

              <div className="form-group">
                <label className="label">Mensagem</label>
                <textarea className="textarea" placeholder="Texto da mensagem... Use {first_name} para variáveis" value={form.message} onChange={e => setF('message', e.target.value)} />
              </div>

              {form.fileType !== 'text' && (
                <div className="form-group">
                  <label className="label">URL do arquivo (file_id ou URL)</label>
                  <input className="input" placeholder="AgACAgIAAxk..." value={form.fileUrl} onChange={e => setF('fileUrl', e.target.value)} />
                </div>
              )}

              {/* Botões inline */}
              <div className="divider" />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)' }}>BOTÕES INLINE</span>
                {buttons.length < 3 && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={addBtn}>
                    <Plus size={12} /> Adicionar
                  </button>
                )}
              </div>
              {buttons.map((b, i) => (
                <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 100px 1fr 32px', gap: 8, marginBottom: 8 }}>
                  <input className="input" placeholder="Texto do botão" value={b.text} onChange={e => setBtn(i, 'text', e.target.value)} />
                  <select className="select" value={b.type} onChange={e => setBtn(i, 'type', e.target.value)}>
                    <option value="url">URL</option>
                    <option value="start">START</option>
                  </select>
                  <input className="input" placeholder={b.type === 'url' ? 'https://...' : 'param'} value={b.value} onChange={e => setBtn(i, 'value', e.target.value)} />
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeBtn(i)} style={{ padding: '0 8px' }}>
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>

            {/* Coluna direita */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {/* Preview */}
              <div className="card">
                <div className="card-title">Prévia</div>
                <div style={{
                  background: 'var(--bg2)', borderRadius: 10, padding: '12px 14px',
                  minHeight: 60, fontSize: 13, lineHeight: 1.6, color: 'var(--text)',
                  wordBreak: 'break-word',
                }}>
                  {form.message ? (
                    <div dangerouslySetInnerHTML={{ __html: renderTelegramHtml(form.message) }} />
                  ) : (
                    <span style={{ color: 'var(--muted2)', fontSize: 12 }}>A mensagem aparecerá aqui...</span>
                  )}
                  {buttons.filter(b => b.text && b.value).length > 0 && (
                    <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 5 }}>
                      {buttons.filter(b => b.text && b.value).map((b, i) => (
                        <div key={i} style={{
                          background: 'var(--bg3)', border: '1px solid var(--border2)',
                          borderRadius: 6, padding: '5px 10px', fontSize: 12,
                          color: 'var(--accent)', textAlign: 'center',
                        }}>{b.text}</div>
                      ))}
                    </div>
                  )}
                </div>
                <div style={{ fontSize: 10, color: 'var(--muted2)', marginTop: 6 }}>
                  {form.message.length} chars
                </div>
              </div>

              {/* CSV Upload */}
              <div className="card">
                <div className="card-title">Arquivo CSV</div>
                <input ref={fileRef} type="file" accept=".csv" style={{ display: 'none' }} onChange={e => setCsvFile(e.target.files[0])} />
                {csvFile ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', background: 'var(--bg2)', borderRadius: 8 }}>
                    <Upload size={14} color="var(--accent)" />
                    <span style={{ fontSize: 12, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{csvFile.name}</span>
                    <button type="button" onClick={() => setCsvFile(null)} style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', padding: 0 }}>
                      <X size={12} />
                    </button>
                  </div>
                ) : (
                  <button type="button" className="btn btn-ghost w-full" style={{ justifyContent: 'center' }} onClick={() => fileRef.current.click()}>
                    <Upload size={14} /> Selecionar CSV
                  </button>
                )}
                <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 8 }}>
                  Coluna obrigatória: <span className="mono">id</span> (chat_id do Telegram)
                </div>
              </div>

              {/* Velocidade */}
              <div className="card">
                <div className="card-title">Velocidade</div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="label">Mensagens por minuto</label>
                  <input className="input" type="number" min="60" max="1400" value={form.ratePerMin} onChange={e => setF('ratePerMin', e.target.value)} />
                  <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>Máximo: 1.400/min</div>
                </div>
              </div>

              <button type="submit" className="btn btn-primary" style={{ justifyContent: 'center' }} disabled={loading}>
                {loading ? 'Enfileirando...' : <><Send size={14} /> Disparar agora</>}
              </button>
            </div>
          </div>
        </form>
      )}

      {tab === 'active' && (
        <div className="card">
          {active.length === 0 ? (
            <div className="empty">
              <Send size={32} />
              <div className="empty-title">Nenhuma campanha ativa</div>
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>ID</th><th>Total</th><th>Enviados</th><th>Falhas</th><th>Progresso</th><th></th></tr></thead>
                <tbody>
                  {active.map(c => {
                    const pct = c.leads_count > 0 ? Math.round(((c.sent + c.failed) / c.leads_count) * 100) : 0
                    return (
                      <tr key={c.id}>
                        <td><span className="mono" style={{ fontSize: 11 }}>{c.id.slice(0, 12)}…</span></td>
                        <td className="mono">{c.leads_count?.toLocaleString('pt-BR')}</td>
                        <td className="mono text-green">{c.sent?.toLocaleString('pt-BR')}</td>
                        <td className="mono text-red">{c.failed?.toLocaleString('pt-BR')}</td>
                        <td style={{ minWidth: 140 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <div className="progress" style={{ flex: 1 }}><div className="progress-fill" style={{ width: `${pct}%` }} /></div>
                            <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>{pct}%</span>
                          </div>
                        </td>
                        <td><button className="btn btn-danger btn-sm" onClick={() => cancel(c.id)}><StopCircle size={12} /> Cancelar</button></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'history' && (
        <div className="card">
          {history.length === 0 ? (
            <div className="empty"><History size={32} /><div className="empty-title">Sem histórico</div></div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>ID</th><th>Status</th><th>Total</th><th>Enviados</th><th>Falhas</th><th>Duração</th><th>Data</th></tr></thead>
                <tbody>
                  {history.map(c => (
                    <tr key={c.id}>
                      <td><span className="mono" style={{ fontSize: 11 }}>{c.id.slice(0, 12)}…</span></td>
                      <td><StatusBadge status={c.status} /></td>
                      <td className="mono">{c.leads_count?.toLocaleString('pt-BR')}</td>
                      <td className="mono text-green">{c.sent?.toLocaleString('pt-BR')}</td>
                      <td className="mono text-red">{c.failed?.toLocaleString('pt-BR')}</td>
                      <td className="mono" style={{ color: 'var(--muted)', fontSize: 12 }}>{fmtDuration(c.duration_sec)}</td>
                      <td style={{ color: 'var(--muted)', fontSize: 12 }}>{new Date(c.created_at).toLocaleString('pt-BR')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function Plus({ size }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
}

function StatusBadge({ status }) {
  const map = {
    completed: ['badge-green', 'Concluído'],
    canceled:  ['badge-yellow', 'Cancelado'],
    failed:    ['badge-red', 'Falhou'],
    running:   ['badge-blue', 'Rodando'],
  }
  const [cls, label] = map[status] || ['badge-gray', status]
  return <span className={`badge ${cls}`}>{label}</span>
}

function fmtDuration(sec) {
  if (!sec) return '—'
  if (sec < 60) return `${sec}s`
  const m = Math.floor(sec / 60), s = sec % 60
  return s > 0 ? `${m}m ${s}s` : `${m}m`
}
