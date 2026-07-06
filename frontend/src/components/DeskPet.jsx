import { useState, useEffect, useRef } from 'react'

export function DeskPet() {
  const [x, setX]     = useState(40)
  const [dir, setDir] = useState(1)
  const [walking, setWalking] = useState(true)
  const rafRef = useRef()

  useEffect(() => {
    let last = performance.now()
    function tick(now) {
      const dt = now - last
      last = now
      if (walking) {
        setX(prev => {
          const w = window.innerWidth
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
  }, [dir, walking])

  useEffect(() => {
    function pauseRandomly() {
      setWalking(false)
      setTimeout(() => setWalking(true), 1500 + Math.random() * 3000)
    }
    const t = setInterval(pauseRandomly, 6000 + Math.random() * 4000)
    return () => clearInterval(t)
  }, [])

  return (
    <div
      onClick={() => setWalking(w => !w)}
      title="clique para parar/andar"
      style={{
        position: 'fixed',
        bottom: 6,
        left: x,
        width: 40,
        height: 34,
        transform: `scaleX(${dir})`,
        cursor: 'pointer',
        zIndex: 9999,
        pointerEvents: 'auto',
      }}
    >
      <svg viewBox="0 0 40 34" width="40" height="34" style={{ overflow: 'visible' }}>
        {/* pernas — balançam ao andar */}
        <rect className={walking ? 'dp-leg dp-leg-a' : ''} x="10" y="24" width="5" height="8" rx="2" fill="#4c46b8" />
        <rect className={walking ? 'dp-leg dp-leg-b' : ''} x="25" y="24" width="5" height="8" rx="2" fill="#4c46b8" />
        {/* corpo */}
        <rect x="4" y="8" width="32" height="20" rx="9" fill="#6d63f2" />
        {/* antena */}
        <line x1="20" y1="8" x2="20" y2="2" stroke="#6d63f2" strokeWidth="2" strokeLinecap="round" />
        <circle cx="20" cy="2" r="2.4" fill="#ffd166" className={walking ? 'dp-blink' : ''} />
        {/* olho */}
        <circle cx="27" cy="17" r="3.2" fill="#fff" />
        <circle cx="28" cy="17" r="1.6" fill="#1a1f36" />
        {/* rabo/luz traseira */}
        <circle cx="7" cy="18" r="2.2" fill="#a99dff" />
      </svg>

      <style>{`
        .dp-leg { transform-origin: center top; }
        .dp-leg-a { animation: dpLegA 0.3s infinite ease-in-out; }
        .dp-leg-b { animation: dpLegB 0.3s infinite ease-in-out; }
        @keyframes dpLegA {
          0%, 100% { transform: rotate(18deg); }
          50%      { transform: rotate(-18deg); }
        }
        @keyframes dpLegB {
          0%, 100% { transform: rotate(-18deg); }
          50%      { transform: rotate(18deg); }
        }
        .dp-blink { animation: dpBlink 1s infinite; }
        @keyframes dpBlink {
          0%, 100% { opacity: 1; }
          50%      { opacity: 0.4; }
        }
      `}</style>
    </div>
  )
}
