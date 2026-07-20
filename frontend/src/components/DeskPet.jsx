import { useState, useEffect, useRef } from 'react'
import { api } from '../lib/api'
import { SinucaGame } from './SinucaGame'

// Reações não são mais emoji flutuando — viram uma expressão desenhada no
// próprio rosto (olho/boca) por um instante. 'text' é a exceção: mantém o
// balãozinho de fala, já que é uma piadinha de texto, não um emoji.
const REACTIONS = ['text', 'excited', 'curious', 'proud']

function getFaceExpression(reaction) {
  switch (reaction) {
    case 'excited': return { eye: 'happy', mouth: 'smileBig' }
    case 'proud':   return { eye: 'happy', mouth: 'smile', sparkle: true }
    case 'worried': return { eye: 'sad',   mouth: 'frown' }
    case 'curious': return { eye: 'wide',  mouth: 'o' }
    default:        return { eye: 'normal', mouth: 'neutral' }
  }
}

export const ACCESSORIES = [
  { value: null,         weight: 30 },
  { value: 'cap',        weight: 12 },
  { value: 'scarf',      weight: 10 },
  { value: 'sunglasses', weight: 12 },
  { value: 'tie',        weight: 8  },
  { value: 'crown',      weight: 5  },
  { value: 'headphones', weight: 10 },
  { value: 'backpack',   weight: 8  },
]

// Acessórios de época — só entram no sorteio durante o período do ano certo.
export function getSeasonalAccessories() {
  const now = new Date()
  const month = now.getMonth() // 0 = jan
  const extra = []
  if (month === 11) extra.push({ value: 'santa',  weight: 16 }) // dezembro
  if (month === 5)  extra.push({ value: 'junina', weight: 14 }) // junho — festa junina
  return extra
}

// Acessórios desbloqueados por marco (mensagens enviadas no total). Ficam de
// fora do sorteio até a marca ser atingida; depois de desbloqueado, o
// navegador guarda isso pra sempre (não "tranca" de novo).
export const MILESTONE_ACCESSORIES = [
  { value: 'medal',  weight: 6, threshold: 1000   },
  { value: 'trophy', weight: 4, threshold: 10000  },
]
export const UNLOCKED_STORAGE_KEY = 'dispops:deskpet-unlocked'

export function loadUnlocked() {
  try { return JSON.parse(localStorage.getItem(UNLOCKED_STORAGE_KEY)) || {} } catch { return {} }
}
function saveUnlocked(unlocked) {
  try { localStorage.setItem(UNLOCKED_STORAGE_KEY, JSON.stringify(unlocked)) } catch {}
}

export const VEHICLES = [
  { value: 'skating',    weight: 22, speed: 0.11,  minMs: 8000, maxMs: 14000 },
  { value: 'biking',     weight: 16, speed: 0.085, minMs: 9000, maxMs: 16000 },
  { value: 'scootering', weight: 16, speed: 0.13,  minMs: 7000, maxMs: 12000 },
  { value: 'cart',       weight: 10, speed: 0.15,  minMs: 6000, maxMs: 10000 },
  { value: 'flying',     weight: 6,  speed: 0.06,  minMs: 6000, maxMs: 10000 },
]

function weightedPick(items) {
  const total = items.reduce((s, it) => s + it.weight, 0)
  let r = Math.random() * total
  for (const it of items) {
    if (r < it.weight) return it
    r -= it.weight
  }
  return items[items.length - 1]
}

const PINGPONG_DIFFICULTY = {
  facil:   { chaseSpeed: 0.75, speedUp: 1.045, baseSpeed: 0.18, chaseFactor: 1.9  },
  normal:  { chaseSpeed: 0.55, speedUp: 1.07,  baseSpeed: 0.22, chaseFactor: 1.45 },
  dificil: { chaseSpeed: 0.40, speedUp: 1.10,  baseSpeed: 0.28, chaseFactor: 1.15 },
}

