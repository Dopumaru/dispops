import { useState } from 'react'
import { Image as ImageIcon, Wand2, Download, Loader, FlaskConical } from 'lucide-react'

const SIZES = [
  { label: 'Quadrado (1024x1024)', w: 1024, h: 1024 },
  { label: 'Story (1024x1820)',    w: 1024, h: 1820 },
  { label: 'Paisagem (1820x1024)', w: 1820, h: 1024 },
]

export function ImageGen({ toast }) {
  const [prompt, setPrompt]     = useState('')
  const [size, setSize]         = useState(SIZES[0])
  const [loading, setLoading]   = useState(false)
  const [imageUrl, setImageUrl] = useState(null)

  function generate() {
    if (!prompt.trim()) { toast('Digite um prompt', 'err'); return }
    setLoading(true)
    const seed = Math.floor(Math.random() * 1_000_000)
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt.trim())}?width=${size.w}&height=${size.h}&seed=${seed}&nologo=true`
    setImageUrl(url)
  }

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            Imagens
            <span className="badge badge-blue" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <FlaskConical size={11} /> Beta
            </span>
          </div>
          <div className="page-sub">Geração de imagens com IA (Pollinations.ai) para usar em disparos</div>
        </div>
      </div>

      <div className="card" style={{ maxWidth: 640 }}>
        <div className="form-group">
          <label className="label">Prompt</label>
          <textarea
            className="input"
            placeholder="Ex: banner de cassino online, tema roleta, cores roxo e dourado, estilo cyberpunk"
            value={prompt}
            onChange={e => setPrompt(e.target.value)}
            style={{ minHeight: 90, resize: 'vertical' }}
          />
        </div>

        <div className="form-group">
          <label className="label">Formato</label>
          <select className="select" value={size.label} onChange={e => setSize(SIZES.find(s => s.label === e.target.value))}>
            {SIZES.map(s => <option key={s.label} value={s.label}>{s.label}</option>)}
          </select>
        </div>

        <button className="btn btn-primary" onClick={generate} disabled={loading} style={{ gap: 6 }}>
          <Wand2 size={14} /> Gerar imagem
        </button>
      </div>

      {imageUrl && (
        <div className="card" style={{ maxWidth: 640, marginTop: 16 }}>
          <div style={{ position: 'relative', borderRadius: 10, overflow: 'hidden', background: 'var(--bg2)' }}>
            <img
              src={imageUrl}
              alt="Gerada"
              style={{ width: '100%', display: 'block' }}
              onLoad={() => setLoading(false)}
              onError={() => { setLoading(false); toast('Erro ao gerar imagem', 'err') }}
            />
            {loading && (
              <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, background: 'var(--bg2)', color: 'var(--muted)', fontSize: 13 }}>
                <Loader size={16} className="spin" /> Gerando...
              </div>
            )}
          </div>
          {!loading && (
            <a href={imageUrl} download target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm" style={{ marginTop: 10, gap: 6, display: 'inline-flex' }}>
              <Download size={13} /> Baixar
            </a>
          )}
        </div>
      )}

      {!imageUrl && (
        <div className="card" style={{ maxWidth: 640, marginTop: 16 }}>
          <div className="empty">
            <ImageIcon size={32} />
            <div className="empty-title">Nenhuma imagem gerada ainda</div>
            <div className="empty-sub">Escreva um prompt e clique em Gerar imagem</div>
          </div>
        </div>
      )}
    </div>
  )
}
