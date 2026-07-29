// Sparkline.jsx — micro-gráfico de tendência pros cards de stat do Dashboard.
// Segue o contrato de "stat tile" (ver skill de dataviz): linha de 2px na cor
// de ênfase reduzida (muted), com o ponto do período atual em destaque na cor
// do card. Sem eixo, sem legenda — o rótulo do card já diz o que é.
export function Sparkline({ data, color = 'var(--accent)', width = 72, height = 24 }) {
  if (!data || data.length < 2) return null

  const values = data.map(d => d.value)
  const max = Math.max(...values, 1)
  const min = Math.min(...values, 0)
  const range = max - min || 1

  const stepX = width / (values.length - 1)
  const points = values.map((v, i) => {
    const x = i * stepX
    const y = height - ((v - min) / range) * height
    return [x, y]
  })

  const path = points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const [lastX, lastY] = points[points.length - 1]

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ display: 'block', overflow: 'visible' }}>
      <path d={path} fill="none" stroke="var(--muted2)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" opacity={0.7} />
      <circle cx={lastX} cy={lastY} r={4} fill={color} stroke="var(--bg1)" strokeWidth={2} />
    </svg>
  )
}
