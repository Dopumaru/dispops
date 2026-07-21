import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X, Trophy } from 'lucide-react'
import { api } from '../lib/api'

// Jogo de sinuca casual contra o DeskPet — modo "quem afunda mais bolas
// ganha" (sem regras de grupo liso/listrado, sem perder por afundar a bola
// neutra cedo). Cada jogador tem uma cor de bola (verde = você, azul =
// DeskPet), bola neutra preta no centro do rack não pontua pra ninguém.
// Física 2D simples em canvas: colisão elástica bola-bola, quique nas
// tabelas, captura por proximidade nos buracos. Mira tipo estilingue: você
// arrasta a partir da bola branca e solta pra atirar na direção oposta. O
// DeskPet caminha fisicamente até a bola branca antes de cada tacada dele.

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

// Paleta dispops — mesa escura com moldura preta e detalhes na cor de marca.
const ACCENT       = '#3B7EFF'
const FRAME_COLOR  = '#05070d'
const FELT_COLOR   = '#0C0F18'
const PLAYER_COLOR = '#22c55e'
const AI_COLOR      = ACCENT
const NEUTRAL_COLOR = '#0a0a0a'
const CUE_COLOR     = '#f5f7ff'

const POCKETS = [
  { x: PLAY_L, y: PLAY_T },
  { x: (PLAY_L + PLAY_R) / 2, y: PLAY_T },
  { x: PLAY_R, y: PLAY_T },
  { x: PLAY_L, y: PLAY_B },
  { x: (PLAY_L + PLAY_R) / 2, y: PLAY_B },
  { x: PLAY_R, y: PLAY_B },
]

const PET_R = 13
const PET_SPEED = 260 // px/s
const BENCH = { x: TABLE_W - 15, y: TABLE_H - 15 }

function shuffle(arr) {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}
function clamp(v, min, max) { return Math.max(min, Math.min(max, v)) }

const CUE_START = { x: PLAY_L + (PLAY_R - PLAY_L) * 0.22, y: (PLAY_T + PLAY_B) / 2 }

