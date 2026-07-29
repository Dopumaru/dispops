import { Component } from 'react'
import { RefreshCw, AlertTriangle } from 'lucide-react'

// Detecta especificamente falha ao baixar um chunk lazy-loaded (React.lazy) —
// o sintoma mais comum é logo depois de um deploy: os nomes dos arquivos
// mudam (hash novo no build), e quem estava com o app aberto de antes tenta
// navegar pra uma página ainda não carregada e o navegador busca um arquivo
// que não existe mais. Sem isso, vira tela branca sem explicação nenhuma.
function isChunkLoadError(error) {
  const msg = String(error?.message || '')
  return /Failed to fetch dynamically imported module|Loading chunk|error loading dynamically imported module|Importing a module script failed/i.test(msg)
}

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error('ErrorBoundary capturou um erro:', error, info?.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children

    const chunkError = isChunkLoadError(this.state.error)

    return (
      <div style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        gap: 14, padding: '60px 24px', textAlign: 'center', minHeight: this.props.fullPage ? '100vh' : 320,
      }}>
        <AlertTriangle size={36} style={{ color: 'var(--yellow)', opacity: 0.8 }} />
        <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--text)' }}>
          {chunkError ? 'Nova versão disponível' : 'Algo deu errado nessa tela'}
        </div>
        <div style={{ fontSize: 13, color: 'var(--muted)', maxWidth: 420 }}>
          {chunkError
            ? 'O sistema foi atualizado enquanto você estava com essa página aberta. Recarregue pra pegar a versão mais recente.'
            : 'Isso não deveria ter acontecido. Recarregar a página costuma resolver — se continuar, avise quem cuida do sistema.'}
        </div>
        <button className="btn btn-primary" style={{ marginTop: 8 }} onClick={() => window.location.reload()}>
          <RefreshCw size={14} /> Recarregar página
        </button>
      </div>
    )
  }
}
