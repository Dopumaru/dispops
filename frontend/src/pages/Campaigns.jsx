import { useState, useEffect, useRef } from 'react'
import { api } from '../lib/api'
import { Send, Upload, X, StopCircle, History, Zap, Bold, Italic, Underline, Strikethrough, Code } from 'lucide-react'

// ── Editor com toolbar ────────────────────────────────────────────────────────
function MsgEditor({ value, onChange, placeholder }) {
  const ref = useRef()

  function wrap(open, close) {
    const el = ref.current
    if (!el) return
    const start = el.selectionStart
    const end   = el.selectionEnd
    const sel   = el.value.slice(start, end)
    const newVal = el.value.slice(0, start) + open + sel + close + el.value.slice(end)
    onChange(newVal)
    setTimeout(() => {
      el.focus()
      el.selectionStart = start + open.length
      el.selectionEnd   = start + open.length + sel.length
    }, 0)
  }

  const btns = [
    { label: 'B', title: 'Negrito',     open: '<b>',    close: '</b>',    style: { fontWeight: 700 } },
    { label: 'I', title: 'Itálico',     open: '<i>',    close: '</i>',    style: { fontStyle: 'italic' } },
    { label: 'U', title: 'Sublinhado',  open: '<u>',    close: '</u>',    style: { textDecoration: 'underline' } },
    { label: 'S', title: 'Tachado',     open: '<s>',    close: '</s>',    style: { textDecoration: 'line-through' } },
    { label: '<>', title: 'Código',     open: '<code>', close: '</code>', style: { fontFamily: 'var(--mono)', fontSize: 11 } },
  ]

  return (
    <div>
      <div style={{ display:'flex', gap:2, padding:'5px 8px', background:'var(--bg3)', border:'1px solid var(--border)', borderBottom:'none', borderRadius:'8px 8px 0 0' }}>
        {btns.map(b => (
          <button key={b.label} type="button" title={b.title}
            onMouseDown={e => { e.preventDefault(); wrap(b.open, b.close) }}
            style={{ ...b.style, background:'transparent', border:'none', borderRadius:5, padding:'4px 8px', cursor:'pointer', color:'var(--muted)', fontSize:12 }}
            onMouseEnter={e => { e.currentTarget.style.background='var(--bg2)'; e.currentTarget.style.color='var(--text)' }}
            onMouseLeave={e => { e.currentTarget.style.background='transparent'; e.currentTarget.style.color='var(--muted)' }}
          >{b.label}</button>
        ))}
      </div>
      <textarea
        ref={ref}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        style={{ width:'100%', minHeight:120, padding:'10px 12px', background:'var(--bg2)', border:'1px solid var(--border)', borderRadius:'0 0 8px 8px', color:'var(--text)', fontSize:13, lineHeight:1.6, outline:'none', fontFamily:'var(--font)', resize:'vertical', boxSizing:'border-box' }}
      />
    </div>
  )
}

