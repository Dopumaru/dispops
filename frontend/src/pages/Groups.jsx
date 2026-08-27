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
  Calendar as CalendarIcon, ExternalLink, RefreshCw,
} from 'lucide-react'
import { MsgEditor } from '../components/MessageEditor'
import { ComplianceWarning, useComplianceFindings } from '../components/ComplianceWarning'
import { LinkUrlInput } from '../components/LinkUrlInput'
import { TableSkeleton } from '../components/TableSkeleton'
import { MessagePreview } from '../components/MessagePreview'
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

const RECURRENCE_WEEKDAYS = [
  { v: '0', l: 'Dom' }, { v: '1', l: 'Seg' }, { v: '2', l: 'Ter' }, { v: '3', l: 'Qua' },
  { v: '4', l: 'Qui' }, { v: '5', l: 'Sex' }, { v: '6', l: 'Sáb' },
]
const BRT_OFFSET_MS = 3 * 60 * 60 * 1000 // BRT = UTC-3

// Mesma matemática (BRT-safe) usada pro disparo individual — refeita aqui
// isolada porque essa página não importa nada de Scheduled.jsx de propósito
// (ver comentário no topo do arquivo). Só pra mostrar uma prévia das
// próximas datas no formulário, antes de salvar — o cálculo "de verdade"
// que decide quando disparar é feito no backend (nextRecurrenceDate).
function previewNextGroupOccurrences({ scheduledAt, recurrenceType, recurrenceTime, recurrenceDays, recurrenceEndDate }, count = 3) {
  if (!scheduledAt || !recurrenceTime) return []
  const base = new Date(scheduledAt)
  if (isNaN(base.getTime())) return []
  const endDate = recurrenceEndDate ? new Date(recurrenceEndDate) : null
  const [h, m] = recurrenceTime.split(':').map(Number)
  const days = (recurrenceDays || []).map(d => parseInt(String(d), 10)).filter(d => !isNaN(d))
  if (recurrenceType === 'weekly' && !days.length) return []

  const results = []
  let cursorBRT = new Date(base.getTime() - BRT_OFFSET_MS)
  let safety = 0
  while (results.length < count && safety < 400) {
    safety++
    let nextBRT = null
    if (recurrenceType === 'daily') {
      nextBRT = new Date(cursorBRT); nextBRT.setUTCDate(nextBRT.getUTCDate() + 1); nextBRT.setUTCHours(h, m, 0, 0)
    } else {
      for (let i = 1; i <= 7; i++) {
        const c = new Date(cursorBRT); c.setUTCDate(cursorBRT.getUTCDate() + i); c.setUTCHours(h, m, 0, 0)
        if (days.includes(c.getUTCDay())) { nextBRT = c; break }
      }
    }
    if (!nextBRT) break
    const next = new Date(nextBRT.getTime() + BRT_OFFSET_MS)
    if (endDate && next >= endDate) break
    results.push(next)
    cursorBRT = nextBRT
  }
  return results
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
// Exportado (junto com ModerationPanel) pra reaproveito em
// ModerationOnly.jsx — a mesma tela de "se identifique antes de agir",
// agora também na visão de login restrito só à moderação.
export function OperatorNameGate({ updateSetting }) {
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

// Paleta de cores por grupo — mesmo esquema de hash usado no calendário de
// disparos individuais (lá é por bot; aqui, como um envio pode ter vários
// grupos ao mesmo tempo, a cor é do CONJUNTO de grupos daquele envio, não de
// um grupo isolado — dois envios pro mesmo conjunto de grupos sempre saem
// com a mesma cor, o que já é o suficiente pra reconhecer padrões visuais
// olhando a semana toda).
const GROUP_CAL_PALETTE = [
  { bg: 'rgba(59,130,246,0.15)',  color: '#60a5fa' },
  { bg: 'rgba(139,92,246,0.15)',  color: '#a78bfa' },
  { bg: 'rgba(16,185,129,0.15)',  color: '#34d399' },
  { bg: 'rgba(245,158,11,0.15)',  color: '#fbbf24' },
  { bg: 'rgba(239,68,68,0.15)',   color: '#f87171' },
  { bg: 'rgba(20,184,166,0.15)',  color: '#2dd4bf' },
  { bg: 'rgba(249,115,22,0.15)',  color: '#fb923c' },
  { bg: 'rgba(236,72,153,0.15)',  color: '#f472b6' },
]
function groupSetColorIndex(groupIds) {
  const key = [...(groupIds || [])].sort().join(',')
  let hash = 5381
  for (let i = 0; i < key.length; i++) hash = ((hash << 5) + hash) + key.charCodeAt(i)
  return Math.abs(hash) % GROUP_CAL_PALETTE.length
}

function calSameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

// Mesma varredura BRT-safe do preview do formulário, só que dentro de uma
// janela de datas (a semana visível) em vez de "as próximas N" — usada pra
// desenhar as ocorrências futuras previstas de cada série recorrente ainda
// não materializadas como linha própria no banco (a próxima só é criada de
// verdade quando a atual rodar, ver worker.js).
function projectGroupOccurrences(list, windowStart, windowEnd) {
  const projected = []
  const MAX_MS = 90 * 86400 * 1000
  const recurringItems = list.filter(s => s.is_recurring && s.status === 'pending')
  for (const s of recurringItems) {
    const endDate  = s.recurrence_end_date ? new Date(s.recurrence_end_date) : null
    const hardStop = new Date(Math.min(windowEnd.getTime(), Date.now() + MAX_MS))
    const timeStr  = s.recurrence_time || '00:00'
    const [h, m] = timeStr.split(':').map(Number)
    let cursorBRT = new Date(new Date(s.scheduled_at).getTime() - BRT_OFFSET_MS)
    let safety = 0
    while (safety < 400) {
      safety++
      let nextBRT = null
      if (s.recurrence_type === 'daily') {
        nextBRT = new Date(cursorBRT); nextBRT.setUTCDate(nextBRT.getUTCDate() + 1); nextBRT.setUTCHours(h, m, 0, 0)
      } else {
        const days = (s.recurrence_days || []).map(d => parseInt(String(d), 10)).filter(d => !isNaN(d))
        if (!days.length) break
        for (let i = 1; i <= 7; i++) {
          const c = new Date(cursorBRT); c.setUTCDate(cursorBRT.getUTCDate() + i); c.setUTCHours(h, m, 0, 0)
          if (days.includes(c.getUTCDay())) { nextBRT = c; break }
        }
      }
      if (!nextBRT) break
      const next = new Date(nextBRT.getTime() + BRT_OFFSET_MS)
      if (endDate && next >= endDate) break
      if (next > hardStop) break
      if (next >= windowStart && next <= windowEnd) {
        projected.push({ ...s, id: `proj_${s.id}_${next.getTime()}`, scheduled_at: next.toISOString(), _projected: true, _parentId: s.recurring_parent_id || s.id })
      }
      cursorBRT = nextBRT
    }
  }
  return projected
}

// Calendário semanal filtrável por grupo — mostra os disparos pra grupos
// agendados/recorrentes (dados de dops_group_sends, já carregados pela tela
// principal em `active`), com a opção de focar num grupo só (satisfaz "um
// calendário por grupo": em vez de misturar tudo, dá pra ver só o que está
// programado pra um grupo específico).
// Form de criação de agendamento (único ou recorrente) pra grupos — vive só
// dentro do calendário, espelhando a separação Campaigns (envio imediato) /
// Scheduled (agendamento com seu próprio "+ Novo agendamento") do disparo
// individual, mas reimplementado aqui pra manter Groups.jsx isolado.
function NewGroupScheduleForm({ bots, groups, toast, onDone, onCancel }) {
  const [form, setForm] = useState({
    botId: '', message: '', fileType: 'text', fileUrl: '', scheduledAt: '',
    isRecurring: false, recurrenceType: 'daily', recurrenceTime: '', recurrenceDays: [], recurrenceEndDate: '',
  })
  const [selectedGroupIds, setSelectedGroupIds] = useState([])
  const [buttons, setButtons] = useState([])
  const [saving, setSaving] = useState(false)

  const botGroups = groups.filter(g => !form.botId || g.bot_id === form.botId)
  function toggleGroup(id) { setSelectedGroupIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]) }
  const addBtn    = () => setButtons(b => b.length < 3 ? [...b, { text: '', type: 'url', value: '' }] : b)
  const removeBtn = i  => setButtons(b => b.filter((_, j) => j !== i))
  const setBtn    = (i, k, v) => setButtons(b => b.map((x, j) => j === i ? { ...x, [k]: v } : x))
  const complianceFindings = useComplianceFindings(form.message, buttons)
  const toggleRecurrenceDay = d => setForm(f => ({
    ...f, recurrenceDays: f.recurrenceDays.includes(d) ? f.recurrenceDays.filter(x => x !== d) : [...f.recurrenceDays, d],
  }))
  const nextOccurrencesPreview = useMemo(
    () => form.isRecurring ? previewNextGroupOccurrences(form) : [],
    [form.isRecurring, form.scheduledAt, form.recurrenceType, form.recurrenceTime, form.recurrenceDays, form.recurrenceEndDate]
  )

  async function submit(e) {
    e.preventDefault()
    if (!form.botId) { toast('Selecione um bot', 'err'); return }
    if (!selectedGroupIds.length) { toast('Selecione ao menos um grupo', 'err'); return }
    if (form.fileType === 'text' && !form.message.trim()) { toast('Mensagem obrigatória', 'err'); return }
    if (form.fileType !== 'text' && !form.fileUrl.trim()) { toast('Informe a URL/file_id da mídia', 'err'); return }
    if (!form.scheduledAt) { toast('Informe a data/hora do agendamento', 'err'); return }
    if (form.isRecurring && !form.recurrenceTime) { toast('Informe o horário da repetição', 'err'); return }
    if (form.isRecurring && form.recurrenceType === 'weekly' && !form.recurrenceDays.length) { toast('Selecione ao menos um dia da semana', 'err'); return }

    setSaving(true)
    try {
      const d = await api.createGroupSend({
        botId:       form.botId,
        groupIds:    selectedGroupIds,
        message:     form.message,
        fileUrl:     form.fileType !== 'text' ? form.fileUrl : undefined,
        fileType:    form.fileType,
        buttons:     buttons.filter(b => b.text && b.value),
        scheduledAt: form.scheduledAt,
        isRecurring: form.isRecurring,
        recurrenceType:    form.isRecurring ? form.recurrenceType : undefined,
        recurrenceTime:    form.isRecurring ? form.recurrenceTime : undefined,
        recurrenceDays:    form.isRecurring ? form.recurrenceDays : undefined,
        recurrenceEndDate: form.isRecurring && form.recurrenceEndDate ? form.recurrenceEndDate : undefined,
      })
      toast(form.isRecurring ? 'Disparo recorrente pra grupos criado' : 'Disparo pra grupos agendado', 'ok')
      onDone()
    } catch (e) { toast(e.message, 'err') }
    finally { setSaving(false) }
  }

  return (
    <div style={{ background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 12, padding: 16, marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <span className="card-title" style={{ marginBottom: 0 }}>Novo agendamento</span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}><X size={13} /></button>
      </div>
      <form onSubmit={submit}>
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
          <label className="label">Data/hora *</label>
          <input className="input" type="datetime-local" value={form.scheduledAt} onChange={e => setForm(f => ({ ...f, scheduledAt: e.target.value }))} />
        </div>

        <div className="divider" />

        <div className="form-group">
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', userSelect: 'none' }}>
            <input type="checkbox" checked={form.isRecurring} onChange={e => setForm(f => ({ ...f, isRecurring: e.target.checked }))} />
            <span style={{ fontSize: 13, fontWeight: 600 }}>Repetir automaticamente</span>
          </label>
        </div>

        {form.isRecurring && (
          <>
            <div className="form-group">
              <label className="label">Tipo</label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {[['daily', 'Diário'], ['weekly', 'Semanal']].map(([v, l]) => (
                  <button key={v} type="button" className={`btn ${form.recurrenceType === v ? 'btn-primary' : 'btn-ghost'} btn-sm`}
                    onClick={() => setForm(f => ({ ...f, recurrenceType: v }))}>{l}</button>
                ))}
              </div>
            </div>
            {form.recurrenceType === 'weekly' && (
              <div className="form-group">
                <label className="label">Dias da semana</label>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {RECURRENCE_WEEKDAYS.map(d => (
                    <button key={d.v} type="button"
                      className={`btn ${form.recurrenceDays.includes(d.v) ? 'btn-primary' : 'btn-ghost'} btn-sm`}
                      onClick={() => toggleRecurrenceDay(d.v)}>{d.l}</button>
                  ))}
                </div>
              </div>
            )}
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <div className="form-group" style={{ flex: '1 1 160px' }}>
                <label className="label">Horário <span style={{ color: 'var(--muted2)', fontWeight: 400 }}>(Brasília)</span></label>
                <input className="input" type="time" value={form.recurrenceTime} onChange={e => setForm(f => ({ ...f, recurrenceTime: e.target.value }))} />
              </div>
              <div className="form-group" style={{ flex: '1 1 160px' }}>
                <label className="label">Repetir até (opcional)</label>
                <input className="input" type="date" lang="pt-BR" value={form.recurrenceEndDate} onChange={e => setForm(f => ({ ...f, recurrenceEndDate: e.target.value }))} />
              </div>
            </div>

            {nextOccurrencesPreview.length > 0 ? (
              <div className="form-group">
                <label className="label">Próximas ocorrências</label>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {nextOccurrencesPreview.map((d, i) => (
                    <div key={i} style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ opacity: 0.6 }}>{i + 1}.</span>
                      {d.toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                    </div>
                  ))}
                </div>
              </div>
            ) : form.scheduledAt && form.recurrenceTime && form.recurrenceType === 'weekly' && form.recurrenceDays.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--yellow, #f59e0b)' }}>
                Selecione ao menos um dia da semana pra ver as próximas ocorrências.
              </div>
            ) : null}
          </>
        )}

        <button className="btn btn-primary" disabled={saving} type="submit" style={{ marginTop: 16 }}>
          {saving ? 'Salvando...' : form.isRecurring ? <><Clock size={14} /> Criar disparo recorrente</> : <><Clock size={14} /> Agendar disparo</>}
        </button>
      </form>
    </div>
  )
}

