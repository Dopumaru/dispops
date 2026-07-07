import { useState, useEffect, useCallback } from 'react'

const STORAGE_KEY = 'dispops:settings'

const DEFAULTS = {
  deskpetEnabled: true,
  soundEnabled: true,
  videoPreviewEnabled: true,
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
