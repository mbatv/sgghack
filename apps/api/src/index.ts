import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { streamSSE } from 'hono/streaming'
import { EventEmitter } from 'node:events'
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import Database from 'better-sqlite3'
import { PRODUCTS, type Claim, type LiveEvent, type Product, type Scan, type ScanEvent } from '@sgg/shared'
import { demoScan } from '../../web/src/api/fixtures/demo-scan.ts'

// Contract: packages/shared/src/index.ts. This server runs every endpoint in REPLAY mode
// (scans replay the demo fixture, live claims match it by keyword) until the Claude + Keenable
// pipeline is plugged into runScan() / checkSpoken(). Credits, SSE and webhooks are real.

const db = new Database(process.env.DB_PATH ?? 'elfred.db')
db.exec(`
  CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, credits INTEGER NOT NULL DEFAULT 3, live_credits INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, user_id TEXT, product TEXT);
  CREATE TABLE IF NOT EXISTS scans (id TEXT PRIMARY KEY, user_id TEXT, url TEXT, events TEXT NOT NULL DEFAULT '[]');
`)

const user = (id: string) => {
  db.prepare('INSERT OR IGNORE INTO users (id) VALUES (?)').run(id)
  return db.prepare('SELECT credits, live_credits FROM users WHERE id = ?').get(id) as { credits: number; live_credits: number }
}

const bus = new EventEmitter()
bus.setMaxListeners(0)

// ---- scans ----
function emitScan(id: string, e: ScanEvent) {
  db.prepare(`UPDATE scans SET events = json_insert(events, '$[#]', json(?)) WHERE id = ?`).run(JSON.stringify(e), id)
  bus.emit(`scan:${id}`, e)
}
const scanEvents = (id: string): ScanEvent[] | null => {
  const row = db.prepare('SELECT events FROM scans WHERE id = ?').get(id) as { events: string } | undefined
  return row ? JSON.parse(row.events) : null
}
const finished = (events: ScanEvent[]) => events.some((e) => e.type === 'done' || e.type === 'error')
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function runScan(id: string, userId: string) {
  try {
    const s = demoScan
    emitScan(id, { type: 'meta', company: s.company, url: s.url })
    emitScan(id, { type: 'stage', stage: 'extract' })
    for (const c of s.claims) { await wait(220); emitScan(id, { type: 'claim', claim: { ...c, status: 'pending', reasoning: undefined, sources: [] } }) }
    emitScan(id, { type: 'stage', stage: 'verify' })
    for (const c of s.claims) { await wait(650); emitScan(id, { type: 'claim', claim: c }) }
    emitScan(id, { type: 'stage', stage: 'history' })
    for (const d of s.history) { await wait(700); emitScan(id, { type: 'history', diff: d }) }
    emitScan(id, { type: 'stage', stage: 'comparables' })
    await wait(800)
    if (s.comparables) emitScan(id, { type: 'comparables', rows: s.comparables })
    emitScan(id, { type: 'stage', stage: 'verdict' })
    await wait(1200)
    if (s.verdict) emitScan(id, { type: 'verdict', verdict: s.verdict })
    emitScan(id, { type: 'done' })
  } catch (err) {
    // Failed scans give the credit back: the "refund" in the pitch is real.
    db.prepare('UPDATE users SET credits = credits + 1 WHERE id = ?').run(userId)
    emitScan(id, { type: 'error', message: err instanceof Error ? err.message : 'Scan failed', refunded: true })
  }
}

function foldScan(id: string, url: string, events: ScanEvent[]): Scan {
  const scan: Scan = { id, company: '', url, status: 'running', claims: [], history: [] }
  for (const e of events) {
    if (e.type === 'meta') Object.assign(scan, { company: e.company, url: e.url })
    else if (e.type === 'claim') {
      const i = scan.claims.findIndex((c) => c.id === e.claim.id)
      if (i === -1) scan.claims.push(e.claim)
      else scan.claims[i] = e.claim
    } else if (e.type === 'history') scan.history.push(e.diff)
    else if (e.type === 'comparables') scan.comparables = e.rows
    else if (e.type === 'verdict') scan.verdict = e.verdict
    else if (e.type === 'done') scan.status = 'done'
    else if (e.type === 'error') scan.status = 'failed'
  }
  return scan
}

