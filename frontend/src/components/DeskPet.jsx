import { useState, useEffect, useRef } from 'react'

export function DeskPet() {
  const [x, setX] = useState(40)
  const [y, setY] = useState(null) // null = no chão (bottom fixo)
  const [vy, setVy] = useState(0)  // velocidade de queda
  const [dir, setDir] = useState(1)
  const [walking, setWalking] = useState(true)
  const [jumping, setJumping] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [falling, setFalling] = useState(false)
  const [reaction, setReaction] = useState(false)
  const rafRef = useRef()
  const dragOffset = useRef({ x: 0, y: 0 })

  const GROUND = () => window.innerHeight - 40

  // Caminhada + queda física
  useEffect(() => {
    let last = performance.now()
    function tick(now) {
      const dt = now - last
      last = now
      const w = window.innerWidth

      if (dragging) { rafRef.current = requestAnimationFrame(tick); return }

      if (falling) {
        setVy(v => v + 0.0018 * dt)
        setY(prev => {
          const ny = (prev ?? GROUND()) + vy * dt
          if (ny >= GROUND()) {
            setFalling(false)
            setVy(0)
            return null // volta a andar no chão
          }
          return ny
        })
      } else if (walking && y === null) {
        setX(prev => {
          let next = prev + dir * 0.035 * dt
          if (next > w - 60) { setDir(-1); next = w - 60 }
          if (next < 20) { setDir(1); next = 20 }
          return next
        })
      }
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafRef.current)
  }, [dir, walking, dragging, falling, vy, y])

  // Pausa aleatória
  useEffect(() => {
    function pauseRandomly() {
      if (dragging || falling || y !== null) return
      setWalking(false)
      setTimeout(() => setWalking(true), 1500 + Math.random() * 3000)
    }
    const t = setInterval(pauseRandomly, 6000 + Math.random() * 4000)
    return () => clearInterval(t)
  }, [dragging, falling, y])

  // Sobe pelas paredes sozinho (anda até uma borda lateral, sobe, anda no teto, desce)
  useEffect(() => {
    function climbRandomly() {
      if (dragging || falling || jumping) return
      const goLeft = Math.random() < 0.5
      setDir(goLeft ? -1 : 1)
      setX(goLeft ? 20 : window.innerWidth - 60)
    }
    const t = setInterval(climbRandomly, 18000 + Math.random() * 8000)
    return () => clearInterval(t)
  }, [dragging, falling, jumping])

  // Pula às vezes
  useEffect(() => {
    function jumpRandomly() {
      if (dragging || falling) return
      setJumping(true)
      setTimeout(() => setJumping(false), 400)
    }
    const t = setInterval(jumpRandomly, 8000 + Math.random() * 6000)
    return () => clearInterval(t)
  }, [dragging, falling])

  function handleClick() {
    if (dragging) return
    setReaction(true)
    setTimeout(() => setReaction(false), 1400)
    setJumping(true)
    setTimeout(() => setJumping(false), 400)
  }

  function handleMouseDown(e) {
    e.preventDefault()
    setDragging(true)
    setWalking(false)
    setFalling(false)
    const rect = e.currentTarget.getBoundingClientRect()
    dragOffset.current = { x: e.clientX - rect.left, y: e.clientY - rect.top }
    if (y === null) setY(rect.top)
  }

  useEffect(() => {
    if (!dragging) return
    function onMove(e) {
      setX(e.clientX - dragOffset.current.x)
      setY(e.clientY - dragOffset.current.y)
    }
    function onUp() {
      setDragging(false)
      setWalking(true)
      setVy(0)
      setFalling(true) // cai com física até achar o chão
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [dragging])

  const displayY = y === null ? undefined : y
  const isAirborne = dragging || falling

  return (
    <div
      onClick={handleClick}
      onMouseDown={handleMouseDown}
      title="clique ou arraste"
      style={{
        position: 'fixed',
        ...(displayY === undefined ? { bottom: 6 } : { top: displayY }),
        left: x,
        width: 40,
        height: 34,
        cursor: dragging ? 'grabbing' : 'grab',
        zIndex: 9999,
        pointerEvents: 'auto',
        transform: `scaleX(${dir}) translateY(${jumping ? -14 : 0}px)`,
        transition: dragging ? 'none' : 'transform 0.18s ease-out',
      }}
    >
      {reaction && (
        <div style={{
          position: 'absolute', top: -30, left: '50%', transform: `translateX(-50%) scaleX(${dir})`,
          fontSize: 12, fontWeight: 700, color: '#3b82f6', background: '#0b0e1a',
          border: '1px solid #3b82f6', borderRadius: 6, padding: '3px 7px',
          whiteSpace: 'nowrap', animation: 'dpPop 1.4s ease-out',
        }}>Trampo forte sem pino</div>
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
