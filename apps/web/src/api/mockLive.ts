import type { Claim, LiveEvent } from '@sgg/shared'
import { demoScan } from './fixtures/demo-scan'

// In-page stand-in for the live backend: picks the fixture claim a sentence is about, or marks it unverified.
const listeners = new Set<(e: LiveEvent) => void>()
// Like the real endpoint, replay recent events to a new subscriber, so a line sent while connecting isn't lost.
const recent: LiveEvent[] = []
const emit = (e: LiveEvent) => {
  recent.push(e)
  if (recent.length > 10) recent.shift()
  listeners.forEach((l) => l(e))
}
let seq = 0

const KEYWORDS: [RegExp, string][] = [
  [/customer|client|logo/i, 'c1'],
  [/arr|revenue|recurring/i, 'c2'],
  [/seed|raised|polar|round/i, 'c3'],
  [/google|spotify|founding team/i, 'c4'],
  [/team of|people|employees|headcount/i, 'c5'],
  [/market|billion/i, 'c6'],
  [/dhl|pilot/i, 'c8'],
  [/€49|self-serve|plans? from/i, 'c10'],
]

// Only sentences with a number or a strong claim word count as claims; small talk is ignored.
const CLAIMY = /\d|million|billion|customers?|raised|pilot|team|revenue|growing|signed/i

export function mockSubscribeLive(onEvent: (e: LiveEvent) => void): () => void {
  listeners.add(onEvent)
  onEvent({ type: 'status', listening: true })
  recent.forEach(onEvent)
  return () => listeners.delete(onEvent)
}

export async function mockSendTranscript(text: string): Promise<void> {
  emit({ type: 'transcript', text })
  if (!CLAIMY.test(text)) return
  const match = KEYWORDS.find(([re]) => re.test(text))
  const base = match ? demoScan.claims.find((c) => c.id === match[1]) : undefined
  const id = `live-${++seq}`
  const pending: Claim = { id, type: base?.type ?? 'traction', text, status: 'pending', sources: [] }
  setTimeout(() => emit({ type: 'claim', said: text, claim: pending }), 300)
  const done: Claim = base
    ? { ...base, id, text, page: undefined } // said out loud, not on a deck page
    : { ...pending, status: 'unverified', reasoning: 'No public source found for this yet.', sources: [] }
  setTimeout(() => emit({ type: 'claim', said: text, claim: done }), 1800)
}