function GroupCalendarPanel({ active, groups, bots, toast, onReload }) {
  const [calDate, setCalDate] = useState(new Date())
  const [filterGroupId, setFilterGroupId] = useState('')
  const [selected, setSelected] = useState(null)
  const [showNewForm, setShowNewForm] = useState(false)

  const filtered = filterGroupId ? active.filter(s => (s.group_ids || []).includes(filterGroupId)) : active

  const today = new Date()
  const weekStart = new Date(calDate)
  weekStart.setDate(calDate.getDate() - calDate.getDay())
  weekStart.setHours(0, 0, 0, 0)
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(weekStart); d.setDate(weekStart.getDate() + i); return d })
  const windowEnd = new Date(weekStart); windowEnd.setDate(weekStart.getDate() + 6); windowEnd.setHours(23, 59, 59, 999)

  const projections = projectGroupOccurrences(filtered, weekStart, windowEnd)
  const realKeys = new Set(filtered.map(s => `${s.recurring_parent_id || s.id}_${new Date(s.scheduled_at).toDateString()}`))
  const filteredProj = projections.filter(p => !realKeys.has(`${p._parentId}_${new Date(p.scheduled_at).toDateString()}`))
  const allEvents = [...filtered, ...filteredProj]

  function groupNames(ids) {
    return (ids || []).map(id => groups.find(g => g.id === id)?.title || groups.find(g => g.id === id)?.chat_id || '?').join(', ')
  }

  function navPrev() { const d = new Date(calDate); d.setDate(d.getDate() - 7); setCalDate(d) }
  function navNext() { const d = new Date(calDate); d.setDate(d.getDate() + 7); setCalDate(d) }
  const weekLabel = (() => {
    const fmt = d => `${d.getDate()} ${['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'][d.getMonth()]}`
    return `${fmt(days[0])} – ${fmt(days[6])} ${days[6].getFullYear()}`
  })()

  async function doCancel(id) {
    if (!window.confirm('Cancelar essa ocorrência?')) return
    try { await api.cancelGroupSend(id); toast('Cancelado', 'ok'); setSelected(null); onReload() }
    catch (e) { toast(e.message, 'err') }
  }
  async function doCancelSeries(rootId) {
    if (!window.confirm('Cancelar a série recorrente inteira? Nenhuma ocorrência futura dela vai mais disparar.')) return
    try { await api.cancelGroupSendSeries(rootId); toast('Série cancelada', 'ok'); setSelected(null); onReload() }
    catch (e) { toast(e.message, 'err') }
  }

  return (
    <div className="tab-panel">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 8 }}>
        <select className="select" style={{ minWidth: 200 }} value={filterGroupId} onChange={e => { setFilterGroupId(e.target.value); setSelected(null) }}>
          <option value="">Todos os grupos</option>
          {groups.map(g => <option key={g.id} value={g.id}>{g.title || g.chat_id}</option>)}
        </select>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button className="btn btn-ghost btn-sm" onClick={navPrev}>‹</button>
          <span style={{ fontSize: 14, fontWeight: 600, minWidth: 170, textAlign: 'center' }}>{weekLabel}</span>
          <button className="btn btn-ghost btn-sm" onClick={navNext}>›</button>
          <button className="btn btn-ghost btn-sm" onClick={() => setCalDate(new Date())} style={{ fontSize: 12 }}>Hoje</button>
          <button className="btn btn-primary btn-sm" onClick={() => { setSelected(null); setShowNewForm(v => !v) }}>
            <Plus size={13} /> Novo agendamento
          </button>
        </div>
      </div>

      {showNewForm && (
        <NewGroupScheduleForm
          bots={bots}
          groups={groups}
          toast={toast}
          onCancel={() => setShowNewForm(false)}
          onDone={() => { setShowNewForm(false); onReload() }}
        />
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(110px, 1fr))', gap: 10, overflowX: 'auto' }}>
        {days.map((day, di) => {
          const isToday = calSameDay(day, today)
          const isPast  = day < today && !isToday
          const dayEvs  = allEvents.filter(s => calSameDay(new Date(s.scheduled_at), day)).sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at))
          return (
            <div key={di} style={{
              background: isToday ? 'rgba(59,130,246,0.08)' : 'var(--bg1)',
              border: isToday ? '1px solid rgba(59,130,246,0.35)' : '1px solid var(--border)',
              borderRadius: 12, padding: 10, minHeight: 110, opacity: isPast ? 0.55 : 1,
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                <div style={{
                  width: 24, height: 24, borderRadius: '50%', background: isToday ? 'var(--accent)' : 'transparent',
                  color: isToday ? '#fff' : 'var(--text)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 12, fontWeight: 700,
                }}>{day.getDate()}</div>
                <span style={{ fontSize: 10.5, color: 'var(--muted)', textTransform: 'uppercase', fontWeight: 600 }}>
                  {['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'][day.getDay()]}
                </span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {dayEvs.map(s => {
                  const palette = GROUP_CAL_PALETTE[groupSetColorIndex(s.group_ids)]
                  const isSel = selected?.id === s.id
                  return (
                    <button
                      key={s.id}
                      onClick={() => setSelected(s)}
                      style={{
                        textAlign: 'left', border: s._projected ? `1.5px dashed ${palette.color}` : `1px solid ${isSel ? palette.color : 'transparent'}`,
                        background: s._projected ? 'transparent' : palette.bg, color: palette.color,
                        borderRadius: 6, padding: '4px 6px', fontSize: 11, cursor: 'pointer', opacity: s._projected ? 0.85 : 1,
                      }}
                    >
                      {s.is_recurring && '↺ '}{new Date(s.scheduled_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                    </button>
                  )
                })}
                {dayEvs.length === 0 && <span style={{ fontSize: 11, color: 'var(--muted2)' }}>—</span>}
              </div>
            </div>
          )
        })}
      </div>

      {selected && (
        <div style={{ marginTop: 16, background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 12, padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{groupNames(selected.group_ids)}</div>
              <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>
                {new Date(selected.scheduled_at).toLocaleString('pt-BR')}
                {selected.is_recurring && <span className="badge badge-blue" style={{ marginLeft: 8 }}>↺ {selected.recurrence_type === 'weekly' ? 'Semanal' : 'Diário'}</span>}
                {selected._projected && <span className="badge badge-gray" style={{ marginLeft: 8 }}>Prevista</span>}
              </div>
            </div>
            <button className="btn btn-ghost btn-sm" onClick={() => setSelected(null)}><X size={13} /></button>
          </div>
          <div style={{ fontSize: 13, color: 'var(--text2)', marginBottom: 14, wordBreak: 'break-word' }}>{selected.message || <em>(mídia sem legenda)</em>}</div>
          {!selected._projected && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {selected.is_recurring && <button className="btn btn-ghost btn-sm" onClick={() => doCancelSeries(selected.recurring_parent_id || selected.id)}><Trash2 size={12} /> Cancelar série</button>}
              <button className="btn btn-danger btn-sm" onClick={() => doCancel(selected.id)}><X size={12} /> Cancelar essa ocorrência</button>
            </div>
          )}
        </div>
      )}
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

  const [form, setForm] = useState({ botId: '', message: '', fileType: 'text', fileUrl: '' })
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
        botId:    form.botId,
        groupIds: selectedGroupIds,
        message:  form.message,
        fileUrl:  form.fileType !== 'text' ? form.fileUrl : undefined,
        fileType: form.fileType,
        buttons:  buttons.filter(b => b.text && b.value),
        scheduledAt: null,
      })
      toast(`Enviado — ${d.groupSend.sent_count} grupo(s), ${d.groupSend.failed_count} falha(s)`, d.groupSend.failed_count ? 'warn' : 'ok')
      setForm(f => ({ botId: f.botId, message: '', fileType: 'text', fileUrl: '' }))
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
          <button className={`tab ${tab === 'calendar' ? 'active' : ''}`} onClick={() => { setTab('calendar'); loadGroups(); loadSends() }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><CalendarIcon size={13} /> Calendário</span>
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

            <div style={{ marginTop: 16 }}>
              <MessagePreview
                type={form.fileType}
                message={form.message}
                buttons={buttons}
                fileUrl={form.fileUrl}
                botUsername={bots.find(b => b.id === form.botId)?.username}
              />
            </div>

            <button className="btn btn-primary" disabled={sending} type="submit">
              {sending ? 'Enviando...' : <><Send size={14} /> Enviar agora</>}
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
      {tab === 'calendar' && <GroupCalendarPanel active={active} groups={groups} bots={bots} toast={toast} onReload={loadSends} />}
      {tab === 'settings' && <AdmSettingsPanel settings={settings} updateSetting={updateSetting} />}
    </div>
  )
}

// Lista de palavras editável como "chips" clicáveis — cada uma some com um
// clique no X, adicionar é só digitar e apertar Enter (ou clicar em +).
// Usado duas vezes por grupo moderado (palavras de alerta e de exclusão
// automática, ver ModerationPanel), sempre salvando a lista inteira na hora
// (nada de rascunho de texto acumulado esperando um "Salvar" separado).
// Abaixo desse tamanho, uma palavra cadastrada pra exclusão automática tem
// bem mais chance de aparecer embutida sem querer dentro de outra palavra
// maior (ex: "cao" dentro de "aplicação") — mesmo com a correspondência de
// palavra inteira já ativa no backend (ver isWholeWordMatch em
// shared/moderation.js), palavras muito curtas e genéricas continuam sendo
// as mais fáceis de coincidir com algo inocente. Só um aviso, não um bloqueio
// — quem cadastra pode ter certeza que quer aquela palavra específica mesmo.
const SHORT_WORD_WARN_LEN = 4

function WordListEditor({ words, saving, onAdd, onRemove, placeholder, badgeClass, warnShortWords, hint }) {
  const [draft, setDraft] = useState('')
  function submit(e) {
    e.preventDefault()
    const w = draft.trim()
    if (!w) return
    if (warnShortWords && w.length < SHORT_WORD_WARN_LEN) {
      const ok = window.confirm(
        `"${w}" é uma palavra bem curta. Mesmo apagando só em correspondência de palavra inteira, palavras curtas/genéricas têm mais chance de coincidir com algo inocente. Adicionar mesmo assim?`
      )
      if (!ok) return
    }
    onAdd(w)
    setDraft('')
  }
  return (
    <div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
        {words.length === 0 && <span style={{ fontSize: 12, color: 'var(--muted2)' }}><em>nenhuma cadastrada</em></span>}
        {words.map(w => (
          <span key={w} className={`badge ${badgeClass}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            {w}
            <button
              type="button"
              disabled={saving}
              onClick={() => onRemove(w)}
              title={`Remover "${w}"`}
              style={{ background: 'none', border: 'none', padding: 0, marginLeft: 2, cursor: 'pointer', color: 'inherit', display: 'flex', opacity: 0.75 }}
            >
              <X size={10} />
            </button>
          </span>
        ))}
      </div>
      <form onSubmit={submit} style={{ display: 'flex', gap: 6 }}>
        <input
          className="input"
          style={{ flex: 1, maxWidth: 240, fontSize: 12, padding: '4px 8px' }}
          placeholder={placeholder}
          value={draft}
          disabled={saving}
          onChange={e => setDraft(e.target.value)}
        />
        <button className="btn btn-ghost btn-sm" type="submit" disabled={saving || !draft.trim()}><Plus size={12} /></button>
      </form>
      {hint && <div style={{ fontSize: 10.5, color: 'var(--muted2)', marginTop: 4 }}>{hint}</div>}
    </div>
  )
}

const MOD_HISTORY_TABS = [
  { id: 'flagged', label: 'Todas as detecções', icon: ShieldAlert },
  { id: 'deleted', label: 'Mensagens apagadas', icon: Trash2 },
  { id: 'banned',  label: 'Banidos', icon: Ban },
  { id: 'timeout', label: 'Timeouts', icon: TimerOff },
]

// Histórico de monitoramento — junta detecção (pending + resolvida) numa
// visão só, dividida em categorias claras em vez de uma tabela única
// misturando tudo. "Todas as detecções" é o log bruto (toda flag que já
// existiu, incluindo as ainda pendentes de revisão); as outras três são
// recortes específicos do mesmo dado, sem duplicar nada no backend — tudo
// já vem de pendingFlags/resolvedFlags que o ModerationPanel já carrega.
function ModerationHistoryPanel({ pendingFlags, resolvedFlags, modGroups, flagsLoading }) {
  const [histTab, setHistTab] = useState('flagged')
  const [groupFilterId, setGroupFilterId] = useState('')

  const allFlags = useMemo(
    () => [...pendingFlags, ...resolvedFlags].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)),
    [pendingFlags, resolvedFlags]
  )
  const byCategory = {
    flagged: allFlags,
    deleted: allFlags.filter(f => f.auto_deleted),
    banned:  resolvedFlags.filter(f => f.status === 'banned'),
    timeout: resolvedFlags.filter(f => f.status === 'timeout'),
  }
  const filtered = (byCategory[histTab] || []).filter(f => {
    if (!groupFilterId) return true
    return f.group_id === groupFilterId
  })

  function groupLabel(groupId) {
    const g = modGroups.find(x => x.id === groupId)
    return g ? (g.title || g.chat_id) : '—'
  }

  const STATUS_BADGE = {
    pending:   { cls: 'badge-blue',   label: 'Pendente' },
    banned:    { cls: 'badge-red',    label: 'Banido' },
    timeout:   { cls: 'badge-yellow', label: 'Timeout' },
    dismissed: { cls: 'badge-gray',   label: 'Dispensado' },
  }

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {MOD_HISTORY_TABS.map(t => {
            const Icon = t.icon
            const count = byCategory[t.id]?.length || 0
            return (
              <button
                key={t.id}
                className={`btn btn-sm ${histTab === t.id ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setHistTab(t.id)}
              >
                <Icon size={12} /> {t.label} {count > 0 && `(${count})`}
              </button>
            )
          })}
        </div>
        <select className="select" style={{ minWidth: 180 }} value={groupFilterId} onChange={e => setGroupFilterId(e.target.value)}>
          <option value="">Todos os grupos</option>
          {modGroups.map(g => <option key={g.id} value={g.id}>{g.title || g.chat_id}</option>)}
        </select>
      </div>

      {flagsLoading ? (
        <TableSkeleton rows={3} />
      ) : filtered.length === 0 ? (
        <div className="empty"><Check size={24} /><div className="empty-title">Nada por aqui ainda</div></div>
      ) : (
        <div className="table-wrap" style={{ maxHeight: 460, overflowY: 'auto' }}>
          <table>
            <thead>
              <tr>
                {histTab === 'flagged' && <th>Status</th>}
                <th>Grupo</th><th>Palavra</th><th>Usuário</th><th>Mensagem</th><th>Quando</th>
                {(histTab === 'banned' || histTab === 'timeout') && <th>Por</th>}
                {histTab === 'deleted' && <th>Apagada</th>}
              </tr>
            </thead>
            <tbody>
              {filtered.map(f => {
                const st = STATUS_BADGE[f.status] || STATUS_BADGE.pending
                return (
                  <tr key={f.id}>
                    {histTab === 'flagged' && <td><span className={`badge ${st.cls}`}>{st.label}</span></td>}
                    <td style={{ fontSize: 12 }}>{groupLabel(f.group_id)}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{f.matched_word}</td>
                    <td style={{ fontSize: 12 }}>{f.sender_username || f.sender_user_id || '—'}</td>
                    <td style={{ fontSize: 12, color: 'var(--text2)', maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={f.message_text || ''}>
                      {f.message_text || <em>—</em>}
                    </td>
                    <td style={{ fontSize: 12, color: 'var(--muted)' }}>
                      {new Date((histTab === 'banned' || histTab === 'timeout') ? f.resolved_at : f.created_at).toLocaleString('pt-BR')}
                    </td>
                    {(histTab === 'banned' || histTab === 'timeout') && <td style={{ fontSize: 12, color: 'var(--muted)' }}>{f.resolved_by || '—'}</td>}
                    {histTab === 'deleted' && <td><span className="badge badge-gray">🗑️ automático</span></td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ── ModerationPanel ────────────────────────────────────────────────────────────────────
// Sub-recurso à parte dentro de Grupos: bot de moderação é sempre um
// cadastro separado (nunca reaproveita um bot de disparo — ver
// shared/moderation.js no backend, é o único ponto do sistema que RECEBE
// updates do Telegram). Detecção de palavra só notifica — banir/silenciar
// sempre exige confirmação manual aqui na tela.
// Exportado (diferente do resto dos componentes deste arquivo) porque
// ModerationOnly.jsx reaproveita ele inteiro pra visão de login restrito só
// à moderação — ver requireModAuth no backend. Continua 100% autocontido:
// nenhuma API além de /api/moderation/*, como já era antes disso existir.
export function ModerationPanel({ toast, settings }) {
  const [modTab, setModTab] = useState('alerts')
  const [modBots, setModBots] = useState([])
  const [modBotsLoading, setModBotsLoading] = useState(true)
  const [newModBotToken, setNewModBotToken] = useState('')
  const [addingModBot, setAddingModBot] = useState(false)
  const [deletingModBotId, setDeletingModBotId] = useState(null)
  const [refreshingModBotId, setRefreshingModBotId] = useState(null)

  const [modGroups, setModGroups] = useState([])
  const [modGroupsLoading, setModGroupsLoading] = useState(true)
  const [newGroupBotId, setNewGroupBotId] = useState('')
  const [newGroupChatId, setNewGroupChatId] = useState('')
  const [newGroupWords, setNewGroupWords] = useState('')
  const [newGroupNotifyChatIds, setNewGroupNotifyChatIds] = useState('')
  const [addingModGroup, setAddingModGroup] = useState(false)
  const [deletingModGroupId, setDeletingModGroupId] = useState(null)
  const [editingNotifyId, setEditingNotifyId] = useState(null)
  const [editingNotifyValue, setEditingNotifyValue] = useState('')
  const [savingWordListId, setSavingWordListId] = useState(null) // `${group.id}:${listKey}` em voo
  const [savingMonitoringId, setSavingMonitoringId] = useState(null)
  const [savingDeleteLinksId, setSavingDeleteLinksId] = useState(null)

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
            // Tipo 'alert' (não 'warn'): toca um som mais alto e insistente
            // (ver sound.js) — moderação de grupo grande precisa chamar
            // atenção de verdade, diferente dos toasts comuns do resto do
            // app. Continua respeitando "Sons do sistema" (soundEnabled)
            // normalmente, é só o som específico que muda.
            toast(msg, 'alert')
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

  // Bot cadastrado antes de reconhecer ban/timeout feito direto no
  // Telegram (fora do painel) precisa disso uma vez — reaproveita o mesmo
  // cadastro (nenhum grupo/palavra é perdido), só atualiza o que o
  // Telegram deve mandar pro webhook.
  async function refreshModBotWebhook(bot) {
    setRefreshingModBotId(bot.id)
    try {
      await api.refreshModBotWebhook(bot.id)
      toast('Webhook atualizado', 'ok')
    } catch (e) { toast(e.message, 'err') }
    finally { setRefreshingModBotId(null) }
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

  // Pausar é um switch só — sem mexer em nenhuma palavra/lista cadastrada
  // (diferente de remover o grupo ou zerar as listas manualmente). Retomar
  // depois volta exatamente com a mesma configuração de antes.
  async function toggleMonitoring(group) {
    const monitoringEnabled = group.monitoring_enabled === false // estava desligado, liga
    setSavingMonitoringId(group.id)
    try {
      await api.updateModGroup(group.id, { monitoringEnabled })
      setModGroups(prev => prev.map(g => g.id === group.id ? { ...g, monitoring_enabled: monitoringEnabled } : g))
      toast(monitoringEnabled ? 'Monitoramento retomado' : 'Monitoramento pausado', 'ok')
    } catch (e) { toast(e.message, 'err') }
    finally { setSavingMonitoringId(null) }
  }

  async function toggleDeleteLinks(group) {
    const deleteLinks = !group.delete_links
    setSavingDeleteLinksId(group.id)
    try {
      await api.updateModGroup(group.id, { deleteLinks })
      setModGroups(prev => prev.map(g => g.id === group.id ? { ...g, delete_links: deleteLinks } : g))
      toast(deleteLinks ? 'Exclusão automática de links ativada' : 'Exclusão automática de links desativada', 'ok')
    } catch (e) { toast(e.message, 'err') }
    finally { setSavingDeleteLinksId(null) }
  }

  // listKey: 'banned_words' (só alerta) ou 'auto_delete_words' (alerta +
  // elegível pra exclusão automática, ver webhook em api/server.js). Cada
  // clique salva na hora — nada de rascunho de texto pra editar por
  // último, é sempre a lista completa e atual do grupo.
  const LIST_API_KEY = { banned_words: 'bannedWords', auto_delete_words: 'autoDeleteWords' }
  async function saveWordList(group, listKey, updated) {
    const saveId = `${group.id}:${listKey}`
    setSavingWordListId(saveId)
    try {
      await api.updateModGroup(group.id, { [LIST_API_KEY[listKey]]: updated })
      setModGroups(prev => prev.map(g => g.id === group.id ? { ...g, [listKey]: updated } : g))
    } catch (e) { toast(e.message, 'err') }
    finally { setSavingWordListId(null) }
  }
  function addWordToList(group, listKey, word) {
    const w = word.trim()
    if (!w) return
    const current = group[listKey] || []
    if (current.some(x => x.toLowerCase() === w.toLowerCase())) return // já cadastrada
    saveWordList(group, listKey, [...current, w])
  }
  function removeWordFromList(group, listKey, word) {
    saveWordList(group, listKey, (group[listKey] || []).filter(w => w !== word))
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
        <button className={`tab ${modTab === 'history' ? 'active' : ''}`} onClick={() => setModTab('history')}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><History size={13} /> Histórico</span>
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
                                  {f.message_link && (
                                    <a href={f.message_link} target="_blank" rel="noopener noreferrer"
                                      style={{ marginLeft: 6, fontSize: 12, color: 'var(--accent)', whiteSpace: 'nowrap' }}
                                      title="Abrir mensagem original no Telegram">
                                      <ExternalLink size={11} style={{ verticalAlign: -1 }} /> ver
                                    </a>
                                  )}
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

        </div>
      )}

      {modTab === 'history' && (
        <ModerationHistoryPanel pendingFlags={pendingFlags} resolvedFlags={resolvedFlags} modGroups={modGroups} flagsLoading={flagsLoading} />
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
            <textarea className="input" rows={2} placeholder="Palavras proibidas (alerta), separadas por vírgula ou uma por linha" value={newGroupWords} onChange={e => setNewGroupWords(e.target.value)} />
            <textarea className="input" rows={2} placeholder="chat_ids pra notificar (opcional, um por linha ou separados por vírgula)" value={newGroupNotifyChatIds} onChange={e => setNewGroupNotifyChatIds(e.target.value)} />
            <div style={{ fontSize: 11, color: 'var(--muted2)' }}>
              A exclusão automática de mensagens é configurada por palavra, depois de cadastrar o grupo — ver abaixo.
            </div>
            <button className="btn btn-primary" type="submit" disabled={addingModGroup} style={{ alignSelf: 'flex-start' }}>
              <Plus size={14} /> {addingModGroup ? 'Cadastrando...' : 'Cadastrar grupo'}
            </button>
          </form>

          {modGroupsLoading ? <TableSkeleton rows={2} /> : modGroups.length === 0 ? (
            <div className="empty"><ShieldAlert size={24} /><div className="empty-title">Nenhum grupo em moderação</div></div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {modGroups.map(group => {
                const monitoringOn = group.monitoring_enabled !== false
                return (
                <div key={group.id} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12, opacity: monitoringOn ? 1 : 0.6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontWeight: 600 }}>{group.title || group.chat_id}</span>
                      {!monitoringOn && <span className="badge badge-gray">Pausado</span>}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <label style={{
                        display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--muted)', cursor: 'pointer',
                        opacity: savingMonitoringId === group.id ? 0.6 : 1, pointerEvents: savingMonitoringId === group.id ? 'none' : 'auto',
                      }}>
                        {monitoringOn ? 'Monitorando' : 'Pausado'}
                        <Toggle checked={monitoringOn} onChange={() => toggleMonitoring(group)} />
                      </label>
                      <button className="btn btn-ghost btn-sm" disabled={deletingModGroupId === group.id} onClick={() => removeModGroup(group)}><Trash2 size={12} /></button>
                    </div>
                  </div>

                  <div style={{ marginBottom: 10 }}>
                    <div style={{ fontSize: 11.5, color: 'var(--muted)', fontWeight: 600, marginBottom: 4 }}>
                      Palavras proibidas <span style={{ fontWeight: 400 }}>(gera alerta pra revisão)</span>
                    </div>
                    <WordListEditor
                      words={group.banned_words || []}
                      saving={savingWordListId === `${group.id}:banned_words`}
                      onAdd={w => addWordToList(group, 'banned_words', w)}
                      onRemove={w => removeWordFromList(group, 'banned_words', w)}
                      placeholder="Adicionar palavra..."
                      badgeClass="badge-red"
                    />
                  </div>

                  <div style={{ marginBottom: 10 }}>
                    <div style={{ fontSize: 11.5, color: 'var(--muted)', fontWeight: 600, marginBottom: 4 }}>
                      Exclusão automática <span style={{ fontWeight: 400 }}>(apaga a mensagem + alerta, só em correspondência de palavra inteira)</span>
                    </div>
                    <WordListEditor
                      words={group.auto_delete_words || []}
                      saving={savingWordListId === `${group.id}:auto_delete_words`}
                      onAdd={w => addWordToList(group, 'auto_delete_words', w)}
                      onRemove={w => removeWordFromList(group, 'auto_delete_words', w)}
                      placeholder="Adicionar palavra..."
                      badgeClass="badge-yellow"
                      warnShortWords
                      hint="Prefira palavras específicas (4+ caracteres) — evita coincidir sem querer com pedaços de outras palavras."
                    />
                  </div>

                  <div style={{ marginBottom: 10 }}>
                    <label style={{
                      display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', userSelect: 'none',
                      opacity: savingDeleteLinksId === group.id ? 0.6 : 1, pointerEvents: savingDeleteLinksId === group.id ? 'none' : 'auto',
                    }}>
                      <Toggle checked={!!group.delete_links} onChange={() => toggleDeleteLinks(group)} />
                      <span style={{ fontSize: 12 }}>
                        Apagar qualquer link enviado automaticamente
                        <span style={{ color: 'var(--muted)', fontWeight: 400 }}> (independe de palavra cadastrada — detecta qualquer link, usando os dados que o próprio Telegram já manda)</span>
                      </span>
                    </label>
                  </div>

                  <div>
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
                )
              })}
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
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="btn btn-ghost btn-sm"
                      disabled={refreshingModBotId === bot.id}
                      onClick={() => refreshModBotWebhook(bot)}
                      title="Atualizar webhook — necessário uma vez pra bots cadastrados antes do reconhecimento de ban/timeout feito direto no Telegram"
                    >
                      <RefreshCw size={12} /> Atualizar webhook
                    </button>
                    <button className="btn btn-ghost btn-sm" disabled={deletingModBotId === bot.id} onClick={() => removeModBot(bot)}><Trash2 size={12} /></button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
