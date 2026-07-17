import { useState, useEffect, useCallback } from 'react'

const STORAGE_KEY = 'dispops:settings'

const DEFAULTS = {
  // Identificação (mostrado como "criado/cancelado/pausado por" nas telas —
  // não é autenticação, só atribuição voluntária; a senha continua única)
  operatorName: '',

  // Geral
  deskpetEnabled: true,
  deskpetFrequency: 'normal',   // raro | normal | frequente
  pingpongDifficulty: 'normal', // facil | normal | dificil
  soundEnabled: true,
  videoPreviewEnabled: true,
  browserNotifications: false,

  // Disparos
  confirmBeforeCancel: true,
  defaultRatePerSecond: 10,
  autoRefreshActive: true,
  autoRefreshInterval: 20,      // segundos — padrão mais conservador pra reduzir carga no banco quando várias pessoas usam o painel ao mesmo tempo

  // Interface
  tableDensity: 'comfortable',  // comfortable | compact
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : { ...DEFAULTS }
  } catch {
    return { ...DEFAULTS }
  }
}

export function useSettings() {
  const [settings, setSettings] = useState(load)

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  }, [settings])

  const updateSetting = useCallback((key, value) => {
    setSettings(prev => ({ ...prev, [key]: value }))
  }, [])

  return { settings, updateSetting }
}