// ---- live rooms ----
const rooms = new Map<string, LiveEvent[]>()
function emitLive(room: string, e: LiveEvent) {
  const log = rooms.get(room) ?? []
  log.push(e)
  rooms.set(room, log.slice(-50))
  bus.emit(`live:${room}`, e)
}
const KEYWORDS: [RegExp, string][] = [
  [/customer|client|logo/i, 'c1'], [/arr|revenue|recurring/i, 'c2'], [/seed|raised|polar|round/i, 'c3'],
  [/google|spotify|founding team/i, 'c4'], [/team of|people|employees|headcount/i, 'c5'], [/market|billion/i, 'c6'],
  [/dhl|pilot/i, 'c8'], [/€49|self-serve|plans? from/i, 'c10'],
]
const CLAIMY = /\d|million|billion|customers?|raised|pilot|team|revenue|growing|signed/i

async function checkSpoken(room: string, text: string) {
  emitLive(room, { type: 'transcript', text })
  if (!CLAIMY.test(text)) return
  const id = `live-${randomUUID().slice(0, 8)}`
  const match = KEYWORDS.find(([re]) => re.test(text))
  const base = match ? demoScan.claims.find((c) => c.id === match[1]) : undefined
  const pending: Claim = { id, type: base?.type ?? 'traction', text, status: 'pending', sources: [] }
  emitLive(room, { type: 'claim', said: text, claim: pending })
  await wait(1500)
  const done: Claim = base
    ? { ...base, id, text, page: undefined }
    : { ...pending, status: 'unverified', reasoning: 'No public source found for this yet.' }
  emitLive(room, { type: 'claim', said: text, claim: done })
}

// ---- http ----
const app = new Hono()
app.use('*', cors())

const uid = (c: { req: { header: (k: string) => string | undefined; query: (k: string) => string | undefined } }) =>
  (c.req.header('x-user-id') ?? c.req.query('uid') ?? '').slice(0, 64)

app.get('/api/health', (c) => c.json({ ok: true, mode: 'replay', time: new Date().toISOString() }))

app.get('/api/me', (c) => {
  const id = uid(c)
  if (!id) return c.json({ error: 'no_user' }, 400)
  const u = user(id)
  return c.json({ credits: u.credits, liveCredits: u.live_credits })
})

app.post('/api/scans', async (c) => {
  const id = uid(c)
  if (!id) return c.json({ error: 'no_user' }, 400)
  const body = await c.req.parseBody()
  const deck = body.deck
  const url = typeof body.url === 'string' ? body.url : ''
  // The deck is optional: without one the scan checks the website's own claims and history.
  if (deck !== undefined && (!(deck instanceof File) || deck.size > 25 * 1024 * 1024)) return c.json({ error: 'bad_deck' }, 400)
  if (!url) return c.json({ error: 'no_url' }, 400)
  user(id)
  const spent = db.prepare('UPDATE users SET credits = credits - 1 WHERE id = ? AND credits > 0').run(id)
  if (spent.changes === 0) return c.json({ error: 'no_credits' }, 402)
  const scanId = randomUUID().slice(0, 12)
  db.prepare('INSERT INTO scans (id, user_id, url) VALUES (?, ?, ?)').run(scanId, id, url)
  void runScan(scanId, id)
  return c.json({ scanId })
})

app.get('/api/scans/:id', (c) => {
  const id = c.req.param('id')
  const row = db.prepare('SELECT url, events FROM scans WHERE id = ?').get(id) as { url: string; events: string } | undefined
  if (!row) return c.json({ error: 'not_found' }, 404)
  return c.json(foldScan(id, row.url, JSON.parse(row.events)))
})

app.get('/api/scans/:id/events', (c) => {
  const id = c.req.param('id')
  if (!scanEvents(id)) return c.json({ error: 'not_found' }, 404)
  return streamSSE(c, async (stream) => {
    // Subscribe before replaying so nothing emitted in between is lost; replay covers reloads and late joins.
    const queue: ScanEvent[] = []
    const on = (e: ScanEvent) => queue.push(e)
    bus.on(`scan:${id}`, on)
    stream.onAbort(() => bus.off(`scan:${id}`, on))
    const past = scanEvents(id) ?? []
    for (const e of past) await stream.writeSSE({ data: JSON.stringify(e) })
    let sent = past.length
    let done = finished(past)
    queue.splice(0, queue.length) // already covered by the replay
    while (!done && !stream.aborted) {
      await wait(100)
      const all = scanEvents(id) ?? []
      for (const e of all.slice(sent)) await stream.writeSSE({ data: JSON.stringify(e) })
      sent = all.length
      done = finished(all)
    }
    bus.off(`scan:${id}`, on)
  })
})

app.post('/api/live', (c) => {
  const id = uid(c)
  if (!id) return c.json({ error: 'no_user' }, 400)
  user(id)
  const spent = db.prepare('UPDATE users SET live_credits = live_credits - 1 WHERE id = ? AND live_credits > 0').run(id)
  if (spent.changes === 0) return c.json({ error: 'no_credits' }, 402)
  const room = randomUUID().replace(/-/g, '').slice(0, 4).toUpperCase()
  rooms.set(room, [{ type: 'status', listening: true }])
  return c.json({ room })
})

