import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { X, Trophy, Lock, CheckCircle2 } from 'lucide-react'
import { api } from '../lib/api'
import {
  ACCESSORIES, VEHICLES, MILESTONE_ACCESSORIES,
  getSeasonalAccessories, loadUnlocked,
} from './DeskPet'

// Nomes legíveis pros valores internos do DeskPet (value -> rótulo em pt-BR).
const ACCESSORY_LABELS = {
  cap: 'Boné', scarf: 'Cachecol', sunglasses: 'Óculos de sol', tie: 'Gravata',
  crown: 'Coroa', headphones: 'Fone de ouvido', backpack: 'Mochila',
  santa: 'Gorro de Papai Noel', junina: 'Chapéu de festa junina',
  medal: 'Medalha', trophy: 'Troféu',
}
const VEHICLE_LABELS = {
  skating: 'Patins', biking: 'Bicicleta', scootering: 'Patinete',
  cart: 'Carrinho', flying: 'Vôo (balão)',
}

const GAMES = [
  { key: 'overall',  label: 'Geral',            color: '#facc15', fetch: () => api.getOverallLeaderboard(), fmt: (e) => `${e.total_points} pts` },
  { key: 'pingpong', label: 'Ping-pong',         color: '#3b82f6', fetch: () => api.getPingpongLeaderboard(), fmt: (e) => String(e.best_score) },
  { key: 'dodge',    label: 'Esquiva',           color: '#ef4444', fetch: () => api.getDodgeLeaderboard(),    fmt: (e) => `${(e.best_score / 1000).toFixed(1)}s` },
  { key: 'osu',      label: 'Corrida de reação', color: '#ec4899', fetch: () => api.getOsuLeaderboard(),      fmt: (e) => String(e.best_score) },
  { key: 'sinuca',   label: 'Sinuca',            color: '#22c55e', fetch: () => api.getSinucaLeaderboard(),   fmt: (e) => `${e.best_score} bolas` },
]

