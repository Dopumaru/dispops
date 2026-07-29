import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'

// Progresso ao vivo de uma campanha via SSE (Server-Sent Events) — o servidor
// empurra a atualização a cada ~2s em vez do cliente ter que perguntar de
// novo (polling). Cai de volta pro polling antigo (getCampaignStatus a cada
// 5s) se o EventSource falhar repetidamente — nunca deixa o card sem dado
// só porque o navegador/proxy não gostou do stream.
const MAX_SSE_ERRORS_BEFORE_FALLBACK = 3

export function useCampaignStatusStream(campaignId) {
  const [status, setStatus] = useState(null)
  const errorCountRef = useRef(0)
  const fallbackRef = useRef(false)

  useEffect(() => {
    if (!campaignId) return
    let cancelled = false
    let es = null
    let pollTimer = null

    function startPolling() {
      if (cancelled || fallbackRef.current) return
      fallbackRef.current = true
      const poll = () => {
        api.getCampaignStatus(campaignId).then(d => { if (!cancelled) setStatus(d) }).catch(() => {})
      }
      poll()
      pollTimer = setInterval(poll, 5000)
    }

    function startStream() {
      try {
        es = new EventSource(`/api/campaigns/${campaignId}/events`, { withCredentials: true })
      } catch {
        startPolling()
        return
      }
      es.onmessage = (ev) => {
        if (cancelled) return
        try {
          const data = JSON.parse(ev.data)
          errorCountRef.current = 0
          setStatus(data)
        } catch { /* mensagem malformada — ignora, a próxima corrige */ }
      }
      es.onerror = () => {
        errorCountRef.current += 1
        if (errorCountRef.current >= MAX_SSE_ERRORS_BEFORE_FALLBACK) {
          es.close()
          startPolling()
        }
        // abaixo do limite: deixa o EventSource tentar reconectar sozinho (comportamento nativo)
      }
    }

    if (typeof EventSource === 'undefined') {
      startPolling()
    } else {
      startStream()
    }

    return () => {
      cancelled = true
      if (es) es.close()
      if (pollTimer) clearInterval(pollTimer)
    }
  }, [campaignId])

  return status
}
