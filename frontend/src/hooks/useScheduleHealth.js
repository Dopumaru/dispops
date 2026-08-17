// Hook que mantém a contagem de séries recorrentes "paradas" (health ===
// 'parada') em polling leve — mesma ideia do useActiveCampaigns, mas pro
// problema oposto: em vez de "terminou", aqui o alerta é "deveria ter gerado
// a próxima ocorrência e não gerou". Dispara um toast quando uma série
// aparece parada, pra não depender de alguém abrir a página de Agendamentos
// e reparar sozinho.
import { useState, useEffect, useCallback, useRef } from 'react'
import { api } from '../lib/api'

export function useScheduleHealth(intervalMs = 60000, onNewlyStopped = null) {
  const [stoppedCount, setStoppedCount] = useState(0)
  const hasLoadedRef = useRef(false) // primeira consulta nunca avisa (não tem "antes" pra comparar)
  // Sempre existe um respiro entre a ocorrência atual terminar e a próxima
  // ser criada (limpeza de leads, contadores do worker, etc. — ver
  // finalizeScheduled/rescheduleAfterCampaignEnd) — nesse meio-tempo a série
  // aparece "parada" por um instante mesmo reagendando normal. Por isso só
  // avisa quando a mesma família aparece parada em DUAS consultas seguidas:
  // candidateRef guarda quem apareceu parada só uma vez ainda sem confirmar,
  // toastedRef guarda quem já foi confirmada e avisada (pra não repetir o
  // toast a cada polling enquanto continuar parada). Reagendamento de
  // verdade termina bem antes do próximo polling, então só sobrevive até a
  // segunda checagem quem está mesmo travado.
  const candidateRef = useRef(new Set())
  const toastedRef = useRef(new Set())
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
        if (hasLoadedRef.current) {
          const nextCandidates = new Set()
          for (const s of stopped) {
            if (toastedRef.current.has(s.familyId)) continue // já avisado, não repete
            if (candidateRef.current.has(s.familyId)) {
              // Parada na consulta anterior E nessa — confirmado, avisa agora.
              toastedRef.current.add(s.familyId)
              onNewlyStoppedRef.current?.(s)
            } else {
              // Primeira vez que aparece parada — só marca candidata, sem avisar
              // ainda (pode ser só o respiro do reagendamento normal).
              nextCandidates.add(s.familyId)
            }
          }
          candidateRef.current = nextCandidates
          // Quem saiu de "parada" (reagendou ou foi resolvido) libera o
          // "já avisado" — se parar de novo no futuro, alerta de novo.
          for (const familyId of toastedRef.current) {
            if (!currentIds.has(familyId)) toastedRef.current.delete(familyId)
          }
        }
        hasLoadedRef.current = true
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
