// src/pages/Groups.jsx — disparo pra grupos/canais do Telegram.
// Página TOTALMENTE isolada do resto do sistema (ver shared/groupSend.js no
// backend): tabelas, rotas e estado próprios, nenhuma dependência de
// Campaigns/Scheduled além de componentes de UI genéricos já reutilizados
// em várias páginas (MsgEditor, ComplianceWarning, LinkUrlInput, etc).
import { useState, useEffect, useMemo, useRef } from 'react'
import { api } from '../lib/api'
import {
  Users, Plus, X, Trash2, Send, Clock, History, ShieldAlert, Ban, TimerOff, Check, Bot,
  MessageSquareWarning, UserX, Radio, SlidersHorizontal, User, Volume2, VolumeX, BellRing,
} from 'lucide-react'
import { MsgEditor } from '../components/MessageEditor'
import { ComplianceWarning, useComplianceFindings } from '../components/ComplianceWarning'
import { LinkUrlInput } from '../components/LinkUrlInput'
import { TableSkeleton } from '../components/TableSkeleton'
import { SettingCard, TextInput, SectionTitle, GRID_STYLE, Toggle, requestNotificationPermission } from './Settings'

const MOD_ALERTS_POLL_MS = 8000

// Telegram aceita de 30s até 366 dias de restrição — essas opções cobrem o
// uso normal de moderação sem deixar escolher um valor fora desse intervalo.
const TIMEOUT_OPTIONS = [
  { minutes: 15,     label: '15 min' },
  { minutes: 60,     label: '1 hora' },
  { minutes: 360,    label: '6 horas' },
  { minutes: 1440,   label: '1 dia' },
  { minutes: 10080,  label: '7 dias' },
]

function formatMinutes(minutes) {
  const opt = TIMEOUT_OPTIONS.find(o => o.minutes === minutes)
  if (opt) return opt.label
  if (minutes < 60) return `${minutes} min`
  if (minutes < 1440) return `${Math.round(minutes / 60)}h`
  return `${Math.round(minutes / 1440)}d`
}

