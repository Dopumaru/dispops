// TableSkeleton.jsx — placeholder animado (mesmo sistema `.skeleton` já usado
// no Dashboard) pra listas/tabelas em carregamento, no lugar de um texto seco
// "Carregando…". Genérico o bastante pra qualquer página com linhas de tabela
// ou cards de lista.
export function TableSkeleton({ rows = 4 }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} style={{
          display: 'flex', alignItems: 'center', gap: 12,
          padding: '10px 12px', borderRadius: 8,
          background: 'var(--bg2)', border: '1px solid var(--border)',
        }}>
          <div className="skeleton skeleton-badge" style={{ width: 60, flexShrink: 0 }} />
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="skeleton skeleton-text" style={{ width: `${55 + (i % 3) * 10}%` }} />
            <div className="skeleton skeleton-text" style={{ width: '30%' }} />
          </div>
          <div className="skeleton skeleton-text" style={{ width: 48, flexShrink: 0 }} />
        </div>
      ))}
    </div>
  )
}
