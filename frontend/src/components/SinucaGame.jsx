import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, Trophy } from 'lucide-react'
import { api } from '../lib/api'

// Jogo de sinuca casual contra o DeskPet — modo "quem afunda mais bolas
// ganha" (sem regras de grupo liso/listrado, sem perder por afundar a 8
// cedo). Física 2D simples em canvas: colisão elástica bola-bola, quique nas
// tabelas, captura por proximidade nos buracos. Mira tipo estilingue: você
// arrasta a partir da bola branca e solta pra atirar na direção oposta.

const TABLE_W = 700
const TABLE_H = 350
const CUSHION = 22
const PLAY_L = CUSHION
const PLAY_R = TABLE_W - CUSHION
const PLAY_T = CUSHION
const PLAY_B = TABLE_H - CUSHION
const BALL_R = 9
const POCKET_R = 15
const MAX_PULL = 110
const MAX_SPEED = 1500 // px/s — alcança a mesa inteira numa tacada de força máxima
const FRICTION_PER_SEC = 0.15 // fração da velocidade mantida por segundo — mesa assenta em ~3s
const PHYSICS_SUBSTEPS = 4 // reduz o risco de bolas rápidas "atravessarem" outras sem colidir

const POCKETS = [
  { x: PLAY_L, y: PLAY_T },
  { x: (PLAY_L + PLAY_R) / 2, y: PLAY_T },
  { x: PLAY_R, y: PLAY_T },
  { x: PLAY_L, y: PLAY_B },
  { x: (PLAY_L + PLAY_R) / 2, y: PLAY_B },
  { x: PLAY_R, y: PLAY_B },
]

const BALL_COLORS = {
  1: '#eab308', 2: '#3b82f6', 3: '#ef4444', 4: '#8b5cf6',
  5: '#f97316', 6: '#22c55e', 7: '#7f1d1d', 8: '#111111',
  9: '#eab308', 10: '#3b82f6', 11: '#ef4444', 12: '#8b5cf6',
  13: '#f97316', 14: '#22c55e', 15: '#7f1d1d',
}
const isStripe = (num) => num >= 9 && num <= 15

