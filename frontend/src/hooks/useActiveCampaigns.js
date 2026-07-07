// Hook que mantém a contagem de campanhas ativas em polling leve.
// Opcionalmente dispara uma notificação do navegador quando uma campanha
// que estava ativa deixa de aparecer na lista (ou seja, terminou).
import { useState, useEffect, useCallback, useRef } from 'react'
import { api } from '../lib/api'
import { playSound } from '../lib/sound'

export function useActiveCampaigns(intervalMs = 8000, notifyOnFinish = false) {
  const [count, setCount] = useState(0)
  const prevIdsRef = useRef(null) // null = ainda não carregou a primeira vez

  const refresh = useCallback(() => {
    api.getCampaigns()
      .then(d => {
        const active = d?.active || []
        setCount(active.length)

        const currentIds = new Set(active.map(c => c.id))
        if (prevIdsRef.current) {
          for (const id of prevIdsRef.current) {
            if (!currentIds.has(id)) {
              playSound('done')
              if (notifyOnFinish && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                new Notification('Disparo concluído', {
                  body: 'Um disparo em andamento foi finalizado.',
                  icon: '/favicon.ico',
                })
              }
            }
          }
        }
        prevIdsRef.current = currentIds
      })
      .catch(() => {})
  }, [notifyOnFinish])

  useEffect(() => {
    refresh()
    if (!intervalMs) return
    const t = setInterval(refresh, intervalMs)
    return () => clearInterval(t)
  }, [refresh, intervalMs])

  return count
}
