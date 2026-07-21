// Cor por bot, usada em badges/chips que identificam qual bot é dono de algo
// (Links, Templates, prévias de mensagem, histórico de campanhas/agendamentos).
// Se o bot tem uma cor customizada (tela Bots > "Cor do bot"), usa ela; senão
// cai numa paleta fixa, escolhida de forma determinística pelo id do bot — o
// mesmo bot sempre cai na mesma cor, mesmo sem cor customizada.
const BOT_PALETTE = [
  '#60a5fa', '#a78bfa', '#34d399', '#fbbf24', '#f87171',
  '#2dd4bf', '#fb923c', '#f472b6', '#818cf8', '#facc15', '#22d3ee', '#c084fc',
]

function paletteColor(botId) {
  if (!botId) return BOT_PALETTE[0]
  let hash = 5381
  for (let i = 0; i < botId.length; i++) hash = ((hash << 5) + hash) + botId.charCodeAt(i)
  return BOT_PALETTE[Math.abs(hash) % BOT_PALETTE.length]
}

export function getBotColor(bot) {
  return bot?.color || paletteColor(bot?.id)
}

function hexToRgba(hex, alpha) {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  return `rgba(${r},${g},${b},${alpha})`
}

// Estilo pronto pra uma badge/chip que identifica o bot — fundo e borda
// suaves na cor do bot, texto na cor sólida.
export function botBadgeStyle(bot) {
  const color = getBotColor(bot)
  return {
    background: hexToRgba(color, 0.14),
    color,
    border: `1px solid ${hexToRgba(color, 0.4)}`,
  }
}
