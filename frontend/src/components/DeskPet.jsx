import { useState, useEffect, useRef } from 'react'

const REACTIONS = ['🤖', '⚡', '👀', '✨']

export function DeskPet() {
  const [x, setX] = useState(40)
  const [y, setY] = useState(0) // 0 = chão, positivo = subindo lateral
  const [edge, setEdge] = useState('bottom') // bottom | left | right | top
  const [dir, setDir] = useState(1)
  const [walking, setWalking] = useState(true)
  const [jumping, setJumping] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [reaction, setReaction] = useState(null)
  const rafRef = useRef()
  const dragOffset = useRef({ x: 0, y: 0 })

  // Movimento automático ao longo da borda atual
  useEffect(() => {
    let last = performance.now()
    function tick(now) {
      const dt = now - last
      last = now
      if (walking && !dragging) {
        const w = window.innerWidth, h = window.innerHeight

        if (edge === 'bottom' || edge === 'top') {
          setX(prev => {
            let next = prev + dir * 0.035 * dt
            if (next > w - 60) { setDir(-1); next = w - 60 }
            if (next < 20) { setDir(1); next = 20 }
            return next
          })
        } else {
          setY(prev => {
            let next = prev + dir * 0.035 * dt
            if (next > h - 60) { setDir(-1); next = h - 60 }
            if (next < 20) { setDir(1); next = 20 }
            return next
          })
        }
      }
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafRef.current)
  }, [dir, walking, edge, dragging])

  // Pausa aleatória
  useEffect(() => {
    function pauseRandomly() {
      if (dragging) return
      setWalking(false)
      setTimeout(() => setWalking(true), 1500 + Math.random() * 3000)
    }
    const t = setInterval(pauseRandomly, 6000 + Math.random() * 4000)
    return () => clearInterval(t)
  }, [dragging])

  // Sobe pelas bordas às vezes
  useEffect(() => {
    function climbRandomly() {
      if (dragging || jumping) return
      const edges = ['bottom', 'left', 'right', 'top']
      const next = edges[Math.floor(Math.random() * edges.length)]
      setEdge(next)
      setDir(1)
    }
    const t = setInterval(climbRandomly, 15000 + Math.random() * 10000)
    return () => clearInterval(t)
  }, [dragging, jumping])

  // Pula às vezes
  useEffect(() => {
    function jumpRandomly() {
      if (dragging) return
      setJumping(true)
      setTimeout(() => setJumping(false), 400)
    }
    const t = setInterval(jumpRandomly, 8000 + Math.random() * 6000)
    return () => clearInterval(t)
  }, [dragging])

  function handleClick() {
    const r = REACTIONS[Math.floor(Math.random() * REACTIONS.length)]
    setReaction(r)
    setTimeout(() => setReaction(null), 900)
    setJumping(true)
    setTimeout(() => setJumping(false), 400)
  }

  function handleMouseDown(e) {
    e.preventDefault()
    setDragging(true)
    setWalking(false)
    const rect = e.currentTarget.getBoundingClientRect()
    dragOffset.current = { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  useEffect(() => {
    if (!dragging) return
    function onMove(e) {
      const w = window.innerWidth, h = window.innerHeight
      const px = e.clientX - dragOffset.current.x
      const py = e.clientY - dragOffset.current.y
      // Gruda na borda mais próxima
      const distLeft = px, distRight = w - px, distTop = py, distBottom = h - py
      const min = Math.min(distLeft, distRight, distTop, distBottom)
      if (min === distBottom) { setEdge('bottom'); setX(Math.max(20, Math.min(w - 60, px))) }
      else if (min === distTop) { setEdge('top'); setX(Math.max(20, Math.min(w - 60, px))) }
      else if (min === distLeft) { setEdge('left'); setY(Math.max(20, Math.min(h - 60, py))) }
      else { setEdge('right'); setY(Math.max(20, Math.min(h - 60, py))) }
    }
    function onUp() { setDragging(false); setWalking(true) }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [dragging])

  const posStyle = (() => {
    switch (edge) {
      case 'bottom': return { bottom: 6, left: x }
      case 'top':    return { top: 6, left: x }
      case 'left':   return { left: 6, top: y }
      case 'right':  return { right: 6, top: y }
      default:       return { bottom: 6, left: x }
    }
  })()

  const rotation = edge === 'left' ? 90 : edge === 'right' ? -90 : edge === 'top' ? 180 : 0

  return (
    <div
      onClick={handleClick}
      onMouseDown={handleMouseDown}
      title="clique ou arraste"
      style={{
        position: 'fixed',
        ...posStyle,
        width: 40,
        height: 34,
        cursor: dragging ? 'grabbing' : 'grab',
        zIndex: 9999,
        pointerEvents: 'auto',
        transform: `scaleX(${dir}) rotate(${rotation}deg) translateY(${jumping ? -14 : 0}px)`,
        transition: dragging ? 'none' : 'transform 0.18s ease-out',
      }}
    >
      {reaction && (
        <div style={{
          position: 'absolute', top: -26, left: '50%', transform: `translateX(-50%) scaleX(${dir})`,
          fontSize: 16, animation: 'dpPop 0.9s ease-out',
        }}>{reaction}</div>
      )}

      <svg viewBox="0 0 40 34" width="40" height="34" style={{ overflow: 'visible' }}>
        <rect className={walking && !jumping ? 'dp-leg dp-leg-a' : ''} x="10" y="24" width="5" height="8" rx="2" fill="#0b0e1a" />
        <rect className={walking && !jumping ? 'dp-leg dp-leg-b' : ''} x="25" y="24" width="5" height="8" rx="2" fill="#0b0e1a" />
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
        .dp-blink { animation: dpBlink 1s infinite; }
        @keyframes dpBlink { 0%,100% { opacity: 1; } 50% { opacity: 0.35; } }
        @keyframes dpPop {
          0%   { opacity: 0; transform: translateX(-50%) translateY(4px) scale(0.6); }
          20%  { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); }
          80%  { opacity: 1; }
          100% { opacity: 0; transform: translateX(-50%) translateY(-6px) scale(0.9); }
        }
      `}</style>
    </div>
  )
}
