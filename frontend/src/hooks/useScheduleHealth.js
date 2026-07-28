// Hook que mantém a contagem de séries recorrentes "paradas" (health ===
// 'parada') em polling leve — mesma ideia do useActiveCampaigns, mas pro
// problema oposto: em vez de "terminou", aqui o alerta é "deveria ter gerado
// a próxima ocorrência e não gerou". Dispara um toast na primeira vez que uma
// série nova aparece parada, pra não depender de alguém abrir a página de
// Agendamentos e reparar sozinho.
import { useState, useEffect, useCallback, useRef } from 'react'
import { api } from '../lib/api'

export function useScheduleHealth(intervalMs = 60000, onNewlyStopped = null) {
  const [stoppedCount, setStoppedCount] = useState(0)
  const seenStoppedRef = useRef(null) // null = ainda não carregou a primeira vez
  // Callback em ref, não em dependência do useCallback/useEffect abaixo: quem
  // chama esse hook costuma passar uma arrow function inline (identidade nova
  // a cada render). Se ela entrasse como dependência, o polling reiniciaria
  // a cada re-render do componente pai — na prática nunca chegaria a disparar.
  const onNewlyStoppedRef = useRef(onNewlyStopped)
  onNewlyStoppedRef.current = onNewlyStopped

  const refresh = useCallback(() => {
    api.getScheduleHealth()
      .then(d => {
        const series = d?.series || []
        const stopped = series.filter(s => s.health === 'parada')
        setStoppedCount(stopped.length)

        const currentIds = new Set(stopped.map(s => s.familyId))
        if (seenStoppedRef.current && onNewlyStoppedRef.current) {
          for (const s of stopped) {
            if (!seenStoppedRef.current.has(s.familyId)) onNewlyStoppedRef.current(s)
          }
        }
        seenStoppedRef.current = currentIds
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    refresh()
    if (!intervalMs) return
    const t = setInterval(refresh, intervalMs)
    return () => clearInterval(t)
  }, [refresh, intervalMs])

  return stoppedCount
}