function shuffle(arr) {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

const CUE_START = { x: PLAY_L + (PLAY_R - PLAY_L) * 0.22, y: (PLAY_T + PLAY_B) / 2 }

function createRack() {
  const balls = [{ id: 'cue', num: null, isCue: true, x: CUE_START.x, y: CUE_START.y, vx: 0, vy: 0, sunk: false }]
  const apexX = PLAY_L + (PLAY_R - PLAY_L) * 0.68
  const midY = (PLAY_T + PLAY_B) / 2
  const rowSpacingX = BALL_R * 2 * 0.87
  const rest = shuffle([1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15])
  let restI = 0
  let ballId = 0
  for (let row = 0; row < 5; row++) {
    const rowX = apexX + row * rowSpacingX
    for (let i = 0; i <= row; i++) {
      const y = midY - row * BALL_R + i * (BALL_R * 2)
      // Bola 8 sempre no centro geométrico do triângulo (3ª fileira, meio) — tradição do jogo real.
      const num = (row === 2 && i === 1) ? 8 : rest[restI++]
      balls.push({ id: `b${ballId++}`, num, isCue: false, x: rowX, y, vx: 0, vy: 0, sunk: false })
    }
  }
  return balls
}

function speedOf(b) { return Math.hypot(b.vx, b.vy) }

function physicsStep(balls, dtSec) {
  const frictionMul = Math.pow(FRICTION_PER_SEC, dtSec)
  let moving = false
  const active = balls.filter(b => !b.sunk)

  // Integra posição + atrito + captura por buraco + quique nas tabelas
  for (const b of active) {
    b.x += b.vx * dtSec
    b.y += b.vy * dtSec
    b.vx *= frictionMul
    b.vy *= frictionMul
    if (speedOf(b) < 4) { b.vx = 0; b.vy = 0 }

    const pocket = POCKETS.find(p => Math.hypot(b.x - p.x, b.y - p.y) < POCKET_R)
    if (pocket) {
      b.sunk = true
      b.vx = 0; b.vy = 0
      continue
    }

    if (b.x < PLAY_L + BALL_R) { b.x = PLAY_L + BALL_R; b.vx = -b.vx * 0.9 }
    if (b.x > PLAY_R - BALL_R) { b.x = PLAY_R - BALL_R; b.vx = -b.vx * 0.9 }
    if (b.y < PLAY_T + BALL_R) { b.y = PLAY_T + BALL_R; b.vy = -b.vy * 0.9 }
    if (b.y > PLAY_B - BALL_R) { b.y = PLAY_B - BALL_R; b.vy = -b.vy * 0.9 }

    if (speedOf(b) > 1) moving = true
  }

  // Colisão bola-bola (massas iguais — troca a componente normal de velocidade)
  const alive = active.filter(b => !b.sunk)
  for (let i = 0; i < alive.length; i++) {
    for (let j = i + 1; j < alive.length; j++) {
      const a = alive[i], b = alive[j]
      const dx = b.x - a.x, dy = b.y - a.y
      const dist = Math.hypot(dx, dy) || 0.0001
      const minDist = BALL_R * 2
      if (dist < minDist) {
        const nx = dx / dist, ny = dy / dist
        const overlap = minDist - dist
        a.x -= nx * overlap / 2; a.y -= ny * overlap / 2
        b.x += nx * overlap / 2; b.y += ny * overlap / 2
        const relVel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny
        if (relVel > 0) {
          // Só marca "em movimento" quando o impulso é real — bolas já paradas
          // mas encostadas (empate de posição pelo desempate acima) não devem
          // travar o jogo achando que ainda estão se movendo pra sempre.
          a.vx -= relVel * nx; a.vy -= relVel * ny
          b.vx += relVel * nx; b.vy += relVel * ny
          moving = true
        }
      }
    }
  }

  return moving
}

function drawTable(ctx, balls, aimLine) {
  ctx.clearRect(0, 0, TABLE_W, TABLE_H)

  // Tabelas (moldura)
  ctx.fillStyle = '#3a2418'
  ctx.fillRect(0, 0, TABLE_W, TABLE_H)

  // Feltro
  ctx.fillStyle = '#0b5d38'
  ctx.fillRect(CUSHION - 6, CUSHION - 6, TABLE_W - (CUSHION - 6) * 2, TABLE_H - (CUSHION - 6) * 2)

  // Buracos
  for (const p of POCKETS) {
    ctx.beginPath()
    ctx.arc(p.x, p.y, POCKET_R, 0, Math.PI * 2)
    ctx.fillStyle = '#050505'
    ctx.fill()
  }

  // Bolas
  for (const b of balls) {
    if (b.sunk) continue
    ctx.beginPath()
    ctx.arc(b.x, b.y, BALL_R, 0, Math.PI * 2)
    ctx.fillStyle = b.isCue ? '#f4f4f5' : BALL_COLORS[b.num]
    ctx.fill()
    if (!b.isCue) {
      ctx.lineWidth = 1
      ctx.strokeStyle = isStripe(b.num) ? '#ffffff' : 'rgba(0,0,0,0.25)'
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(b.x, b.y, BALL_R * 0.55, 0, Math.PI * 2)
      ctx.fillStyle = '#f4f4f5'
      ctx.fill()
      ctx.fillStyle = '#111'
      ctx.font = 'bold 8px monospace'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(String(b.num), b.x, b.y + 0.5)
    } else {
      ctx.lineWidth = 1
      ctx.strokeStyle = 'rgba(0,0,0,0.2)'
      ctx.stroke()
    }
  }

  // Linha de mira (estilingue)
  if (aimLine) {
    const { from, to, power } = aimLine
    ctx.save()
    ctx.setLineDash([5, 4])
    ctx.strokeStyle = `rgba(255,255,255,${0.35 + power * 0.5})`
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    ctx.lineTo(to.x, to.y)
    ctx.stroke()
    ctx.restore()
  }
}

export function SinucaGame({ onClose }) {
  const canvasRef = useRef(null)
  const ballsRef = useRef(createRack())
  const phaseRef = useRef('aiming') // aiming | shooting | ai-thinking | gameover
  const turnRef = useRef('player')  // player | ai
  const shooterPottedRef = useRef(0)
  const dragRef = useRef(null) // { x, y } — ponto atual do arrasto
  const rafRef = useRef(null)
  const aiTimeoutRef = useRef(null)

  const [, forceRender] = useState(0)
  const scoresRef = useRef({ player: 0, ai: 0 }) // fonte da verdade p/ decidir o vencedor sem depender do timing do setState
  const [scores, setScores] = useState({ player: 0, ai: 0 })
  const [turn, setTurn] = useState('player')
  const [message, setMessage] = useState('Sua vez — arraste a bola branca pra trás e solte pra taca')
  const [gameOver, setGameOver] = useState(null) // 'player' | 'ai' | null
  const [best, setBest] = useState(0)

  useEffect(() => {
    let cancelled = false
    api.getSinucaLeaderboard().then(d => {
      if (cancelled) return
      const mine = (d.leaderboard || [])[0]
      if (mine) setBest(mine.best_score)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [])

  function redraw() {
    const ctx = canvasRef.current?.getContext('2d')
    if (!ctx) return
    let aimLine = null
    if (dragRef.current && phaseRef.current === 'aiming' && turnRef.current === 'player') {
      const cue = ballsRef.current.find(b => b.isCue)
      if (cue && !cue.sunk) {
        const dx = cue.x - dragRef.current.x
        const dy = cue.y - dragRef.current.y
        const dist = Math.min(Math.hypot(dx, dy), MAX_PULL)
        const power = dist / MAX_PULL
        const nx = dist ? dx / Math.hypot(dx, dy) : 0
        const ny = dist ? dy / Math.hypot(dx, dy) : 0
        aimLine = {
          from: { x: cue.x, y: cue.y },
          to: { x: cue.x + nx * dist * 1.6, y: cue.y + ny * dist * 1.6 },
          power,
        }
      }
    }
    drawTable(ctx, ballsRef.current, aimLine)
  }

  function endTurnCheck() {
    const remaining = ballsRef.current.filter(b => !b.isCue && !b.sunk)
    if (remaining.length === 0) {
      // Vencedor = quem afundou mais bolas no total, não quem deu a última tacada.
      const { player, ai } = scoresRef.current
      setGameOver(player >= ai ? 'player' : 'ai')
      phaseRef.current = 'gameover'
      return true
    }
    return false
  }

  function resolveTurnEnd() {
    const shooter = turnRef.current
    const cue = ballsRef.current.find(b => b.isCue)
    const scratched = cue.sunk

    if (scratched) {
      cue.sunk = false
      cue.x = CUE_START.x
      cue.y = CUE_START.y
      cue.vx = 0; cue.vy = 0
      // Empurra a bola branca se renasceu em cima de outra (raro, mas evita ficar presa)
      for (const b of ballsRef.current) {
        if (b === cue || b.sunk) continue
        const dist = Math.hypot(b.x - cue.x, b.y - cue.y)
        if (dist < BALL_R * 2) { cue.x = PLAY_L + BALL_R + 4; cue.y = PLAY_T + BALL_R + 4 }
      }
    }

    const potted = shooterPottedRef.current
    shooterPottedRef.current = 0

    if (potted && !scratched) {
      scoresRef.current = { ...scoresRef.current, [shooter]: scoresRef.current[shooter] + potted }
      setScores(scoresRef.current)
    }

    const gameEnded = endTurnCheck()
    if (gameEnded) return

    const goesAgain = potted > 0 && !scratched
    if (goesAgain) {
      turnRef.current = shooter
      phaseRef.current = shooter === 'player' ? 'aiming' : 'ai-thinking'
      setMessage(shooter === 'player' ? 'Você acertou — jogue de novo!' : 'DeskPet acertou — joga de novo...')
    } else {
      const next = shooter === 'player' ? 'ai' : 'player'
      turnRef.current = next
      phaseRef.current = next === 'player' ? 'aiming' : 'ai-thinking'
      setMessage(
        scratched
          ? (shooter === 'player' ? 'Você encaçapou a branca — vez do DeskPet' : 'DeskPet encaçapou a branca — sua vez!')
          : (next === 'player' ? 'Sua vez' : 'Vez do DeskPet...')
      )
    }
    setTurn(turnRef.current)

    if (phaseRef.current === 'ai-thinking') scheduleAiShot()
  }

  function shootCue(vx, vy) {
    const cue = ballsRef.current.find(b => b.isCue)
    cue.vx = vx
    cue.vy = vy
    const before = new Set(ballsRef.current.filter(b => !b.isCue && b.sunk).map(b => b.id))
    ballsRef.current._beforeSunk = before
    phaseRef.current = 'shooting'
  }

  function scheduleAiShot() {
    aiTimeoutRef.current = setTimeout(() => {
      const cue = ballsRef.current.find(b => b.isCue)
      const targets = ballsRef.current.filter(b => !b.isCue && !b.sunk)
      if (!targets.length || !cue) return
      let nearest = targets[0]
      let nearestDist = Infinity
      for (const t of targets) {
        const d = Math.hypot(t.x - cue.x, t.y - cue.y)
        if (d < nearestDist) { nearestDist = d; nearest = t }
      }
      const jitter = (Math.random() - 0.5) * 0.22
      const baseAngle = Math.atan2(nearest.y - cue.y, nearest.x - cue.x) + jitter
      const power = 0.6 + Math.random() * 0.4
      shootCue(Math.cos(baseAngle) * MAX_SPEED * power, Math.sin(baseAngle) * MAX_SPEED * power)
    }, 900)
  }

  // Loop principal — física a cada frame, checagem de fim de tacada quando tudo para
  useEffect(() => {
    let last = performance.now()
    function tick(now) {
      const dt = Math.min(now - last, 40) // clamp evita saltos gigantes em tab em background
      last = now

      if (phaseRef.current === 'shooting') {
        let moving = false
        const subDt = (dt / 1000) / PHYSICS_SUBSTEPS
        for (let s = 0; s < PHYSICS_SUBSTEPS; s++) {
          if (physicsStep(ballsRef.current, subDt)) moving = true
        }
        // Conta quantas bolas de objeto ficaram afundadas nesta tacada (acumula, não sobrescreve)
        const before = ballsRef.current._beforeSunk || new Set()
        const nowSunk = ballsRef.current.filter(b => !b.isCue && b.sunk).map(b => b.id)
        const newlyPotted = nowSunk.filter(id => !before.has(id)).length
        if (newlyPotted > 0) {
          shooterPottedRef.current += newlyPotted
          ballsRef.current._beforeSunk = new Set(nowSunk)
        }
        if (!moving) {
          resolveTurnEnd()
        }
      }

      redraw()
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(rafRef.current)
      clearTimeout(aiTimeoutRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Salva o score final (bolas afundadas pelo jogador) quando a partida acaba
  useEffect(() => {
    if (!gameOver) return
    if (scores.player > 0) {
      api.submitSinucaScore(scores.player)
        .then(() => api.getSinucaLeaderboard())
        .then(d => { const mine = (d.leaderboard || [])[0]; if (mine) setBest(mine.best_score) })
        .catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameOver])

  function toCanvasPoint(e) {
    const rect = canvasRef.current.getBoundingClientRect()
    const scaleX = TABLE_W / rect.width
    const scaleY = TABLE_H / rect.height
    return { x: (e.clientX - rect.left) * scaleX, y: (e.clientY - rect.top) * scaleY }
  }

  function onMouseDown(e) {
    if (phaseRef.current !== 'aiming' || turnRef.current !== 'player') return
    dragRef.current = toCanvasPoint(e)
    forceRender(n => n + 1)
  }
  function onMouseMove(e) {
    if (!dragRef.current) return
    dragRef.current = toCanvasPoint(e)
    forceRender(n => n + 1)
  }
  function onMouseUp() {
    if (!dragRef.current || phaseRef.current !== 'aiming' || turnRef.current !== 'player') { dragRef.current = null; return }
    const cue = ballsRef.current.find(b => b.isCue)
    const dx = cue.x - dragRef.current.x
    const dy = cue.y - dragRef.current.y
    const dist = Math.min(Math.hypot(dx, dy), MAX_PULL)
    dragRef.current = null
    if (dist < 8) { forceRender(n => n + 1); return } // arrasto curto demais, cancela
    const nx = dx / (Math.hypot(dx, dy) || 1)
    const ny = dy / (Math.hypot(dx, dy) || 1)
    const power = dist / MAX_PULL
    setMessage('')
    shootCue(nx * MAX_SPEED * power, ny * MAX_SPEED * power)
  }

  function playAgain() {
    ballsRef.current = createRack()
    ballsRef.current._beforeSunk = new Set()
    phaseRef.current = 'aiming'
    turnRef.current = 'player'
    shooterPottedRef.current = 0
    scoresRef.current = { player: 0, ai: 0 }
    setScores({ player: 0, ai: 0 })
    setTurn('player')
    setGameOver(null)
    setMessage('Sua vez — arraste a bola branca pra trás e solte pra tacar')
  }

  return createPortal(
    <div className="modal-backdrop">
      <div className="modal modal-wide">
        <div className="modal-header">
          <span className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            🎱 Sinuca contra o DeskPet
          </span>
          <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={14} /></button>
        </div>
        <div className="modal-body">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, fontSize: 13 }}>
            <div style={{ display: 'flex', gap: 16 }}>
              <span style={{ fontWeight: turn === 'player' ? 700 : 500, color: turn === 'player' ? 'var(--accent)' : 'var(--muted)' }}>
                Você: {scores.player}
              </span>
              <span style={{ fontWeight: turn === 'ai' ? 700 : 500, color: turn === 'ai' ? 'var(--accent)' : 'var(--muted)' }}>
                DeskPet: {scores.ai}
              </span>
            </div>
            {best > 0 && (
              <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--muted)' }}>
                <Trophy size={12} /> seu recorde: {best} bolas
              </span>
            )}
          </div>

          <div style={{ borderRadius: 10, overflow: 'hidden', border: '1px solid var(--border)', lineHeight: 0 }}>
            <canvas
              ref={canvasRef}
              width={TABLE_W}
              height={TABLE_H}
              style={{ width: '100%', height: 'auto', display: 'block', cursor: turn === 'player' && !gameOver ? 'crosshair' : 'default', touchAction: 'none' }}
              onMouseDown={onMouseDown}
              onMouseMove={onMouseMove}
              onMouseUp={onMouseUp}
              onMouseLeave={onMouseUp}
            />
          </div>

          <div style={{ marginTop: 10, minHeight: 20, fontSize: 12.5, color: 'var(--muted)', textAlign: 'center' }}>
            {message}
          </div>

          {gameOver && (
            <div style={{
              marginTop: 14, padding: '14px 16px', borderRadius: 10, textAlign: 'center',
              background: gameOver === 'player' ? 'rgba(34,197,94,0.1)' : 'rgba(239,68,68,0.1)',
              border: `1px solid ${gameOver === 'player' ? 'rgba(34,197,94,0.35)' : 'rgba(239,68,68,0.35)'}`,
            }}>
              <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>
                {gameOver === 'player' ? '🎉 Você venceu!' : 'DeskPet venceu dessa vez'}
              </div>
              <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 10 }}>
                Placar final: {scores.player} x {scores.ai}
              </div>
              <button className="btn btn-primary btn-sm" onClick={playAgain}>Jogar de novo</button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