// ── Preview ───────────────────────────────────────────────────────────────────
function MsgPreview({ message, buttons, fileType, selectedFile, fileUrl }) {
  const [objectUrl, setObjectUrl] = useState(null)

  useEffect(() => {
    if (selectedFile) {
      const url = URL.createObjectURL(selectedFile)
      setObjectUrl(url)
      return () => URL.revokeObjectURL(url)
    } else {
      setObjectUrl(null)
    }
  }, [selectedFile])

  function renderHtml(t) {
    if (!t) return ''
    return t
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
      .replace(/&lt;b&gt;(.*?)&lt;\/b&gt;/gs,'<strong>$1</strong>')
      .replace(/&lt;i&gt;(.*?)&lt;\/i&gt;/gs,'<em>$1</em>')
      .replace(/&lt;u&gt;(.*?)&lt;\/u&gt;/gs,'<u>$1</u>')
      .replace(/&lt;s&gt;(.*?)&lt;\/s&gt;/gs,'<s>$1</s>')
      .replace(/&lt;code&gt;(.*?)&lt;\/code&gt;/gs,'<code style="background:var(--bg3);padding:1px 5px;border-radius:3px;font-family:var(--mono);font-size:12px">$1</code>')
      .replace(/\n/g,'<br/>')
  }

  const validBtns = (buttons||[]).filter(b=>b.text&&b.value)
  const mediaUrl = objectUrl || (fileUrl && !fileUrl.startsWith('Ag') ? fileUrl : null)

  function renderMedia() {
    if (!selectedFile && !mediaUrl) return null
    if (fileType === 'photo') {
      return mediaUrl
        ? <img src={mediaUrl} alt="preview" style={{ width:'100%', borderRadius:8, marginBottom:8, maxHeight:200, objectFit:'cover' }} />
        : <MediaPlaceholder icon="🖼" label={selectedFile?.name || 'Foto'} />
    }
    if (fileType === 'video' || fileType === 'video_note') {
      return mediaUrl
        ? <video src={mediaUrl} controls style={{ width:'100%', borderRadius:8, marginBottom:8, maxHeight:200 }} />
        : <MediaPlaceholder icon="🎥" label={selectedFile?.name || 'Vídeo'} />
    }
    if (fileType === 'audio' || fileType === 'voice') {
      return mediaUrl
        ? <audio src={mediaUrl} controls style={{ width:'100%', marginBottom:8 }} />
        : <MediaPlaceholder icon="🎵" label={selectedFile?.name || 'Áudio'} />
    }
    if (fileType === 'document') {
      return <MediaPlaceholder icon="📄" label={selectedFile?.name || 'Documento'} />
    }
    return null
  }

  return (
    <div className="card">
      <div className="card-title">Prévia</div>
      <div style={{ background:'var(--bg2)', borderRadius:10, padding:'12px 14px', minHeight:60, fontSize:13, lineHeight:1.6, color:'var(--text)', wordBreak:'break-word' }}>
        {renderMedia()}
        {message
          ? <div dangerouslySetInnerHTML={{ __html: renderHtml(message) }} />
          : !selectedFile && !mediaUrl && <span style={{ color:'var(--muted2)', fontSize:12 }}>A mensagem aparecerá aqui...</span>}
        {validBtns.length > 0 && (
          <div style={{ marginTop:10, display:'flex', flexDirection:'column', gap:5 }}>
            {validBtns.map((b,i) => (
              <div key={i} style={{ background:'var(--bg3)', border:'1px solid var(--border2)', borderRadius:6, padding:'5px 10px', fontSize:12, color:'var(--accent)', textAlign:'center' }}>
                {b.text}
              </div>
            ))}
          </div>
        )}
      </div>
      <div style={{ fontSize:10, color:'var(--muted2)', marginTop:4 }}>{(message||'').replace(/<[^>]+>/g,'').length} chars</div>
    </div>
  )
}

function MediaPlaceholder({ icon, label }) {
  return (
    <div style={{ display:'flex', alignItems:'center', gap:8, padding:'10px 12px', background:'var(--bg3)', borderRadius:8, marginBottom:8, fontSize:12, color:'var(--muted)' }}>
      <span style={{ fontSize:20 }}>{icon}</span>
      <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{label}</span>
    </div>
  )
}

