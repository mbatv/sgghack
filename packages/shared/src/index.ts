// Contract between apps/web and apps/api. Change it together, in one commit.

export type ClaimType = 'traction' | 'customers' | 'team' | 'funding' | 'product' | 'market'
export type ClaimStatus = 'pending' | 'supported' | 'contradicted' | 'unverified'

export interface Source {
  url: string
  title: string
  quote: string
  date?: string // ISO date
}

export interface Claim {
  id: string
  text: string
  type: ClaimType
  page?: number // deck page the claim came from
  status: ClaimStatus
  reasoning?: string
  sources: Source[]
}

export type HistoryPage = 'home' | 'pricing' | 'customers' | 'team'

export interface HistoryDiff {
  page: HistoryPage
  thenDate: string // ISO date
  nowDate: string
  thenValue: string // e.g. "40 customer logos"
  nowValue: string // e.g. "12 customer logos"
  finding: string // one sentence
  severity: 'info' | 'warn' | 'flag'
  archiveUrl: string
}

export interface Comparable {
  name: string
  funding?: string
  pricing?: string
  sourceUrl: string
}

export type VerdictLabel = 'nice' | 'naughty' | 'check_twice'

export interface Verdict {
  label: VerdictLabel
  score: number // 0-100, higher = nicer
  summary: string
}

export interface Scan {
  id: string
  company: string
  url: string
  status: 'running' | 'done' | 'failed'
  claims: Claim[]
  history: HistoryDiff[]
  comparables?: Comparable[]
  verdict?: Verdict
  startedAt?: string
  companyId?: string // the watch engine's company: a website check renders its Naughty or Nice verdict
  website?: {
    stage: 'live' | 'archive' | 'analyse' | 'promises' | 'verdict'
    live: { url: string; sourceUrl?: string; status: 'ok' | 'partial' | 'failed'; quotes: string[] }[]
    history: { url: string; status: 'ok' | 'empty' | 'failed'; dates: string[] }[]
  }
}

export type ScanStage = 'extract' | 'discover' | 'archive' | 'verify' | 'history' | 'comparables' | 'verdict'

// Streamed over SSE from GET /api/scans/:id/events, one JSON object per `data:` line.
// A claim is sent first with status 'pending', then again (same id) once checked.
export type ScanEvent =
  | { type: 'start'; startedAt: string }
  | { type: 'meta'; company: string; url: string }
  | { type: 'stage'; stage: ScanStage }
  | { type: 'claim'; claim: Claim }
  | { type: 'history'; diff: HistoryDiff }
  | { type: 'comparables'; rows: Comparable[] }
  | { type: 'verdict'; verdict: Verdict }
  | { type: 'error'; message: string; refunded: boolean }
  | { type: 'done' }

// Live mode: a phone/laptop listens to the pitch, the glasses show verdicts.
// Streamed over SSE from GET /api/live/:room/events. A claim is sent pending first, then with a quick verdict, then again (same id) only if the deeper check changes the status.
export type LiveEvent =
  | { type: 'status'; listening: boolean }
  | { type: 'transcript'; text: string }
  | { type: 'claim'; claim: Claim; said: string }
  | { type: 'error'; message: string }

export type Product = 'single' | 'pack10' | 'founder' | 'live'

export const PRODUCTS: Record<Product, { name: string; priceEur: number; credits: number }> = {
  single: { name: 'Single report', priceEur: 15, credits: 1 },
  pack10: { name: 'Investor pack', priceEur: 99, credits: 10 },
  founder: { name: 'Founder self-check', priceEur: 29, credits: 1 },
  live: { name: 'Live meeting', priceEur: 49, credits: 1 }, // a live credit, separate from report credits
}

// Endpoints (all JSON unless noted; every request sends header `x-user-id`):
// POST /api/scans            multipart { deck?: PDF, url }  (no deck = website-only check)  -> { scanId } | 402 { error: 'no_credits' }
// GET  /api/scans/:id/events SSE stream of ScanEvent (user id comes as ?uid=, EventSource cannot send headers)
// GET  /api/scans/:id        -> Scan
// GET  /api/me               -> { credits: number }
// POST /api/checkout         { product: Product } -> { checkoutUrl }
// POST /api/webhooks/creem   CREEM checkout.completed -> adds credits (product 'live' adds a live credit)
//
// Live mode:
// POST /api/live                     -> { room } | 402 { error: 'no_credits' }   (spends one live credit)
// POST /api/live/:room/transcript    { text } -> 202; extract claims from the sentence, verify each one
// GET  /api/live/:room/events        SSE stream of LiveEvent; replays the last 10 events on connect.
//                                    No auth: the glasses page only knows the room. Room 'demo' always exists.
//                                    Must send CORS (Access-Control-Allow-Origin: *): the lens is served from another origin.
//                                    Send an SSE comment (": ping") every ~15s so proxies keep idle streams open.
// GET  /api/live/:room/recent        -> LiveEvent[] (last 10). Fallback the lens polls only if SSE fails on the glasses.
// GET  /api/me also returns { liveCredits }
export * from './watch'
