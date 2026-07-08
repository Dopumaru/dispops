import { useEffect, useRef, useState } from 'react'

// Anima um número de contagem (de/para) com easing suave, e aplica um flash
// visual sutil sempre que o valor muda — pensado pra contadores ao vivo
// (dashboard, campanhas ativas) que atualizam via polling.
export function AnimatedNumber({ value, duration = 600, format }) {
  const numeric = typeof value === 'number' ? value : parseFloat(value)
  const isValid = !isNaN(numeric)

  const [display, setDisplay] = useState(isValid ? numeric : 0)
  const [flash, setFlash] = useState(false)
  const prevRef = useRef(isValid ? numeric : 0)
  const rafRef = useRef(null)

  useEffect(() => {
    if (!isValid) return
    const from = prevRef.current
    const to = numeric
    if (from === to) return
    prevRef.current = to

    setFlash(true)
    const flashTimer = setTimeout(() => setFlash(false), 600)

    const start = performance.now()
    function tick(now) {
      const progress = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - progress, 3) // ease-out cubic
      setDisplay(from + (to - from) * eased)
      if (progress < 1) rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(rafRef.current)
      clearTimeout(flashTimer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [numeric, duration, isValid])

  if (!isValid) return <span>{value ?? '—'}</span>

  const rounded = Math.round(display)
  const text = format ? format(rounded) : rounded.toLocaleString('pt-BR')

  return <span className={flash ? 'num-flash' : ''}>{text}</span>
}