// ── Teste completo + captura de file_id ───────────────────────────────────────
function TestSender({ botId, bots, fileType, fileUrl, onFileUrl, selectedFile, onSelectedFile, message, buttons, toast }) {
  const [telegramId, setTelegramId] = useState('')
  const [sending, setSending]       = useState(false)
  const fileRef = useRef()

  async function sendTest() {
    if (!botId)      { toast('Selecione um bot primeiro', 'err'); return }
    if (!telegramId) { toast('Informe seu Telegram ID', 'err'); return }
    if (fileType !== 'text' && !selectedFile && !fileUrl) {
      toast('Selecione um arquivo ou informe um file_id', 'err'); return
    }
    setSending(true)
    try {
      const bot = bots.find(b => b.id === botId)
      if (!bot) throw new Error('Bot não encontrado')
      const validBtns = (buttons||[]).filter(b => b.text && b.value)
      const reply_markup = validBtns.length > 0
        ? JSON.stringify({ inline_keyboard: validBtns.map(b => ([{ text: b.text, url: b.type === 'url' ? b.value : `https://t.me/${b.value}` }])) })
        : null

      if (fileType === 'text') {
        const params = new URLSearchParams({ chat_id: telegramId, text: message || 'Teste', parse_mode: 'HTML' })
        if (reply_markup) params.append('reply_markup', reply_markup)
        const res = await fetch(`https://api.telegram.org/bot${bot.token}/sendMessage`, { method:'POST', body: params })
        const data = await res.json()
        if (!data.ok) throw new Error(data.description || 'Erro ao enviar')
        toast('Teste enviado!', 'ok')
      } else {
        const methodMap = { photo:'sendPhoto', video:'sendVideo', audio:'sendAudio', document:'sendDocument', voice:'sendVoice', video_note:'sendVideoNote' }
        const fieldMap  = { photo:'photo', video:'video', audio:'audio', document:'document', voice:'voice', video_note:'video_note' }
        const method = methodMap[fileType] || 'sendDocument'
        const field  = fieldMap[fileType]  || 'document'
        const fd = new FormData()
        fd.append('chat_id', telegramId)
        if (selectedFile)  fd.append(field, selectedFile)
        else if (fileUrl)  fd.append(field, fileUrl)
        if (message && fileType !== 'video_note') fd.append('caption', message)
        if (reply_markup)  fd.append('reply_markup', reply_markup)
        if (['photo','video','audio','document','voice'].includes(fileType)) fd.append('parse_mode', 'HTML')
        const res  = await fetch(`https://api.telegram.org/bot${bot.token}/${method}`, { method:'POST', body:fd })
        const data = await res.json()
        if (!data.ok) throw new Error(data.description || 'Erro ao enviar')
        const msg = data.result
        const capturedId =
          msg.photo      ? msg.photo[msg.photo.length-1].file_id :
          msg.video      ? msg.video.file_id :
          msg.audio      ? msg.audio.file_id :
          msg.document   ? msg.document.file_id :
          msg.voice      ? msg.voice.file_id :
          msg.video_note ? msg.video_note.file_id : null
        if (capturedId) { onFileUrl(capturedId); toast('Teste enviado e file_id capturado!', 'ok') }
        else toast('Teste enviado!', 'ok')
      }
    } catch (e) { toast(e.message, 'err') }
    finally { setSending(false) }
  }

  const acceptMap = { photo:'image/*', video:'video/*', audio:'audio/*', voice:'audio/*', document:'*/*', video_note:'video/*' }

  return (
    <div className="card">
      <div className="card-title">Enviar teste</div>
      <div className="form-group">
        <label className="label">Seu Telegram ID</label>
        <input className="input" placeholder="123456789" value={telegramId} onChange={e => setTelegramId(e.target.value)} />
        <div style={{ fontSize:11, color:'var(--muted)', marginTop:4 }}>Use @userinfobot para descobrir seu ID</div>
      </div>

      {fileType !== 'text' && (
        <>
          <input ref={fileRef} type="file" accept={acceptMap[fileType]||'*/*'} style={{ display:'none' }}
            onChange={e => { if (e.target.files[0]) onSelectedFile(e.target.files[0]) }} />
          {selectedFile ? (
            <div style={{ display:'flex', alignItems:'center', gap:8, padding:'8px 12px', background:'var(--bg2)', borderRadius:8, marginBottom:8 }}>
              <Upload size={13} color="var(--accent)" />
              <span style={{ fontSize:12, flex:1, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{selectedFile.name}</span>
              <button type="button" onClick={() => onSelectedFile(null)} style={{ background:'none', border:'none', color:'var(--muted)', cursor:'pointer' }}><X size={12}/></button>
            </div>
          ) : fileUrl ? (
            <div style={{ display:'flex', alignItems:'center', gap:8, padding:'8px 12px', background:'var(--bg2)', borderRadius:8, marginBottom:8 }}>
              <span style={{ fontSize:11, color:'var(--green)', flex:1, fontFamily:'var(--mono)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>✓ file_id: {fileUrl.slice(0,30)}…</span>
              <button type="button" onClick={() => onFileUrl('')} style={{ background:'none', border:'none', color:'var(--muted)', cursor:'pointer' }}><X size={12}/></button>
            </div>
          ) : null}
          <button type="button" className="btn btn-ghost w-full" style={{ justifyContent:'center', marginBottom:8 }}
            onClick={e => { e.preventDefault(); fileRef.current.click() }}>
            <Upload size={13}/> {selectedFile ? 'Trocar arquivo' : 'Selecionar arquivo'}
          </button>
          <div className="form-group">
            <label className="label">Ou cole um file_id manualmente</label>
            <input className="input" placeholder="AgACAgIAAxk..." value={fileUrl} onChange={e => onFileUrl(e.target.value)} />
          </div>
        </>
      )}

      <button type="button" className="btn btn-primary w-full" style={{ justifyContent:'center' }}
        disabled={sending} onClick={e => { e.preventDefault(); sendTest() }}>
        <Send size={13}/> {sending ? 'Enviando...' : 'Enviar teste completo'}
      </button>
    </div>
  )
}

// ── Principal ─────────────────────────────────────────────────────────────────
export function Campaigns({ toast }) {
  const [tab, setTab]         = useState('new')
  const [bots, setBots]       = useState([])
  const [active, setActive]   = useState([])
  const [history, setHistory] = useState([])
  const [form, setForm]       = useState({ botId:'', message:'', fileUrl:'', fileType:'text', ratePerMin:'600' })
  const [buttons, setButtons] = useState([])
  const [selectedFile, setSelectedFile] = useState(null)
  const [csvFile, setCsvFile] = useState(null)
  const [loading, setLoading] = useState(false)
  const fileRef = useRef()

  useEffect(() => {
    api.listBots().then(d => setBots(d.bots||[])).catch(()=>{})
    loadActive(); loadHistory()
    const t = setInterval(async () => {
      try {
        const d = await api.getCampaigns()
        setActive(prev => {
          if (prev.length > 0 && (d.active||[]).length < prev.length) loadHistory()
          return d.active||[]
        })
      } catch {}
    }, 5000)
    return () => clearInterval(t)
  }, [])

  async function loadActive()  { try { const d = await api.getCampaigns(); setActive(d.active||[])  } catch {} }
  async function loadHistory() { try { const d = await api.getCampaigns(); setHistory(d.history||[]) } catch {} }
  function setF(k, v) { setForm(f => ({ ...f, [k]: v })) }

  async function submit(e) {
    e.preventDefault()
    if (!csvFile)    { toast('Selecione um arquivo CSV', 'err'); return }
    if (!form.botId) { toast('Selecione um bot', 'err'); return }
    if (form.fileType !== 'text' && !form.fileUrl) { toast('Capture ou informe um file_id antes de disparar', 'err'); return }
    setLoading(true)
    try {
      const fd = new FormData()
      fd.append('csv', csvFile)
      Object.entries(form).forEach(([k,v]) => fd.append(k, v))
      const validBtns = buttons.filter(b => b.text && b.value)
      if (validBtns.length) fd.append('buttons', JSON.stringify(validBtns))
      const d = await api.createCampaign(fd)
      toast(`Campanha iniciada — ${d.total?.toLocaleString('pt-BR')} leads`, 'ok')
      setCsvFile(null); setTab('active'); loadActive()
    } catch (e) { toast(e.message, 'err') }
    finally { setLoading(false) }
  }

  async function cancel(id) {
    try { await api.cancelCampaign(id); toast('Campanha cancelada','ok'); loadActive() }
    catch (e) { toast(e.message,'err') }
  }

  const addBtn    = ()      => setButtons(b => b.length < 3 ? [...b, {text:'',type:'url',value:''}] : b)
  const removeBtn = i       => setButtons(b => b.filter((_,j) => j!==i))
  const setBtn    = (i,k,v) => setButtons(b => b.map((x,j) => j===i ? {...x,[k]:v} : x))

  return (
    <div className="page">
      <div className="page-header">
        <div className="page-title">Disparos</div>
        <div className="page-sub">Envio imediato para CSV</div>
      </div>

      <div className="tabs">
        <button className={`tab ${tab==='new'?'active':''}`} onClick={() => setTab('new')}>
          <span style={{ display:'flex', alignItems:'center', gap:6 }}><Zap size={13}/> Novo disparo</span>
        </button>
        <button className={`tab ${tab==='active'?'active':''}`} onClick={() => { setTab('active'); loadActive() }}>
          <span style={{ display:'flex', alignItems:'center', gap:6 }}>
            <Send size={13}/> Ativos
            {active.length > 0 && <span className="badge badge-blue" style={{ padding:'1px 6px' }}>{active.length}</span>}
          </span>
        </button>
        <button className={`tab ${tab==='history'?'active':''}`} onClick={() => { setTab('history'); loadHistory() }}>
          <span style={{ display:'flex', alignItems:'center', gap:6 }}><History size={13}/> Histórico</span>
        </button>
      </div>

      {tab === 'new' && (
        <div style={{ display:'grid', gridTemplateColumns:'1fr 360px', gap:20, alignItems:'start' }}>
            <form id="disparo-form" onSubmit={submit} style={{ minWidth:0 }}>
            <div className="card">
              <div className="grid-2">
                <div className="form-group">
                  <label className="label">Bot *</label>
                  <select className="select" value={form.botId} onChange={e => setF('botId', e.target.value)} required>
                    <option value="">Selecionar bot</option>
                    {bots.map(b => <option key={b.id} value={b.id}>{b.name}{b.username?` (@${b.username})`:''}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="label">Tipo</label>
                  <select className="select" value={form.fileType} onChange={e => { setF('fileType', e.target.value); setF('fileUrl', ''); setSelectedFile(null) }}>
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

              <div className="form-group">
                <label className="label">{form.fileType==='text' ? 'Mensagem' : 'Legenda'}</label>
                <MsgEditor value={form.message} onChange={v => setF('message',v)} placeholder="Digite a mensagem... Use {first_name} para variáveis" />
              </div>

              <div className="divider" />
              <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:10 }}>
                <span style={{ fontSize:11, fontWeight:600, color:'var(--muted)', letterSpacing:'0.5px', textTransform:'uppercase' }}>Botões inline</span>
                {buttons.length < 3 && <button type="button" className="btn btn-ghost btn-sm" onClick={addBtn}>+ Botão</button>}
              </div>
              {buttons.length === 0 && <div style={{ fontSize:12, color:'var(--muted2)' }}>Nenhum botão adicionado</div>}
              {buttons.map((b,i) => (
                <div key={i} style={{ display:'grid', gridTemplateColumns:'1fr 90px 1fr 28px', gap:6, marginBottom:6 }}>
                  <input className="input" placeholder="Texto" value={b.text} onChange={e => setBtn(i,'text',e.target.value)} />
                  <select className="select" value={b.type} onChange={e => setBtn(i,'type',e.target.value)}>
                    <option value="url">URL</option>
                    <option value="start">START</option>
                  </select>
                  <input className="input" placeholder={b.type==='url'?'https://...':'param'} value={b.value} onChange={e => setBtn(i,'value',e.target.value)} />
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeBtn(i)} style={{ padding:'0 6px' }}><X size={11}/></button>
                </div>
              ))}
            </div>
            </form>

            <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
              <MsgPreview message={form.message} buttons={buttons} fileType={form.fileType} selectedFile={selectedFile} fileUrl={form.fileUrl} />

              <TestSender
                botId={form.botId} bots={bots}
                fileType={form.fileType} fileUrl={form.fileUrl}
                onFileUrl={v => setF('fileUrl', v)}
                selectedFile={selectedFile} onSelectedFile={setSelectedFile}
                message={form.message} buttons={buttons}
                toast={toast}
              />

              <div className="card">
                <div className="card-title">Arquivo CSV</div>
                <input ref={fileRef} type="file" accept=".csv" style={{ display:'none' }}
                  onChange={e => setCsvFile(e.target.files[0])} />
                {csvFile ? (
                  <div style={{ display:'flex', alignItems:'center', gap:8, padding:'10px 12px', background:'var(--bg2)', borderRadius:8 }}>
                    <Upload size={14} color="var(--accent)" />
                    <span style={{ fontSize:12, flex:1, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{csvFile.name}</span>
                    <button type="button" onClick={() => setCsvFile(null)} style={{ background:'none', border:'none', color:'var(--muted)', cursor:'pointer', padding:0 }}><X size={12}/></button>
                  </div>
                ) : (
                  <button type="button" className="btn btn-ghost w-full" style={{ justifyContent:'center' }}
                    onClick={() => fileRef.current.click()}>
                    <Upload size={14}/> Selecionar CSV
                  </button>
                )}
                <div style={{ fontSize:11, color:'var(--muted)', marginTop:8 }}>Coluna obrigatória: <span className="mono">id</span></div>
              </div>

              <div className="card">
                <div className="card-title">Velocidade</div>
                <div className="form-group" style={{ marginBottom:0 }}>
                  <label className="label">Mensagens por minuto</label>
                  <input className="input" type="number" min="60" max="1400"
                    value={form.ratePerMin} onChange={e => setF('ratePerMin', e.target.value)} />
                  <div style={{ fontSize:11, color:'var(--muted)', marginTop:4 }}>Máximo: 1.400/min</div>
                </div>
              </div>

              <button type="submit" form="disparo-form" className="btn btn-primary" style={{ justifyContent:'center' }} disabled={loading}>
                {loading ? 'Enfileirando...' : <><Send size={14}/> Disparar agora</>}
              </button>
            </div>
          </div>
      )}

      {tab === 'active' && (
        <div className="card">
          {active.length === 0 ? (
            <div className="empty"><Send size={32}/><div className="empty-title">Nenhuma campanha ativa</div></div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>ID</th><th>Total</th><th>Enviados</th><th>Falhas</th><th>Progresso</th><th></th></tr></thead>
                <tbody>
                  {active.map(c => {
                    const pct = c.leads_count > 0 ? Math.round(((c.sent+c.failed)/c.leads_count)*100) : 0
                    return (
                      <tr key={c.id}>
                        <td><span className="mono" style={{ fontSize:11 }}>{c.id.slice(0,12)}…</span></td>
                        <td className="mono">{c.leads_count?.toLocaleString('pt-BR')}</td>
                        <td className="mono text-green">{c.sent?.toLocaleString('pt-BR')}</td>
                        <td className="mono text-red">{c.failed?.toLocaleString('pt-BR')}</td>
                        <td style={{ minWidth:140 }}>
                          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                            <div className="progress" style={{ flex:1 }}><div className="progress-fill" style={{ width:`${pct}%` }}/></div>
                            <span className="mono" style={{ fontSize:11, color:'var(--muted)' }}>{pct}%</span>
                          </div>
                        </td>
                        <td><button className="btn btn-danger btn-sm" onClick={() => cancel(c.id)}><StopCircle size={12}/> Cancelar</button></td>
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
            <div className="empty"><History size={32}/><div className="empty-title">Sem histórico</div></div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>ID</th><th>Status</th><th>Total</th><th>Enviados</th><th>Falhas</th><th>Duração</th><th>Data</th></tr></thead>
                <tbody>
                  {history.map(c => (
                    <tr key={c.id}>
                      <td><span className="mono" style={{ fontSize:11 }}>{c.id.slice(0,12)}…</span></td>
                      <td><StatusBadge status={c.status}/></td>
                      <td className="mono">{c.leads_count?.toLocaleString('pt-BR')}</td>
                      <td className="mono text-green">{c.sent?.toLocaleString('pt-BR')}</td>
                      <td className="mono text-red">{c.failed?.toLocaleString('pt-BR')}</td>
                      <td className="mono" style={{ color:'var(--muted)', fontSize:12 }}>{fmtDuration(c.duration_sec)}</td>
                      <td style={{ color:'var(--muted)', fontSize:12 }}>{new Date(c.created_at).toLocaleString('pt-BR')}</td>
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

function StatusBadge({ status }) {
  const map = { completed:['badge-green','Concluído'], canceled:['badge-yellow','Cancelado'], failed:['badge-red','Falhou'], running:['badge-blue','Rodando'] }
  const [cls, label] = map[status] || ['badge-gray', status]
  return <span className={`badge ${cls}`}>{label}</span>
}

function fmtDuration(sec) {
  if (!sec) return '—'
  if (sec < 60) return `${sec}s`
  const m = Math.floor(sec/60), s = sec%60
  return s > 0 ? `${m}m ${s}s` : `${m}m`
}