function LeaderboardTab() {
  const [game, setGame] = useState('overall')
  const [rows, setRows] = useState(null) // null = carregando
  const [error, setError] = useState(false)

  useEffect(() => {
    setRows(null)
    setError(false)
    const g = GAMES.find(g => g.key === game)
    g.fetch()
      .then(d => setRows(d.leaderboard || []))
      .catch(() => { setRows([]); setError(true) })
  }, [game])

  const current = GAMES.find(g => g.key === game)

  return (
    <div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 16, flexWrap: 'wrap' }}>
        {GAMES.map(g => (
          <button
            key={g.key}
            onClick={() => setGame(g.key)}
            style={{
              background: game === g.key ? `${g.color}22` : 'transparent',
              border: `1px solid ${game === g.key ? g.color : 'var(--border)'}`,
              color: game === g.key ? g.color : 'var(--muted)',
              borderRadius: 8, padding: '6px 12px', fontSize: 12, fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {g.label}
          </button>
        ))}
      </div>

      {rows === null && <div style={{ color: 'var(--muted)', fontSize: 13, textAlign: 'center', padding: '24px 0' }}>Carregando…</div>}
      {rows !== null && error && (
        <div style={{ color: 'var(--muted)', fontSize: 13, textAlign: 'center', padding: '24px 0' }}>
          Não foi possível carregar o placar agora.
        </div>
      )}
      {rows !== null && !error && rows.length === 0 && (
        <div style={{ color: 'var(--muted)', fontSize: 13, textAlign: 'center', padding: '24px 0' }}>
          Ninguém no ranking ainda — jogue e preencha seu nome em Configurações pra aparecer aqui.
        </div>
      )}
      {rows !== null && rows.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {rows.map((entry, i) => (
            <div key={entry.operator_name} style={{
              display: 'flex', alignItems: 'center', gap: 10,
              padding: '9px 12px', borderRadius: 8,
              background: i === 0 ? `${current.color}14` : 'var(--bg2)',
              border: `1px solid ${i === 0 ? current.color + '55' : 'var(--border)'}`,
            }}>
              <span style={{ width: 22, fontWeight: 700, color: i === 0 ? current.color : 'var(--muted)', fontSize: 13 }}>
                {i + 1}º
              </span>
              <span style={{ flex: 1, fontSize: 13, fontWeight: i === 0 ? 700 : 500 }}>{entry.operator_name}</span>
              <span style={{ fontSize: 12, color: 'var(--muted)', fontFamily: 'var(--mono)' }}>
                {current.fmt(entry)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function AchievementsTab() {
  const [unlocked, setUnlocked] = useState(() => loadUnlocked())
  const [totalSent, setTotalSent] = useState(null)

  useEffect(() => {
    api.getDashboard().then(d => setTotalSent(d?.totalSentAllTime ?? 0)).catch(() => setTotalSent(null))
  }, [])

  const seasonal = getSeasonalAccessories()

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      <div>
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: 10 }}>
          Acessórios de marco
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {MILESTONE_ACCESSORIES.map(m => {
            const isUnlocked = !!unlocked[m.value]
            const progress = totalSent != null ? Math.min(1, totalSent / m.threshold) : null
            return (
              <div key={m.value} style={{
                display: 'flex', alignItems: 'center', gap: 12,
                padding: '10px 12px', borderRadius: 8,
                background: 'var(--bg2)', border: '1px solid var(--border)',
              }}>
                {isUnlocked
                  ? <CheckCircle2 size={18} color="var(--green, #10b981)" style={{ flexShrink: 0 }} />
                  : <Lock size={16} color="var(--muted2)" style={{ flexShrink: 0 }} />}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{ACCESSORY_LABELS[m.value] || m.value}</div>
                  <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                    {isUnlocked
                      ? 'Desbloqueado'
                      : `Desbloqueia aos ${m.threshold.toLocaleString('pt-BR')} envios totais`}
                  </div>
                  {!isUnlocked && progress != null && (
                    <div style={{ marginTop: 6, height: 4, borderRadius: 2, background: 'var(--bg3)', overflow: 'hidden' }}>
                      <div style={{ width: `${progress * 100}%`, height: '100%', background: 'var(--accent)', borderRadius: 2 }} />
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {seasonal.length > 0 && (
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: 10 }}>
            Acessórios de época (ativos agora)
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {seasonal.map(s => (
              <span key={s.value} className="badge badge-blue" style={{ fontSize: 12, padding: '5px 10px' }}>
                {ACCESSORY_LABELS[s.value] || s.value}
              </span>
            ))}
          </div>
        </div>
      )}

      <div>
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: 10 }}>
          Acessórios sempre disponíveis
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {ACCESSORIES.filter(a => a.value).map(a => (
            <span key={a.value} style={{
              fontSize: 12, padding: '5px 10px', borderRadius: 999,
              background: 'var(--bg2)', border: '1px solid var(--border)', color: 'var(--muted)',
            }}>
              {ACCESSORY_LABELS[a.value] || a.value}
            </span>
          ))}
        </div>
      </div>

      <div>
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: 10 }}>
          Veículos sempre disponíveis
        </div>
        <div style={{ fontSize: 11, color: 'var(--muted2)', marginBottom: 8 }}>
          Aparecem sozinhos de vez em quando enquanto o DeskPet anda — não precisam de nada pra desbloquear.
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {VEHICLES.map(v => (
            <span key={v.value} style={{
              fontSize: 12, padding: '5px 10px', borderRadius: 999,
              background: 'var(--bg2)', border: '1px solid var(--border)', color: 'var(--muted)',
            }}>
              {VEHICLE_LABELS[v.value] || v.value}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}

export function DeskPetPanel({ onClose }) {
  const [tab, setTab] = useState('achievements')

  return createPortal(
    <div className="modal-backdrop">
      <div className="modal">
        <div className="modal-header">
          <span className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Trophy size={16} /> DeskPet — conquistas e placares
          </span>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} /></button>
        </div>
        <div className="tabs" style={{ padding: '0 24px' }}>
          <button className={`tab ${tab === 'achievements' ? 'active' : ''}`} onClick={() => setTab('achievements')}>Conquistas</button>
          <button className={`tab ${tab === 'leaderboard' ? 'active' : ''}`} onClick={() => setTab('leaderboard')}>Placares</button>
        </div>
        <div className="modal-body">
          {tab === 'achievements' ? <AchievementsTab /> : <LeaderboardTab />}
        </div>
      </div>
    </div>,
    document.body
  )
}