function timeAgo(date) {
  const diffSec = Math.floor((Date.now() - new Date(date).getTime()) / 1000)
  if (diffSec < 10) return 'agora'
  if (diffSec < 60) return `${diffSec}s atrás`
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin} min atrás`
  const diffH = Math.floor(diffMin / 60)
  if (diffH < 24) return `${diffH}h atrás`
  const diffD = Math.floor(diffH / 24)
  return `${diffD}d atrás`
}

// Toda ação em Administração (cadastro, disparo, banimento, edição) fica
// registrada com quem fez (ver getOperator no backend) — mas em Operações
// esse nome sempre foi opcional. Como aqui é justamente pra auditoria,
// trava a tela inteira até a pessoa se identificar, em vez de confiar que
// ela vai lembrar de preencher em Configurações antes de agir.
function OperatorNameGate({ updateSetting }) {
  const [name, setName] = useState('')
  function submit(e) {
    e.preventDefault()
    const v = name.trim()
    if (v) updateSetting('operatorName', v)
  }
  return (
    <div className="card" style={{ maxWidth: 440, margin: '48px auto', textAlign: 'center' }}>
      <ShieldAlert size={28} style={{ color: 'var(--yellow)', marginBottom: 10 }} />
      <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 6 }}>Identifique-se pra continuar</div>
      <div style={{ fontSize: 12.5, color: 'var(--muted)', marginBottom: 18, lineHeight: 1.5 }}>
        Em Administração toda ação fica registrada com o nome de quem fez — obrigatório aqui pra auditoria.
        Informe seu nome pra liberar a tela.
      </div>
      <form onSubmit={submit} style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
        <input className="input" style={{ maxWidth: 220 }} placeholder="Seu nome" value={name} onChange={e => setName(e.target.value)} autoFocus maxLength={60} />
        <button className="btn btn-primary" type="submit" disabled={!name.trim()}>Continuar</button>
      </form>
    </div>
  )
}

// Aba "Configurações" da visão Administração — só o subconjunto de
// Configurações (ver Settings.jsx) que faz sentido nessa tela: identificação
// (o nome usado na auditoria) e os alertas sonoros/navegador que o polling
// de moderação dispara. O resto (DeskPet, velocidade de disparo, densidade
// de tabela etc.) pertence só à visão Operações.
function AdmSettingsPanel({ settings, updateSetting }) {
  return (
    <div className="card tab-panel">
      <SectionTitle>Identificação</SectionTitle>
      <div style={GRID_STYLE}>
        <SettingCard
          icon={User}
          title="Seu nome"
          description="Obrigatório em Administração — aparece como autor de cada ação, pra auditoria"
          control={<TextInput value={settings.operatorName || ''} onChange={v => updateSetting('operatorName', v)} placeholder="Ex: Maria" />}
        />
      </div>

      <SectionTitle>Alertas de moderação</SectionTitle>
      <div style={GRID_STYLE}>
        <SettingCard
          icon={settings.soundEnabled ? Volume2 : VolumeX}
          title="Sons do sistema"
          description="Toca um som quando chega um alerta novo de moderação"
          control={<Toggle checked={settings.soundEnabled} onChange={v => updateSetting('soundEnabled', v)} />}
        />
        <SettingCard
          icon={BellRing}
          title="Notificações do navegador"
          description="Avisa de alertas novos de moderação mesmo com a aba em segundo plano"
          control={<Toggle checked={settings.browserNotifications} onChange={v => requestNotificationPermission(v, updateSetting)} />}
        />
      </div>
    </div>
  )
}

// activeTab/hideTabs: quando a página é aberta a partir da sidebar do modo
// DisparosAdm (ver App.jsx), a navegação entre essas quatro seções passa a
// ser feita pela própria sidebar em vez da barra de abas interna — daí o
// controle externo da aba e a opção de esconder essa barra.
export function Groups({ toast, activeTab, hideTabs, settings, updateSetting }) {
  const [tab, setTab] = useState(activeTab || 'new')
  useEffect(() => { if (activeTab && activeTab !== tab) setTab(activeTab) }, [activeTab])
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

  // Nenhuma ação em Administração fica disponível sem identificação — ver
  // OperatorNameGate. Como esse `if` só executa depois de todos os hooks do
  // componente já terem sido declarados acima, o early return é seguro.
  if (!settings?.operatorName?.trim()) {
    return (
      <div className="page">
        <div className="page-header">
          <div className="page-title">Grupos</div>
          <div className="page-sub">Disparo pra grupos e canais do Telegram — recurso à parte, isolado dos disparos individuais</div>
        </div>
        <OperatorNameGate updateSetting={updateSetting} />
      </div>
    )
  }

  return (
    <div className="page">
      <div className="page-header">
        <div className="page-title">Grupos</div>
        <div className="page-sub">Disparo pra grupos e canais do Telegram — recurso à parte, isolado dos disparos individuais</div>
      </div>

      {!hideTabs && (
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
          <button className={`tab ${tab === 'moderation' ? 'active' : ''}`} onClick={() => setTab('moderation')}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><ShieldAlert size={13} /> Moderação</span>
          </button>
          <button className={`tab ${tab === 'settings' ? 'active' : ''}`} onClick={() => setTab('settings')}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><SlidersHorizontal size={13} /> Configurações</span>
          </button>
        </div>
      )}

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

      {tab === 'moderation' && <ModerationPanel toast={toast} settings={settings} />}
      {tab === 'settings' && <AdmSettingsPanel settings={settings} updateSetting={updateSetting} />}
    </div>
  )
}

// ── ModerationPanel ────────────────────────────────────────────────────────────────────
// Sub-recurso à parte dentro de Grupos: bot de moderação é sempre um
// cadastro separado (nunca reaproveita um bot de disparo — ver
// shared/moderation.js no backend, é o único ponto do sistema que RECEBE
// updates do Telegram). Detecção de palavra só notifica — banir/silenciar
// sempre exige confirmação manual aqui na tela.
function ModerationPanel({ toast, settings }) {
  const [modTab, setModTab] = useState('alerts')
  const [modBots, setModBots] = useState([])
  const [modBotsLoading, setModBotsLoading] = useState(true)
  const [newModBotToken, setNewModBotToken] = useState('')
  const [addingModBot, setAddingModBot] = useState(false)
  const [deletingModBotId, setDeletingModBotId] = useState(null)

  const [modGroups, setModGroups] = useState([])
  const [modGroupsLoading, setModGroupsLoading] = useState(true)
  const [newGroupBotId, setNewGroupBotId] = useState('')
  const [newGroupChatId, setNewGroupChatId] = useState('')
  const [newGroupWords, setNewGroupWords] = useState('')
  const [newGroupNotifyChatIds, setNewGroupNotifyChatIds] = useState('')
  const [addingModGroup, setAddingModGroup] = useState(false)
  const [deletingModGroupId, setDeletingModGroupId] = useState(null)
  const [editingWordsId, setEditingWordsId] = useState(null)
  const [editingWordsValue, setEditingWordsValue] = useState('')
  const [editingNotifyId, setEditingNotifyId] = useState(null)
  const [editingNotifyValue, setEditingNotifyValue] = useState('')

  const [pendingFlags, setPendingFlags] = useState([])
  const [resolvedFlags, setResolvedFlags] = useState([])
  const [flagsLoading, setFlagsLoading] = useState(true)
  const [resolvingFlagId, setResolvingFlagId] = useState(null)
  // ids de flag que apareceram na última atualização automática — usado só
  // pra destacar visualmente o card por alguns segundos, nunca pra lógica.
  const [freshFlagIds, setFreshFlagIds] = useState(new Set())
  const knownFlagIdsRef = useRef(null) // null = ainda não carregou a primeira vez
  // duração do timeout escolhida por card (chave = mesma da groupedPendingFlags) —
  // cada pessoa/grupo pode ter uma duração diferente selecionada ao mesmo tempo.
  const [timeoutMinutesByKey, setTimeoutMinutesByKey] = useState({})

  // Agrupa por (grupo, pessoa) — evita uma linha por mensagem quando a
  // mesma pessoa dispara vários alertas seguidos, o que em grupo grande
  // ficava confuso. As ações (banir/timeout/dispensar) agem sobre o
  // conjunto inteiro dessa pessoa nesse grupo (o backend já resolve todas
  // as ocorrências pendentes dela de uma vez, ver resolvePendingFlagsForUser).
  const groupedPendingFlags = useMemo(() => {
    const clusters = new Map()
    for (const flag of pendingFlags) {
      const key = `${flag.group_id}:${flag.sender_user_id}`
      if (!clusters.has(key)) clusters.set(key, [])
      clusters.get(key).push(flag)
    }
    return Array.from(clusters.values()).map(flags => ({
      key: `${flags[0].group_id}:${flags[0].sender_user_id}`,
      flags: flags.sort((a, b) => new Date(b.created_at) - new Date(a.created_at)),
    }))
  }, [pendingFlags])

  useEffect(() => {
    loadModBots()
    loadModGroups()
    loadFlags()
  }, [])

  // Enquanto a tela de moderação estiver aberta, busca alertas novos sozinho
  // — antes só atualizava com F5, o que em grupo grande e movimentado
  // significava não ver quem foi flagado até alguém lembrar de recarregar.
  useEffect(() => {
    const t = setInterval(() => loadFlags({ silent: true }), MOD_ALERTS_POLL_MS)
    return () => clearInterval(t)
  }, [])

  function loadModBots() {
    setModBotsLoading(true)
    api.listModBots().then(d => setModBots(d.bots || [])).catch(() => {}).finally(() => setModBotsLoading(false))
  }

  function loadModGroups() {
    setModGroupsLoading(true)
    api.listModGroups().then(d => setModGroups(d.groups || [])).catch(() => {}).finally(() => setModGroupsLoading(false))
  }

  // silent: usado pelo polling automático — evita o "pisca" do skeleton de
  // loading a cada 8s, e, quando descobre flags que não estavam na leitura
  // anterior, avisa com toast/som e destaca o card por alguns segundos.
  function loadFlags({ silent = false } = {}) {
    if (!silent) setFlagsLoading(true)
    Promise.all([api.listModFlags('pending'), api.listModFlags('resolved')])
      .then(([p, r]) => {
        const pending = p.flags || []
        setPendingFlags(pending)
        setResolvedFlags(r.flags || [])

        const currentIds = new Set(pending.map(f => f.id))
        if (knownFlagIdsRef.current) {
          const newOnes = pending.filter(f => !knownFlagIdsRef.current.has(f.id))
          if (newOnes.length) {
            setFreshFlagIds(new Set(newOnes.map(f => f.id)))
            setTimeout(() => setFreshFlagIds(new Set()), 6000)
            const first = newOnes[0]
            const msg = newOnes.length > 1
              ? `${newOnes.length} novos alertas de moderação`
              : `Novo alerta: "${first.matched_word}" de ${first.sender_username || first.sender_user_id}`
            toast(msg, 'warn')
            if (settings?.browserNotifications && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              new Notification('Alerta de moderação', { body: msg, icon: '/favicon.ico' })
            }
          }
        }
        knownFlagIdsRef.current = currentIds
      })
      .catch(() => {})
      .finally(() => { if (!silent) setFlagsLoading(false) })
  }

  async function addModBot(e) {
    e.preventDefault()
    if (!newModBotToken.trim()) { toast('Cole o token do bot', 'err'); return }
    setAddingModBot(true)
    try {
      await api.createModBot(newModBotToken.trim())
      toast('Bot de moderação cadastrado', 'ok')
      setNewModBotToken('')
      loadModBots()
    } catch (e) { toast(e.message, 'err') }
    finally { setAddingModBot(false) }
  }

  async function removeModBot(bot) {
    if (!window.confirm(`Remover o bot @${bot.username || bot.name} da moderação? O webhook dele é desligado.`)) return
    setDeletingModBotId(bot.id)
    try {
      await api.deleteModBot(bot.id)
      toast('Bot removido', 'ok')
      setModBots(prev => prev.filter(b => b.id !== bot.id))
    } catch (e) { toast(e.message, 'err') }
    finally { setDeletingModBotId(null) }
  }

  async function addModGroup(e) {
    e.preventDefault()
    if (!newGroupBotId || !newGroupChatId.trim()) { toast('Selecione o bot de moderação e informe o chat_id', 'err'); return }
    const words = newGroupWords.split(/[\n,]/).map(w => w.trim()).filter(Boolean)
    const notifyChatIds = newGroupNotifyChatIds.split(/[\n,]/).map(w => w.trim()).filter(Boolean)
    setAddingModGroup(true)
    try {
      await api.createModGroup({ modBotId: newGroupBotId, chatId: newGroupChatId.trim(), bannedWords: words, notifyChatIds })
      toast('Grupo cadastrado pra moderação', 'ok')
      setNewGroupChatId(''); setNewGroupWords(''); setNewGroupNotifyChatIds('')
      loadModGroups()
    } catch (e) { toast(e.message, 'err') }
    finally { setAddingModGroup(false) }
  }

  async function removeModGroup(group) {
    if (!window.confirm(`Parar de moderar "${group.title || group.chat_id}"?`)) return
    setDeletingModGroupId(group.id)
    try {
      await api.deleteModGroup(group.id)
      toast('Grupo removido da moderação', 'ok')
      setModGroups(prev => prev.filter(g => g.id !== group.id))
    } catch (e) { toast(e.message, 'err') }
    finally { setDeletingModGroupId(null) }
  }

  function startEditWords(group) {
    setEditingWordsId(group.id)
    setEditingWordsValue((group.banned_words || []).join(', '))
  }

  async function saveWords(group) {
    const words = editingWordsValue.split(/[\n,]/).map(w => w.trim()).filter(Boolean)
    try {
      await api.updateModGroup(group.id, { bannedWords: words })
      toast('Lista de palavras atualizada', 'ok')
      setModGroups(prev => prev.map(g => g.id === group.id ? { ...g, banned_words: words } : g))
      setEditingWordsId(null)
    } catch (e) { toast(e.message, 'err') }
  }

  function startEditNotify(group) {
    setEditingNotifyId(group.id)
    setEditingNotifyValue((group.notify_chat_ids?.length ? group.notify_chat_ids : (group.notify_chat_id ? [group.notify_chat_id] : [])).join(', '))
  }

  async function saveNotify(group) {
    const notifyChatIds = editingNotifyValue.split(/[\n,]/).map(w => w.trim()).filter(Boolean)
    try {
      await api.updateModGroup(group.id, { notifyChatIds })
      toast('Lista de destinatários atualizada', 'ok')
      setModGroups(prev => prev.map(g => g.id === group.id ? { ...g, notify_chat_ids: notifyChatIds } : g))
      setEditingNotifyId(null)
    } catch (e) { toast(e.message, 'err') }
  }

  // clusterSize: quantas mensagens estão agrupadas nessa pessoa/grupo na
  // tela — só pra deixar a confirmação clara antes de chamar a API (que já
  // resolve todas de qualquer forma, ver resolvePendingFlagsForUser).
  // minutes: só usado quando action === 'timeout', vem do seletor de duração do card.
  async function resolveFlag(flag, action, clusterSize = 1, minutes = 60) {
    const labels = {
      ban: 'banir',
      timeout: `dar timeout de ${formatMinutes(minutes)} em`,
      dismiss: 'dispensar (sem ação)',
    }
    const who = flag.sender_username || flag.sender_user_id
    const confirmMsg = clusterSize > 1
      ? `Confirma: ${labels[action]} ${who}? Isso resolve as ${clusterSize} mensagens dela mostradas aqui de uma vez.`
      : `Confirma: ${labels[action]} ${who}?`
    if (!window.confirm(confirmMsg)) return
    setResolvingFlagId(flag.id)
    try {
      let resolvedCount = 1
      if (action === 'ban') resolvedCount = (await api.banModFlag(flag.id)).resolvedCount || 1
      else if (action === 'timeout') resolvedCount = (await api.timeoutModFlag(flag.id, minutes)).resolvedCount || 1
      else resolvedCount = (await api.dismissModFlag(flag.id)).resolvedCount || 1

      const verbPast = { ban: 'Banido', timeout: `Timeout de ${formatMinutes(minutes)} aplicado`, dismiss: 'Dispensado' }[action]
      toast(
        resolvedCount > 1
          ? `${verbPast} — ${resolvedCount} alertas dessa pessoa resolvidos de uma vez`
          : `${verbPast}`,
        'ok'
      )
      loadFlags()
    } catch (e) { toast(e.message, 'err') }
    finally { setResolvingFlagId(null) }
  }

  return (
    <div>
      {/* Sub-abas internas — separa alertas de cadastro pra não ficar tudo
          espremido no mesmo lugar, principalmente com muitos alertas num
          grupo grande. */}
      <div className="tabs" style={{ marginBottom: 16 }}>
        <button className={`tab ${modTab === 'alerts' ? 'active' : ''}`} onClick={() => setModTab('alerts')}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldAlert size={13} /> Alertas {pendingFlags.length > 0 && `(${pendingFlags.length})`}
          </span>
        </button>
        <button className={`tab ${modTab === 'groups' ? 'active' : ''}`} onClick={() => setModTab('groups')}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Users size={13} /> Grupos moderados</span>
        </button>
        <button className={`tab ${modTab === 'bots' ? 'active' : ''}`} onClick={() => setModTab('bots')}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Bot size={13} /> Bots de moderação</span>
        </button>
      </div>

      {modTab === 'alerts' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {pendingFlags.length > 0 && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg2)' }}>
                <MessageSquareWarning size={15} color="var(--red)" />
                <span style={{ fontSize: 13 }}><b>{pendingFlags.length}</b> mensagem{pendingFlags.length !== 1 ? 'ns' : ''}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg2)' }}>
                <UserX size={15} color="var(--yellow)" />
                <span style={{ fontSize: 13 }}><b>{new Set(pendingFlags.map(f => f.sender_user_id)).size}</b> pessoa(s) flagada(s)</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg2)' }}>
                <Users size={15} color="var(--accent)" />
                <span style={{ fontSize: 13 }}><b>{new Set(pendingFlags.map(f => f.group_id)).size}</b> grupo(s) afetado(s)</span>
              </div>
            </div>
          )}

          <div className="card">
            <div className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              Alertas pendentes {pendingFlags.length > 0 && `(${pendingFlags.length})`}
              <span title={`Atualiza sozinho a cada ${MOD_ALERTS_POLL_MS / 1000}s`} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10.5, fontWeight: 600, color: 'var(--green)', textTransform: 'uppercase', letterSpacing: 0.4 }}>
                <Radio size={11} className="mod-live-pulse" /> ao vivo
              </span>
            </div>
            {flagsLoading ? (
              <TableSkeleton rows={2} />
            ) : pendingFlags.length === 0 ? (
              <div className="empty"><ShieldAlert size={28} /><div className="empty-title">Nenhum alerta pendente</div></div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {groupedPendingFlags.map(({ key, flags }) => {
                  const first = flags[0]
                  const group = modGroups.find(g => g.id === first.group_id)
                  const busy = resolvingFlagId === first.id
                  const words = [...new Set(flags.map(f => f.matched_word))]
                  const isFresh = flags.some(f => freshFlagIds.has(f.id))
                  const severe = flags.length > 2
                  const who = first.sender_username || first.sender_user_id || '?'
                  const initials = String(who).replace('@', '').slice(0, 2).toUpperCase()
                  return (
                    <div
                      key={key}
                      style={{
                        border: `1px solid ${isFresh ? 'var(--accent)' : 'var(--border)'}`,
                        borderLeft: `3px solid ${severe ? 'var(--red)' : 'var(--yellow)'}`,
                        borderRadius: 8,
                        padding: 12,
                        background: isFresh ? 'var(--blue-bg)' : 'transparent',
                        transition: 'background 1.5s ease, border-color 1.5s ease',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', gap: 10, minWidth: 0, flex: 1 }}>
                          <div style={{
                            flexShrink: 0, width: 32, height: 32, borderRadius: '50%',
                            background: severe ? 'var(--red-bg)' : 'var(--yellow-bg)', color: severe ? 'var(--red)' : 'var(--yellow)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            fontSize: 11, fontWeight: 700,
                          }}>
                            {initials}
                          </div>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
                              <span style={{ fontSize: 14, fontWeight: 600 }}>{who}</span>
                              <span style={{ fontSize: 12.5, color: 'var(--text2)' }}>em {group?.title || group?.chat_id || 'grupo'}</span>
                              {isFresh && <span className="badge badge-blue">novo</span>}
                              {flags.length > 1 && <span className="badge badge-gray">{flags.length} mensagens</span>}
                              <span style={{ fontSize: 12.5, color: 'var(--text2)' }}>· {timeAgo(first.created_at)}</span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
                              {words.map(w => <span key={w} className="badge badge-red">{w}</span>)}
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 120, overflowY: 'auto' }}>
                              {flags.map(f => (
                                <div key={f.id} style={{ fontSize: 14, color: 'var(--text)', wordBreak: 'break-word' }}>
                                  <span style={{ fontSize: 12, color: 'var(--muted)' }}>{new Date(f.created_at).toLocaleString('pt-BR')} — </span>
                                  {f.message_text}
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexShrink: 0, alignItems: 'center' }}>
                          <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => resolveFlag(first, 'ban', flags.length)}><Ban size={12} /> Banir</button>
                          <div style={{ display: 'flex', alignItems: 'center' }}>
                            <button
                              className="btn btn-ghost btn-sm"
                              style={{ borderTopRightRadius: 0, borderBottomRightRadius: 0 }}
                              disabled={busy}
                              onClick={() => resolveFlag(first, 'timeout', flags.length, timeoutMinutesByKey[key] || 60)}
                            >
                              <TimerOff size={12} /> Timeout
                            </button>
                            <select
                              className="select"
                              disabled={busy}
                              value={timeoutMinutesByKey[key] || 60}
                              onChange={e => setTimeoutMinutesByKey(prev => ({ ...prev, [key]: parseInt(e.target.value) }))}
                              style={{ borderTopLeftRadius: 0, borderBottomLeftRadius: 0, borderLeft: 'none', fontSize: 12, padding: '6px 6px', width: 78 }}
                              title="Duração do timeout"
                            >
                              {TIMEOUT_OPTIONS.map(o => <option key={o.minutes} value={o.minutes}>{o.label}</option>)}
                            </select>
                          </div>
                          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => resolveFlag(first, 'dismiss', flags.length)}><Check size={12} /> Dispensar</button>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-title">Histórico de ações {resolvedFlags.length > 0 && `(${resolvedFlags.length})`}</div>
            {flagsLoading ? (
              <TableSkeleton rows={2} />
            ) : resolvedFlags.length === 0 ? (
              <div className="empty"><Check size={24} /><div className="empty-title">Nenhuma ação registrada ainda</div></div>
            ) : (
              <div className="table-wrap" style={{ maxHeight: 360, overflowY: 'auto' }}>
                <table>
                  <thead><tr><th>Ação</th><th>Palavra</th><th>Usuário</th><th>Quando</th><th>Por</th></tr></thead>
                  <tbody>
                    {resolvedFlags.map(f => (
                      <tr key={f.id}>
                        <td>
                          <span className={`badge ${f.status === 'banned' ? 'badge-red' : f.status === 'timeout' ? 'badge-yellow' : 'badge-gray'}`}>
                            {f.status === 'banned' ? 'Banido' : f.status === 'timeout' ? 'Timeout' : 'Dispensado'}
                          </span>
                        </td>
                        <td className="mono" style={{ fontSize: 12 }}>{f.matched_word}</td>
                        <td style={{ fontSize: 12 }}>{f.sender_username || f.sender_user_id}</td>
                        <td style={{ fontSize: 12, color: 'var(--muted)' }}>{new Date(f.resolved_at).toLocaleString('pt-BR')}</td>
                        <td style={{ fontSize: 12, color: 'var(--muted)' }}>{f.resolved_by || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {modTab === 'groups' && (
        <div className="card">
          <div className="card-title">Grupos moderados</div>
          <form onSubmit={addModGroup} style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <select className="select" style={{ flex: '0 0 200px' }} value={newGroupBotId} onChange={e => setNewGroupBotId(e.target.value)}>
                <option value="">Bot de moderação...</option>
                {modBots.map(b => <option key={b.id} value={b.id}>@{b.username || b.name}</option>)}
              </select>
              <input className="input" style={{ flex: 1, minWidth: 160 }} placeholder="chat_id do grupo (-100...)" value={newGroupChatId} onChange={e => setNewGroupChatId(e.target.value)} />
            </div>
            <textarea className="input" rows={2} placeholder="Palavras proibidas, separadas por vírgula ou uma por linha" value={newGroupWords} onChange={e => setNewGroupWords(e.target.value)} />
            <textarea className="input" rows={2} placeholder="chat_ids pra notificar (opcional, um por linha ou separados por vírgula)" value={newGroupNotifyChatIds} onChange={e => setNewGroupNotifyChatIds(e.target.value)} />
            <button className="btn btn-primary" type="submit" disabled={addingModGroup} style={{ alignSelf: 'flex-start' }}>
              <Plus size={14} /> {addingModGroup ? 'Cadastrando...' : 'Cadastrar grupo'}
            </button>
          </form>

          {modGroupsLoading ? <TableSkeleton rows={2} /> : modGroups.length === 0 ? (
            <div className="empty"><ShieldAlert size={24} /><div className="empty-title">Nenhum grupo em moderação</div></div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {modGroups.map(group => (
                <div key={group.id} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 600 }}>{group.title || group.chat_id}</span>
                    <button className="btn btn-ghost btn-sm" disabled={deletingModGroupId === group.id} onClick={() => removeModGroup(group)}><Trash2 size={12} /></button>
                  </div>
                  <div style={{ marginTop: 8 }}>
                    {editingWordsId === group.id ? (
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input className="input" style={{ flex: 1 }} value={editingWordsValue} onChange={e => setEditingWordsValue(e.target.value)} />
                        <button className="btn btn-primary btn-sm" onClick={() => saveWords(group)}>Salvar</button>
                        <button className="btn btn-ghost btn-sm" onClick={() => setEditingWordsId(null)}><X size={12} /></button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                          Palavras: {(group.banned_words || []).length ? group.banned_words.join(', ') : <em>nenhuma cadastrada</em>}
                        </span>
                        <button className="btn btn-ghost btn-sm" onClick={() => startEditWords(group)}>Editar</button>
                      </div>
                    )}
                  </div>
                  <div style={{ marginTop: 8 }}>
                    {editingNotifyId === group.id ? (
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input className="input" style={{ flex: 1 }} value={editingNotifyValue} onChange={e => setEditingNotifyValue(e.target.value)} />
                        <button className="btn btn-primary btn-sm" onClick={() => saveNotify(group)}>Salvar</button>
                        <button className="btn btn-ghost btn-sm" onClick={() => setEditingNotifyId(null)}><X size={12} /></button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                          Notifica: {(() => {
                            const ids = group.notify_chat_ids?.length ? group.notify_chat_ids : (group.notify_chat_id ? [group.notify_chat_id] : [])
                            return ids.length ? ids.join(', ') : <em>nenhum destinatário</em>
                          })()}
                        </span>
                        <button className="btn btn-ghost btn-sm" onClick={() => startEditNotify(group)}>Editar</button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {modTab === 'bots' && (
        <div className="card">
          <div className="card-title">Bots de moderação</div>
          <form onSubmit={addModBot} style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            <input className="input" style={{ flex: 1, minWidth: 220 }} placeholder="Token do bot dedicado (ex: 123456:ABC-...)" value={newModBotToken} onChange={e => setNewModBotToken(e.target.value)} />
            <button className="btn btn-primary" type="submit" disabled={addingModBot}><Plus size={14} /> {addingModBot ? 'Cadastrando...' : 'Cadastrar'}</button>
          </form>
          <div style={{ fontSize: 11, color: 'var(--muted2)', marginBottom: 12 }}>
            Use um bot novo, criado só pra isso — nunca um bot já usado em Disparos/Agendamentos/Grupos ou em outro sistema (ex: Digisac), senão o webhook entra em conflito.
          </div>
          {modBotsLoading ? <TableSkeleton rows={1} /> : modBots.length === 0 ? (
            <div className="empty"><ShieldAlert size={24} /><div className="empty-title">Nenhum bot de moderação cadastrado</div></div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {modBots.map(bot => (
                <div key={bot.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0' }}>
                  <span className="mono" style={{ fontSize: 13 }}>@{bot.username || bot.name}</span>
                  <button className="btn btn-ghost btn-sm" disabled={deletingModBotId === bot.id} onClick={() => removeModBot(bot)}><Trash2 size={12} /></button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
