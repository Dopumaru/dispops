import { useState, useEffect } from 'react'
import { api } from '../lib/api'

// Campo de URL pro botão inline — quando o bot selecionado tem links salvos
// (Links > URLs com UTM/btag), vira um <select> com essas opções em vez de
// texto livre. Sempre dá pra cair pro modo manual (opção "Digitar
// manualmente" ou quando não há nenhum link salvo pro bot).
export function LinkUrlInput({ botId, value, onChange, placeholder = 'https://...', className = 'input' }) {
  const [links, setLinks]   = useState([])
  const [manual, setManual] = useState(false)

  useEffect(() => {
    setLinks([])
    if (!botId) return
    api.listLinks(botId).then(d => setLinks(d.links || [])).catch(() => setLinks([]))
  }, [botId])

  // Se o valor atual não bate com nenhum link salvo (ex: veio de antes, ou foi digitado
  // manualmente), cai pro modo manual sozinho — não trava a pessoa num select "errado".
  useEffect(() => {
    if (value && links.length && !links.some(l => l.url === value)) setManual(true)
  }, [links]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!links.length || manual) {
    return (
      <div style={{ display: 'flex', gap: 4, alignItems: 'center', minWidth: 0 }}>
        <input className={className} placeholder={placeholder} value={value} onChange={e => onChange(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
        {links.length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" title="Escolher link salvo" onClick={() => setManual(false)} style={{ padding: '0 8px', flexShrink: 0 }}>
            🔗
          </button>
        )}
      </div>
    )
  }

  return (
    <div style={{ minWidth: 0 }}>
      <select
        className={className.includes('select') ? className : 'select'}
        value={links.some(l => l.url === value) ? value : ''}
        onChange={e => {
          if (e.target.value === '__manual__') { setManual(true); return }
          onChange(e.target.value)
        }}
        style={{ width: '100%' }}
      >
        <option value="">Selecione um link…</option>
        {links.map(l => <option key={l.id} value={l.url}>{l.name}</option>)}
        <option value="__manual__">✏️ Digitar manualmente</option>
      </select>
      {value && (
        <div style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 3, wordBreak: 'break-all', fontFamily: 'var(--mono)' }}>
          {value}
        </div>
      )}
    </div>
  )
}
