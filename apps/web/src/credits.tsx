import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api } from './api/client'

interface CreditsState {
  credits: number | null
  refresh: () => Promise<number | null>
}

const CreditsContext = createContext<CreditsState | null>(null)

export function CreditsProvider({ children }: { children: ReactNode }) {
  const [credits, setCredits] = useState<number | null>(null)

  const refresh = useCallback(async () => {
    try {
      const me = await api.getMe()
      setCredits(me.credits)
      return me.credits
    } catch {
      return null
    }
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  return <CreditsContext.Provider value={{ credits, refresh }}>{children}</CreditsContext.Provider>
}

export function useCredits(): CreditsState {
  const ctx = useContext(CreditsContext)
  if (!ctx) throw new Error('useCredits outside CreditsProvider')
  return ctx
}
