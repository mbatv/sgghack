import { useEffect, useReducer } from 'react'
import type { Claim, LiveEvent } from '@sgg/shared'
import { api } from './client'

export interface LiveClaim {
  claim: Claim
  said: string
}

export interface LiveState {
  listening: boolean
  transcript: { id: number; text: string }[]
  heard: number // sentences received, used as stable ids
  claims: LiveClaim[] // newest first
  error: string | null
}

const initial: LiveState = { listening: false, transcript: [], heard: 0, claims: [], error: null }

type Action = LiveEvent | { type: 'reset' }

function reducer(s: LiveState, e: Action): LiveState {
  switch (e.type) {
    case 'reset':
      return initial
    case 'status':
      return { ...s, listening: e.listening, error: null }
    case 'transcript':
      return {
        ...s,
        heard: s.heard + 1,
        transcript: [...s.transcript, { id: s.heard, text: e.text }].slice(-6),
        error: null,
      }
    case 'claim': {
      const i = s.claims.findIndex((c) => c.claim.id === e.claim.id)
      if (i === -1) return { ...s, claims: [{ claim: e.claim, said: e.said }, ...s.claims].slice(0, 30), error: null }
      const claims = s.claims.slice()
      claims[i] = { claim: e.claim, said: e.said || claims[i].said }
      return { ...s, claims, error: null }
    }
    case 'error':
      return { ...s, error: e.message }
  }
}

export function useLive(room: string | null): LiveState {
  const [state, dispatch] = useReducer(reducer, initial)

  useEffect(() => {
    dispatch({ type: 'reset' })
    if (!room) return
    return api.subscribeLive(room, dispatch)
  }, [room])

  return state
}
