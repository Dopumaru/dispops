// src/pages/Groups.jsx — disparo pra grupos/canais do Telegram.
// Página TOTALMENTE isolada do resto do sistema (ver shared/groupSend.js no
// backend): tabelas, rotas e estado próprios, nenhuma dependência de
// Campaigns/Scheduled além de componentes de UI genéricos já reutilizados
// em várias páginas (MsgEditor, ComplianceWarning, LinkUrlInput, etc).
import { useState, useEffect } from 'react'
import { api } from '../lib/api'
import { Users, Plus, X, Trash2, Send, Clock, History } from 'lucide-react'
import { MsgEditor } from '../components/MessageEditor'
import { ComplianceWarning, useComplianceFindings } from '../components/ComplianceWarning'
import { LinkUrlInput } from '../components/LinkUrlInput'
import { TableSkeleton } from '../components/TableSkeleton'

export function Groups({ toast }) {
  const [tab, setTab] = useState('new')
  const [bots, setBots] = useState([])

  const [groups, setGroups] = useState([])
  const [groupsLoading, setGroupsLoading] = useState(true)
  const [newBotId, setNewBotId] = useState('')
  const [newChatId, setNewChatId] = useState('')
  const [addingGroup, setAddingGroup] = useState(false)
  const [deletingId, setDeletingId] = useState(null)

  const [form, setForm] = useState({ botId: '', message: '', fileType: 'text', fileUrl: '', scheduledAt: '' })
  const [selectedGroupIds, setSelectedGroupIds] = useState([])
  const [buttons, setButtons] = useState([])
  const [sending, setSending] = useState(false)

  const [active, setActive] = useState([])
  const [history, setHistory] = useState([])
  const [historyLoading, setHistoryLoading] = useState(true)

  useEffect(() => {
    api.listBots().then(d => setBots(d.bots || [])).catch(() => {})
    loadGroups()
    loadSends()
  }, [])

  function loadGroups() {
    setGroupsLoading(true)
    api.listGroups().then(d => setGroups(d.groups || [])).catch(() => {}).finally(() => setGroupsLoading(false))
  }

  function loadSends() {
    setHistoryLoading(true)
    api.getGroupSends().then(d => { setActive(d.active || []); setHistory(d.history || []) }).catch(() => {}).finally(() => setHistoryLoading(false))
  }

  async function addGroup(e) {
    e.preventDefault()
    if (!newBotId || !newChatId.trim()) { toast('Selecione o bot e informe o chat_id', 'err'); return }
    setAddingGroup(true)
    try {
      await api.createGroup({ botId: newBotId, chatId: newChatId.trim() })
      toast('Grupo cadastrado', 'ok')
      setNewChatId('')
      loadGroups()
    } catch (e) { toast(e.message, 'err') }
    finally { setAddingGroup(false) }
  }

  async function removeGroup(g) {
    if (!window.confirm(`Remover "${g.title || g.chat_id}" da lista? O bot continua no grupo no Telegram — isso só tira daqui.`)) return
    setDeletingId(g.id)
    try {
      await api.deleteGroup(g.id)
      toast('Grupo removido', 'ok')
      setGroups(prev => prev.filter(x => x.id !== g.id))
    } catch (e) { toast(e.message, 'err') }
    finally { setDeletingId(null) }
  }

  const botGroups = groups.filter(g => !form.botId || g.bot_id === form.botId)

  function toggleGroup(id) {
    setSelectedGroupIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  const addBtn    = () => setButtons(b => b.length < 3 ? [...b, { text: '', type: 'url', value: '' }] : b)
  const removeBtn = i  => setButtons(b => b.filter((_, j) => j !== i))
  const setBtn    = (i, k, v) => setButtons(b => b.map((x, j) => j === i ? { ...x, [k]: v } : x))

  const complianceFindings = useComplianceFindings(form.message, buttons)

  async function submitSend(e) {
    e.preventDefault()
    if (!form.botId) { toast('Selecione um bot', 'err'); return }
    if (!selectedGroupIds.length) { toast('Selecione ao menos um grupo', 'err'); return }
    if (form.fileType === 'text' && !form.message.trim()) { toast('Mensagem obrigatória', 'err'); return }
    if (form.fileType !== 'text' && !form.fileUrl.trim()) { toast('Informe a URL/file_id da mídia', 'err'); return }

    setSending(true)
    try {
      const d = await api.createGroupSend({
        botId:       form.botId,
        groupIds:    selectedGroupIds,
        message:     form.message,
        fileUrl:     form.fileType !== 'text' ? form.fileUrl : undefined,
        fileType:    form.fileType,
        buttons:     buttons.filter(b => b.text && b.value),
        scheduledAt: form.scheduledAt || null,
      })
      if (d.scheduled) toast('Disparo pra grupos agendado', 'ok')
      else toast(`Enviado — ${d.groupSend.sent_count} grupo(s), ${d.groupSend.failed_count} falha(s)`, d.groupSend.failed_count ? 'warn' : 'ok')
      setForm(f => ({ botId: f.botId, message: '', fileType: 'text', fileUrl: '', scheduledAt: '' }))
      setButtons([])
      setSelectedGroupIds([])
      loadSends()
    } catch (e) { toast(e.message, 'err') }
    finally { setSending(false) }
  }

  async function cancelSend(id) {
    if (!window.confirm('Cancelar esse disparo agendado?')) return
    try { await api.cancelGroupSend(id); toast('Cancelado', 'ok'); loadSends() }
    catch (e) { toast(e.message, 'err') }
  }

  return (
    <div className="page">
      <div className="page-header">
        <div className="page-title">Grupos</div>
        <div className="page-sub">Disparo pra grupos e canais do Telegram — recurso à parte, isolado dos disparos individuais</div>
      </div>

      <div className="tabs">
        <button className={`tab ${tab === 'new' ? 'active' : ''}`} onClick={() => setTab('new')}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Send size={13} /> Novo disparo</span>
        </button>
        <button className={`tab ${tab === 'groups' ? 'active' : ''}`} onClick={() => { setTab('groups'); loadGroups() }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Users size={13} /> Grupos cadastrados</span>
        </button>
        <button className={`tab ${tab === 'history' ? 'active' : ''}`} onClick={() => { setTab('history'); loadSends() }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><History size={13} /> Histórico</span>
        </button>
      </div>

      {tab === 'new' && (
        <div className="card tab-panel">
          <form onSubmit={submitSend}>
            <div className="form-group">
              <label className="label">Bot *</label>
              <select className="select" value={form.botId} onChange={e => { setForm(f => ({ ...f, botId: e.target.value })); setSelectedGroupIds([]) }}>
                <option value="">Selecionar bot...</option>
                {bots.map(b => <option key={b.id} value={b.id}>@{b.username || b.name}</option>)}
              </select>
            </div>

            <div className="form-group">
              <label className="label">Grupos * ({selectedGroupIds.length} selecionado{selectedGroupIds.length === 1 ? '' : 's'})</label>
              {!form.botId ? (
                <div style={{ fontSize: 12, color: 'var(--muted)', padding: '8px 12px', background: 'var(--bg3)', borderRadius: 8, border: '1px solid var(--border)' }}>
                  Selecione um bot pra ver os grupos cadastrados.
                </div>
              ) : botGroups.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--muted)', padding: '8px 12px', background: 'var(--bg3)', borderRadius: 8, border: '1px solid var(--border)' }}>
                  Nenhum grupo cadastrado pra esse bot ainda. Cadastre na aba "Grupos cadastrados".
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8, padding: 8 }}>
                  {botGroups.map(g => (
                    <label key={g.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                      <input type="checkbox" checked={selectedGroupIds.includes(g.id)} onChange={() => toggleGroup(g.id)} />
                      {g.title || g.chat_id}
                      <span style={{ color: 'var(--muted)', fontSize: 11 }}>({g.type})</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div className="form-group">
              <label className="label">Tipo de mensagem</label>
              <select className="select" value={form.fileType} onChange={e => setForm(f => ({ ...f, fileType: e.target.value }))}>
                <option value="text">Texto</option>
                <option value="photo">Foto</option>
                <option value="video">Vídeo</option>
                <option value="document">Documento</option>
              </select>
            </div>

            {form.fileType !== 'text' && (
              <div className="form-group">
                <label className="label">URL ou file_id da mídia *</label>
                <input className="input" placeholder="https://... ou AgACAgIAAxk..." value={form.fileUrl} onChange={e => setForm(f => ({ ...f, fileUrl: e.target.value }))} />
              </div>
            )}

            <div className="form-group">
              <label className="label">Mensagem{form.fileType !== 'text' ? ' (legenda)' : ''}</label>
              <MsgEditor value={form.message} onChange={v => setForm(f => ({ ...f, message: v }))} botId={form.botId} />
              <ComplianceWarning findings={complianceFindings} compact />
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '16px 0 10px' }}>
              <span className="card-title" style={{ marginBottom: 0 }}>Botões inline</span>
              {buttons.length < 3 && <button type="button" className="btn btn-ghost btn-sm" onClick={addBtn}>+ Adicionar</button>}
            </div>
            {buttons.length === 0
              ? <div style={{ fontSize: 12, color: 'var(--muted2)', padding: '8px 0' }}>Nenhum botão adicionado</div>
              : buttons.map((b, i) => (
                <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 32px', gap: 6, marginBottom: 6 }}>
                  <input className="input" placeholder="Texto" value={b.text} onChange={e => setBtn(i, 'text', e.target.value)} />
                  <LinkUrlInput botId={form.botId} value={b.value} onChange={v => setBtn(i, 'value', v)} />
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => removeBtn(i)} style={{ padding: '0 8px' }}><X size={12} /></button>
                </div>
              ))
            }

            <div className="form-group" style={{ marginTop: 16 }}>
              <label className="label">Agendar pra depois (opcional)</label>
              <input className="input" type="datetime-local" value={form.scheduledAt} onChange={e => setForm(f => ({ ...f, scheduledAt: e.target.value }))} />
            </div>

            <button className="btn btn-primary" disabled={sending} type="submit" style={{ marginTop: 8 }}>
              {sending ? 'Enviando...' : form.scheduledAt ? <><Clock size={14} /> Agendar disparo</> : <><Send size={14} /> Enviar agora</>}
            </button>
          </form>
        </div>
      )}

      {tab === 'groups' && (
        <div className="card tab-panel">
          <form onSubmit={addGroup} style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginBottom: 16, flexWrap: 'wrap' }}>
            <div style={{ flex: '0 0 220px' }}>
              <label className="label">Bot</label>
              <select className="select" value={newBotId} onChange={e => setNewBotId(e.target.value)}>
                <option value="">Selecionar bot...</option>
                {bots.map(b => <option key={b.id} value={b.id}>@{b.username || b.name}</option>)}
              </select>
            </div>
            <div style={{ flex: 1, minWidth: 200 }}>
              <label className="label">chat_id do grupo</label>
              <input className="input" placeholder="-1001234567890" value={newChatId} onChange={e => setNewChatId(e.target.value)} />
            </div>
            <button className="btn btn-primary" type="submit" disabled={addingGroup}>
              <Plus size={14} /> {addingGroup ? 'Cadastrando...' : 'Cadastrar'}
            </button>
          </form>
          <div style={{ fontSize: 11, color: 'var(--muted2)', marginBottom: 16 }}>
            O bot precisa já estar adicionado ao grupo. Pra descobrir o chat_id, encaminhe uma mensagem do grupo pra um bot como @RawDataBot ou @getidsbot.
          </div>

          {groupsLoading ? (
            <TableSkeleton rows={3} />
          ) : groups.length === 0 ? (
            <div className="empty"><Users size={32} /><div className="empty-title">Nenhum grupo cadastrado</div></div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Grupo</th><th>Bot</th><th>Tipo</th><th>Cadastrado</th><th></th></tr></thead>
                <tbody>
                  {groups.map(g => {
                    const bot = bots.find(b => b.id === g.bot_id)
                    return (
                      <tr key={g.id}>
                        <td style={{ fontWeight: 600 }}>{g.title || <span className="mono" style={{ color: 'var(--muted)' }}>{g.chat_id}</span>}</td>
                        <td className="mono" style={{ fontSize: 12 }}>{bot ? `@${bot.username || bot.name}` : '—'}</td>
                        <td style={{ fontSize: 12, color: 'var(--muted)' }}>{g.type || '—'}</td>
                        <td style={{ fontSize: 12, color: 'var(--muted)' }}>{new Date(g.created_at).toLocaleDateString('pt-BR')}</td>
                        <td>
                          <button className="btn btn-ghost btn-sm" title="Remover" onClick={() => removeGroup(g)} disabled={deletingId === g.id}>
                            <Trash2 size={12} />
                          </button>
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

      {tab === 'history' && (
        <div className="card tab-panel">
          {historyLoading ? (
            <TableSkeleton rows={3} />
          ) : (
            <>
              {active.length > 0 && (
                <div style={{ marginBottom: 20 }}>
                  <div className="card-title">Agendados</div>
                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>Bot</th><th>Grupos</th><th>Quando</th><th>Por</th><th></th></tr></thead>
                      <tbody>
                        {active.map(gs => {
                          const bot = bots.find(b => b.id === gs.bot_id)
                          return (
                            <tr key={gs.id}>
                              <td className="mono" style={{ fontSize: 12 }}>{bot ? `@${bot.username || bot.name}` : '—'}</td>
                              <td className="mono">{(gs.group_ids || []).length}</td>
                              <td style={{ fontSize: 12 }}>{gs.scheduled_at ? new Date(gs.scheduled_at).toLocaleString('pt-BR') : 'Agora'}</td>
                              <td style={{ fontSize: 12, color: 'var(--muted)' }}>{gs.created_by || '—'}</td>
                              <td>
                                <button className="btn btn-danger btn-sm" onClick={() => cancelSend(gs.id)}><X size={12} /> Cancelar</button>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {history.length === 0 ? (
                <div className="empty"><History size={32} /><div className="empty-title">Sem histórico</div></div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Status</th><th>Bot</th><th>Grupos</th><th>Enviados</th><th>Falhas</th><th>Data</th><th>Por</th></tr></thead>
                    <tbody>
                      {history.map(gs => {
                        const bot = bots.find(b => b.id === gs.bot_id)
                        return (
                          <tr key={gs.id}>
                            <td>
                              <span className={`badge ${gs.status === 'completed' ? 'badge-green' : gs.status === 'canceled' ? 'badge-gray' : 'badge-red'}`}>
                                {gs.status === 'completed' ? 'Concluído' : gs.status === 'canceled' ? 'Cancelado' : 'Falhou'}
                              </span>
                            </td>
                            <td className="mono" style={{ fontSize: 12 }}>{bot ? `@${bot.username || bot.name}` : '—'}</td>
                            <td className="mono">{(gs.group_ids || []).length}</td>
                            <td className="mono text-green">{gs.sent_count ?? 0}</td>
                            <td className="mono text-red">{gs.failed_count ?? 0}</td>
                            <td style={{ fontSize: 12, color: 'var(--muted)' }}>{new Date(gs.updated_at).toLocaleString('pt-BR')}</td>
                            <td style={{ fontSize: 12, color: 'var(--muted)' }}>{gs.created_by || '—'}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
