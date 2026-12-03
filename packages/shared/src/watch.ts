// The Naughty or Nice List: contract for the watch-list product (see naughty-or-nice-ux.md).
// list > company > signal > event > receipt. Real companies get facts with source text, never a verdict:
// the NAUGHTY stamp exists only for our own demo shop.

export type SignalId = 'pricing' | 'positioning' | 'customers'

export const SIGNALS: Record<SignalId, { name: string; pages: string }> = {
  pricing: { name: 'Pricing', pages: 'Pricing page' },
  positioning: { name: 'Positioning', pages: 'Home page headline and tagline' },
  customers: { name: 'Customers and partners', pages: 'Customers, partners and logo pages' },
}

export type EventCategory =
  | 'price_up'
  | 'price_down'
  | 'plan_removed'
  | 'plan_added'
  | 'free_tier_removed'
  | 'customer_removed'
  | 'customer_added'
  | 'repositioned'
  | 'unclear'

// A major change breaks a Nice streak. The rest are shown but don't break it.
export const MAJOR_CATEGORIES: EventCategory[] = ['price_up', 'plan_removed', 'free_tier_removed', 'customer_removed']

export const CATEGORY_LABEL: Record<EventCategory, string> = {
  price_up: 'Price up',
  price_down: 'Price cut',
  plan_removed: 'Plan removed',
  plan_added: 'New plan',
  free_tier_removed: 'Free tier removed',
  customer_removed: 'Customer removed',
  customer_added: 'New customer',
  repositioned: 'Repositioned',
  unclear: 'Unclear',
}

export type CompanyStatus =
  | { kind: 'nice'; since: string } // ISO date the streak started; streak days are computed from it
  | { kind: 'changed'; on: string; category: EventCategory }
  | { kind: 'naughty'; on: string; category: EventCategory } // demo shop only
  | { kind: 'unclear'; on: string }
  | { kind: 'backfilling'; progress: number } // 0..1 while the coverage meter fills

export interface Coverage {
  requested: number // months requested, e.g. Jan 2025 to now
  captured: number // months with at least one snapshot
  months: { month: string; captured: boolean; event?: boolean }[] // month = 'YYYY-MM', oldest first
}

export interface ChangeEvent {
  id: string
  companyId: string
  companyName: string
  signal: SignalId
  category: EventCategory
  major: boolean
  before: string // old value, short ("€49 / month")
  after: string // new value
  beforeQuote: string // quoted source text from the earlier snapshot
  afterQuote: string
  beforeCapturedAt: string // ISO timestamp
  afterCapturedAt: string
  source: 'time_machine' | 'watch' // Keenable Time Machine, or our own monitor
  url: string // the page the change was seen on
  relatedClaim?: { text: string; page?: number } // a deck claim this change re-flags, when the company was scanned
}

export interface PricingPlan {
  name: string
  price: string // as shown on the page, "€29 / month", "Contact sales"
}

export interface Company {
  id: string
  name: string
  domain: string
  status: CompanyStatus
  watchingSince: string // ISO date
  tracked: { signal: SignalId; url: string }[]
  coverage: Coverage
  latest?: ChangeEvent // the latest event, for the list row
  scanId?: string // the deck report this company was watched from
  settings?: WatchSettings // defaults to DEFAULT_SETTINGS
  facts: {
    pricing?: PricingPlan[]
    positioning?: string // current headline / tagline
    customers?: string[] // logo names currently shown
  }
}

// How a company is watched. Set when watching, editable on the company page.
export type SnapshotFrequency = 'daily' | 'weekly' | 'monthly'
export type HistoryRange = 3 | 6 | 12 | 24 // months back to read from the Time Machine
export type Granularity = 'major' | 'all' | 'every_snapshot'

export interface WatchSettings {
  frequency: SnapshotFrequency
  range: HistoryRange
  granularity: Granularity
}

export const DEFAULT_SETTINGS: WatchSettings = { frequency: 'weekly', range: 12, granularity: 'all' }

