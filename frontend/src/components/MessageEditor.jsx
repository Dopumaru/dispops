import { useState, useEffect, useRef, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { Eye, X, Image, Video, Mic, FileText, Send, Upload, Sparkles, Loader } from 'lucide-react'
import { validateTelegramHtml } from '../lib/htmlValidator'
import { api } from '../lib/api'
import { lazy, Suspense } from 'react'
const Picker = lazy(() => import('@emoji-mart/react'))
let emojiDataPromise = null
function loadEmojiData() {
  if (!emojiDataPromise) emojiDataPromise = import('@emoji-mart/data').then(m => m.default)
  return emojiDataPromise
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

// ── Emoji Data (965 emojis com busca em português) ────────────────────────────
// Formato: [emoji, categoria_icon, keywords]
// Total: 965 emojis
// ── EmojiPicker com emoji-mart (4000+ emojis, busca integrada) ─────────────
function EmojiPicker({ anchorRef, onSelect, onClose }) {
  const [pos, setPos] = useState({ top: 0, left: 0 })
  const [emojiData, setEmojiData] = useState(null)
  const containerRef  = useRef()

  useEffect(() => {
    loadEmojiData().then(setEmojiData)
  }, [])

  useEffect(() => {
    if (anchorRef?.current) {
      const r    = anchorRef.current.getBoundingClientRect()
      const left = Math.min(r.left, window.innerWidth - 360)
      setPos({ top: r.bottom + 4, left: Math.max(4, left) })
    }
    function handler(e) {
      if (containerRef.current && !containerRef.current.contains(e.target) &&
          anchorRef?.current   && !anchorRef.current.contains(e.target)) onClose()
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [onClose, anchorRef])

  return createPortal(
    <div ref={containerRef} style={{ position: 'fixed', top: pos.top, left: pos.left, zIndex: 99999 }}>
      {!emojiData ? (
        <div style={{ width: 320, height: 80, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 12, color: 'var(--muted)', fontSize: 12 }}>
          Carregando emojis…
        </div>
      ) : (
      <Suspense fallback={null}>
      <Picker
        data={emojiData}
        onEmojiSelect={emoji => { onSelect(emoji.native); onClose() }}
        locale="pt"
        theme="dark"
        previewPosition="none"
        skinTonePosition="none"
        searchPosition="sticky"
        perLine={9}
        emojiSize={22}
        emojiButtonSize={34}
        maxFrequentRows={2}
      />
      </Suspense>
      )}
    </div>,
    document.body
  )
}

// ── AiCopyModal ───────────────────────────────────────────────────────────────
function AiCopyModal({ onInsert, onClose, botId = null }) {
  const [prompt, setPrompt]   = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState(null)
  const [usage, setUsage]     = useState(null)

  useEffect(() => {
    api.getCopyUsage().then(setUsage).catch(() => {})
  }, [])

  async function handleGenerate() {
    if (!prompt.trim() || loading) return
    setLoading(true); setError(null)
    try {
      const r = await api.generateCopy(prompt.trim(), botId)
      onInsert(r.text, r.buttons || [])
      if (r.usage) setUsage(r.usage)
      onClose()
    } catch (e) {
      setError(e.message || 'Erro ao gerar copy')
    } finally {
      setLoading(false)
    }
  }

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 100000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div style={{ background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 12, width: '100%', maxWidth: 440, padding: 16, boxShadow: '0 12px 40px rgba(0,0,0,0.5)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
            <Sparkles size={14} color="var(--accent)" /> Gerar copy com IA
            {usage && (
              <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--muted)', marginLeft: 4 }}>
                ({usage.used}/{usage.limit} hoje)
              </span>
            )}
          </div>
          <button type="button" onClick={onClose} style={{ background: 'transparent', border: 'none', color: 'var(--muted)', cursor: 'pointer' }}>
            <X size={16} />
          </button>
        </div>
        <textarea
          value={prompt}
          onChange={e => setPrompt(e.target.value)}
          placeholder="Ex: mensagem chamando para live às 20h com bônus de boas-vindas, tom animado"
          autoFocus
          style={{ width: '100%', minHeight: 80, padding: '8px 10px', background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', fontSize: 13, lineHeight: 1.5, outline: 'none', fontFamily: 'var(--font)', resize: 'vertical', boxSizing: 'border-box' }}
        />
        {error && <div style={{ fontSize: 12, color: 'var(--danger, #f66)', marginTop: 6 }}>{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
          <button type="button" onClick={onClose} className="btn btn-ghost btn-sm">Cancelar</button>
          <button type="button" onClick={handleGenerate} disabled={loading || !prompt.trim()} className="btn btn-primary btn-sm" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {loading ? <Loader size={13} className="spin" /> : <Sparkles size={13} />}
            {loading ? 'Gerando...' : 'Gerar'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

// ── MsgEditor ─────────────────────────────────────────────────────────────────

export function MsgEditor({ value, onChange, placeholder, minHeight = 120, botId = null, onSuggestButton = null }) {
  const ref               = useRef()
  const [showEmoji, setShowEmoji] = useState(false)
  const [showAiModal, setShowAiModal] = useState(false)
  const emojiBtnRef = useRef()

  const htmlWarning = useMemo(() => {
    if (!value) return null
    const r = validateTelegramHtml(value)
    return r.ok ? null : r.error
  }, [value])

  function wrap(open, close) {
    const el = ref.current; if (!el) return
    const s = el.selectionStart, e = el.selectionEnd, sel = el.value.slice(s, e)
    onChange(el.value.slice(0, s) + open + sel + close + el.value.slice(e))
    setTimeout(() => { el.focus(); el.selectionStart = s + open.length; el.selectionEnd = s + open.length + sel.length }, 0)
  }

  function insertEmoji(emoji) {
    const el = ref.current
    if (!el) { onChange((value || '') + emoji); return }
    const s = el.selectionStart ?? (value || '').length
    const v = value || ''
    onChange(v.slice(0, s) + emoji + v.slice(s))
    setTimeout(() => { el.focus(); el.selectionStart = el.selectionEnd = s + emoji.length }, 0)
    setShowEmoji(false)
  }

  const btns = [
    { l: 'B',  title: 'Negrito',    o: '<b>',    c: '</b>',    s: { fontWeight: 700 } },
    { l: 'I',  title: 'Itálico',    o: '<i>',    c: '</i>',    s: { fontStyle: 'italic' } },
    { l: 'U',  title: 'Sublinhado', o: '<u>',    c: '</u>',    s: { textDecoration: 'underline' } },
    { l: 'S',  title: 'Tachado',    o: '<s>',    c: '</s>',    s: { textDecoration: 'line-through' } },
    { l: '<>', title: 'Código',     o: '<code>', c: '</code>', s: { fontFamily: 'var(--mono)', fontSize: 11 } },
  ]

  return (
    <>
      <div style={{ borderRadius: htmlWarning ? '10px 10px 0 0' : 10, overflow: 'hidden', border: '1px solid var(--border)', borderBottom: htmlWarning ? 'none' : undefined }}>
        <div style={{ display: 'flex', gap: 2, padding: '6px 8px', background: 'var(--bg3)', borderBottom: '1px solid var(--border)', position: 'relative' }}>
          {btns.map(b => (
            <button key={b.l} type="button" title={b.title}
              onMouseDown={e => { e.preventDefault(); wrap(b.o, b.c) }}
              style={{ ...b.s, background: 'transparent', border: 'none', borderRadius: 6, padding: '4px 8px', cursor: 'pointer', color: 'var(--muted)', fontSize: 12, transition: 'all 0.1s' }}
              onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg2)'; e.currentTarget.style.color = 'var(--text)' }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--muted)' }}
            >{b.l}</button>
          ))}

          <div style={{ width: 1, background: 'var(--border)', margin: '2px 4px' }} />

          <button ref={emojiBtnRef} type="button" title="Emojis"
            onMouseDown={e => { e.preventDefault(); setShowEmoji(v => !v) }}
            style={{ background: showEmoji ? 'var(--bg2)' : 'transparent', border: 'none', borderRadius: 6, padding: '2px 7px', cursor: 'pointer', fontSize: 15, lineHeight: 1, transition: 'all 0.1s' }}>
            😊
          </button>

          {showEmoji && <EmojiPicker anchorRef={emojiBtnRef} onSelect={insertEmoji} onClose={() => setShowEmoji(false)} />}

          <div style={{ width: 1, background: 'var(--border)', margin: '2px 4px' }} />

          <button type="button" title="Gerar copy com IA"
            onMouseDown={e => { e.preventDefault(); setShowAiModal(true) }}
            style={{ display: 'flex', alignItems: 'center', gap: 4, background: 'transparent', border: 'none', borderRadius: 6, padding: '4px 8px', cursor: 'pointer', color: 'var(--accent)', fontSize: 11, fontWeight: 600, transition: 'all 0.1s' }}
            onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg2)' }}
            onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}>
            <Sparkles size={12} /> IA
          </button>

          {showAiModal && (
            <AiCopyModal
              botId={botId}
              onInsert={(text, buttons) => { onChange(text); if (buttons?.length && onSuggestButton) buttons.forEach(onSuggestButton) }}
              onClose={() => setShowAiModal(false)}
            />
          )}
        </div>
        <textarea ref={ref} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
          style={{ width: '100%', minHeight, padding: '10px 12px', background: 'var(--bg2)', border: 'none', color: 'var(--text)', fontSize: 13, lineHeight: 1.6, outline: 'none', fontFamily: 'var(--font)', resize: 'vertical', boxSizing: 'border-box', display: 'block' }}
        />
      </div>
      {htmlWarning && (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, padding: '7px 10px', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '0 0 10px 10px', fontSize: 12, color: '#ef4444', lineHeight: 1.5, marginBottom: 4 }}>
          <span style={{ marginTop: 1, flexShrink: 0 }}>⚠</span>
          <span>{htmlWarning}</span>
        </div>
      )}
    </>
  )
}

// ── MessagePreviewModal ───────────────────────────────────────────────────────

export function MessagePreviewModal({ item, onClose }) {
  if (!item) return null
  const message  = item.message_override || item.message || item.caption || ''
  const fileType = item.type || item.file_type || 'text'
  const fileUrl  = item.file_url || ''
  const buttons  = (() => {
    try { return Array.isArray(item.buttons) ? item.buttons : JSON.parse(item.buttons || '[]') }
    catch { return [] }
  })()
  const validBtns = buttons.filter(b => b && b.text)
  const isUrl = fileUrl && (fileUrl.startsWith('http://') || fileUrl.startsWith('https://'))
  const mediaIconMap = {
    photo:      <Image    size={36} color="var(--muted)" />,
    video:      <Video    size={36} color="var(--muted)" />,
    video_note: <Video    size={36} color="var(--muted)" />,
    audio:      <Mic      size={36} color="var(--muted)" />,
    voice:      <Mic      size={36} color="var(--muted)" />,
    document:   <FileText size={36} color="var(--muted)" />,
  }
  function MediaBlock() {
    if (fileType === 'text' || !fileType) return null
    return (
      <div style={{ borderRadius: 10, overflow: 'hidden', marginBottom: message ? 8 : 0, background: 'var(--bg3)', display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 110 }}>
        {isUrl && fileType === 'photo' && <img src={fileUrl} alt="" style={{ maxWidth: '100%', maxHeight: 220, display: 'block', borderRadius: 10 }} />}
        {isUrl && (fileType === 'video' || fileType === 'video_note') && <video src={fileUrl} muted style={{ maxWidth: '100%', maxHeight: 220, borderRadius: 10, display: 'block' }} />}
        {isUrl && (fileType === 'audio' || fileType === 'voice') && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px', width: '100%' }}>
            <Mic size={20} color="var(--accent)" />
            <div style={{ flex: 1, height: 4, background: 'var(--border)', borderRadius: 4 }}><div style={{ width: '40%', height: '100%', background: 'var(--accent)', borderRadius: 4 }} /></div>
            <span style={{ fontSize: 11, color: 'var(--muted)' }}>0:00</span>
          </div>
        )}
        {isUrl && fileType === 'document' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', width: '100%' }}>
            <FileText size={22} color="var(--accent)" />
            <span style={{ fontSize: 12, color: 'var(--text)', wordBreak: 'break-all' }}>{fileUrl.split('/').pop()}</span>
          </div>
        )}
        {!isUrl && fileUrl && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: 20 }}>
            {mediaIconMap[fileType] || <Image size={36} color="var(--muted)" />}
            <span style={{ fontSize: 11, color: 'var(--muted)', fontFamily: 'var(--mono)', wordBreak: 'break-all', textAlign: 'center', maxWidth: 220 }}>{fileUrl.slice(0, 40)}…</span>
            <span style={{ fontSize: 10, color: 'var(--muted2)' }}>file_id capturado</span>
          </div>
        )}
        {!fileUrl && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, padding: 20, opacity: 0.45 }}>
            {mediaIconMap[fileType] || <Image size={36} color="var(--muted)" />}
            <span style={{ fontSize: 11, color: 'var(--muted)' }}>Sem arquivo</span>
          </div>
        )}
      </div>
    )
  }
  return createPortal(
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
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
            {item.bot_username && <span style={{ fontSize: 11, padding: '2px 8px', background: 'rgba(59,130,246,0.08)', borderRadius: 6, color: 'var(--accent)', fontFamily: 'var(--mono)' }}>@{item.bot_username}</span>}
            {item.leads_count > 0 && <span style={{ fontSize: 11, padding: '2px 8px', background: 'var(--bg3)', borderRadius: 6, color: 'var(--muted)' }}>{item.leads_count?.toLocaleString('pt-BR')} leads</span>}
          </div>
          <div style={{ background: 'var(--bg3)', borderRadius: 14, padding: '12px 14px', display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
            <div style={{ maxWidth: '92%' }}>
              <div style={{ background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: '4px 14px 14px 14px', padding: (message && fileType === 'text') ? '10px 14px' : '6px', boxShadow: '0 1px 4px rgba(0,0,0,0.15)', minWidth: 80 }}>
                <MediaBlock />
                {message
                  ? <div style={{ fontSize: 13, color: 'var(--text)', lineHeight: 1.6, wordBreak: 'break-word', padding: fileType !== 'text' ? '4px 6px 2px' : 0 }} dangerouslySetInnerHTML={{ __html: renderTelegramHtml(message) }} />
                  : !fileUrl && <span style={{ fontSize: 12, color: 'var(--muted2)', fontStyle: 'italic' }}>Sem texto</span>}
                <div style={{ textAlign: 'right', fontSize: 10, color: 'var(--muted2)', marginTop: 4, paddingRight: 2 }}>
                  {new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} ✓✓
                </div>
              </div>
              {validBtns.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4, width: '100%' }}>
                  {validBtns.map((b, i) => (
                    <div key={i} style={{ background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 8, padding: '7px 12px', fontSize: 12, color: 'var(--accent)', textAlign: 'center', fontWeight: 500 }}>{b.text}</div>
                  ))}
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

// ── TestSender ────────────────────────────────────────────────────────────────

export function TestSender({ botId, bots, fileType, fileUrl, onFileUrl, selectedFile, onSelectedFile, message, buttons, toast }) {
  const [telegramId, setTelegramId] = useState('')
  const [sending, setSending]       = useState(false)
  const fileRef   = useRef()
  const acceptMap = { photo: 'image/*', video: 'video/*', audio: 'audio/*', voice: 'audio/*', document: '*/*', video_note: 'video/*' }

  useEffect(() => { if (onSelectedFile) onSelectedFile(null) }, [fileType]) // eslint-disable-line react-hooks/exhaustive-deps

  async function sendTest() {
    if (!botId)      { toast('Selecione um bot', 'err'); return }
    if (!telegramId) { toast('Informe seu Telegram ID', 'err'); return }
    if (fileType !== 'text' && !selectedFile && !fileUrl) { toast('Selecione um arquivo ou informe um file_id', 'err'); return }
    setSending(true)
    try {
      const bot = bots.find(b => b.id === botId)
      if (!bot) throw new Error('Bot não encontrado')
      const validBtns    = (buttons || []).filter(b => b.text && b.value)
      const reply_markup = validBtns.length > 0
        ? JSON.stringify({ inline_keyboard: validBtns.map(b => ([{ text: b.text, url: b.type === 'url' ? b.value : `https://t.me/${b.value}` }])) })
        : null
      if (fileType === 'text') {
        const params = new URLSearchParams({ chat_id: telegramId, text: message || 'Teste', parse_mode: 'HTML' })
        if (reply_markup) params.append('reply_markup', reply_markup)
        const res  = await fetch(`https://api.telegram.org/bot${bot.token}/sendMessage`, { method: 'POST', body: params })
        const data = await res.json()
        if (!data.ok) throw new Error(data.description || 'Erro')
        toast('Teste enviado!', 'ok')
      } else {
        const methodMap = { photo: 'sendPhoto', video: 'sendVideo', audio: 'sendAudio', document: 'sendDocument', voice: 'sendVoice', video_note: 'sendVideoNote', animation: 'sendAnimation' }
        const fieldMap  = { photo: 'photo', video: 'video', audio: 'audio', document: 'document', voice: 'voice', video_note: 'video_note', animation: 'animation' }
        const method = methodMap[fileType] || 'sendDocument'
        const field  = fieldMap[fileType]  || 'document'
        const fd = new FormData()
        fd.append('chat_id', telegramId)
        if (selectedFile) fd.append(field, selectedFile); else fd.append(field, fileUrl)
        if (message && fileType !== 'video_note') fd.append('caption', message)
        if (reply_markup) fd.append('reply_markup', reply_markup)
        if (['photo', 'video', 'audio', 'document', 'voice', 'animation'].includes(fileType)) fd.append('parse_mode', 'HTML')
        const res  = await fetch(`https://api.telegram.org/bot${bot.token}/${method}`, { method: 'POST', body: fd })
        const data = await res.json()
        if (!data.ok) throw new Error(data.description || 'Erro')
        const msg = data.result
        const cid = msg.photo ? msg.photo[msg.photo.length - 1].file_id
          : msg.video?.file_id || msg.audio?.file_id || msg.document?.file_id || msg.voice?.file_id || msg.video_note?.file_id || msg.animation?.file_id || null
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
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 8, marginBottom: 8 }}>
              <span style={{ fontSize: 11, color: 'var(--muted)', fontFamily: 'var(--mono)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{fileUrl.slice(0, 32)}…</span>
              <span style={{ fontSize: 10, color: 'var(--green)', flexShrink: 0 }}>file_id</span>
            </div>
          ) : null}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => fileRef.current?.click()} style={{ width: '100%' }}>
            <Upload size={12} /> Selecionar arquivo para teste
          </button>
        </div>
      )}
    </div>
  )
}
