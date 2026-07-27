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
  const [cachedNotice, setCachedNotice] = useState(false)

  useEffect(() => {
    api.getCopyUsage().then(setUsage).catch(() => {})
  }, [])

  async function handleGenerate() {
    if (!prompt.trim() || loading) return
    setLoading(true); setError(null); setCachedNotice(false)
    try {
      const r = await api.generateCopy(prompt.trim(), botId)
      onInsert(r.text, r.buttons || [])
      if (r.usage) setUsage(r.usage)
      if (r.cached) {
        // Mesmo prompt (+ mesma persona do bot) gerado há pouco — reaproveita
        // a resposta em vez de gastar crédito de IA de novo. Mostra por um
        // instante antes de fechar, pra deixar isso visível ao usuário.
        setCachedNotice(true)
        setTimeout(onClose, 900)
      } else {
        onClose()
      }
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
                ({usage.used} {usage.used === 1 ? 'geração' : 'gerações'} hoje)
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
        {cachedNotice && <div style={{ fontSize: 12, color: 'var(--green, #4ade80)', marginTop: 6 }}>⚡ Mesmo pedido de há pouco — reaproveitando resultado sem gastar crédito de IA</div>}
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

// ── Conversão entre o HTML do Telegram (formato que guardamos/enviamos) e o
// HTML de exibição do editor (contentEditable) ────────────────────────────

// Escapa texto puro pra entrar com segurança dentro de innerHTML
function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// String Telegram HTML → HTML de exibição. Como as únicas tags que o Telegram
// aceita (b/i/u/s/code) já são renderizadas nativamente do jeito certo pelo
// navegador, a conversão é simples: escapa tudo, depois "desescapa" só essas
// tags conhecidas, e troca quebra de linha por <br>.
function telegramToEditorHtml(text) {
  if (!text) return ''
  let html = escapeHtml(text)
  html = html
    .replace(/&lt;b&gt;/g, '<b>').replace(/&lt;\/b&gt;/g, '</b>')
    .replace(/&lt;i&gt;/g, '<i>').replace(/&lt;\/i&gt;/g, '</i>')
    .replace(/&lt;u&gt;/g, '<u>').replace(/&lt;\/u&gt;/g, '</u>')
    .replace(/&lt;s&gt;/g, '<s>').replace(/&lt;\/s&gt;/g, '</s>')
    .replace(/&lt;code&gt;/g, '<code class="msged-code">').replace(/&lt;\/code&gt;/g, '</code>')
  return html.replace(/\n/g, '<br>')
}

// Um nó do DOM do editor → pedaço de string Telegram HTML
function nodeToTelegramHtml(node) {
  if (node.nodeType === Node.TEXT_NODE) return escapeHtml(node.textContent)
  if (node.nodeType !== Node.ELEMENT_NODE) return ''

  const tag = node.tagName.toLowerCase()
  const inner = Array.from(node.childNodes).map(nodeToTelegramHtml).join('')

  if (tag === 'br') return '\n'
  if (tag === 'div' || tag === 'p') return '\n' + inner
  if (tag === 'b' || tag === 'strong') return `<b>${inner}</b>`
  if (tag === 'i' || tag === 'em') return `<i>${inner}</i>`
  if (tag === 'u') return `<u>${inner}</u>`
  if (tag === 's' || tag === 'strike' || tag === 'del') return `<s>${inner}</s>`
  if (tag === 'code') return `<code>${inner}</code>`
  if (tag === 'span') {
    // Alguns navegadores aplicam negrito/itálico via style inline em vez de <b>/<i>
    const style = node.getAttribute('style') || ''
    let out = inner
    if (/font-weight:\s*(bold|700|800|900)/.test(style)) out = `<b>${out}</b>`
    if (/font-style:\s*italic/.test(style)) out = `<i>${out}</i>`
    if (/text-decoration-line:[^;]*underline/.test(style) || /text-decoration:[^;]*underline/.test(style)) out = `<u>${out}</u>`
    if (/text-decoration-line:[^;]*line-through/.test(style) || /text-decoration:[^;]*line-through/.test(style)) out = `<s>${out}</s>`
    return out
  }
  return inner
}

// Todo o conteúdo do editor → string Telegram HTML (o que guardamos/enviamos)
function editorHtmlToTelegram(rootEl) {
  const out = Array.from(rootEl.childNodes).map(nodeToTelegramHtml).join('')
  return out.replace(/^\n/, '') // primeira linha não deveria ter quebra antes
}

// ── MsgEditor (WYSIWYG) ────────────────────────────────────────────────────
// Por fora continua igual: value/onChange trafegam a string em HTML do
// Telegram (<b>, <i>, <u>, <s>, <code>) pura, sem parênteses/decoração —
// é exatamente o que é validado, contado e enviado pro Telegram. Por dentro,
// em vez de mostrar as tags literais numa textarea, agora é um contentEditable
// que exibe negrito/itálico/etc. de verdade, e os botões da barra usam
// document.execCommand (que já resolve corretamente o toggle on/off, sem
// empilhar tag em cima de tag ao clicar várias vezes).
export function MsgEditor({ value, onChange, placeholder, minHeight = 120, botId = null, onSuggestButton = null }) {
  const editorRef  = useRef()
  const lastEmittedRef = useRef(null) // última string que NÓS emitimos via onChange
  const [showEmoji, setShowEmoji] = useState(false)
  const [showAiModal, setShowAiModal] = useState(false)
  const [isEmpty, setIsEmpty] = useState(!value)
  const [activeFormats, setActiveFormats] = useState({})
  const emojiBtnRef = useRef()
  const savedRangeRef = useRef(null) // posição do cursor no editor, salva antes do picker de emoji roubar o foco

  const htmlWarning = useMemo(() => {
    if (!value) return null
    const r = validateTelegramHtml(value)
    return r.ok ? null : r.error
  }, [value])

  // Sincroniza o conteúdo exibido só quando o value mudou por fora (troca de
  // template, IA, reset de formulário...) — nunca durante a digitação normal,
  // senão o cursor "pula" toda hora.
  useEffect(() => {
    const el = editorRef.current
    if (!el) return
    if (value === lastEmittedRef.current) return
    el.innerHTML = telegramToEditorHtml(value || '')
    lastEmittedRef.current = value || ''
    setIsEmpty(!value)
  }, [value])

  function emitChange() {
    const el = editorRef.current
    if (!el) return
    const telegram = editorHtmlToTelegram(el)
    lastEmittedRef.current = telegram
    setIsEmpty(el.textContent.trim() === '')
    onChange(telegram)
  }

  function updateActiveFormats() {
    try {
      setActiveFormats({
        bold: document.queryCommandState('bold'),
        italic: document.queryCommandState('italic'),
        underline: document.queryCommandState('underline'),
        strike: document.queryCommandState('strikeThrough'),
      })
    } catch { /* alguns navegadores podem não suportar queryCommandState em certos contextos */ }
  }

  function focusEditor() { editorRef.current?.focus() }

  function toggleFormat(command) {
    focusEditor()
    document.execCommand(command, false, null)
    emitChange()
    updateActiveFormats()
  }

  // <code> não é um execCommand nativo — trata manualmente com wrap/unwrap
  function toggleCode() {
    focusEditor()
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return
    const range = sel.getRangeAt(0)

    // Já está dentro de um <code>? Desembrulha.
    let codeAncestor = range.commonAncestorContainer
    if (codeAncestor.nodeType === Node.TEXT_NODE) codeAncestor = codeAncestor.parentElement
    const existingCode = codeAncestor?.closest?.('code')
    if (existingCode && editorRef.current.contains(existingCode)) {
      const textNode = document.createTextNode(existingCode.textContent)
      existingCode.replaceWith(textNode)
      emitChange()
      return
    }

    // Senão, embrulha a seleção
    try {
      const codeEl = document.createElement('code')
      codeEl.className = 'msged-code'
      range.surroundContents(codeEl)
    } catch {
      // Seleção cruza limites de elementos parciais — fallback simples
      const text = sel.toString()
      document.execCommand('insertHTML', false, `<code class="msged-code">${escapeHtml(text)}</code>`)
    }
    emitChange()
  }

  // Clicar num emoji dentro do picker (emoji-mart) rouba o foco do editor antes
  // do onSelect disparar, então a Selection original se perde — sem restaurar
  // o Range salvo, o navegador sempre recoloca o cursor no início do
  // contentEditable ao focar de volta, e o emoji acaba entrando sempre no começo.
  function saveEditorSelection() {
    const sel = window.getSelection()
    if (sel && sel.rangeCount > 0 && editorRef.current?.contains(sel.anchorNode)) {
      savedRangeRef.current = sel.getRangeAt(0).cloneRange()
    }
  }

  function insertEmoji(emoji) {
    focusEditor()
    const sel = window.getSelection()
    if (sel) {
      sel.removeAllRanges()
      if (savedRangeRef.current) {
        sel.addRange(savedRangeRef.current)
      } else {
        const range = document.createRange()
        range.selectNodeContents(editorRef.current)
        range.collapse(false)
        sel.addRange(range)
      }
    }
    document.execCommand('insertText', false, emoji)
    saveEditorSelection() // permite escolher vários emojis em sequência sem perder a posição
    emitChange()
    setShowEmoji(false)
  }

  // Sem isso, Enter puro cria um novo <div>/<p> (bloco), que some com a quebra
  // de linha já implícita do bloco e vira uma linha em branco a mais — daí o
  // "Enter pula duas linhas". Shift+Enter já insere um <br> simples e funciona
  // certo, então normalizamos o Enter puro pra fazer a mesma coisa.
  function handleEditorKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      document.execCommand('insertLineBreak')
      emitChange()
    }
  }

  const btns = [
    { key: 'bold',      l: 'B',  title: 'Negrito',    s: { fontWeight: 700 },                 onClick: () => toggleFormat('bold') },
    { key: 'italic',    l: 'I',  title: 'Itálico',    s: { fontStyle: 'italic' },              onClick: () => toggleFormat('italic') },
    { key: 'underline', l: 'U',  title: 'Sublinhado', s: { textDecoration: 'underline' },      onClick: () => toggleFormat('underline') },
    { key: 'strike',    l: 'S',  title: 'Tachado',    s: { textDecoration: 'line-through' },   onClick: () => toggleFormat('strikeThrough') },
    { key: 'code',      l: '<>', title: 'Código',     s: { fontFamily: 'var(--mono)', fontSize: 11 }, onClick: toggleCode },
  ]

  return (
    <>
      <div style={{ borderRadius: htmlWarning ? '10px 10px 0 0' : 10, overflow: 'hidden', border: '1px solid var(--border)', borderBottom: htmlWarning ? 'none' : undefined }}>
        <div style={{ display: 'flex', gap: 2, padding: '6px 8px', background: 'var(--bg3)', borderBottom: '1px solid var(--border)', position: 'relative' }}>
          {btns.map(b => (
            <button key={b.key} type="button" title={b.title}
              onMouseDown={e => { e.preventDefault(); b.onClick() }}
              style={{
                ...b.s, border: 'none', borderRadius: 6, padding: '4px 8px', cursor: 'pointer', fontSize: 12, transition: 'all 0.1s',
                background: activeFormats[b.key] ? 'var(--accent)' : 'transparent',
                color: activeFormats[b.key] ? '#fff' : 'var(--muted)',
              }}
              onMouseEnter={e => { if (!activeFormats[b.key]) { e.currentTarget.style.background = 'var(--bg2)'; e.currentTarget.style.color = 'var(--text)' } }}
              onMouseLeave={e => { if (!activeFormats[b.key]) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--muted)' } }}
            >{b.l}</button>
          ))}

          <div style={{ width: 1, background: 'var(--border)', margin: '2px 4px' }} />

          <button ref={emojiBtnRef} type="button" title="Emojis"
            onMouseDown={e => { e.preventDefault(); saveEditorSelection(); setShowEmoji(v => !v) }}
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

        <div style={{ position: 'relative' }}>
          {isEmpty && placeholder && (
            <div style={{
              position: 'absolute', top: 10, left: 12, right: 12, pointerEvents: 'none',
              color: 'var(--muted2)', fontSize: 13, lineHeight: 1.6, fontFamily: 'var(--font)',
            }}>{placeholder}</div>
          )}
          <div
            ref={editorRef}
            contentEditable
            suppressContentEditableWarning
            onInput={emitChange}
            onKeyDown={handleEditorKeyDown}
            onKeyUp={updateActiveFormats}
            onMouseUp={updateActiveFormats}
            onFocus={updateActiveFormats}
            style={{
              width: '100%', minHeight, padding: '10px 12px', background: 'var(--bg2)',
              color: 'var(--text)', fontSize: 13, lineHeight: 1.6, outline: 'none',
              fontFamily: 'var(--font)', overflowWrap: 'break-word', boxSizing: 'border-box',
            }}
          />
        </div>
      </div>
      {htmlWarning && (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, padding: '7px 10px', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '0 0 10px 10px', fontSize: 12, color: '#ef4444', lineHeight: 1.5, marginBottom: 4 }}>
          <span style={{ marginTop: 1, flexShrink: 0 }}>⚠</span>
          <span>{htmlWarning}</span>
        </div>
      )}
      <style>{`.msged-code { background: rgba(255,255,255,0.08); padding: 1px 6px; border-radius: 4px; font-family: var(--mono); font-size: 12px; }`}</style>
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
