import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../lib/api'
import { useUndoableDelete, UndoBar } from '../hooks/useUndoableDelete'
import { Bot, Plus, Trash2, X, Unlock, AlertTriangle, Pencil } from 'lucide-react'

export function Bots({ toast }) {
  const [bots, setBots]           = useState([])
  const [workspaces, setWorkspaces] = useState([])
  const [modal, setModal]         = useState(false)
  const [editTarget, setEditTarget] = useState(null)
  const [token, setToken]         = useState('')
  const [name, setName]           = useState('')
  const [workspaceId, setWorkspaceId] = useState('')
  const [color, setColor]             = useState('')
  const [aiPersona, setAiPersona]     = useState('')
  const [aiKnowledge, setAiKnowledge] = useState('')
  const [aiMaxParagraphs, setAiMaxParagraphs] = useState('')
  const [trackingDomain, setTrackingDomain]   = useState('')
  const [loading, setLoading]     = useState(false)
  const [releasing, setReleasing] = useState(null)
  const { pending, scheduleDelete, undo } = useUndoableDelete()

  useEffect(() => { load() }, [])

  async function load() {
    try {
      const [bd, wd] = await Promise.all([api.listBots(), api.listWorkspaces()])
      setBots(bd.bots)
      setWorkspaces(wd.workspaces || [])
    } catch {}
  }

  function openCreate() {
    setEditTarget(null); setToken(''); setName(''); setWorkspaceId(''); setColor(''); setAiPersona(''); setTrackingDomain(''); setModal(true)
  }

  function openEdit(bot) {
    setEditTarget(bot)
    setName(bot.name || '')
    setWorkspaceId(bot.workspace_id ? String(bot.workspace_id) : '')
    setColor(bot.color || '')
    setAiPersona(bot.ai_persona || '')
    setAiKnowledge(bot.ai_knowledge || '')
    setAiMaxParagraphs(bot.ai_max_paragraphs ? String(bot.ai_max_paragraphs) : '')
    setTrackingDomain(bot.tracking_domain || '')
    setModal(true)
  }

  async function create(e) {
    e.preventDefault()
    setLoading(true)
    try {
      await api.createBot({ token, name, workspace_id: workspaceId ? parseInt(workspaceId) : null })
      toast('Bot adicionado', 'ok')
      setModal(false); setToken(''); setName(''); setWorkspaceId('')
      load()
    } catch (e) { toast(e.message, 'err') }
    finally { setLoading(false) }
  }

  async function update(e) {
    e.preventDefault()
    setLoading(true)
    try {
      await api.updateBot(editTarget.id, { name, workspace_id: workspaceId ? parseInt(workspaceId) : null, color: color || null, ai_persona: aiPersona || null, ai_knowledge: aiKnowledge || null, ai_max_paragraphs: aiMaxParagraphs ? parseInt(aiMaxParagraphs) : null, tracking_domain: trackingDomain.trim() || null })
      toast('Bot atualizado', 'ok')
      setModal(false); setEditTarget(null)
      load()
    } catch (e) { toast(e.message, 'err') }
    finally { setLoading(false) }
  }

  function remove(bot) {
    setBots(prev => prev.filter(b => b.id !== bot.id))
    scheduleDelete(
      `Bot "${bot.name}"`,
      async () => {
        try { await api.deleteBot(bot.id); toast('Bot removido', 'ok') }
        catch (e) { toast(e.message, 'err'); load() } // reverte a remoção otimista se a exclusão real falhar
      },
      () => load() // desfazer — o bot nunca foi apagado no servidor, só recarrega a lista
    )
  }

  async function releaseLock(bot) {
    if (!confirm(`Liberar o lock preso do bot @${bot.username || bot.name}?\n\nFaça isso apenas se tiver certeza que não há nenhuma campanha ativa usando este bot.`)) return
    setReleasing(bot.id)
    try {
      await api.releaseBotLock(bot.id)
      toast(`Lock de @${bot.username || bot.name} liberado`, 'ok')
      load()
    } catch (e) { toast(e.message, 'err') }
    finally { setReleasing(null) }
  }

  return (
    <div className="page">
      <div className="page-header flex justify-between items-center">
        <div>
          <div className="page-title">Bots</div>
          <div className="page-sub">Tokens Telegram cadastrados</div>
        </div>
        <button className="btn btn-primary" onClick={openCreate}>
          <Plus size={14} /> Adicionar bot
        </button>
      </div>

      <div className="card">
        {bots.length === 0 ? (
          <div className="empty">
            <Bot size={32} />
            <div className="empty-title">Nenhum bot cadastrado</div>
            <div className="empty-sub">Adicione um token de bot Telegram para começar</div>
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Username</th>
                  <th>Token</th>
                  <th>Workspace</th>
                  <th>Cor</th>
                  <th>Status</th>
                  <th>Criado em</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {bots.map(b => (
                  <tr key={b.id}>
                    <td style={{ fontWeight: 600 }}>{b.name}</td>
                    <td className="mono" style={{ color: 'var(--accent)' }}>
                      {b.username ? `@${b.username}` : '—'}
                    </td>
                    <td>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
                        {b.token.slice(0, 10)}…{b.token.slice(-6)}
                      </span>
                    </td>
                    <td>
                      {b.workspace_id
                        ? <span className="mono" style={{ fontSize: 12, color: 'var(--accent)' }}>{b.workspace_id}</span>
                        : <span style={{ fontSize: 12, color: 'var(--muted)' }}>—</span>}
                    </td>
                    <td>
                      {b.color
                        ? <div style={{ width: 20, height: 20, borderRadius: 4, background: b.color, border: '1px solid rgba(255,255,255,0.15)' }} title={b.color} />
                        : <span style={{ fontSize: 12, color: 'var(--muted)' }}>auto</span>}
                    </td>
                    <td>
                      {b.locked ? (
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', gap: 4,
                          fontSize: 11, fontWeight: 600,
                          color: '#b45309',
                          background: 'rgba(180,83,9,0.12)',
                          padding: '2px 8px', borderRadius: 99,
                        }}>
                          <AlertTriangle size={10} /> Lock ativo
                        </span>
                      ) : (
                        <span style={{ fontSize: 11, color: 'var(--muted)' }}>Livre</span>
                      )}
                    </td>
                    <td style={{ color: 'var(--muted)', fontSize: 12 }}>
                      {new Date(b.created_at).toLocaleDateString('pt-BR')}
                    </td>
                    <td style={{ display: 'flex', gap: 6 }}>
                      {b.locked && (
                        <button
                          className="btn btn-warning btn-sm"
                          title="Liberar lock preso (emergência)"
                          disabled={releasing === b.id}
                          onClick={() => releaseLock(b)}
                          style={{ gap: 4 }}
                        >
                          <Unlock size={12} />
                          {releasing === b.id ? '…' : 'Lock'}
                        </button>
                      )}
                      <button className="btn btn-ghost btn-sm" title="Editar bot" onClick={() => openEdit(b)}>
                        <Pencil size={12} />
                      </button>
                      <button className="btn btn-danger btn-sm" onClick={() => remove(b)}>
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modal && createPortal(
        <div className="modal-backdrop">
          <div className="modal">
            <div className="modal-header">
              <span className="modal-title">{editTarget ? 'Editar bot' : 'Adicionar bot'}</span>
              <button className="btn btn-ghost btn-sm" onClick={() => setModal(false)}><X size={14} /></button>
            </div>
            <form onSubmit={editTarget ? update : create}>
              <div className="modal-body">
                {!editTarget && (
                  <div className="form-group">
                    <label className="label">Token do bot *</label>
                    <input className="input" placeholder="123456:ABC-DEF..." value={token} onChange={e => setToken(e.target.value)} required />
                    <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                      Obtenha o token com @BotFather no Telegram
                    </div>
                  </div>
                )}
                <div className="form-group">
                  <label className="label">Nome {editTarget ? '*' : '(opcional)'}</label>
                  <input className="input" placeholder="Ex: Bot Principal" value={name} onChange={e => setName(e.target.value)} required={!!editTarget} />
                </div>
                <div className="form-group">
                  <label className="label">
                    Workspace ID <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(opcional)</span>
                  </label>
                  <input
                    className="input"
                    placeholder="Ex: 275607"
                    value={workspaceId}
                    onChange={e => setWorkspaceId(e.target.value.replace(/\D/g, ''))}
                  />
                  {workspaceId && workspaces.includes(parseInt(workspaceId)) && (
                    <div style={{ fontSize: 11, color: 'var(--green, #10b981)', marginTop: 4 }}>
                      ✓ Workspace encontrado em dops_contacts
                    </div>
                  )}
                  <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                    Necessário para disparar usando a fonte "Contatos"
                  </div>
                </div>
                <div className="form-group">
                  <label className="label">
                    Cor do bot <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(opcional)</span>
                  </label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <input
                      type="color"
                      value={color || '#60a5fa'}
                      onChange={e => setColor(e.target.value)}
                      style={{ width: 40, height: 36, padding: 2, borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg2)', cursor: 'pointer' }}
                    />
                    <span className="mono" style={{ fontSize: 12, color: 'var(--muted)' }}>{color || 'automático'}</span>
                    {color && (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setColor('')} style={{ fontSize: 11 }}>
                        Remover
                      </button>
                    )}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                    Exibida no calendário de agendamentos
                  </div>
                </div>
                {editTarget && (
                  <div className="form-group">
                    <label className="label">
                      Domínio de rastreamento <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(opcional)</span>
                    </label>
                    <input
                      className="input"
                      placeholder="https://link.dominiodestebot.com"
                      value={trackingDomain}
                      onChange={e => setTrackingDomain(e.target.value)}
                    />
                    <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                      Domínio próprio usado nos links de rastreamento de clique deste bot (aparece pro lead ao clicar em botões). Se vazio, usa o domínio padrão do sistema.
                    </div>
                  </div>
                )}
                {editTarget && (
                  <div className="form-group">
                    <label className="label">
                      Persona da IA <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(opcional)</span>
                    </label>
                    <textarea
                      className="input"
                      placeholder="Ex: tom animado, urgência, gírias de apostador, emojis de fogo e dinheiro"
                      value={aiPersona}
                      onChange={e => setAiPersona(e.target.value)}
                      style={{ minHeight: 70, resize: 'vertical', fontFamily: 'var(--font)' }}
                    />
                    <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                      Define o tom/estilo que a IA usa ao gerar copy para este bot
                    </div>
                  </div>
                )}
                {editTarget && (
                  <div className="form-group">
                    <label className="label">
                      Base de conhecimento <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(opcional)</span>
                    </label>
                    <textarea
                      className="input"
                      placeholder="Ex: nome do jogo é Aviator, bônus de boas-vindas 100% até R$500, saque mínimo R$50, site oficial X"
                      value={aiKnowledge}
                      onChange={e => setAiKnowledge(e.target.value)}
                      style={{ minHeight: 100, resize: 'vertical', fontFamily: 'var(--font)' }}
                    />
                    <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                      Fatos e informações que a IA deve usar corretamente (nomes, valores, regras) — evita invenções
                    </div>
                  </div>
                )}
                {editTarget && (
                  <div className="form-group">
                    <label className="label">
                      Limite de parágrafos <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(opcional)</span>
                    </label>
                    <input
                      className="input"
                      type="number"
                      min="1"
                      max="10"
                      placeholder="Ex: 2"
                      value={aiMaxParagraphs}
                      onChange={e => setAiMaxParagraphs(e.target.value)}
                      style={{ maxWidth: 100 }}
                    />
                    <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                      Máximo de parágrafos que a IA pode usar ao gerar copy para este bot
                    </div>
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-ghost" onClick={() => setModal(false)}>Cancelar</button>
                <button type="submit" className="btn btn-primary" disabled={loading}>
                  {loading ? (editTarget ? 'Salvando...' : 'Validando...') : (editTarget ? 'Salvar' : 'Adicionar')}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
      <UndoBar pending={pending} onUndo={undo} />
    </div>
  )
}
