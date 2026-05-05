// Hook que mantém a contagem de campanhas ativas em polling leve
import { useState, useEffect, useCallback } from 'react'
import { api } from '../lib/api'

export function useActiveCampaigns(intervalMs = 8000) {
  const [count, setCount] = useState(0)

  const refresh = useCallback(() => {
    api.getCampaigns()
      .then(d => setCount(d?.active?.length ?? 0))
      .catch(() => {})
  }, [])

  useEffect(() => {
    refresh()
    const t = setInterval(refresh, intervalMs)
    return () => clearInterval(t)
  }, [refresh, intervalMs])

  return count
}
