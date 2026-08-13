// Sons curtos gerados via Web Audio API — sem depender de arquivos de áudio externos.
// Respeita a preferência "Sons do sistema" (settings.soundEnabled) lendo direto do
// localStorage, assim qualquer parte do app pode chamar playSound() sem precisar
// receber `settings` via props.

const STORAGE_KEY = 'dispops:settings'
let ctx = null

function soundEnabled() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return true // default = ligado
    const parsed = JSON.parse(raw)
    return parsed.soundEnabled !== false
  } catch {
    return true
  }
}

function getCtx() {
  if (typeof window === 'undefined') return null
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return null
    ctx = new AC()
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {})
  return ctx
}

// Navegadores só deixam o AudioContext tocar de verdade se ele foi criado/retomado
// dentro de um gesto direto do usuário (clique, tecla). Como os sons do sistema
// tocam depois de uma resposta assíncrona da API, "destravamos" o áudio assim que
// a pessoa interage pela primeira vez com a página — assim, quando o som
// realmente precisar tocar, o contexto já está rodando.
if (typeof window !== 'undefined') {
  const unlock = () => {
    getCtx()
    window.removeEventListener('pointerdown', unlock)
    window.removeEventListener('keydown', unlock)
  }
  window.addEventListener('pointerdown', unlock, { once: true })
  window.addEventListener('keydown', unlock, { once: true })
}

// Toca uma nota curta com envelope suave (evita cliques de áudio)
function tone(freq, startOffset, duration, volume = 0.08, type = 'sine') {
  const audioCtx = getCtx()
  if (!audioCtx) return
  const osc  = audioCtx.createOscillator()
  const gain = audioCtx.createGain()
  osc.type = type
  osc.frequency.value = freq
  osc.connect(gain)
  gain.connect(audioCtx.destination)

  const start = audioCtx.currentTime + startOffset
  gain.gain.setValueAtTime(0, start)
  gain.gain.linearRampToValueAtTime(volume, start + 0.01)
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)

  osc.start(start)
  osc.stop(start + duration + 0.02)
}

const SOUNDS = {
  // Toast de sucesso — duas notas curtas subindo, discreto
  ok: () => {
    tone(880, 0,    0.09, 0.06)
    tone(1174, 0.07, 0.11, 0.06)
  },
  // Toast de erro — tom único, mais grave e ligeiramente mais longo
  err: () => {
    tone(220, 0, 0.18, 0.07, 'square')
  },
  // Toast de aviso — tom único neutro
  warn: () => {
    tone(523, 0, 0.12, 0.06)
  },
  // Disparo concluído — três notas ascendentes, mais perceptível
  done: () => {
    tone(659, 0,    0.10, 0.07)
    tone(880, 0.09, 0.10, 0.07)
    tone(1318, 0.18, 0.16, 0.08)
  },
  // Alerta de moderação — mais alto e insistente que os demais de propósito
  // (dois bipes graves-agudos repetidos 2x): quem está de olho na moderação
  // de um grupo grande precisa perceber na hora, mesmo com a aba em segundo
  // plano ou o som do ambiente meio alto, bem diferente do "warn" discreto
  // usado pros toasts comuns do resto do app.
  alert: () => {
    tone(740, 0,    0.11, 0.11, 'square')
    tone(1046, 0.13, 0.13, 0.11, 'square')
    tone(740, 0.34, 0.11, 0.11, 'square')
    tone(1046, 0.47, 0.13, 0.11, 'square')
  },
}

export function playSound(type) {
  if (!soundEnabled()) return
  const fn = SOUNDS[type] || SOUNDS.ok
  try { fn() } catch { /* silencioso — áudio nunca deve quebrar a UI */ }
}
