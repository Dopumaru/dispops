import { useState, useEffect, useRef } from 'react'

const REACTIONS = ['text', '⚡', '🔥', '👀', '✨', '💪']

export function DeskPet() {
  // pos: coordenadas absolutas em tela (top/left). null = ainda não inicializado
  const [pos, setPos] = useState(null)
  const [dir, setDir] = useState(1) // 1 = direita/baixo, -1 = esquerda/cima (relativo ao eixo de movimento)
  const [mode, setMode] = useState('floor') // floor | wallLeft | wallRight | ceiling | falling | dragging
  const [walking, setWalking] = useState(true)
  const [jumping, setJumping] = useState(false)
  const [vy, setVy] = useState(0)
  const [reaction, setReaction] = useState(null)
  const [dizzy, setDizzy] = useState(false)
  const rafRef = useRef()
  const dragOffset = useRef({ x: 0, y: 0 })
  const modeRef = useRef(mode)
  modeRef.current = mode

  useEffect(() => {
    setPos({ x: 40, y: window.innerHeight - 40 })
  }, [])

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

        if (!walking || dizzy) return prev

        const SPEED = 0.035 * dt
        switch (modeRef.current) {
          case 'floor': {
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

      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafRef.current)
  }, [dir, walking, vy, dizzy])

  // Escorrega da parede/teto às vezes — cai com física até o chão
  useEffect(() => {
    function slipRandomly() {
      if (mode === 'wallLeft' || mode === 'wallRight' || mode === 'ceiling') {
        if (Math.random() < 0.15) { setMode('falling'); setVy(0.15) }
      }
    }
    const t = setInterval(slipRandomly, 7000)
    return () => clearInterval(t)
  }, [mode])

  // Pausa aleatória (só no chão/paredes/teto, não durante queda ou arrasto)
  useEffect(() => {
    function pauseRandomly() {
      if (mode === 'falling' || mode === 'dragging') return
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
      setJumping(true)
      setTimeout(() => setJumping(false), 400)
    }
    const t = setInterval(jumpRandomly, 8000 + Math.random() * 6000)
    return () => clearInterval(t)
  }, [mode])

  function handleClick() {
    if (mode === 'dragging') return
    const r = REACTIONS[Math.floor(Math.random() * REACTIONS.length)]
    setReaction(r)
    setTimeout(() => setReaction(null), 1400)
    setJumping(true)
    setTimeout(() => setJumping(false), 400)
  }

  function handleMouseDown(e) {
    e.preventDefault()
    if (!pos) return
    setMode('dragging')
    setWalking(false)
    const rect = e.currentTarget.getBoundingClientRect()
    dragOffset.current = { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  useEffect(() => {
    if (mode !== 'dragging') return
    function onMove(e) {
      setPos({ x: e.clientX - dragOffset.current.x, y: e.clientY - dragOffset.current.y })
    }
    function onUp() {
      setMode('falling')
      setVy(0)
      setWalking(true)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [mode])

  if (!pos) return null

  const isAirborne = mode === 'dragging' || mode === 'falling'
  // Rotação visual conforme a parede/teto em que está andando
  const rotation = mode === 'wallLeft' ? -90 : mode === 'wallRight' ? 90 : mode === 'ceiling' ? 180 : 0
  // scaleX aplicado no eixo de movimento local (antes da rotação) para não inverter o texto do balão
  const flip = dir
  // Ao rotacionar 90/-90/180, o sprite fica "de costas" pro movimento — corrige com scaleY extra
  const flipY = (mode === 'wallLeft' || mode === 'wallRight' || mode === 'ceiling') ? -1 : 1

  return (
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
        onMouseDown={handleMouseDown}
        title="clique ou arraste"
        style={{
          width: '100%', height: '100%',
          cursor: mode === 'dragging' ? 'grabbing' : 'grab',
          pointerEvents: 'auto',
          transform: `scaleX(${flip}) scaleY(${flipY}) translateY(${jumping ? -14 : 0}px)`,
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
        {reaction && (
          <div style={{
            position: 'absolute', top: -30, left: '50%',
            transform: `translateX(-50%) scaleX(${flip}) rotate(${-rotation}deg)`,
            animation: 'dpPop 1.4s ease-out',
          }}>
            <div style={{
              transform: `scaleX(${flip})`,
              fontSize: reaction === 'text' ? 12 : 16, fontWeight: 700,
              color: '#3b82f6', background: reaction === 'text' ? '#0b0e1a' : 'transparent',
              border: reaction === 'text' ? '1px solid #3b82f6' : 'none',
              borderRadius: 6, padding: reaction === 'text' ? '3px 7px' : 0,
              whiteSpace: 'nowrap',
            }}>
              {reaction === 'text' ? 'Trampo forte sem pino' : reaction}
            </div>
          </div>
        )}

        <svg viewBox="0 0 40 34" width="40" height="34" style={{ overflow: 'visible' }}>
          <rect className={isAirborne ? 'dp-leg dp-leg-panic-a' : (walking && !jumping ? 'dp-leg dp-leg-a' : '')} x="10" y="24" width="5" height="8" rx="2" fill="#3b82f6" />
          <rect className={isAirborne ? 'dp-leg dp-leg-panic-b' : (walking && !jumping ? 'dp-leg dp-leg-b' : '')} x="25" y="24" width="5" height="8" rx="2" fill="#3b82f6" />
          <rect x="4" y="8" width="32" height="20" rx="9" fill="#1a1f36" stroke="#3b82f6" strokeWidth="1.5" />
          <line x1="20" y1="8" x2="20" y2="2" stroke="#1a1f36" strokeWidth="2" strokeLinecap="round" />
          <circle cx="20" cy="2" r="2.4" fill="#3b82f6" className="dp-blink" />
          <circle cx="27" cy="17" r="3.2" fill="#fff" />
          <circle cx="28" cy="17" r="1.6" fill="#3b82f6" />
          <circle cx="7" cy="18" r="2.2" fill="#3b82f6" opacity="0.7" />
        </svg>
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
      `}</style>
    </div>
  )
}
