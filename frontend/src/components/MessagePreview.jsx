// src/components/MessagePreview.jsx — prévia de mensagem no estilo bolha do
// Telegram, reutilizada em qualquer tela que componha mensagem + botões a
// partir de uma URL/file_id (Agendamentos e Grupos) — ao contrário do
// Preview de Campanhas, que também aceita um File local recém-selecionado
// pra upload, este só lida com o que já é um identificador (fileUrl).
import { useState, useEffect } from 'react'
import { Eye, Image, Video, Mic, FileText } from 'lucide-react'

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

export function MessagePreview({ type, message, buttons, fileUrl, selectedFile, botUsername }) {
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
