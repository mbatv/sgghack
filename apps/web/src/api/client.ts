import type { Product, Scan, ScanEvent } from '@sgg/shared'
import { mockApi } from './mock'

export interface Api {
  startScan(deck: File, url: string): Promise<{ scanId: string } | { error: 'no_credits' }>
  subscribe(scanId: string, onEvent: (e: ScanEvent) => void): () => void
  getScan(scanId: string): Promise<Scan>
  getMe(): Promise<{ credits: number }>
  checkout(product: Product): Promise<{ checkoutUrl: string }>
}

const USER_KEY = 'nn.userId'

function userId(): string {
  try {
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

const realApi: Api = {
  async startScan(deck, url) {
    const body = new FormData()
    body.append('deck', deck)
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

export const api: Api = useMock() ? mockApi : realApi
