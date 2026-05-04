import { Zap } from 'lucide-react'

/**
 * SpeedSlider — controle de velocidade com 3 ticks (mínimo, meio, máximo)
 *
 * Props:
 *  fileType   : string  — 'text' | 'photo' | 'video' | ...
 *  value      : number  — ratePerSecond atual
 *  onChange   : fn(number)
 */

const LIMITS = {
  text:       { min: 5,  max: 28 },
  photo:      { min: 3,  max: 15 },
  video:      { min: 2,  max: 10 },
  audio:      { min: 2,  max: 10 },
  voice:      { min: 2,  max: 10 },
  document:   { min: 2,  max: 12 },
  animation:  { min: 2,  max: 10 },
  video_note: { min: 1,  max: 8  },
}

export function getDefaultRate(fileType) {
  const lim = LIMITS[fileType] || LIMITS.text
  return lim.max
}

export function getLimits(fileType) {
  return LIMITS[fileType] || LIMITS.text
}

function rateToMsg(rps) {
  if (rps >= 100) return `${Math.round(rps / 100) * 100}/min`
  if (rps >= 10)  return `${Math.round(rps * 60 / 10) * 10}/min`
  return `${Math.round(rps * 60)}/min`
}

export function SpeedSlider({ fileType = 'text', value, onChange }) {
  const { min, max } = getLimits(fileType)
  const mid = Math.round((min + max) / 2)

  const ticks = [
    { val: min, label: 'Mín' },
    { val: mid, label: 'Médio' },
    { val: max, label: 'Máx' },
  ]

  const pct = ((value - min) / (max - min)) * 100

  function handleChange(e) {
    onChange(parseInt(e.target.value))
  }

  return (
    <div style={{ userSelect: 'none' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <label className="label" style={{ margin: 0 }}>Velocidade de envio</label>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <Zap size={11} color="var(--accent)" />
          <span style={{
            fontFamily: 'var(--mono)', fontWeight: 700, fontSize: 13,
            color: 'var(--accent)',
          }}>
            {rateToMsg(value)}
          </span>
          <span style={{ fontSize: 11, color: 'var(--muted)' }}>({value} msg/s)</span>
        </div>
      </div>

      {/* Slider */}
      <div style={{ position: 'relative', padding: '2px 0 18px' }}>
        <input
          type="range"
          min={min}
          max={max}
          step={1}
          value={value}
          onChange={handleChange}
          style={{
            width: '100%',
            appearance: 'none',
            WebkitAppearance: 'none',
            height: 4,
            borderRadius: 99,
            outline: 'none',
            cursor: 'pointer',
            background: `linear-gradient(to right, var(--accent) ${pct}%, var(--border) ${pct}%)`,
          }}
        />

        {/* Ticks */}
        <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, display: 'flex', justifyContent: 'space-between' }}>
          {ticks.map(t => {
            const tickPct = ((t.val - min) / (max - min)) * 100
            const isActive = value >= t.val
            return (
              <button
                key={t.val}
                type="button"
                onClick={() => onChange(t.val)}
                style={{
                  position: 'absolute',
                  left: `${tickPct}%`,
                  transform: 'translateX(-50%)',
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 1,
                }}
              >
                <div style={{
                  width: 2,
                  height: 6,
                  borderRadius: 1,
                  background: isActive ? 'var(--accent)' : 'var(--border)',
                  transition: 'background 0.15s',
                }} />
                <span style={{
                  fontSize: 10,
                  fontWeight: 600,
                  color: isActive ? 'var(--accent)' : 'var(--muted)',
                  whiteSpace: 'nowrap',
                  transition: 'color 0.15s',
                }}>{t.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      <style>{`
        input[type=range]::-webkit-slider-thumb {
          -webkit-appearance: none;
          width: 16px;
          height: 16px;
          border-radius: 50%;
          background: var(--accent);
          border: 2px solid var(--bg2);
          box-shadow: 0 1px 4px rgba(0,0,0,0.25);
          cursor: pointer;
          transition: transform 0.1s;
        }
        input[type=range]::-webkit-slider-thumb:hover { transform: scale(1.15); }
        input[type=range]::-moz-range-thumb {
          width: 16px;
          height: 16px;
          border-radius: 50%;
          background: var(--accent);
          border: 2px solid var(--bg2);
          cursor: pointer;
        }
      `}</style>
    </div>
  )
}
