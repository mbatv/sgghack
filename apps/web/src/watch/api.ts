import type { ChangeEvent, Company, PricingPlan, Receipt, SignalId, WatchEvent, WatchList, WatchProduct, WatchSettings } from '@sgg/shared'
import { DEFAULT_SETTINGS } from '@sgg/shared'
import { engineBase, isMock, userId } from '../api/client'
import { COMPANIES, DEFAULT_WATCHED, EVENTS, LISTS } from './data'

export interface WatchApi {
  lists(): Promise<WatchList[]>
  list(id: string): Promise<{ list: WatchList; companies: Company[] }>
  company(id: string): Promise<{ company: Company; events: ChangeEvent[] }>
  changes(q?: { major?: boolean; list?: string; signal?: SignalId }): Promise<ChangeEvent[]>
  subscribe(onEvent: (e: WatchEvent) => void): () => void
  getReceipt(eventId: string): Promise<Receipt | { error: 'no_credits' } | { error: 'no_snapshot'; refunded: true }>
  receipt(id: string): Promise<Receipt>
  addCompany(url: string, settings?: WatchSettings): Promise<{ company: Company } | { error: 'no_plan' }>
  watchFromScan(scanId: string, settings?: WatchSettings): Promise<{ company: Company } | { error: 'no_plan' }>
  updateSettings(companyId: string, settings: WatchSettings): Promise<{ company: Company }>
  isWatched(companyId: string): Promise<boolean>
  me(): Promise<{ credits: number; watchlist: boolean }> // credits = receipt credits
  checkout(product: WatchProduct): Promise<{ checkoutUrl: string }>
  demoShop(): Promise<{ url: string; plans: PricingPlan[] }>
  setDemoPrice(plan: string, price: string): Promise<void>
  runDemoCheck(): Promise<void>
}

// ---------- mock ----------

const companies = new Map(COMPANIES.map((c) => [c.id, structuredClone(c)]))
const events = [...EVENTS]
const lists = structuredClone(LISTS)
const receipts = new Map<string, Receipt>()
const listeners = new Set<(e: WatchEvent) => void>()
const emit = (e: WatchEvent) => listeners.forEach((l) => l(e))
let shopPlans: PricingPlan[] = structuredClone(COMPANIES.find((c) => c.id === 'northpole')!.facts.pricing!)

function store<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    return v === null ? fallback : (JSON.parse(v) as T)
  } catch {
    return fallback
  }
}
function save(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v))
  } catch {
    // ignore
  }
}