export const FREQUENCY_OPTIONS: { value: SnapshotFrequency; label: string; note: string }[] = [
  { value: 'daily', label: 'Daily', note: 'Snapshot every day' },
  { value: 'weekly', label: 'Weekly', note: 'Snapshot every Monday' },
  { value: 'monthly', label: 'Monthly', note: 'Snapshot on the 1st' },
]

export const RANGE_OPTIONS: { value: HistoryRange; label: string }[] = [
  { value: 3, label: '3 months' },
  { value: 6, label: '6 months' },
  { value: 12, label: '12 months' },
  { value: 24, label: '24 months' },
]

export const GRANULARITY_OPTIONS: { value: Granularity; label: string; note: string }[] = [
  { value: 'major', label: 'Major only', note: 'Price up, plan or free tier removed, customer removed' },
  { value: 'all', label: 'All changes', note: 'Also price cuts, new plans, new customers, repositioning' },
  { value: 'every_snapshot', label: 'Every snapshot', note: 'All changes, plus a line for each snapshot taken' },
]

export type ListKind = 'room' | 'ai' | 'sector' | 'northpole' | 'mine' | 'regulation'

export interface WatchList {
  id: string
  name: string
  kind: ListKind
  locked?: boolean // Regulation watch: padlock, "Coming soon"
  paid?: boolean // My list: needs the Watchlist plan
  companyIds: string[]
}

export interface Receipt {
  id: string
  eventId: string
  url: string
  capturedBefore: string
  capturedAfter: string
  hashBefore: string // content hash of each captured version
  hashAfter: string
  category: EventCategory
  oldValue: string
  newValue: string
  source: 'time_machine' | 'watch'
  signature: string
  verifyUrl: string
}

export type WatchProduct = 'watchlist' | 'receipts'

export const WATCH_PRODUCTS: Record<WatchProduct, { name: string; price: string; note: string }> = {
  watchlist: { name: 'Watchlist', price: '€29 / month', note: 'Up to 25 companies of your own' },
  receipts: { name: 'Receipt pack', price: '€9', note: '10 receipts' }, // price TBD with the team
}

// Live updates on the Changes screen and the demo flip, over SSE from GET /api/changes/events.
export type WatchEvent =
  | { type: 'event'; event: ChangeEvent }
  | { type: 'company'; company: Company } // a status or backfill update
  | { type: 'ping' }

// Endpoints (JSON; every request sends `x-user-id`):
// GET  /api/lists                    -> WatchList[]
// GET  /api/lists/:id                -> { list: WatchList, companies: Company[] }
// GET  /api/companies/:id            -> { company: Company, events: ChangeEvent[] }
// GET  /api/changes?major=1&list=id&signal=pricing -> ChangeEvent[] newest first
// GET  /api/changes/events           SSE stream of WatchEvent (user id as ?uid=)
// POST /api/receipts { eventId }     -> Receipt | 402 { error: 'no_credits' } | 404 { error: 'no_snapshot', refunded: true }
// GET  /api/receipts/:id             -> Receipt
// POST /api/watchlist { url }        -> { company: Company } (status backfilling) | 402 { error: 'no_plan' }
// GET  /api/me                       -> { credits: number, watchlist: boolean }  (credits = receipt credits)
// POST /api/watch { scanId, settings? }  -> { company: Company } watch the company behind a deck report
// POST /api/watchlist { url, settings? } (settings optional; DEFAULT_SETTINGS otherwise)
// PUT  /api/companies/:id/settings WatchSettings -> { company: Company }
// POST /api/checkout { product: WatchProduct } -> { checkoutUrl }
// Demo shop (ours, editable on stage):
// GET  /api/demo-shop                -> { url, plans: PricingPlan[] }
// POST /api/demo-shop/price { plan, price } -> 204
// POST /api/demo-shop/check          -> 202; runs the monitor, an 'event' arrives on the SSE stream
