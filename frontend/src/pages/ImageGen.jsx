import { useState, useRef, useEffect } from 'react'
import { Image as ImageIcon, Wand2, Download, Loader, FlaskConical, Upload, X } from 'lucide-react'
import { api } from '../lib/api'

export function ImageGen({ toast }) {
  const [prompt, setPrompt]     = useState('')
  const [refFile, setRefFile]   = useState(null)
  const [refPreview, setRefPreview] = useState(null)
  const [loading, setLoading]   = useState(false)
  const [imageUrl, setImageUrl] = useState(null)
  const [usage, setUsage]       = useState(null)
  const fileRef = useRef()

  useEffect(() => {
    api.getImageUsage().then(setUsage).catch(() => {})
  }, [])

  function onPickFile(e) {
    const f = e.target.files?.[0]
    if (!f) return
    setRefFile(f)
    setRefPreview(URL.createObjectURL(f))
  }

  function clearRef() {
    setRefFile(null); setRefPreview(null)
    if (fileRef.current) fileRef.current.value = ''
  }

  async function generate() {
    if (!prompt.trim()) { toast('Digite um prompt', 'err'); return }
    setLoading(true)
    setImageUrl(null)
    try {
      const fd = new FormData()
      fd.append('prompt', prompt.trim())
      if (refFile) fd.append('referenceImage', refFile)
      const r = await api.generateImage(fd)
      setImageUrl(`data:${r.mimeType};base64,${r.imageBase64}`)
      if (r.usage) setUsage(r.usage)
    } catch (e) {
      toast(e.message || 'Erro ao gerar imagem', 'err')
    } finally {
      setLoading(false)
    }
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
          <div className="page-sub">Geração de imagens com IA — aceita imagem de referência</div>
        </div>
        {usage && (
          <span style={{ fontSize: 12, color: usage.used >= usage.limit ? 'var(--red)' : 'var(--muted)' }}>
            {usage.used}/{usage.limit} hoje
          </span>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '380px 1fr', gap: 20, alignItems: 'start' }}>
        <div className="card">
          <div className="form-group">
            <label className="label">Prompt</label>
            <textarea
              className="input"
              placeholder="Ex: banner de cassino online, tema roleta, cores roxo e dourado, estilo cyberpunk"
              value={prompt}
              onChange={e => setPrompt(e.target.value)}
              style={{ minHeight: 160, resize: 'vertical' }}
            />
          </div>

          <div className="form-group">
            <label className="label">Imagem de referência <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(opcional)</span></label>
            {refPreview ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <img src={refPreview} alt="referência" style={{ width: 80, height: 80, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--border)' }} />
                <button type="button" className="btn btn-ghost btn-sm" onClick={clearRef} style={{ gap: 4 }}>
                  <X size={12} /> Remover
                </button>
              </div>
            ) : (
              <button type="button" className="btn btn-ghost w-full" style={{ justifyContent: 'center', gap: 6, padding: '14px 0' }} onClick={() => fileRef.current.click()}>
                <Upload size={14} /> Enviar imagem de referência
              </button>
            )}
            <input ref={fileRef} type="file" accept="image/*" onChange={onPickFile} style={{ display: 'none' }} />
          </div>

          <button className="btn btn-primary w-full" onClick={generate} disabled={loading} style={{ gap: 6, justifyContent: 'center', padding: '12px 0', fontSize: 14 }}>
            {loading ? <Loader size={16} className="spin" /> : <Wand2 size={16} />}
            {loading ? 'Gerando...' : 'Gerar imagem'}
          </button>
        </div>

        <div className="card" style={{ minHeight: 520, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {imageUrl ? (
            <div style={{ width: '100%' }}>
              <div style={{ borderRadius: 12, overflow: 'hidden', background: 'var(--bg2)' }}>
                <img src={imageUrl} alt="Gerada" style={{ width: '100%', display: 'block' }} />
              </div>
              <a href={imageUrl} download="imagem-gerada.png" className="btn btn-ghost" style={{ marginTop: 14, gap: 6, display: 'inline-flex' }}>
                <Download size={14} /> Baixar
              </a>
            </div>
          ) : loading ? (
            <div style={{ textAlign: 'center', color: 'var(--muted)' }}>
              <Loader size={40} className="spin" style={{ marginBottom: 12 }} />
              <div style={{ fontSize: 14 }}>Gerando imagem...</div>
            </div>
          ) : (
            <div className="empty">
              <ImageIcon size={48} />
              <div className="empty-title" style={{ fontSize: 16 }}>Nenhuma imagem gerada ainda</div>
              <div className="empty-sub">Escreva um prompt (e opcionalmente uma referência) e clique em Gerar</div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
