import React, { lazy, Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import { ErrorBoundary } from './components/ErrorBoundary'
import './index.css'

// /moderacao é uma entrada separada, com tela de login própria — renderiza
// só a visão de moderação, nunca o App.jsx normal. A proteção de verdade
// (o que garante que essa sessão nunca acessa Disparos/Agendamentos/
// Campanhas) é do backend, não daqui — ver requireModAuth em api/server.js,
// que recusa a sessão de moderação em qualquer rota fora de
// /api/moderation/*, mesmo que alguém tente burlar isso na URL/API direto.
// Carregado sob demanda (lazy) de propósito: quem entra por /moderacao não
// precisa baixar o bundle de Disparos/Agendamentos/Campanhas (App.jsx), e
// vice-versa.
const isModerationOnly = window.location.pathname.startsWith('/moderacao')
const App = lazy(() => import('./App.jsx'))
const ModerationOnly = lazy(() => import('./pages/ModerationOnly.jsx').then(m => ({ default: m.ModerationOnly })))

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary fullPage>
      <Suspense fallback={null}>
        {isModerationOnly ? <ModerationOnly /> : <App />}
      </Suspense>
    </ErrorBoundary>
  </React.StrictMode>
)
