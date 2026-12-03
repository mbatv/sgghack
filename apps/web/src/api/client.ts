import type { LiveEvent, Product, Scan, ScanEvent } from '@sgg/shared'
import { mockApi } from './mock'

export interface Me {
  credits: number
  liveCredits?: number
}

export interface Api {
  startScan(deck: File | null, url: string): Promise<{ scanId: string } | { error: 'no_credits' }> // no deck = website-only check
  subscribe(scanId: string, onEvent: (e: ScanEvent) => void): () => void
  getScan(scanId: string): Promise<Scan>
  getMe(): Promise<Me>
  checkout(product: Product): Promise<{ checkoutUrl: string }>
  startLive(): Promise<{ room: string } | { error: 'no_credits' }>
  sendTranscript(room: string, text: string): Promise<void>
  subscribeLive(room: string, onEvent: (e: LiveEvent) => void): () => void
}

const USER_KEY = 'nn.userId'

export function userId(): string {
  try {
    // Developer link: ?as=dev-<name> pins this browser to a shared developer identity the engine marked as paid.
    // Only dev- ids are accepted, so a link can never pin someone to a normal user's id. Not a login: real
    // entitlements need server-issued sessions.
    const pinned = new URLSearchParams(location.search).get('as')
    if (pinned && /^dev-[a-z0-9-]{2,36}$/i.test(pinned)) localStorage.setItem(USER_KEY, pinned)
    let id = localStorage.getItem(USER_KEY)
    if (!id) {
      id = crypto.randomUUID()
      localStorage.setItem(USER_KEY, id)
    }
    return id
  } catch {
    return 'anonymous'
  }
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
  return res.json() as Promise<T>
}

function sse<E>(url: string, onEvent: (e: E) => void, onDrop: () => void): () => void {
  let es: EventSource | null = null
  let retry = 0
  let closed = false
  const open = () => {
    es = new EventSource(url)
    es.onmessage = (m) => {
      try {
        onEvent(JSON.parse(m.data) as E)
      } catch {
        // skip a malformed event
      }
    }
    es.onerror = () => {
      es?.close()
      if (closed) return
      onDrop()
      retry = window.setTimeout(open, 2000)
    }
  }
  open()
  return () => {
    closed = true
    clearTimeout(retry)
    es?.close()
  }
}

const realApi: Api = {
  async startScan(deck, url) {
    const body = new FormData()
    if (deck) body.append('deck', deck)
    body.append('url', url)
    const res = await fetch('/api/scans', { method: 'POST', body, headers: { 'x-user-id': userId() } })
    if (res.status === 402) return { error: 'no_credits' }
    return json(res)
  },
  subscribe(scanId, onEvent) {
    // EventSource can't send headers, so the user id goes in the query string.
    const es = new EventSource(`/api/scans/${scanId}/events?uid=${encodeURIComponent(userId())}`)
    es.onmessage = (m) => {
      const e = JSON.parse(m.data) as ScanEvent
      onEvent(e)
      if (e.type === 'done' || e.type === 'error') es.close()
    }
    es.onerror = () => {
      if (es.readyState === EventSource.CLOSED) return
      es.close()
      onEvent({ type: 'error', message: 'Lost connection to the scan.', refunded: false })
    }
    return () => es.close()
  },
  async getScan(scanId) {
    return json(await fetch(`/api/scans/${scanId}`, { headers: { 'x-user-id': userId() } }))
  },
  async getMe() {
    return json(await fetch('/api/me', { headers: { 'x-user-id': userId() } }))
  },
  async checkout(product) {
    return json(
      await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-user-id': userId() },
        body: JSON.stringify({ product }),
      }),
    )
  },
  async startLive() {
    const res = await fetch('/api/live', { method: 'POST', headers: { 'x-user-id': userId() } })
    if (res.status === 402) return { error: 'no_credits' }
    return json(res)
  },
  async sendTranscript(room, text) {
    const res = await fetch(`/api/live/${encodeURIComponent(room)}/transcript`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-user-id': userId() },
      body: JSON.stringify({ text }),
    })
    if (!res.ok) throw new Error(`${res.status}`)
  },
  subscribeLive(room, onEvent) {
    // Live keeps reconnecting: a meeting shouldn't end because the wifi blinked.
    return sse<LiveEvent>(`/api/live/${encodeURIComponent(room)}/events`, onEvent, () =>
      onEvent({ type: 'error', message: 'Reconnecting…' }),
    )
  },
}

function useMock(): boolean {
  if (import.meta.env.VITE_MOCK === '1') return true
  const p = new URLSearchParams(location.search)
  if (p.has('mock') || p.get('replay') === 'demo') {
    try {
      sessionStorage.setItem('nn.mock', '1')
    } catch {
      // ignore
    }
    return true
  }
  try {
    return sessionStorage.getItem('nn.mock') === '1'
  } catch {
    return false
  }
}

export const isMock = useMock()

export const api: Api = isMock ? mockApi : realApi
