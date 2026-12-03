import type { Product, Scan, ScanEvent } from '@sgg/shared'
import { PRODUCTS } from '@sgg/shared'
import { demoScan } from './fixtures/demo-scan'
import type { Api } from './client'
import { mockSendTranscript, mockSubscribeLive } from './mockLive'

const CREDITS_KEY = 'nn.mock.credits'
const LIVE_CREDITS_KEY = 'nn.mock.liveCredits'

function readCredits(key = CREDITS_KEY, initial = 3): number {
  try {
    const v = localStorage.getItem(key)
    return v === null ? initial : Number(v)
  } catch {
    return initial
  }
}

function writeCredits(n: number, key = CREDITS_KEY) {
  try {
    localStorage.setItem(key, String(n))
  } catch {
    // private mode: credits just reset on reload
  }
}

// Replays the fixture as a timed event stream, roughly the pace a real scan should have.
function replay(scan: Scan, onEvent: (e: ScanEvent) => void): () => void {
  const timers: number[] = []
  let t = 0
  const at = (delay: number, e: ScanEvent) => {
    t += delay
    timers.push(window.setTimeout(() => onEvent(e), t))
  }

  at(0, { type: 'meta', company: scan.company, url: scan.url })
  at(300, { type: 'stage', stage: 'extract' })
  for (const c of scan.claims) at(220, { type: 'claim', claim: { ...c, status: 'pending', reasoning: undefined, sources: [] } })
  at(500, { type: 'stage', stage: 'verify' })
  for (const c of scan.claims) at(650, { type: 'claim', claim: c })
  at(400, { type: 'stage', stage: 'history' })
  for (const d of scan.history) at(700, { type: 'history', diff: d })
  if (scan.comparables) {
    at(400, { type: 'stage', stage: 'comparables' })
    at(800, { type: 'comparables', rows: scan.comparables })
  }
  at(400, { type: 'stage', stage: 'verdict' })
  if (scan.verdict) at(1200, { type: 'verdict', verdict: scan.verdict })
  at(100, { type: 'done' })

  return () => timers.forEach(clearTimeout)
}

export const mockApi: Api = {
  async startScan() {
    const credits = readCredits()
    if (credits <= 0) return { error: 'no_credits' }
    writeCredits(credits - 1)
    return { scanId: 'demo' }
  },
  subscribe(_scanId, onEvent) {
    return replay(demoScan, onEvent)
  },
  async getScan() {
    return demoScan
  },
  async getMe() {
    return { credits: readCredits(), liveCredits: readCredits(LIVE_CREDITS_KEY, 0) }
  },
  async checkout(product: Product) {
    // Live credits are separate from report credits; the mock doesn't gate live mode, so only reports are counted.
    if (product === 'live') writeCredits(readCredits(LIVE_CREDITS_KEY, 0) + PRODUCTS.live.credits, LIVE_CREDITS_KEY)
    else writeCredits(readCredits() + PRODUCTS[product].credits)
    return { checkoutUrl: `/success?mock=1&product=${product}` }
  },
  async startLive() {
    return { room: 'demo' }
  },
  sendTranscript(_room, text) {
    return mockSendTranscript(text)
  },
  subscribeLive(_room, onEvent) {
    return mockSubscribeLive(onEvent)
  },
}
