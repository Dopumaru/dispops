import { useState, useCallback } from 'react'
import { playSound } from '../lib/sound'

const MAX_NOTIFICATIONS = 50

export function useToast() {
  const [toasts, setToasts] = useState([])
  // Histórico persistente (não some sozinho como o toast) — alimenta a
  // central de notificações (sininho no topo).
  const [notifications, setNotifications] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)

  const toast = useCallback((msg, type = 'ok') => {
    const id = Date.now() + Math.random()
    setToasts(t => [...t, { id, msg, type }])
    playSound(type)
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 3500)

    setNotifications(prev => [{ id, msg, type, at: new Date() }, ...prev].slice(0, MAX_NOTIFICATIONS))
    setUnreadCount(c => c + 1)
  }, [])

  const markAllRead = useCallback(() => setUnreadCount(0), [])
  const clearNotifications = useCallback(() => { setNotifications([]); setUnreadCount(0) }, [])

  return { toasts, toast, notifications, unreadCount, markAllRead, clearNotifications }
}