export function DeskPet({ frequency = 'normal', difficulty = 'normal', notifications = [] } = {}) {
  // Multiplicador aplicado aos intervalos de troca de veículo/acessório/homem-aranha.
  // >1 = eventos mais espaçados (raro), <1 = mais frequentes.
  const FREQ_MULTIPLIER = { raro: 1.8, normal: 1, frequente: 0.5 }
  const freqMult = FREQ_MULTIPLIER[frequency] ?? 1
  const ppDiff = PINGPONG_DIFFICULTY[difficulty] ?? PINGPONG_DIFFICULTY.normal
  // pos: coordenadas absolutas em tela (top/left). null = ainda não inicializado
  const [pos, setPos] = useState(null)
  const [dir, setDir] = useState(1) // 1 = direita/baixo, -1 = esquerda/cima (relativo ao eixo de movimento)
  const [mode, setMode] = useState('floor')
  const [walking, setWalking] = useState(true)
  const [jumping, setJumping] = useState(false)
  const [vy, setVy] = useState(0)
  const [reaction, setReaction] = useState(null)
  const [dizzy, setDizzy] = useState(false)
  const [ball, setBall] = useState(null) // { x, y, vx, vy } — só existe durante o modo pingue-pongue
  const [paddleX, setPaddleX] = useState(null) // posição do mouse (raquete do jogador)
  const [ppScore, setPpScore] = useState(0)
  const [paddleHit, setPaddleHit] = useState(false)
  const [paddleHitId, setPaddleHitId] = useState(0) // muda a cada rebatida — usado como key pro flash de impacto reiniciar certinho
  const [ppBest, setPpBest] = useState(() => {
    try { return parseInt(localStorage.getItem('dispops:pingpong-best')) || 0 } catch { return 0 }
  })
  const ppScoreRef = useRef(0)
  const [gameMenuOpen, setGameMenuOpen] = useState(false) // menu de seleção entre os minigames
  // Sinuca não usa o loop de movimento do pet (é um modal com física própria em canvas)
  const [sinucaOpen, setSinucaOpen] = useState(false)
  // ── Esquiva: obstáculos caem, o pet foge de um lado a outro seguindo o mouse ──
  const [obstacles, setObstacles] = useState([])
  const [dodgeScore, setDodgeScore] = useState(0) // ms sobrevividos na rodada atual
  const [dodgeBest, setDodgeBest] = useState(() => {
    try { return parseInt(localStorage.getItem('dispops:dodge-best')) || 0 } catch { return 0 }
  })
  const obstacleIdRef = useRef(0)
  const dodgeStartRef = useRef(0)
  // ── Corrida de reação: bolinhas aparecem em pontos aleatórios da tela e vão
  // fechando (anel de aproximação, estilo osu!) — clique antes de fechar de
  // todo. A cada acerto a próxima vem mais rápida; deixar fechar sem clicar
  // encerra a rodada.
  const [osuTarget, setOsuTarget] = useState(null) // { id, x, y, size, duration }
  const [osuCombo, setOsuCombo] = useState(0)
  const [osuBest, setOsuBest] = useState(() => {
    try { return parseInt(localStorage.getItem('dispops:osu-best')) || 0 } catch { return 0 }
  })
  const osuTargetIdRef = useRef(0)
  const osuComboRef = useRef(0)
  const osuMissTimeoutRef = useRef(null)
  const [accessory, setAccessory] = useState(null)
  const [unlocked, setUnlocked] = useState(loadUnlocked)
  const [leaderboard, setLeaderboard] = useState([])
  const [dodgeLeaderboard, setDodgeLeaderboard] = useState([])
  const [osuLeaderboard, setOsuLeaderboard] = useState([])
  const lastNotifIdRef = useRef(null)
  const rafRef = useRef()
  const dragOffset = useRef({ x: 0, y: 0 })
  const modeRef = useRef(mode)
  modeRef.current = mode
  const dirRef = useRef(dir)
  dirRef.current = dir
  const walkingRef = useRef(walking)
  walkingRef.current = walking
  const posRef = useRef(pos)
  const swingRef = useRef(null)
  const hopRef = useRef(null) // { startX, distance, startTime, duration } — deslocamento horizontal de um pulo pra frente, quando o pulo não é estático
  const throwVelRef = useRef({ vx: 0, vy: 0 })
  const dragSamplesRef = useRef([])
  const ballRef = useRef(null)
  const paddleHitTimerRef = useRef(null)
  const paddleXRef = useRef(typeof window !== 'undefined' ? window.innerWidth / 2 : 0)

  const VEHICLE_MODES = ['skating', 'biking', 'scootering', 'cart']
  const isVehicleMode = m => VEHICLE_MODES.includes(m)

  useEffect(() => {
    setPos({ x: 40, y: window.innerHeight - 40 })
  }, [])

  // Busca os placares gerais uma vez ao montar, pra já mostrar o topo assim
  // que alguém começar a jogar, sem precisar esperar bater um recorde primeiro.
  useEffect(() => {
    api.getPingpongLeaderboard().then(d => setLeaderboard(d.leaderboard || [])).catch(() => {})
    api.getDodgeLeaderboard().then(d => setDodgeLeaderboard(d.leaderboard || [])).catch(() => {})
    api.getOsuLeaderboard().then(d => setOsuLeaderboard(d.leaderboard || [])).catch(() => {})
  }, [])

  useEffect(() => { posRef.current = pos }, [pos])
  useEffect(() => { ballRef.current = ball }, [ball])
  useEffect(() => { ppScoreRef.current = ppScore }, [ppScore])
  useEffect(() => { osuComboRef.current = osuCombo }, [osuCombo])

  useEffect(() => {
    let last = performance.now()
    function tick(now) {
      const dt = now - last
      last = now
      const w = window.innerWidth, h = window.innerHeight

      setPos(prev => {
        if (!prev) return prev
        if (modeRef.current === 'dragging') return prev

        if (modeRef.current === 'falling') {
          setVy(v => v + 0.0018 * dt)
          const ny = prev.y + vy * dt
          if (ny >= h - 40) {
            setMode('floor'); setVy(0); setDir(Math.random() < 0.5 ? 1 : -1)
            setDizzy(true)
            setTimeout(() => setDizzy(false), 1200)
            return { x: prev.x, y: h - 40 }
          }
          return { ...prev, y: ny }
        }

        if (modeRef.current === 'swinging') {
          const sw = swingRef.current
          if (!sw) return prev
          const t = Math.min(1, (now - sw.startTime) / sw.duration)
          const nx = sw.startX + (sw.targetX - sw.startX) * t
          const dipArc = Math.sin(Math.PI * t) * sw.dip
          const ny = Math.min(sw.startY + dipArc, h - 40)
          if (t >= 1) {
            setMode('falling'); setVy(0.05)
          }
          return { x: nx, y: ny }
        }

        if (modeRef.current === 'pingpong') {
          const b = ballRef.current
          const targetX = b ? b.x - 20 : prev.x
          // Escala com a velocidade ATUAL da bolinha (que cresce exponencialmente
          // a cada rebatida) — senão uma velocidade fixa vira "impossível" em
          // poucas trocas de bola, já que a bolinha acelera muito mais rápido
          // do que qualquer valor fixo aguenta.
          const ballSpeed = b ? Math.hypot(b.vx, b.vy) : 0
          const chaseSpeed = Math.max(ppDiff.chaseSpeed, ballSpeed * ppDiff.chaseFactor) * dt
          const dx = targetX - prev.x
          const step = Math.max(-chaseSpeed, Math.min(chaseSpeed, dx))
          const nx = Math.min(Math.max(prev.x + step, 20), w - 60)
          setDir(dx >= 0 ? 1 : -1)
          return { x: nx, y: 30 }
        }

        if (modeRef.current === 'dodge') {
          // Segue o mouse no eixo x, suavizado (não gruda instantâneo, mas é ágil)
          const targetX = Math.min(Math.max(paddleXRef.current - 20, 20), w - 60)
          const dx = targetX - prev.x
          const follow = Math.min(1, dt * 0.012)
          const nx = prev.x + dx * follow
          if (Math.abs(dx) > 1) setDir(dx > 0 ? 1 : -1)
          return { x: nx, y: h - 40 }
        }

        if (modeRef.current === 'thrown') {
          const RESTITUTION = 0.62    // energia mantida a cada quique — joga forte, quica bastante antes de acalmar
          const FLOOR_FRICTION = 0.85 // atrito extra no eixo x ao quicar no chão
          const v = throwVelRef.current
          v.vy += 0.0018 * dt // gravidade
          let nx = prev.x + v.vx * dt
          let ny = prev.y + v.vy * dt
          let bounced = false

          if (nx <= 20)     { nx = 20;     v.vx = -v.vx * RESTITUTION; bounced = true }
          if (nx >= w - 60) { nx = w - 60; v.vx = -v.vx * RESTITUTION; bounced = true }
          if (ny <= 20)     { ny = 20;     v.vy = -v.vy * RESTITUTION; bounced = true }
          if (ny >= h - 40) {
            ny = h - 40
            v.vy = -v.vy * RESTITUTION
            v.vx *= FLOOR_FRICTION
            bounced = true
          }

          if (bounced) {
            setDizzy(true)
            setTimeout(() => setDizzy(false), 220)
          }

          // Praticamente parado e encostado no chão — acomoda e volta a andar normal
          if (ny >= h - 40 && Math.abs(v.vx) < 0.02 && Math.abs(v.vy) < 0.05) {
            setMode('floor')
            setDir(v.vx >= 0 ? 1 : -1)
            throwVelRef.current = { vx: 0, vy: 0 }
            return { x: nx, y: h - 40 }
          }

          return { x: nx, y: ny }
        }

        if (!walking || dizzy) { hopRef.current = null; return prev }

        const vehicle = VEHICLES.find(v => v.value === modeRef.current)

        if (modeRef.current === 'flying') {
          const SPEED = vehicle.speed * dt
          let nx = prev.x + dir * SPEED
          if (nx >= w - 60) { setDir(-1); nx = w - 60 }
          if (nx <= 20)     { setDir(1);  nx = 20 }
          const ny = Math.max(30, prev.y - 0.07 * dt)
          return { x: nx, y: ny }
        }

        if (isVehicleMode(modeRef.current)) {
          const SPEED = vehicle.speed * dt
          let nx = prev.x + dir * SPEED
          if (nx >= w - 60) { setDir(-1); return { x: w - 60, y: prev.y } }
          if (nx <= 20)     { setDir(1);  return { x: 20, y: prev.y } }
          return { x: nx, y: prev.y }
        }

        const SPEED = 0.035 * dt
        switch (modeRef.current) {
          case 'floor': {
            const hop = hopRef.current
            if (hop) {
              const t = Math.min(1, (now - hop.startTime) / hop.duration)
              const eased = 1 - Math.pow(1 - t, 3) // ease-out: acelera no começo, suaviza ao pousar
              let nx = hop.startX + hop.distance * eased
              if (t >= 1) hopRef.current = null
              if (nx >= w - 60) { setMode('wallRight'); setDir(Math.random() < 0.5 ? 1 : -1); hopRef.current = null; return { x: w - 60, y: prev.y } }
              if (nx <= 20)     { setMode('wallLeft');  setDir(Math.random() < 0.5 ? 1 : -1);  hopRef.current = null; return { x: 20, y: prev.y } }
              return { x: nx, y: prev.y }
            }
            let nx = prev.x + dir * SPEED
            if (nx >= w - 60) { setMode('wallRight'); setDir(Math.random() < 0.5 ? 1 : -1); return { x: w - 60, y: prev.y } }
            if (nx <= 20)     { setMode('wallLeft');  setDir(Math.random() < 0.5 ? 1 : -1);  return { x: 20, y: prev.y } }
            return { x: nx, y: prev.y }
          }
          case 'wallRight': {
            let ny = prev.y + dir * SPEED
            if (ny <= 20) { setMode('ceiling'); setDir(-1); return { x: prev.x, y: 20 } }
            if (ny >= h - 40) { setMode('floor'); setDir(-1); return { x: prev.x, y: h - 40 } }
            return { x: prev.x, y: ny }
          }
          case 'wallLeft': {
            let ny = prev.y + dir * SPEED
            if (ny <= 20) { setMode('ceiling'); setDir(1); return { x: prev.x, y: 20 } }
            if (ny >= h - 40) { setMode('floor'); setDir(1); return { x: prev.x, y: h - 40 } }
            return { x: prev.x, y: ny }
          }
          case 'ceiling': {
            let nx = prev.x + dir * SPEED
            if (nx >= w - 60) { setMode('wallRight'); setDir(1); return { x: w - 60, y: prev.y } }
            if (nx <= 20)     { setMode('wallLeft');  setDir(-1); return { x: 20, y: prev.y } }
            return { x: nx, y: prev.y }
          }
          default:
            return prev
        }
      })

      if (modeRef.current === 'pingpong') {
        setBall(prevBall => {
          if (!prevBall) return prevBall
          const petX = posRef.current ? posRef.current.x + 20 : w / 2
          const paddleX = paddleXRef.current
          const paddleY = h - 26
          const topY = 40
          const topLine = topY + 16
          const bottomLine = paddleY - 10

          let { x, y, vx, vy } = prevBall
          const prevY = y
          let nx = x + vx * dt
          let ny = y + vy * dt

          if (nx <= 6)     { nx = 6;     vx = -vx }
          if (nx >= w - 6) { nx = w - 6; vx = -vx }

          const SPEED_UP = ppDiff.speedUp // multiplicador de velocidade a cada rebatida — sem teto, cresce pra sempre

          // Detecta por CRUZAMENTO da linha (não por "está dentro de uma faixa"),
          // senão em velocidade muito alta a bolinha pula direto por cima da
          // raquete sem colidir (ela anda mais que a faixa de detecção num frame só).

          // Raquete de cima — o próprio DeskPet
          if (vy < 0 && prevY > topLine && ny <= topLine && Math.abs(nx - petX) < 32) {
            ny = topLine
            vy = Math.abs(vy) * SPEED_UP
            vx = (vx + (nx - petX) * 0.015) * SPEED_UP
            ppScoreRef.current += 1
            setPpScore(ppScoreRef.current)
            triggerPaddleHit()
          }

          // Raquete de baixo — o cursor do mouse
          if (vy > 0 && prevY < bottomLine && ny >= bottomLine && Math.abs(nx - paddleX) < 34) {
            ny = bottomLine
            vy = -Math.abs(vy) * SPEED_UP
            vx = (vx + (nx - paddleX) * 0.015) * SPEED_UP
            ppScoreRef.current += 1
            setPpScore(ppScoreRef.current)
          }

          // Passou de qualquer uma das raquetes — reinicia no centro (velocidade base), sem "game over"
          if (ny < -20 || ny > h + 20) {
            if (ppScoreRef.current > ppBest) {
              setPpBest(ppScoreRef.current)
              try { localStorage.setItem('dispops:pingpong-best', String(ppScoreRef.current)) } catch {}
              // Manda pro placar geral (se a pessoa tiver preenchido o nome em
              // Configurações) — silencioso, é só cosmético, não deve travar o jogo.
              api.submitPingpongScore(ppScoreRef.current)
                .then(() => api.getPingpongLeaderboard())
                .then(d => setLeaderboard(d.leaderboard || []))
                .catch(() => {})
            }
            ppScoreRef.current = 0
            setPpScore(0)
            return {
              x: w / 2, y: h / 2,
              vx: (Math.random() < 0.5 ? -1 : 1) * ppDiff.baseSpeed,
              vy: (Math.random() < 0.5 ? -1 : 1) * ppDiff.baseSpeed,
            }
          }

          return { x: nx, y: ny, vx, vy }
        })
      }

      if (modeRef.current === 'dodge') {
        const elapsed = now - dodgeStartRef.current
        setDodgeScore(elapsed)

        // Sem teto — sobe pra sempre (raiz quadrada: rápido no começo, depois desacelera
        // sem nunca estabilizar, então sobreviver mais tempo é sempre mais difícil).
        const diffT = Math.sqrt(elapsed / 30000)
        const fallSpeed = 0.09 + 0.12 * diffT // px/ms
        const spawnChance = (0.10 + 0.18 * diffT) * (dt / 100)

        setObstacles(prevObs => {
          let next = prevObs
            .map(o => ({ ...o, y: o.y + fallSpeed * dt }))
            .filter(o => o.y < h + 20)

          if (Math.random() < spawnChance) {
            next = [...next, { id: obstacleIdRef.current++, x: 24 + Math.random() * (w - 48), y: -16, size: 14 + Math.random() * 10 }]
          }

          const petX = posRef.current ? posRef.current.x + 20 : w / 2
          const groundY = h - 32
          const hit = next.some(o => o.y >= groundY - 12 && o.y <= groundY + 14 && Math.abs(o.x - petX) < (o.size / 2 + 13))

          if (hit) {
            const rounded = Math.round(elapsed)
            setDodgeBest(prevBest => {
              if (rounded > prevBest) {
                try { localStorage.setItem('dispops:dodge-best', String(rounded)) } catch {}
                // Manda pro placar geral (se a pessoa tiver preenchido o nome em
                // Configurações) — silencioso, é só cosmético.
                api.submitDodgeScore(rounded)
                  .then(() => api.getDodgeLeaderboard())
                  .then(d => setDodgeLeaderboard(d.leaderboard || []))
                  .catch(() => {})
                return rounded
              }
              return prevBest
            })
            setMode('floor')
            setWalking(true)
            setReaction('worried')
            setTimeout(() => setReaction(null), 1400)
            return []
          }

          return next
        })
      }

      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafRef.current)
  }, [dir, walking, vy, dizzy])

  // Na parede/teto: maioria das vezes continua subindo normal.
  // Às vezes dá uma de homem-aranha e se balança com teia; raramente escorrega e cai.
  useEffect(() => {
    function wallEventRandomly() {
      if (!(mode === 'wallLeft' || mode === 'wallRight' || mode === 'ceiling')) return
      const roll = Math.random()
      if (roll < 0.05) {
        setMode('falling'); setVy(0.15)
        return
      }
      if (roll < 0.16) {
        const p = posRef.current
        if (!p) return
        const goingRight = Math.random() < 0.5
        const targetX = goingRight ? window.innerWidth - 60 : 20
        const duration = 1800 + Math.random() * 1400
        const dip = 80 + Math.random() * 80
        swingRef.current = { startX: p.x, startY: p.y, targetX, dip, startTime: performance.now(), duration }
        setDir(goingRight ? 1 : -1)
        setMode('swinging')
      }
    }
    const t = setInterval(wallEventRandomly, 9000 * freqMult)
    return () => clearInterval(t)
  }, [mode, freqMult])

  // Pausa aleatória (só no chão/paredes/teto, não durante queda, arrasto, veículo/voo ou swing)
  useEffect(() => {
    function pauseRandomly() {
      if (mode === 'falling' || mode === 'dragging' || mode === 'swinging' || mode === 'sleeping' || mode === 'pingpong' || mode === 'dodge' || mode === 'reaction' || isVehicleMode(mode) || mode === 'flying') return
      setWalking(false)
      setTimeout(() => setWalking(true), 1200 + Math.random() * 2500)
    }
    const t = setInterval(pauseRandomly, 6000 + Math.random() * 4000)
    return () => clearInterval(t)
  }, [mode])

  // Pula às vezes (só quando está no chão)
  useEffect(() => {
    function jumpRandomly() {
      if (mode !== 'floor') return
      doJump(0.6)
    }
    const t = setInterval(jumpRandomly, 8000 + Math.random() * 6000)
    return () => clearInterval(t)
  }, [mode])

  // Sai de veículo (ou voa) do nada — só quando está no chão parado/andando
  useEffect(() => {
    function vehicleRandomly() {
      if (mode !== 'floor') return
      if (Math.random() < 0.55) return // maioria das vezes só continua andando
      const picked = weightedPick(VEHICLES)
      const duration = picked.minMs + Math.random() * (picked.maxMs - picked.minMs)
      setMode(picked.value)
      if (picked.value === 'flying') {
        setTimeout(() => {
          setMode(m => (m === 'flying' ? 'falling' : m))
          setVy(0)
        }, duration)
      } else {
        setTimeout(() => setMode(m => (m === picked.value ? 'floor' : m)), duration)
      }
    }
    const t = setInterval(vehicleRandomly, (14000 + Math.random() * 9000) * freqMult)
    return () => clearInterval(t)
  }, [mode, freqMult])

  // Troca de acessório aleatoriamente de tempos em tempos
  useEffect(() => {
    function swapAccessory() {
      const pool = [
        ...ACCESSORIES,
        ...getSeasonalAccessories(),
        ...MILESTONE_ACCESSORIES.filter(m => unlocked[m.value]),
      ]
      setAccessory(weightedPick(pool).value)
    }
    const t = setInterval(swapAccessory, (45000 + Math.random() * 45000) * freqMult)
    return () => clearInterval(t)
  }, [freqMult, unlocked])

  // Dorme raramente — só quando parado no chão. Não acorda sozinho, só ao toque.
  useEffect(() => {
    function sleepRandomly() {
      if (mode !== 'floor') return
      if (Math.random() < 0.04) {
        setMode('sleeping')
        setWalking(false)
      }
    }
    const t = setInterval(sleepRandomly, 30000)
    return () => clearInterval(t)
  }, [mode])

  // Reage a notificações novas (sucesso comemora, erro fica preocupado) — a
  // central de notificações e os toasts vêm da mesma fonte, então isso já
  // cobre tanto "reagir a eventos do sistema" quanto "reagir ao sino".
  useEffect(() => {
    if (!notifications || notifications.length === 0) return
    const latest = notifications[0]
    // notifications começa vazio a cada carregamento de página (não é
    // persistido) — então a primeira notificação já é sempre uma de verdade.
    if (latest.id === lastNotifIdRef.current) return
    lastNotifIdRef.current = latest.id

    if (['dragging', 'pingpong', 'dodge', 'reaction', 'sleeping'].includes(modeRef.current)) return

    if (latest.type === 'ok') {
      setReaction('excited')
      doJump()
    } else if (latest.type === 'err') {
      setReaction('worried')
    } else {
      setReaction('curious')
    }
    setTimeout(() => setReaction(null), 1400)
  }, [notifications])

  // Desbloqueia acessórios de marco (mensagens enviadas no total) — checa de
  // tempos em tempos, sem pressa, é só cosmético. Uma vez desbloqueado, fica
  // valendo pra sempre neste navegador, mesmo que o total mude depois.
  useEffect(() => {
    async function checkMilestones() {
      const toCheck = MILESTONE_ACCESSORIES.filter(m => !unlocked[m.value])
      if (toCheck.length === 0) return
      try {
        const d = await api.getDashboard()
        const total = d?.totalSentAllTime || 0
        const newlyUnlocked = toCheck.filter(m => total >= m.threshold)
        if (newlyUnlocked.length === 0) return
        setUnlocked(prev => {
          const next = { ...prev }
          newlyUnlocked.forEach(m => { next[m.value] = true })
          saveUnlocked(next)
          return next
        })
        // Comemora o desbloqueio mais "alto" entre os que acabaram de abrir
        setReaction('proud')
        doJump()
        setTimeout(() => setReaction(null), 1800)
      } catch { /* cosmético — falha silenciosa, tenta de novo no próximo ciclo */ }
    }
    checkMilestones()
    const t = setInterval(checkMilestones, 2 * 60 * 1000)
    return () => clearInterval(t)
  }, [unlocked])

  // Gesto de rebater no ping-pong: sincronizado com o instante exato da
  // colisão da bolinha com a raquete de cima (o próprio DeskPet).
  function triggerPaddleHit() {
    setPaddleHit(true)
    setPaddleHitId(id => id + 1)
    if (paddleHitTimerRef.current) clearTimeout(paddleHitTimerRef.current)
    paddleHitTimerRef.current = setTimeout(() => setPaddleHit(false), 220)
  }

  // Dispara um pulo — às vezes parado (pulinho no lugar), às vezes um salto
  // pra frente na direção em que já está olhando, com distância e duração
  // levemente variadas a cada vez pra não parecer sempre o mesmo movimento.
  function doJump(forwardChance = 0) {
    const duration = 360 + Math.random() * 140
    if (forwardChance > 0 && modeRef.current === 'floor' && walkingRef.current && Math.random() < forwardChance) {
      const distance = (36 + Math.random() * 70) * dirRef.current
      hopRef.current = { startX: posRef.current?.x ?? 0, distance, startTime: performance.now(), duration }
    } else {
      hopRef.current = null
    }
    setJumping(true)
    setTimeout(() => setJumping(false), duration)
  }

  function handleClick() {
    if (mode === 'dragging' || mode === 'pingpong' || mode === 'dodge' || mode === 'reaction') return
    if (mode === 'sleeping') {
      setMode('floor')
      setWalking(true)
      setDir(Math.random() < 0.5 ? 1 : -1)
      setReaction('curious')
      setTimeout(() => setReaction(null), 1400)
      return
    }
    const r = REACTIONS[Math.floor(Math.random() * REACTIONS.length)]
    setReaction(r)
    setTimeout(() => setReaction(null), 1400)
    doJump(0.55)
  }

  function startPingpong() {
    const w = window.innerWidth, h = window.innerHeight
    setBall({
      x: w / 2, y: h / 2,
      vx: (Math.random() < 0.5 ? -1 : 1) * ppDiff.baseSpeed,
      vy: -ppDiff.baseSpeed,
    })
    ppScoreRef.current = 0
    setPpScore(0)
    paddleXRef.current = w / 2
    setPaddleX(w / 2)
    setMode('pingpong')
    setWalking(true)
  }

  function startDodge() {
    setObstacles([])
    obstacleIdRef.current = 0
    dodgeStartRef.current = performance.now()
    setDodgeScore(0)
    paddleXRef.current = posRef.current ? posRef.current.x + 20 : window.innerWidth / 2
    setPaddleX(paddleXRef.current)
    setMode('dodge')
    setWalking(true)
  }

  function exitDodge() {
    setObstacles([])
    setMode('floor')
    setWalking(true)
  }

  // Sorteia posição e tamanho de uma nova bolinha e arma o "miss" automático
  // pro momento em que o anel de aproximação fechar de vez sem ter sido
  // clicada. Cada acerto chama de novo com o combo maior — bolinha menor e
  // fechando mais rápido, ficando progressivamente mais difícil.
  function spawnOsuTarget(combo) {
    const w = window.innerWidth, h = window.innerHeight
    const size = Math.max(14, 26 - combo * 0.3)
    const duration = Math.max(430, 1400 - combo * 35)
    const marginX = 50, marginTop = 90, marginBottom = 70
    const x = marginX + Math.random() * Math.max(1, w - marginX * 2)
    const y = marginTop + Math.random() * Math.max(1, h - marginTop - marginBottom)
    const id = osuTargetIdRef.current++
    setOsuTarget({ id, x, y, size, duration })
    if (osuMissTimeoutRef.current) clearTimeout(osuMissTimeoutRef.current)
    osuMissTimeoutRef.current = setTimeout(missOsu, duration)
  }

  function startOsu() {
    setMode('reaction')
    setWalking(false)
    setOsuCombo(0)
    osuComboRef.current = 0
    spawnOsuTarget(0)
  }

  function exitOsu() {
    if (osuMissTimeoutRef.current) clearTimeout(osuMissTimeoutRef.current)
    setOsuTarget(null)
    setMode('floor')
    setWalking(true)
  }

  // Deixou a bolinha fechar sem clicar — fim de rodada, salva recorde de combo.
  function missOsu() {
    const combo = osuComboRef.current
    setOsuBest(prevBest => {
      if (combo > prevBest) {
        try { localStorage.setItem('dispops:osu-best', String(combo)) } catch {}
        api.submitOsuScore(combo)
          .then(() => api.getOsuLeaderboard())
          .then(d => setOsuLeaderboard(d.leaderboard || []))
          .catch(() => {})
        return combo
      }
      return prevBest
    })
    setOsuTarget(null)
    setMode('floor')
    setWalking(true)
    setReaction('worried')
    setTimeout(() => setReaction(null), 1400)
  }

  // Clique em qualquer ponto da tela durante o modo — acerta só se cair
  // dentro do raio da bolinha atual; clique fora dela não penaliza.
  function handleOsuClick(e) {
    if (!osuTarget) return
    const dx = e.clientX - osuTarget.x
    const dy = e.clientY - osuTarget.y
    if (Math.hypot(dx, dy) > osuTarget.size) return
    if (osuMissTimeoutRef.current) clearTimeout(osuMissTimeoutRef.current)
    const nextCombo = osuComboRef.current + 1
    osuComboRef.current = nextCombo
    setOsuCombo(nextCombo)
    spawnOsuTarget(nextCombo)
  }

  // Encerra o minigame em andamento, seja ele qual for — usado pelo botão
  // "encerrar" (sempre visível, em posição fixa na tela) e pelo duplo-clique.
  function endCurrentGame() {
    if (mode === 'pingpong') { setBall(null); setMode('floor'); setWalking(true); ppScoreRef.current = 0; setPpScore(0); return }
    if (mode === 'dodge') { exitDodge(); return }
    if (mode === 'reaction') { exitOsu(); return }
  }

  function handleDoubleClick() {
    // Só bloqueia se o mouse ainda estiver segurando o pet (arrastando de verdade).
    // "falling"/"thrown" quase sempre está presente aqui por causa do próprio
    // mousedown do primeiro clique do duplo-clique (ele já solta uma queda rápida) —
    // não é motivo pra travar o início do jogo.
    if (mode === 'dragging' || mode === 'sleeping') return
    if (sinucaOpen) return

    // Duplo-clique no bichinho (pequeno e em movimento, difícil de acertar de
    // novo pra encerrar) só abre o menu de seleção — encerrar sempre é feito
    // pelo botão fixo na tela, não por outro duplo-clique.
    if (mode === 'pingpong' || mode === 'dodge' || mode === 'reaction') return

    setGameMenuOpen(true)
  }

  function handleMouseDown(e) {
    e.preventDefault()
    if (!pos) return
    // Não inicia arrasto durante minigames nem enquanto dorme — senão o
    // próprio mousedown do duplo-clique (pra trocar/sair de jogo) tira o pet
    // do modo do jogo bem no meio do gesto, antes do dblclick ser avaliado.
    if (mode === 'sleeping' || mode === 'pingpong' || mode === 'dodge' || mode === 'reaction') return
    setMode('dragging')
    setWalking(false)
    const rect = e.currentTarget.getBoundingClientRect()
    dragOffset.current = { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  useEffect(() => {
    if (mode !== 'dragging') return
    dragSamplesRef.current = []
    function onMove(e) {
      const now = performance.now()
      dragSamplesRef.current.push({ x: e.clientX, y: e.clientY, t: now })
      // mantém só as amostras dos últimos ~120ms, o suficiente pra capturar o "flick" final
      dragSamplesRef.current = dragSamplesRef.current.filter(s => now - s.t <= 120)
      setPos({ x: e.clientX - dragOffset.current.x, y: e.clientY - dragOffset.current.y })
    }
    function onUp() {
      const samples = dragSamplesRef.current
      let vx = 0, vy = 0
      if (samples.length >= 2) {
        const first = samples[0]
        const last  = samples[samples.length - 1]
        const dt = last.t - first.t
        if (dt > 0) {
          vx = (last.x - first.x) / dt
          vy = (last.y - first.y) / dt
        }
      }
      // Teto bem mais alto — um flick real de mouse costuma passar de 2-3px/ms.
      // Com teto baixo, jogadas fracas e fortes ficavam quase idênticas (ambas
      // "cortadas" no mesmo limite). Agora a diferença de força realmente aparece.
      const MAX_SPEED = 2.6
      const clamp = v => Math.max(-MAX_SPEED, Math.min(MAX_SPEED, v))
      const speed = Math.hypot(vx, vy)

      if (speed > 0.1) {
        // Flick de verdade — arremessa com física de quique/desaceleração,
        // proporcional à força real do gesto
        throwVelRef.current = { vx: clamp(vx), vy: clamp(vy) }
        setMode('thrown')
        setWalking(true)
      } else {
        // Soltou parado — cai reto no chão, comportamento de antes
        setMode('falling')
        setVy(0)
        setWalking(true)
      }
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [mode])

  // Rastreia o mouse durante o pingue-pongue (raquete do jogador) e a esquiva
  // (controla o pet no chão) — mesmo mecanismo de mouse-tracking pros dois.
  useEffect(() => {
    if (mode !== 'pingpong' && mode !== 'dodge') return
    function onMove(e) {
      paddleXRef.current = e.clientX
      setPaddleX(e.clientX)
    }
    window.addEventListener('mousemove', onMove)
    return () => window.removeEventListener('mousemove', onMove)
  }, [mode])

  if (!pos) return null

  // Skin dourada: desbloqueada junto com o troféu (marco de 10.000 envios) —
  // reaproveita o mesmo sistema de desbloqueio dos acessórios de marco.
  const petColor = unlocked.trophy ? '#facc15' : '#3b82f6'

  const isAirborne = mode === 'dragging' || mode === 'falling' || mode === 'thrown'
  const isSleeping = mode === 'sleeping'
  const isPlayingPingpong = mode === 'pingpong'
  const isPlayingDodge = mode === 'dodge'
  const isPlayingReaction = mode === 'reaction'
  const isRiding = isVehicleMode(mode)
  const isFlying = mode === 'flying'
  const isSwinging = mode === 'swinging'
  // Rotação visual conforme a parede/teto em que está andando
  const rotation = mode === 'wallLeft' ? 90 : mode === 'wallRight' ? -90 : mode === 'ceiling' ? 180 : 0
  // scaleX aplicado no eixo de movimento local (antes da rotação) para não inverter o texto do balão
  const flip = mode === 'thrown' ? (throwVelRef.current.vx >= 0 ? 1 : -1) : dir
  // Ao rotacionar 90/-90/180, o sprite fica "de costas" pro movimento — corrige com scaleY extra
  const flipY = 1
  const tilt = mode === 'skating' ? -6 : mode === 'scootering' ? -8 : mode === 'cart' ? -4 : mode === 'biking' ? -3 : 0
  const isWalkingInPlace = !isAirborne && !isRiding && !isFlying && !isSwinging && !isPlayingPingpong && !isPlayingReaction && walking && !jumping
  // Squash-and-stretch no pulo (prioridade), rebatida no ping-pong, balanço leve de corpo enquanto anda — nunca dois juntos.
  const bodyAnimClass = jumping ? 'dp-jump' : (isPlayingPingpong && paddleHit) ? 'dp-paddle-hit' : (isWalkingInPlace ? 'dp-walk-bob' : '')
  // Expressão facial atual — substitui as reações em emoji por olhos/boca desenhados.
  // Durante a corrida de reação o pet fica "de olho" na tela, atento às bolinhas.
  const face = isPlayingReaction ? { eye: 'wide', mouth: 'neutral' } : getFaceExpression(reaction)

  return (
    <>
      {isPlayingPingpong && ball && (
        <>
          <svg style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: 9998 }}>
            {/* Linha guia da raquete do jogador */}
            <line
              x1={(paddleX ?? window.innerWidth / 2) - 24} y1={window.innerHeight - 26}
              x2={(paddleX ?? window.innerWidth / 2) + 24} y2={window.innerHeight - 26}
              stroke="#3b82f6" strokeWidth="4" strokeLinecap="round" opacity="0.8"
            />
            {/* Bolinha */}
            <circle cx={ball.x} cy={ball.y} r="6" fill="#3b82f6">
              <animate attributeName="opacity" values="1;0.7;1" dur="0.6s" repeatCount="indefinite" />
            </circle>
          </svg>
          <div style={{
            position: 'fixed', top: 12, left: '50%', transform: 'translateX(-50%)',
            zIndex: 9998, pointerEvents: 'none', textAlign: 'center',
            fontFamily: 'monospace', color: '#3b82f6', textShadow: '0 0 8px rgba(59,130,246,0.6)',
          }}>
            <div style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.2 }}>{ppScore}</div>
            <div style={{ fontSize: 10, opacity: 0.75 }}>seu recorde: {ppBest}</div>
            {leaderboard[0] && (
              <div style={{ fontSize: 10, opacity: 0.75 }}>
                🏆 {leaderboard[0].operator_name}: {leaderboard[0].best_score}
              </div>
            )}
          </div>
        </>
      )}
      {isPlayingDodge && (
        <>
          <svg style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: 9998 }}>
            {obstacles.map(o => (
              <circle key={o.id} cx={o.x} cy={o.y} r={o.size / 2} fill="#ef4444" opacity="0.9" />
            ))}
          </svg>
          <div style={{
            position: 'fixed', top: 12, left: '50%', transform: 'translateX(-50%)',
            zIndex: 9998, pointerEvents: 'none', textAlign: 'center',
            fontFamily: 'monospace', color: '#ef4444', textShadow: '0 0 8px rgba(239,68,68,0.6)',
          }}>
            <div style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.2 }}>{(dodgeScore / 1000).toFixed(1)}s</div>
            <div style={{ fontSize: 10, opacity: 0.75 }}>seu recorde: {(dodgeBest / 1000).toFixed(1)}s</div>
            {dodgeLeaderboard[0] && (
              <div style={{ fontSize: 10, opacity: 0.75 }}>
                🏆 {dodgeLeaderboard[0].operator_name}: {(dodgeLeaderboard[0].best_score / 1000).toFixed(1)}s
              </div>
            )}
          </div>
        </>
      )}
      {isPlayingReaction && (
        <div
          onClick={handleOsuClick}
          style={{ position: 'fixed', inset: 0, zIndex: 9990, cursor: 'pointer' }}
        >
          {osuTarget && (
            <svg
              key={osuTarget.id}
              style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: 9991 }}
            >
              <circle cx={osuTarget.x} cy={osuTarget.y} r={osuTarget.size} fill="rgba(236,72,153,0.18)" stroke="#ec4899" strokeWidth="2" />
              {/* Anel de aproximação: começa grande e fecha até o tamanho da bolinha — clique antes dele terminar de fechar */}
              <circle
                className="dp-osu-approach"
                cx={osuTarget.x} cy={osuTarget.y} r={osuTarget.size}
                fill="none" stroke="#ec4899" strokeWidth="2" opacity="0.8"
                style={{ transformOrigin: `${osuTarget.x}px ${osuTarget.y}px`, animationDuration: `${osuTarget.duration}ms` }}
              />
            </svg>
          )}
          <div style={{
            position: 'fixed', top: 12, left: '50%', transform: 'translateX(-50%)',
            zIndex: 9998, pointerEvents: 'none', textAlign: 'center',
            fontFamily: 'monospace', color: '#ec4899', textShadow: '0 0 8px rgba(236,72,153,0.6)',
          }}>
            <div style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.2 }}>{osuCombo}</div>
            <div style={{ fontSize: 10, opacity: 0.75 }}>seu recorde: {osuBest}</div>
            {osuLeaderboard[0] && (
              <div style={{ fontSize: 10, opacity: 0.75 }}>
                🏆 {osuLeaderboard[0].operator_name}: {osuLeaderboard[0].best_score}
              </div>
            )}
          </div>
        </div>
      )}
      {(isPlayingPingpong || isPlayingDodge || isPlayingReaction) && (
        <button
          onClick={endCurrentGame}
          title="Encerrar minigame"
          style={{
            position: 'fixed', top: 12, right: 16, zIndex: 10000,
            background: 'rgba(11,14,26,0.9)',
            border: `1px solid ${isPlayingDodge ? '#ef4444' : isPlayingReaction ? '#ec4899' : '#3b82f6'}`,
            color: isPlayingDodge ? '#ef4444' : isPlayingReaction ? '#ec4899' : '#3b82f6',
            borderRadius: 8, padding: '5px 12px', fontSize: 12, fontFamily: 'monospace',
            fontWeight: 700, cursor: 'pointer',
          }}
        >
          ✕ encerrar
        </button>
      )}
      {gameMenuOpen && (
        <div
          onClick={() => setGameMenuOpen(false)}
          style={{
            position: 'fixed', inset: 0, zIndex: 10001,
            background: 'rgba(0,0,0,0.4)',
            display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: 120,
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              background: '#0b0e1a', border: '1px solid #3b82f6', borderRadius: 12,
              padding: 16, display: 'flex', flexDirection: 'column', gap: 8, minWidth: 220,
              fontFamily: 'monospace', boxShadow: '0 8px 28px rgba(0,0,0,0.55)',
            }}
          >
            <div style={{ fontSize: 12, color: '#94a3b8', textAlign: 'center', marginBottom: 4 }}>
              escolha um minigame
            </div>
            <button
              onClick={() => { setGameMenuOpen(false); startPingpong() }}
              style={{ background: 'transparent', border: '1px solid #3b82f6', color: '#3b82f6', borderRadius: 8, padding: '8px 12px', fontFamily: 'monospace', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
            >
              Ping-pong
            </button>
            <button
              onClick={() => { setGameMenuOpen(false); startDodge() }}
              style={{ background: 'transparent', border: '1px solid #ef4444', color: '#ef4444', borderRadius: 8, padding: '8px 12px', fontFamily: 'monospace', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
            >
              Esquiva
            </button>
            <button
              onClick={() => { setGameMenuOpen(false); startOsu() }}
              style={{ background: 'transparent', border: '1px solid #facc15', color: '#facc15', borderRadius: 8, padding: '8px 12px', fontFamily: 'monospace', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
            >
              Corrida de reação
            </button>
            <button
              onClick={() => { setGameMenuOpen(false); setSinucaOpen(true) }}
              style={{ background: 'transparent', border: '1px solid #22c55e', color: '#22c55e', borderRadius: 8, padding: '8px 12px', fontFamily: 'monospace', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
            >
              Sinuca
            </button>
            <button
              onClick={() => setGameMenuOpen(false)}
              style={{ background: 'transparent', border: '1px solid #475569', color: '#94a3b8', borderRadius: 8, padding: '6px 12px', fontFamily: 'monospace', fontSize: 12, cursor: 'pointer', marginTop: 4 }}
            >
              Cancelar
            </button>
          </div>
        </div>
      )}
      {sinucaOpen && <SinucaGame onClose={() => setSinucaOpen(false)} />}
      {isSwinging && swingRef.current && (
        <svg style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: 9998 }}>
          <circle cx={(swingRef.current.startX + swingRef.current.targetX) / 2 + 20} cy={15} r="3" fill="#3b82f6" />
          <line
            x1={(swingRef.current.startX + swingRef.current.targetX) / 2 + 20}
            y1={15}
            x2={pos.x + 20}
            y2={pos.y + 17}
            stroke="#3b82f6"
            strokeWidth="1.5"
            strokeDasharray="4 3"
          />
        </svg>
      )}
      <div
        style={{
          position: 'fixed',
          top: pos.y,
          left: pos.x,
          width: 40,
          height: 34,
          zIndex: 9999,
          pointerEvents: 'none',
          transform: `rotate(${rotation}deg)`,
          transition: mode === 'dragging' ? 'none' : 'transform 0.25s ease-out',
        }}
      >
        <div
          onClick={handleClick}
          onDoubleClick={handleDoubleClick}
          onMouseDown={handleMouseDown}
          title="clique ou arraste"
          style={{
            width: '100%', height: '100%',
            cursor: mode === 'dragging' ? 'grabbing' : 'grab',
            pointerEvents: 'auto',
            transform: `scaleX(${flip}) scaleY(${flipY}) rotate(${tilt}deg)`,
            transition: mode === 'dragging' ? 'none' : 'transform 0.18s ease-out',
          }}
        >
          {dizzy && (
            <div style={{
              position: 'absolute', top: -22, left: '50%',
              transform: `translateX(-50%) scaleX(${flip})`,
              fontSize: 14, animation: 'dpSpin 1.2s linear',
            }}>💫</div>
          )}
          {isFlying && (
            <div style={{
              position: 'absolute', top: 4, left: '50%',
              transform: `translateX(-50%) scaleX(${flip})`,
              fontSize: 12,
            }}>💨</div>
          )}
          {isSleeping && (
            <div style={{
              position: 'absolute', top: -20, left: '50%',
              transform: `translateX(-50%) scaleX(${flip})`,
              fontSize: 13, animation: 'dpZzz 2.4s ease-in-out infinite',
            }}>💤</div>
          )}
          {reaction === 'text' && (
            <div style={{
              position: 'absolute', top: -30, left: '50%',
              transform: `translateX(-50%) scaleX(${flip}) rotate(${-rotation}deg)`,
              animation: 'dpPop 1.4s ease-out',
            }}>
              <div style={{
                transform: `scaleX(${flip})`,
                fontSize: 12, fontWeight: 700,
                color: '#3b82f6', background: '#0b0e1a',
                border: '1px solid #3b82f6',
                borderRadius: 6, padding: '3px 7px',
                whiteSpace: 'nowrap',
              }}>
                Trampo forte sem pino
              </div>
            </div>
          )}

          <div className={bodyAnimClass} style={{ transformOrigin: '50% 100%' }}>
          <svg viewBox="0 0 40 34" width="40" height="34" style={{ overflow: 'visible' }}>
            {/* ── Veículos (desenhados atrás do corpo) ── */}
            {mode === 'skating' && (
              <g>
                <rect x="2" y="30" width="36" height="3" rx="1.5" fill="#0f1424" stroke={petColor} strokeWidth="1" />
                <circle cx="9"  cy="34" r="2.4" fill={petColor} />
                <circle cx="31" cy="34" r="2.4" fill={petColor} />
              </g>
            )}
            {mode === 'scootering' && (
              <g>
                <rect x="4" y="29" width="28" height="3" rx="1.5" fill="#0f1424" stroke={petColor} strokeWidth="1" />
                <line x1="6" y1="29" x2="6" y2="10" stroke={petColor} strokeWidth="2" />
                <line x1="1" y1="9" x2="11" y2="9" stroke={petColor} strokeWidth="2" strokeLinecap="round" />
                <circle cx="8"  cy="34" r="2.6" fill={petColor} />
                <circle cx="30" cy="34" r="2.6" fill={petColor} />
              </g>
            )}
            {mode === 'biking' && (
              <g>
                <circle cx="8"  cy="30" r="6" fill="none" stroke={petColor} strokeWidth="2" />
                <circle cx="32" cy="30" r="6" fill="none" stroke={petColor} strokeWidth="2" />
                <line x1="8" y1="30" x2="20" y2="18" stroke={petColor} strokeWidth="2" />
                <line x1="32" y1="30" x2="20" y2="18" stroke={petColor} strokeWidth="2" />
                <line x1="20" y1="18" x2="20" y2="30" stroke={petColor} strokeWidth="2" />
              </g>
            )}
            {mode === 'cart' && (
              <g>
                <rect x="1" y="24" width="38" height="8" rx="2" fill="#0f1424" stroke={petColor} strokeWidth="1.5" />
                <circle cx="8"  cy="34" r="2.6" fill={petColor} />
                <circle cx="32" cy="34" r="2.6" fill={petColor} />
              </g>
            )}

            <rect className={isWalkingInPlace ? 'dp-leg dp-leg-a' : (isAirborne ? 'dp-leg dp-leg-panic-a' : '')} x="10" y="24" width="5" height="8" rx="2" fill={petColor} />
            <rect className={isWalkingInPlace ? 'dp-leg dp-leg-b' : (isAirborne ? 'dp-leg dp-leg-panic-b' : '')} x="25" y="24" width="5" height="8" rx="2" fill={petColor} />
            <rect x="4" y="8" width="32" height="20" rx="9" fill="#1a1f36" stroke={petColor} strokeWidth="1.5" />
            <line x1="20" y1="8" x2="20" y2="2" stroke="#1a1f36" strokeWidth="2" strokeLinecap="round" />
            <circle cx="20" cy="2" r="2.4" fill={petColor} className="dp-blink" />
            <circle cx="7" cy="18" r="2.2" fill={petColor} opacity="0.7" />

            {/* ── Olho: muda de forma conforme a expressão da reação atual ── */}
            {(face.eye === 'normal' || face.eye === 'wide') && (
              <>
                <circle cx="27" cy="17" r={face.eye === 'wide' ? 3.6 : 3.2} fill="#fff" />
                <circle cx="28" cy="17" r={face.eye === 'wide' ? 1.9 : 1.6} fill={petColor} />
              </>
            )}
            {face.eye === 'happy' && (
              <path d="M24 17.5 Q27 14 30 17.5" fill="none" stroke={petColor} strokeWidth="1.6" strokeLinecap="round" />
            )}
            {face.eye === 'sad' && (
              <>
                <line x1="24" y1="14.5" x2="29.5" y2="13.2" stroke={petColor} strokeWidth="1.3" strokeLinecap="round" />
                <path d="M24.5 17.8 Q27 20.3 29.5 17.8" fill="none" stroke={petColor} strokeWidth="1.6" strokeLinecap="round" />
              </>
            )}

            {/* ── Boca: acompanha a expressão junto com o olho ── */}
            {face.mouth === 'neutral' && (
              <path d="M23 21.5 Q25.5 22.6 28 21.3" stroke={petColor} strokeWidth="1" fill="none" strokeLinecap="round" opacity="0.55" />
            )}
            {face.mouth === 'smile' && (
              <path d="M22.5 21 Q25.5 24.5 28.5 20.8" stroke={petColor} strokeWidth="1.3" fill="none" strokeLinecap="round" />
            )}
            {face.mouth === 'smileBig' && (
              <path d="M21.5 20.5 Q25.5 26.5 29.5 20.3 Q25.5 23.3 21.5 20.5" fill={petColor} opacity="0.9" />
            )}
            {face.mouth === 'frown' && (
              <path d="M22.5 23.2 Q25.5 20.2 28.5 23" stroke={petColor} strokeWidth="1.3" fill="none" strokeLinecap="round" />
            )}
            {face.mouth === 'o' && (
              <circle cx="25.5" cy="21.8" r="1.5" fill={petColor} opacity="0.85" />
            )}
            {face.sparkle && (
              <g opacity="0.9">
                <circle cx="33" cy="6" r="1" fill="#facc15" />
                <circle cx="30" cy="2" r="0.8" fill="#facc15" />
                <circle cx="35" cy="10" r="0.7" fill="#facc15" />
              </g>
            )}

            {/* ── Raquete: só aparece durante o ping-pong, rebate no instante do contato ── */}
            {isPlayingPingpong && (
              <>
                <g className={`dp-paddle${paddleHit ? ' dp-paddle-swing' : ''}`}>
                  <rect x="28" y="12" width="3" height="9" rx="1.5" fill={petColor} />
                  <ellipse cx="29.5" cy="10.5" rx="4" ry="2.6" fill={petColor} opacity="0.85" />
                </g>
                {/* Flash de impacto no instante da rebatida — sem isso o gesto é sutil
                    demais no tamanho real do pet pra notar a olho nu. */}
                {paddleHit && <circle key={paddleHitId} className="dp-paddle-flash" cx="29.5" cy="10.5" r="2" fill="none" stroke="#93c5fd" strokeWidth="1.5" />}
              </>
            )}

            {/* ── Acessórios ── */}
            {accessory === 'cap' && (
              <g>
                <path d="M6 8 Q20 -2 34 8 L34 11 L6 11 Z" fill="#e63946" />
                <rect x="2" y="9" width="10" height="3" rx="1.5" fill="#e63946" />
              </g>
            )}
            {accessory === 'scarf' && (
              <g>
                <rect x="8" y="22" width="24" height="4" rx="2" fill="#e63946" />
                <rect x="10" y="25" width="4" height="8" rx="1.5" fill="#e63946" />
              </g>
            )}
            {accessory === 'sunglasses' && (
              <g>
                <ellipse cx="24" cy="17" rx="5.5" ry="3.4" fill="#0b0e1a" stroke="#111" strokeWidth="0.5" />
                <ellipse cx="33" cy="17" rx="2.5" ry="3.2" fill="#0b0e1a" />
                <line x1="18.5" y1="16" x2="30" y2="16" stroke="#0b0e1a" strokeWidth="1.4" />
              </g>
            )}
            {accessory === 'tie' && (
              <g>
                <path d="M19 22 L22 22 L21.5 28 L20.5 30 L19.5 28 Z" fill="#e63946" />
              </g>
            )}
            {accessory === 'crown' && (
              <g>
                <path d="M8 6 L12 -1 L16 4 L20 -2 L24 4 L28 -1 L32 6 Z" fill="#facc15" stroke="#ca8a04" strokeWidth="0.5" />
              </g>
            )}
            {accessory === 'headphones' && (
              <g>
                <path d="M6 10 Q20 -6 34 10" fill="none" stroke="#e63946" strokeWidth="2.2" />
                <rect x="2" y="9"  width="6" height="9" rx="2.5" fill="#e63946" />
                <rect x="32" y="9" width="6" height="9" rx="2.5" fill="#e63946" />
              </g>
            )}
            {accessory === 'backpack' && (
              <g>
                <rect x="0" y="11" width="7" height="14" rx="3" fill="#e63946" />
                <rect x="1.5" y="14" width="4" height="3" rx="1" fill="#0b0e1a" />
              </g>
            )}
            {accessory === 'santa' && (
              <g>
                <path d="M6 8 Q20 -4 32 6 L34 10 L6 11 Z" fill="#e63946" />
                <rect x="4" y="8" width="30" height="3.5" rx="1.5" fill="#fff" />
                <circle cx="33" cy="4" r="3" fill="#fff" />
              </g>
            )}
            {accessory === 'junina' && (
              <g>
                <ellipse cx="20" cy="10" rx="19" ry="3.5" fill="#d4a017" stroke="#a3760f" strokeWidth="0.5" />
                <path d="M11 10 Q20 -3 29 10 Z" fill="#e2b53a" stroke="#a3760f" strokeWidth="0.5" />
                <rect x="11" y="7.5" width="18" height="2.6" fill="#e63946" />
              </g>
            )}
            {accessory === 'medal' && (
              <g>
                <path d="M17 22 L20 30 L23 22 Z" fill="#e63946" />
                <circle cx="20" cy="24" r="5.5" fill="#facc15" stroke="#ca8a04" strokeWidth="1" />
                <circle cx="20" cy="24" r="2.4" fill="#ca8a04" />
              </g>
            )}
            {accessory === 'trophy' && (
              <g>
                <path d="M15 20 h10 l-1.5 8 a4 4 0 0 1 -7 0 Z" fill="#facc15" stroke="#ca8a04" strokeWidth="0.6" />
                <rect x="17.5" y="28" width="5" height="2.5" fill="#ca8a04" />
                <rect x="15" y="30.2" width="10" height="2" rx="1" fill="#ca8a04" />
                <path d="M15 20.5 q-4 0 -3 5" fill="none" stroke="#ca8a04" strokeWidth="1.3" />
                <path d="M25 20.5 q4 0 3 5" fill="none" stroke="#ca8a04" strokeWidth="1.3" />
              </g>
            )}
          </svg>
          </div>
        </div>

        <style>{`
          .dp-leg { transform-origin: center top; }
          .dp-leg-a { animation: dpLegA 0.3s infinite ease-in-out; }
          .dp-leg-b { animation: dpLegB 0.3s infinite ease-in-out; }
          @keyframes dpLegA { 0%,100% { transform: rotate(18deg); } 50% { transform: rotate(-18deg); } }
          @keyframes dpLegB { 0%,100% { transform: rotate(-18deg); } 50% { transform: rotate(18deg); } }
          .dp-leg-panic-a { animation: dpPanicA 0.1s infinite ease-in-out; }
          .dp-leg-panic-b { animation: dpPanicB 0.1s infinite ease-in-out; }
          @keyframes dpPanicA { 0%,100% { transform: rotate(35deg); } 50% { transform: rotate(-35deg); } }
          @keyframes dpPanicB { 0%,100% { transform: rotate(-35deg); } 50% { transform: rotate(35deg); } }
          .dp-blink { animation: dpBlink 1s infinite; }
          @keyframes dpBlink { 0%,100% { opacity: 1; } 50% { opacity: 0.35; } }
          @keyframes dpSpin {
            0%   { transform: translateX(-50%) rotate(0deg); }
            100% { transform: translateX(-50%) rotate(360deg); }
          }
          @keyframes dpPop {
            0%   { opacity: 0; transform: translateX(-50%) translateY(4px) scale(0.6); }
            15%  { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); }
            85%  { opacity: 1; }
            100% { opacity: 0; transform: translateX(-50%) translateY(-6px) scale(0.9); }
          }
          @keyframes dpZzz {
            0%, 100% { opacity: 0.4; transform: translateX(-50%) translateY(0); }
            50%      { opacity: 1;   transform: translateX(-50%) translateY(-5px); }
          }
          /* Squash-and-stretch no pulo: agacha antes de subir, estica no ar, achata ao aterrissar */
          .dp-jump { animation: dpJumpArc 0.4s cubic-bezier(.33,1,.68,1) both; }
          @keyframes dpJumpArc {
            0%   { transform: translateY(0)     scaleY(0.82) scaleX(1.12); }
            20%  { transform: translateY(-14px) scaleY(1.18) scaleX(0.9); }
            55%  { transform: translateY(-14px) scaleY(1.05) scaleX(0.97); }
            80%  { transform: translateY(-2px)  scaleY(0.85) scaleX(1.1); }
            100% { transform: translateY(0)      scaleY(1)    scaleX(1); }
          }
          /* Leve balanço de corpo enquanto anda, no mesmo ritmo das pernas (0.3s) */
          .dp-walk-bob { animation: dpWalkBob 0.3s infinite ease-in-out; }
          @keyframes dpWalkBob {
            0%, 100% { transform: translateY(0)     scaleY(1); }
            50%      { transform: translateY(-1.5px) scaleY(1.02); }
          }
          /* Raquete de ping-pong: parada em repouso, rebate rápido no instante do contato com a bolinha.
             Ângulo maior e duração um pouco mais longa que o original — no tamanho real do pet (40x34px)
             o gesto sutil de antes praticamente não dava pra notar a olho nu. */
          .dp-paddle { transform-origin: 29.5px 20px; }
          .dp-paddle-swing { animation: dpPaddleSwing 0.22s ease-out; }
          @keyframes dpPaddleSwing {
            0%   { transform: rotate(0deg); }
            35%  { transform: rotate(-58deg); }
            100% { transform: rotate(0deg); }
          }
          /* Anel de impacto que expande e some no instante exato da rebatida — reforça visualmente o gesto */
          .dp-paddle-flash { animation: dpPaddleFlash 0.22s ease-out both; }
          @keyframes dpPaddleFlash {
            0%   { r: 1.5; opacity: 1; stroke-width: 2; }
            100% { r: 7;   opacity: 0; stroke-width: 0.5; }
          }
          /* Corpo reage junto com a rebatida — um recuo bem curto, não confundir com o pulo */
          .dp-paddle-hit { animation: dpPaddleHitBody 0.22s ease-out; }
          @keyframes dpPaddleHitBody {
            0%   { transform: scaleY(1)    translateY(0); }
            40%  { transform: scaleY(0.9)  translateY(1px); }
            100% { transform: scaleY(1)    translateY(0); }
          }
          /* Anel de aproximação da corrida de reação (estilo osu!): começa bem maior
             que a bolinha e fecha linearmente até o tamanho dela — clique antes disso. */
          .dp-osu-approach { animation-name: dpOsuApproach; animation-timing-function: linear; animation-fill-mode: both; }
          @keyframes dpOsuApproach {
            0%   { transform: scale(2.6); opacity: 0.9; }
            100% { transform: scale(1);   opacity: 1; }
          }
        `}</style>
      </div>
    </>
  )
}
