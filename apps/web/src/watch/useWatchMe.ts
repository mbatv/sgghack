import { useCallback, useEffect, useState } from 'react'
import { watchApi } from './api'

const EVENT = 'nn:watch-me'

// Receipt credits and plan, shared by the top bar and any screen that spends or buys.
// Call refreshWatchMe() after a purchase or a receipt so every reader updates.
export function refreshWatchMe() {
  window.dispatchEvent(new Event(EVENT))
}

export function useWatchMe() {
  const [me, setMe] = useState<{ credits: number; watchlist: boolean } | null>(null)
  const load = useCallback(() => {
    watchApi.me().then(setMe).catch(() => setMe(null))
  }, [])
  useEffect(() => {
    load()
    window.addEventListener(EVENT, load)
    return () => window.removeEventListener(EVENT, load)
  }, [load])
  return { me, refresh: load }
}