app.post('/api/live/:room/transcript', async (c) => {
  const room = c.req.param('room').slice(0, 32)
  if (room !== 'demo' && !rooms.has(room)) return c.json({ error: 'not_found' }, 404)
  const { text } = await c.req.json<{ text?: string }>()
  if (!text?.trim()) return c.json({ error: 'empty' }, 400)
  void checkSpoken(room, text.trim().slice(0, 500))
  return c.body(null, 202)
})

app.get('/api/live/:room/recent', (c) => c.json((rooms.get(c.req.param('room')) ?? []).slice(-10)))

app.get('/api/live/:room/events', (c) => {
  const room = c.req.param('room').slice(0, 32)
  return streamSSE(c, async (stream) => {
    for (const e of (rooms.get(room) ?? [{ type: 'status', listening: true } as LiveEvent]).slice(-10))
      await stream.writeSSE({ data: JSON.stringify(e) })
    const on = (e: LiveEvent) => void stream.writeSSE({ data: JSON.stringify(e) })
    bus.on(`live:${room}`, on)
    stream.onAbort(() => bus.off(`live:${room}`, on))
    while (!stream.aborted) {
      await wait(15000)
      await stream.write(': ping\n\n') // keeps proxies from closing an idle stream
    }
  })
})

// ---- payments (CREEM) ----
const CREEM = process.env.CREEM_API_BASE ?? 'https://test-api.creem.io/v1'
const APP_URL = process.env.APP_URL ?? 'http://localhost:5173'
const PRODUCT_IDS: Record<Product, string | undefined> = {
  single: process.env.CREEM_PRODUCT_SINGLE,
  founder: process.env.CREEM_PRODUCT_FOUNDER,
  live: process.env.CREEM_PRODUCT_LIVE,
  pack10: process.env.CREEM_PRODUCT_PACK10,
}

function grant(userId: string, product: Product, orderId: string) {
  const inserted = db.prepare('INSERT OR IGNORE INTO orders (id, user_id, product) VALUES (?, ?, ?)').run(orderId, userId, product)
  if (inserted.changes === 0) return // webhook retry: already granted
  user(userId)
  const col = product === 'live' ? 'live_credits' : 'credits'
  db.prepare(`UPDATE users SET ${col} = ${col} + ? WHERE id = ?`).run(PRODUCTS[product].credits, userId)
}

app.post('/api/checkout', async (c) => {
  const id = uid(c)
  const { product } = await c.req.json<{ product: Product }>()
  if (!id || !(product in PRODUCTS)) return c.json({ error: 'bad_request' }, 400)
  const productId = PRODUCT_IDS[product]
  if (!process.env.CREEM_API_KEY || !productId) {
    // No CREEM keys yet: grant directly so the flow can be demoed. Remove once test keys are in .env.
    grant(id, product, `dev-${randomUUID()}`)
    return c.json({ checkoutUrl: `${APP_URL}/success?product=${product}` })
  }
  const res = await fetch(`${CREEM}/checkouts`, {
    method: 'POST',
    headers: { 'x-api-key': process.env.CREEM_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      product_id: productId,
      request_id: `${id}:${product}:${Date.now()}`,
      success_url: `${APP_URL}/success?product=${product}`,
      metadata: { userId: id, product },
    }),
  })
  if (!res.ok) return c.json({ error: 'checkout_failed', detail: await res.text() }, 502)
  const checkout = (await res.json()) as { checkout_url: string }
  return c.json({ checkoutUrl: checkout.checkout_url })
})

app.post('/api/webhooks/creem', async (c) => {
  const raw = await c.req.text()
  const secret = process.env.CREEM_WEBHOOK_SECRET
  if (!secret) return c.json({ error: 'not_configured' }, 503)
  const sig = c.req.header('creem-signature') ?? ''
  const expected = createHmac('sha256', secret).update(raw).digest('hex')
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected)))
    return c.json({ error: 'invalid_signature' }, 401)
  const event = JSON.parse(raw)
  if (event.eventType === 'checkout.completed') {
    const { userId, product } = event.object?.metadata ?? {}
    const orderId = event.object?.order?.id ?? event.object?.id
    if (typeof userId === 'string' && product in PRODUCTS && orderId) grant(userId, product as Product, orderId)
  }
  return c.json({ received: true })
})

const port = Number(process.env.PORT ?? 8787)
serve({ fetch: app.fetch, port }, () => console.log(`api on http://localhost:${port} (replay mode)`))