// Stable fake hash so a receipt looks like a real content hash.
function hash(s: string): string {
  let out = ''
  for (let round = 0; round < 8; round++) {
    let h = 0x811c9dc5 ^ round
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
    out += (h >>> 0).toString(16).padStart(8, '0')
  }
  return out
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

const settingsOf = (id: string): WatchSettings => store(`nn.watch.settings.${id}`, DEFAULT_SETTINGS)
const withSettings = (c: Company): Company => ({ ...c, settings: settingsOf(c.id) })

async function backfill(company: Company) {
  const { months } = company.coverage
  const completed = company.status.kind === 'backfilling'
    ? Math.round(company.status.progress * months.length)
    : months.length

  for (let index = completed; index < months.length; index++) {
    await wait(120)
    months[index].captured = (index + 1) % 7 !== 3
    company.coverage.captured = months.filter((month) => month.captured).length
    company.status = index + 1 < months.length
      ? { kind: 'backfilling', progress: (index + 1) / months.length }
      : { kind: 'nice', since: months.find((month) => month.captured)!.month + '-01' }
    save(`nn.watch.company.${company.id}`, company)
    emit({ type: 'company', company: structuredClone(withSettings(company)) })
  }
}

if (isMock) {
  for (const id of store<string[]>('nn.watch.mine', DEFAULT_WATCHED)) {
    const company = store<Company | null>(`nn.watch.company.${id}`, null)
    if (!company) continue
    companies.set(id, company)
    if (company.status.kind === 'backfilling') void backfill(company)
  }
}

const mockApi: WatchApi = {
  async lists() {
    return lists
  },
  async list(id) {
    const list = lists.find((l) => l.id === id) ?? lists[0]
    const mine = list.kind === 'mine' ? store<string[]>('nn.watch.mine', DEFAULT_WATCHED) : list.companyIds
    return { list, companies: mine.map((cid) => companies.get(cid)).filter((c): c is Company => !!c).map(withSettings) }
  },
  async company(id) {
    const company = companies.get(id)
    if (!company) throw new WatchRequestError(404)
    return { company: withSettings(company), events: events.filter((e) => e.companyId === id).sort((a, b) => b.afterCapturedAt.localeCompare(a.afterCapturedAt)) }
  },
  async changes(q = {}) {
    const inList = q.list ? new Set(lists.find((l) => l.id === q.list)?.companyIds) : null
    return events
      .filter((e) => (q.major ? e.major : true) && (!q.signal || e.signal === q.signal) && (!inList || inList.has(e.companyId)))
      .sort((a, b) => b.afterCapturedAt.localeCompare(a.afterCapturedAt))
  },
  subscribe(onEvent) {
    listeners.add(onEvent)
    return () => listeners.delete(onEvent)
  },
  async getReceipt(eventId) {
    const credits = store('nn.watch.credits', 1)
    if (credits <= 0) return { error: 'no_credits' }
    const e = events.find((x) => x.id === eventId)
    if (!e) return { error: 'no_snapshot', refunded: true }
    save('nn.watch.credits', credits - 1)
    const id = `R-${hash(e.id).slice(0, 8).toUpperCase()}`
    const r: Receipt = {
      id, eventId, url: e.url,
      capturedBefore: e.beforeCapturedAt, capturedAfter: e.afterCapturedAt,
      hashBefore: hash(e.beforeQuote || e.before), hashAfter: hash(e.afterQuote || e.after),
      category: e.category, oldValue: e.before, newValue: e.after, source: e.source,
      signature: `ed25519:${hash(id + e.id).slice(0, 48)}`,
      verifyUrl: `${location.origin}/receipt/${id}`,
    }
    receipts.set(id, r)
    save(`nn.watch.receipt.${id}`, r)
    return r
  },
  async receipt(id) {
    const r = receipts.get(id) ?? store<Receipt | null>(`nn.watch.receipt.${id}`, null)
    if (!r) throw new Error('not found')
    return r
  },
  async addCompany(url, settings = DEFAULT_SETTINGS) {
    if (!store('nn.watch.plan', false)) return { error: 'no_plan' }
    let domain = url.trim()
    try {
      domain = new URL(/^https?:\/\//.test(domain) ? domain : `https://${domain}`).hostname.replace(/^www\./, '')
    } catch {
      // keep what was typed
    }
    const id = `mine-${domain}`
    const existing = companies.get(id)
    if (existing) return { company: withSettings(existing) }
    const name = domain.split('.')[0].replace(/^./, (c) => c.toUpperCase())
    const company: Company = {
      id, name, domain, status: { kind: 'backfilling', progress: 0 }, watchingSince: new Date().toISOString().slice(0, 10),
      tracked: [
        { signal: 'pricing', url: `https://${domain}/pricing` },
        { signal: 'positioning', url: `https://${domain}` },
        { signal: 'customers', url: `https://${domain}/customers` },
      ],
      coverage: { requested: 24, captured: 0, months: Array.from({ length: 24 }, (_, i) => ({ month: new Date(Date.UTC(2025, i, 1)).toISOString().slice(0, 7), captured: false })) },
      facts: {},
    }
    companies.set(id, company)
    save(`nn.watch.company.${id}`, company)
    save(`nn.watch.settings.${id}`, settings)
    save('nn.watch.mine', [...new Set([...store<string[]>('nn.watch.mine', DEFAULT_WATCHED), id])])
    void backfill(company)
    return { company: withSettings(company) }
  },
  async watchFromScan(scanId, settings) {
    if (!store('nn.watch.plan', false)) return { error: 'no_plan' }
    const company = [...companies.values()].find((c) => c.scanId === scanId) ?? companies.get('sledway')!
    if (settings) save(`nn.watch.settings.${company.id}`, settings)
    save('nn.watch.mine', [...new Set([...store<string[]>('nn.watch.mine', DEFAULT_WATCHED), company.id])])
    emit({ type: 'company', company: structuredClone(company) })
    return { company }
  },
  async isWatched(companyId) {
    return store<string[]>('nn.watch.mine', DEFAULT_WATCHED).includes(companyId)
  },
  async updateSettings(companyId, settings) {
    save(`nn.watch.settings.${companyId}`, settings)
    const company = withSettings(companies.get(companyId)!)
    emit({ type: 'company', company: structuredClone(company) })
    return { company }
  },
  async me() {
    return { credits: store('nn.watch.credits', 1), watchlist: store('nn.watch.plan', false) }
  },
  async checkout(product) {
    if (product !== 'watchlist') save('nn.watch.credits', store('nn.watch.credits', 1) + (product === 'reports50' ? 50 : 10))
    else save('nn.watch.plan', true)
    return { checkoutUrl: `/success?mock=1&product=${product}` }
  },
  async demoShop() {
    return { url: 'https://northpole.example/pricing', plans: shopPlans }
  },
  async setDemoPrice(plan, price) {
    shopPlans = shopPlans.map((p) => (p.name === plan ? { ...p, price } : p))
  },
  async runDemoCheck() {
    const shop = companies.get('northpole')!
    const before = shop.facts.pricing ?? []
    const changed = shopPlans.find((p) => before.find((b) => b.name === p.name)?.price !== p.price)
    await wait(1500) // the monitor run
    if (!changed) return
    const old = before.find((b) => b.name === changed.name)!.price
    const up = parseFloat(changed.price.replace(/[^\d.]/g, '')) > parseFloat(old.replace(/[^\d.]/g, ''))
    const now = new Date().toISOString()
    const e: ChangeEvent = {
      id: `e-shop-${Date.now()}`, companyId: 'northpole', companyName: shop.name, signal: 'pricing',
      category: up ? 'price_up' : 'price_down', major: up,
      before: `${changed.name} ${old}`, after: `${changed.name} ${changed.price}`,
      beforeQuote: `${changed.name} — ${old}`, afterQuote: `${changed.name} — ${changed.price}`,
      beforeCapturedAt: new Date(Date.now() - 86400000).toISOString(), afterCapturedAt: now,
      source: 'watch', url: 'https://northpole.example/pricing',
    }
    events.push(e)
    shop.facts.pricing = structuredClone(shopPlans)
    shop.latest = e
    // Our own demo shop is the one place the NAUGHTY stamp is used: a price rise on stage flips it, dated today.
    if (up) shop.status = { kind: 'naughty', on: now.slice(0, 10), category: 'price_up' }
    const m = shop.coverage.months.at(-1)
    if (m) m.event = true
    emit({ type: 'event', event: e })
    emit({ type: 'company', company: structuredClone(shop) })
  },
}

// ---------- real (Henry's backend: apps/watch) ----------

export class WatchRequestError extends Error {
  readonly status: number

  constructor(status: number) {
    super(`Watch request failed (${status})`)
    this.status = status
  }
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(engineBase + path, {
    headers: { 'x-user-id': userId() },
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) throw new WatchRequestError(res.status)
  return res.json() as Promise<T>
}
async function post<T>(path: string, body: unknown): Promise<{ status: number; data: T }> {
  const res = await fetch(engineBase + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-user-id': userId() },
    body: JSON.stringify(body),
  })
  const data = res.status === 204 || res.status === 202 ? (null as T) : ((await res.json()) as T)
  if (!res.ok && res.status !== 402 && !(res.status === 404 && path === '/api/receipts')) {
    const error = data as { message?: string }
    throw new Error(error.message ?? `Request failed (${res.status}).`)
  }
  return { status: res.status, data }
}

const realApi: WatchApi = {
  lists: () => get('/api/lists'),
  list: (id) => get(`/api/lists/${encodeURIComponent(id)}`),
  company: (id) => get(`/api/companies/${encodeURIComponent(id)}`),
  changes: (q = {}) => {
    const p = new URLSearchParams()
    if (q.major) p.set('major', '1')
    if (q.list) p.set('list', q.list)
    if (q.signal) p.set('signal', q.signal)
    return get(`/api/changes?${p}`)
  },
  subscribe(onEvent) {
    let es: EventSource | null = null
    let retry = 0
    let closed = false
    const open = () => {
      es = new EventSource(`${engineBase}/api/changes/events?uid=${encodeURIComponent(userId())}`)
      es.onmessage = (m) => {
        try {
          onEvent(JSON.parse(m.data) as WatchEvent)
        } catch {
          // skip a malformed event
        }
      }
      es.onerror = () => {
        es?.close()
        if (!closed) retry = window.setTimeout(open, 2000)
      }
    }
    open()
    return () => {
      closed = true
      clearTimeout(retry)
      es?.close()
    }
  },
  async getReceipt(eventId) {
    const { status, data } = await post<Receipt>('/api/receipts', { eventId })
    if (status === 402) return { error: 'no_credits' }
    if (status === 404) return { error: 'no_snapshot', refunded: true }
    return data
  },
  receipt: (id) => get(`/api/receipts/${encodeURIComponent(id)}`),
  async addCompany(url, settings) {
    const { status, data } = await post<{ company: Company }>('/api/watchlist', { url, settings })
    if (status === 402) return { error: 'no_plan' }
    return data
  },
  async watchFromScan(scanId, settings) {
    const { status, data } = await post<{ company: Company }>('/api/watch', { scanId, settings })
    if (status === 402) return { error: 'no_plan' }
    return data
  },
  async isWatched(companyId) {
    const { companies } = await get<{ companies: Company[] }>('/api/lists/mine')
    return companies.some((c) => c.id === companyId)
  },
  async updateSettings(companyId, settings) {
    const res = await fetch(`${engineBase}/api/companies/${encodeURIComponent(companyId)}/settings`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-user-id': userId() },
      body: JSON.stringify(settings),
    })
    if (!res.ok) throw new Error(`${res.status}`)
    return res.json() as Promise<{ company: Company }>
  },
  async me() {
    // The engine's `credits` are deck checks; the watch pages count receipt credits.
    const m = await get<{ receiptCredits: number; watchlist: boolean }>('/api/me')
    return { credits: m.receiptCredits, watchlist: m.watchlist }
  },
  async checkout(product) {
    const { status, data } = await post<{ checkoutUrl: string }>('/api/checkout', { product: `v2_${product}` })
    if (status !== 200 || !data?.checkoutUrl) throw new Error('Checkout is unavailable')
    return data
  },
  demoShop: () => get('/api/demo-shop'),
  async setDemoPrice(plan, price) {
    await post('/api/demo-shop/price', { plan, price })
  },
  async runDemoCheck() {
    await post('/api/demo-shop/check', {})
  },
}

export const watchApi: WatchApi = isMock ? mockApi : realApi

export const watchIsLive = Boolean(engineBase) && !isMock
