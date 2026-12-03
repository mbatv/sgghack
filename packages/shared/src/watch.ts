// The Naughty or Nice List: contract for the watch-list product (see naughty-or-nice-ux.md).
// list > company > signal > event > receipt. Served for real by apps/watch (the engine); every change carries
// quoted source text. A Naughty verdict requires a verified material breach or disclosure issue.

export type SignalId = 'pricing' | 'positioning' | 'customers' | 'team' | 'promises'

export const SIGNALS: Record<SignalId, { name: string; pages: string }> = {
  pricing: { name: 'Pricing', pages: 'Pricing page' },
  positioning: { name: 'Positioning', pages: 'Home page headline and tagline' },
  customers: { name: 'Customers and partners', pages: 'Customers, partners and logo pages' },
  team: { name: 'Team', pages: 'LinkedIn company page (employee count)' },
  promises: { name: 'Promises', pages: 'Announcements, blog, changelog and LinkedIn: dated promises vs what happened' },
}

export type EventCategory =
  | 'price_up'
  | 'price_down'
  | 'plan_removed'
  | 'price_not_shown'
  | 'plan_added'
  | 'free_tier_removed'
  | 'customer_removed'
  | 'customer_added'
  | 'repositioned'
  | 'headcount_down'
  | 'headcount_up'
  | 'promise_kept'
  | 'promise_missed'
  | 'promise_dropped'
  | 'promise_overdue'
  | 'promise_unrealistic'
  | 'price_pledge_breached'
  | 'employee_misrepresented'
  | 'partner_disappeared'
  | 'unclear'

export const MAJOR_CATEGORIES: EventCategory[] = ['price_pledge_breached', 'promise_missed', 'promise_unrealistic',
  'employee_misrepresented', 'partner_disappeared']

export const CATEGORY_LABEL: Record<EventCategory, string> = {
  price_up: 'Price up',
  price_down: 'Price cut',
  plan_removed: 'Plan removed',
  price_not_shown: 'Price no longer shown',
  plan_added: 'New plan',
  free_tier_removed: 'Free tier removed',
  customer_removed: 'Customer or partner delisted',
  customer_added: 'New customer',
  repositioned: 'Repositioned',
  headcount_down: 'Headcount down',
  headcount_up: 'Headcount up',
  promise_kept: 'Promise kept',
  promise_missed: 'Material underdelivery',
  promise_dropped: 'Promise delisted',
  promise_overdue: 'Promise outcome unverified',
  promise_unrealistic: 'Unrealistic commitment',
  price_pledge_breached: 'Price guarantee breached',
  employee_misrepresented: 'Employee disclosure contradicted',
  partner_disappeared: 'Material partnership change',
  unclear: 'Check it Twice',
}

export type CompanyStatus =
  | { kind: 'nice'; since: string } // ISO date the streak started; streak days are computed from it
  | { kind: 'changed'; on: string; category: EventCategory }
  | { kind: 'naughty'; on: string; category: EventCategory }
  | { kind: 'unclear'; on: string } // shown as "Check it Twice"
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
  url: string // the page the change was seen on (for a kept/missed promise: the evidence source)
  reason?: string // the engine's one-line explanation
  provisional?: boolean // newest change, not yet confirmed by a later check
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
    employees?: number // LinkedIn
  }
  verdict?: { status: 'nice' | 'naughty' | 'check_twice'; reason: string; coverage: number }
  promises?: CompanyPromise[]
}

export interface CompanyPromise {
  what: string
  quote: string // the company's own words
  madeOn: string // ISO date
  deadline: string | null
  deadlineText: string | null // as written: "Q3 2025", "coming soon"
  status: 'pending' | 'kept' | 'missed' | 'dropped' | 'overdue' | 'unclear' | 'unrealistic'
    | 'price_breached' | 'employee_misrepresented' | 'partner_disappeared'
  evidence: { url: string; date: string; quote: string; kind: string }[]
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
  { value: 'major', label: 'Major only', note: 'Verified breaches and material disclosure issues' },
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
  receipts: { name: 'Receipt pack', price: '€9', note: '10 receipts' },
}

// A website check bought together with the watchlist. The engine adds the company after payment; if no website
// exists for the name it refunds that payment and cancels that subscription. `message` is what to show the buyer.
export interface PendingAdd {
  orderId: string
  query: string
  status: 'pending' | 'working' | 'refunding' | 'added' | 'failed' | 'refunded' | 'refund_failed' | 'refund_unknown'
  companyId: string | null
  message: string | null
}

// Live updates on the Changes screen and the demo flip, over SSE from GET /api/changes/events.
export type WatchEvent =
  | { type: 'event'; event: ChangeEvent }
  | { type: 'company'; company: Company } // a status or backfill update
  | { type: 'ping' }

// Endpoints (JSON; every request sends `x-user-id`). Served by apps/watch; the web app calls it at VITE_WATCH_API.
// POST /api/watchlist also accepts a company name ({ url: "Daylight Computer" }): the engine finds its website,
// pages and verified LinkedIn page itself.
// GET  /api/lists                    -> WatchList[]
// GET  /api/lists/:id                -> { list: WatchList, companies: Company[] }
// GET  /api/companies/:id            -> { company: Company, events: ChangeEvent[] }
// GET  /api/changes?major=1&list=id&signal=pricing -> ChangeEvent[] newest first
// GET  /api/changes/events           SSE stream of WatchEvent (user id as ?uid=)
// POST /api/receipts { eventId }     -> Receipt | 402 { error: 'no_credits' } | 404 { error: 'no_snapshot', refunded: true }
// GET  /api/receipts/:id             -> Receipt
// POST /api/watchlist { url }        -> { company: Company } (status backfilling) | 402 { error: 'no_plan' }
//                                       | 409 { error: 'watchlist_full' } | 429 { error: 'daily_limit' }
// GET  /api/me                       -> { credits, receiptCredits, liveCredits, watchlist, pendingAdd: PendingAdd | null }
//                                       (credits = deck checks, receiptCredits = receipts: separate balances)
// POST /api/watch { scanId, settings? }  -> { company: Company } watch the company behind a deck report
// POST /api/watchlist { url, settings? } (settings optional; DEFAULT_SETTINGS otherwise)
// PUT  /api/companies/:id/settings WatchSettings -> { company: Company }
// POST /api/checkout { product: WatchProduct, pendingAdd?: string } -> { checkoutUrl }  (pendingAdd: watchlist only)
// Demo shop (ours, editable on stage):
// GET  /api/demo-shop                -> { url, plans: PricingPlan[] }
// POST /api/demo-shop/price { plan, price } -> 204
// POST /api/demo-shop/check          -> 202; runs the monitor, an 'event' arrives on the SSE stream