// 7 bolas "verdes" (jogador), 7 "azuis" (DeskPet), 1 neutra (preta, centro do
// rack, não pontua pra ninguém) — mesmo formato triangular do sinuca real.
function createRack() {
  const balls = [{ id: 'cue', isCue: true, owner: null, x: CUE_START.x, y: CUE_START.y, vx: 0, vy: 0, sunk: false }]
  const apexX = PLAY_L + (PLAY_R - PLAY_L) * 0.68
  const midY = (PLAY_T + PLAY_B) / 2
  const rowSpacingX = BALL_R * 2 * 0.87
  const owners = shuffle([...Array(7).fill('player'), ...Array(7).fill('ai')])
  let oi = 0
  let ballId = 0
  for (let row = 0; row < 5; row++) {
    const rowX = apexX + row * rowSpacingX
    for (let i = 0; i <= row; i++) {
      const y = midY - row * BALL_R + i * (BALL_R * 2)
      const owner = (row === 2 && i === 1) ? null : owners[oi++]
      balls.push({ id: `b${ballId++}`, owner, isCue: false, x: rowX, y, vx: 0, vy: 0, sunk: false })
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

function drawTable(ctx, balls, aimLine, pet, petAiming) {
  ctx.clearRect(0, 0, TABLE_W, TABLE_H)

  // Moldura preta
  ctx.fillStyle = FRAME_COLOR
  ctx.fillRect(0, 0, TABLE_W, TABLE_H)

  // Feltro escuro com borda azul (identidade visual do dispops)
  const feltX = CUSHION - 6, feltY = CUSHION - 6
  const feltW = TABLE_W - feltX * 2, feltH = TABLE_H - feltY * 2
  ctx.fillStyle = FELT_COLOR
  ctx.fillRect(feltX, feltY, feltW, feltH)
  ctx.lineWidth = 2
  ctx.strokeStyle = ACCENT
  ctx.strokeRect(feltX + 1, feltY + 1, feltW - 2, feltH - 2)

  // Buracos
  for (const p of POCKETS) {
    ctx.beginPath()
    ctx.arc(p.x, p.y, POCKET_R, 0, Math.PI * 2)
    ctx.fillStyle = '#000000'
    ctx.fill()
    ctx.lineWidth = 1.5
    ctx.strokeStyle = 'rgba(59,126,255,0.5)'
    ctx.stroke()
  }

  // Linha de mira do DeskPet enquanto ele mira antes de tacar
  if (petAiming) {
    const cue = balls.find(b => b.isCue)
    if (cue && !cue.sunk) {
      ctx.save()
      ctx.setLineDash([3, 3])
      ctx.strokeStyle = 'rgba(59,126,255,0.55)'
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.moveTo(pet.x, pet.y)
      ctx.lineTo(cue.x, cue.y)
      ctx.stroke()
      ctx.restore()
    }
  }

  // DeskPet (robozinho azul que caminha até a bola pra tacar)
  ctx.beginPath()
  ctx.ellipse(pet.x, pet.y + PET_R - 3, PET_R * 0.85, 3, 0, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(0,0,0,0.35)'
  ctx.fill()
  ctx.beginPath()
  ctx.arc(pet.x, pet.y, PET_R, 0, Math.PI * 2)
  ctx.fillStyle = AI_COLOR
  ctx.fill()
  ctx.lineWidth = 1
  ctx.strokeStyle = 'rgba(255,255,255,0.25)'
  ctx.stroke()
  ctx.fillStyle = '#fff'
  ctx.beginPath(); ctx.arc(pet.x - 4, pet.y - 2, 1.6, 0, Math.PI * 2); ctx.fill()
  ctx.beginPath(); ctx.arc(pet.x + 4, pet.y - 2, 1.6, 0, Math.PI * 2); ctx.fill()
  ctx.strokeStyle = '#fff'
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.arc(pet.x, pet.y, 4, 0.15 * Math.PI, 0.85 * Math.PI)
  ctx.stroke()

  // Bolas
  for (const b of balls) {
    if (b.sunk) continue
    ctx.beginPath()
    ctx.arc(b.x, b.y, BALL_R, 0, Math.PI * 2)
    if (b.isCue) {
      ctx.shadowColor = ACCENT
      ctx.shadowBlur = 10
      ctx.fillStyle = CUE_COLOR
      ctx.fill()
      ctx.shadowBlur = 0
      ctx.lineWidth = 1.5
      ctx.strokeStyle = ACCENT
      ctx.stroke()
    } else {
      const color = b.owner === 'player' ? PLAYER_COLOR : b.owner === 'ai' ? AI_COLOR : NEUTRAL_COLOR
      ctx.fillStyle = color
      ctx.fill()
      ctx.lineWidth = 1
      ctx.strokeStyle = b.owner ? 'rgba(0,0,0,0.35)' : 'rgba(59,126,255,0.7)'
      ctx.stroke()
    }
  }

  // Linha de mira (estilingue) do jogador — cor indica a força: verde (fraca)
  // até vermelho (forte), passando por amarelo no meio.
  if (aimLine) {
    const { from, to, power } = aimLine
    const hue = 120 * (1 - power)
    const color = `hsl(${hue}, 90%, 55%)`
    ctx.save()
    ctx.setLineDash([5, 4])
    ctx.strokeStyle = color
    ctx.lineWidth = 2 + power * 2
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    ctx.lineTo(to.x, to.y)
    ctx.stroke()

    ctx.setLineDash([])
    ctx.fillStyle = color
    ctx.font = 'bold 11px monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(`${Math.round(power * 100)}%`, to.x, to.y - 12)
    ctx.restore()
  }
}

export function SinucaGame({ onClose }) {
  const canvasRef = useRef(null)
  const ballsRef = useRef(createRack())
  const phaseRef = useRef('aiming') // aiming | shooting | ai-thinking | gameover
  const turnRef = useRef('player')  // player | ai
  const pottedOwnersRef = useRef([]) // donos das bolas afundadas na tacada atual
  const dragRef = useRef(null) // { x, y } — ponto atual do arrasto
  const dragCleanupRef = useRef(null) // remove os listeners de window do arrasto em andamento, se houver
  const rafRef = useRef(null)

  // Estado do DeskPet caminhando até a bola pra tacar
  const petRef = useRef({ x: BENCH.x, y: BENCH.y })
  const petStateRef = useRef('resting') // resting | approaching | aiming | returning
  const petTargetRef = useRef({ x: BENCH.x, y: BENCH.y })
  const petAimBallRef = useRef(null)
  const petAimUntilRef = useRef(0)

  const [, forceRender] = useState(0)
  const scoresRef = useRef({ player: 0, ai: 0 }) // fonte da verdade p/ decidir o vencedor sem depender do timing do setState
  const [scores, setScores] = useState({ player: 0, ai: 0 })
  const [turn, setTurn] = useState('player')
  const [message, setMessage] = useState('Sua vez — arraste a bola branca pra trás e solte pra tacar')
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
    drawTable(ctx, ballsRef.current, aimLine, petRef.current, petStateRef.current === 'aiming')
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

    const potted = pottedOwnersRef.current
    pottedOwnersRef.current = []

    if (!scratched && potted.length) {
      const next = { ...scoresRef.current }
      for (const owner of potted) {
        if (owner === 'player' || owner === 'ai') next[owner] += 1
      }
      scoresRef.current = next
      setScores(next)
    }

    const gameEnded = endTurnCheck()
    if (gameEnded) return

    // Só continua a vez se afundou uma bola DA PRÓPRIA cor — bola do adversário ou
    // neutra ainda pontua/some do jogo, mas passa a vez, igual sinuca de verdade.
    const goesAgain = !scratched && potted.includes(shooter)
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

    if (phaseRef.current === 'ai-thinking') {
      startAiApproach()
    } else if (turnRef.current === 'player' && petStateRef.current !== 'resting') {
      petStateRef.current = 'returning'
      petTargetRef.current = { ...BENCH }
    }
  }

  function shootCue(vx, vy) {
    const cue = ballsRef.current.find(b => b.isCue)
    cue.vx = vx
    cue.vy = vy
    const before = new Set(ballsRef.current.filter(b => !b.isCue && b.sunk).map(b => b.id))
    ballsRef.current._beforeSunk = before
    phaseRef.current = 'shooting'
  }

  // DeskPet escolhe a bola mais próxima e caminha até um ponto ao lado da
  // bola branca, do lado oposto ao alvo — só taca de verdade depois de chegar.
  function startAiApproach() {
    const cue = ballsRef.current.find(b => b.isCue)
    const targets = ballsRef.current.filter(b => !b.isCue && !b.sunk)
    if (!cue || !targets.length) return
    let nearest = targets[0], nearestDist = Infinity
    for (const t of targets) {
      const d = Math.hypot(t.x - cue.x, t.y - cue.y)
      if (d < nearestDist) { nearestDist = d; nearest = t }
    }
    petAimBallRef.current = nearest
    const dx = cue.x - nearest.x, dy = cue.y - nearest.y
    const norm = Math.hypot(dx, dy) || 1
    const standX = cue.x + (dx / norm) * 24
    const standY = cue.y + (dy / norm) * 24
    petTargetRef.current = {
      x: clamp(standX, PET_R + 2, TABLE_W - PET_R - 2),
      y: clamp(standY, PET_R + 2, TABLE_H - PET_R - 2),
    }
    petStateRef.current = 'approaching'
  }

  function performAiShot() {
    const cue = ballsRef.current.find(b => b.isCue)
    if (!cue) return
    let target = petAimBallRef.current
    if (!target || target.sunk) {
      const targets = ballsRef.current.filter(b => !b.isCue && !b.sunk)
      if (!targets.length) return
      target = targets[0]
    }
    const jitter = (Math.random() - 0.5) * 0.22
    const baseAngle = Math.atan2(target.y - cue.y, target.x - cue.x) + jitter
    const power = 0.6 + Math.random() * 0.4
    shootCue(Math.cos(baseAngle) * MAX_SPEED * power, Math.sin(baseAngle) * MAX_SPEED * power)
  }

  // Loop principal — física, movimento do DeskPet e checagem de fim de tacada
  useEffect(() => {
    let last = performance.now()
    function tick(now) {
      const dt = Math.min(now - last, 40) // clamp evita saltos gigantes em tab em background
      last = now

      // Caminhada do DeskPet até a bola (ou de volta pro canto de descanso)
      const petState = petStateRef.current
      if (petState === 'approaching' || petState === 'returning') {
        const p = petRef.current, t = petTargetRef.current
        const dx = t.x - p.x, dy = t.y - p.y
        const dist = Math.hypot(dx, dy)
        const step = PET_SPEED * (dt / 1000)
        if (dist <= step || dist < 1.5) {
          p.x = t.x; p.y = t.y
          if (petState === 'approaching') {
            petStateRef.current = 'aiming'
            petAimUntilRef.current = now + 450
          } else {
            petStateRef.current = 'resting'
          }
        } else {
          p.x += (dx / dist) * step
          p.y += (dy / dist) * step
        }
      } else if (petState === 'aiming' && now >= petAimUntilRef.current) {
        petStateRef.current = 'shot-pending'
        performAiShot()
      }

      if (phaseRef.current === 'shooting') {
        let moving = false
        const subDt = (dt / 1000) / PHYSICS_SUBSTEPS
        for (let s = 0; s < PHYSICS_SUBSTEPS; s++) {
          if (physicsStep(ballsRef.current, subDt)) moving = true
        }
        // Registra quem é dono de cada bola nova afundada nesta tacada (acumula, não sobrescreve)
        const before = ballsRef.current._beforeSunk || new Set()
        const nowSunk = ballsRef.current.filter(b => !b.isCue && b.sunk)
        const newlyIds = nowSunk.filter(b => !before.has(b.id))
        if (newlyIds.length > 0) {
          for (const b of newlyIds) pottedOwnersRef.current.push(b.owner)
          ballsRef.current._beforeSunk = new Set(nowSunk.map(b => b.id))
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
      dragCleanupRef.current?.() // solta os listeners de window se o modal fechar no meio de um arrasto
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

  // Arrasto tratado com listeners na window (não só no canvas) — puxar o
  // mouse pra fora da mesa pra dar mais força não pode soltar a tacada
  // sozinho só porque o cursor saiu da área do <canvas>; só solta de
  // verdade quando o botão do mouse é solto, onde quer que o cursor esteja.
  function onMouseDown(e) {
    if (phaseRef.current !== 'aiming' || turnRef.current !== 'player') return
    dragRef.current = toCanvasPoint(e)
    forceRender(n => n + 1)

    function handleMove(ev) {
      if (!dragRef.current) return
      dragRef.current = toCanvasPoint(ev)
      forceRender(n => n + 1)
    }
    function handleUp() {
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', handleUp)
      dragCleanupRef.current = null
      if (!dragRef.current || phaseRef.current !== 'aiming' || turnRef.current !== 'player') { dragRef.current = null; forceRender(n => n + 1); return }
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

    window.addEventListener('mousemove', handleMove)
    window.addEventListener('mouseup', handleUp)
    dragCleanupRef.current = () => {
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', handleUp)
    }
  }

  function playAgain() {
    ballsRef.current = createRack()
    ballsRef.current._beforeSunk = new Set()
    phaseRef.current = 'aiming'
    turnRef.current = 'player'
    pottedOwnersRef.current = []
    scoresRef.current = { player: 0, ai: 0 }
    setScores({ player: 0, ai: 0 })
    setTurn('player')
    setGameOver(null)
    setMessage('Sua vez — arraste a bola branca pra trás e solte pra tacar')
    petStateRef.current = 'resting'
    petRef.current = { ...BENCH }
    petTargetRef.current = { ...BENCH }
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
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: turn === 'player' ? 700 : 500, color: turn === 'player' ? 'var(--text)' : 'var(--muted)' }}>
                <span style={{ width: 9, height: 9, borderRadius: '50%', background: PLAYER_COLOR, flexShrink: 0 }} />
                Você: {scores.player}
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: turn === 'ai' ? 700 : 500, color: turn === 'ai' ? 'var(--text)' : 'var(--muted)' }}>
                <span style={{ width: 9, height: 9, borderRadius: '50%', background: AI_COLOR, flexShrink: 0 }} />
                DeskPet: {scores.ai}
              </span>
            </div>
            {best > 0 && (
              <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--muted)' }}>
                <Trophy size={12} /> seu recorde: {best} bolas
              </span>
            )}
          </div>

          <div style={{ borderRadius: 10, overflow: 'hidden', border: `2px solid ${ACCENT}`, boxShadow: `0 0 18px rgba(59,126,255,0.18)`, lineHeight: 0 }}>
            <canvas
              ref={canvasRef}
              width={TABLE_W}
              height={TABLE_H}
              style={{ width: '100%', height: 'auto', display: 'block', cursor: turn === 'player' && !gameOver ? 'crosshair' : 'default', touchAction: 'none' }}
              onMouseDown={onMouseDown}
            />
          </div>

          <div style={{ marginTop: 10, minHeight: 20, fontSize: 12.5, color: 'var(--muted)', textAlign: 'center' }}>
            {message}
          </div>

          {gameOver && (
            <div style={{
              marginTop: 14, padding: '14px 16px', borderRadius: 10, textAlign: 'center',
              background: gameOver === 'player' ? 'rgba(34,197,94,0.1)' : 'rgba(59,126,255,0.1)',
              border: `1px solid ${gameOver === 'player' ? 'rgba(34,197,94,0.35)' : 'rgba(59,126,255,0.35)'}`,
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
