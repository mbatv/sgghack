import { useEffect, useReducer } from 'react'
import type { Claim, Comparable, HistoryDiff, ScanEvent, ScanStage, Verdict } from '@sgg/shared'
import { api } from './client'

export interface ScanState {
  startedAt: string | null
  company: string | null
  url: string | null
  stage: ScanStage | null
  claims: Claim[]
  history: HistoryDiff[]
  comparables: Comparable[] | null
  verdict: Verdict | null
  status: 'running' | 'done' | 'failed'
  error: { message: string; refunded: boolean } | null
}

const initial: ScanState = {
  startedAt: null,
  company: null,
  url: null,
  stage: null,
  claims: [],
  history: [],
  comparables: null,
  verdict: null,
  status: 'running',
  error: null,
}

type Action = ScanEvent | { type: 'reset' }

function reducer(s: ScanState, e: Action): ScanState {
  switch (e.type) {
    case 'reset':
      return initial
    case 'start':
      return { ...s, startedAt: e.startedAt }
    case 'meta':
      return { ...s, company: e.company, url: e.url }
    case 'stage':
      return { ...s, stage: e.stage }
    case 'claim': {
      const i = s.claims.findIndex((c) => c.id === e.claim.id)
      if (i === -1) return { ...s, claims: [...s.claims, e.claim] }
      const claims = s.claims.slice()
      claims[i] = e.claim
      return { ...s, claims }
    }
    case 'history':
      return { ...s, history: [...s.history, e.diff] }
    case 'comparables':
      return { ...s, comparables: e.rows }
    case 'verdict':
      return { ...s, verdict: e.verdict }
    case 'error':
      return { ...s, status: 'failed', error: { message: e.message, refunded: e.refunded } }
    case 'done':
      return s.status === 'failed' ? s : { ...s, status: 'done' }
  }
}

export function useScan(scanId: string): ScanState {
  const [state, dispatch] = useReducer(reducer, initial)

  useEffect(() => {
    dispatch({ type: 'reset' })
    return api.subscribe(scanId, dispatch)
  }, [scanId])

  return state
}
