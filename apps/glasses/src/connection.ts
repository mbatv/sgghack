import type { LiveEvent } from '@sgg/shared'

export type ConnState = 'connecting' | 'live' | 'retrying' | 'offline'

interface Options {
  base: string
  room: string
  onEvent: (e: LiveEvent) => void
  onState: (s: ConnState) => void
}

// SSE with our own backoff (1s → 30s cap). The browser's built-in EventSource retry is fixed and silent,
// so we close on error and reopen ourselves. On reconnect the server replays the last events, and the
// lens dedupes claims by id, so nothing is lost while the display slept.
export function connect({ base, room, onEvent, onState }: Options): () => void {
  const url = `${base}/api/live/${encodeURIComponent(room)}/events`
  let es: EventSource | null = null
  let timer = 0
  let delay = 1000
  let stopped = false

  const schedule = () => {
    clearTimeout(timer)
    if (stopped) return
    onState(navigator.onLine === false ? 'offline' : 'retrying')
    timer = window.setTimeout(open, delay)
    delay = Math.min(delay * 2, 30000)
  }

  const handle = (raw: string) => {
    try {
      onEvent(JSON.parse(raw) as LiveEvent)
    } catch {
      // a malformed event shouldn't blank the lens
    }
  }

  function open() {
    if (stopped) return
    es?.close()
    if (typeof EventSource === 'undefined') {
      poll()
      return
    }
    onState('connecting')
    es = new EventSource(url)
    es.onopen = () => {
      delay = 1000
      onState('live')
    }
    es.onmessage = (m) => handle(m.data)
    es.onerror = () => {
      es?.close()
      es = null
      schedule()
    }
  }

  // Fallback only for a runtime without EventSource. Needs GET /api/live/:room/recent -> LiveEvent[] (not in the contract yet).
  async function poll() {
    if (stopped) return
    try {
      const res = await fetch(`${base}/api/live/${encodeURIComponent(room)}/recent`, { cache: 'no-store' })
      if (!res.ok) throw new Error(String(res.status))
      ;((await res.json()) as LiveEvent[]).forEach(onEvent)
      onState('live')
      delay = 1500
    } catch {
      onState('retrying')
    }
    timer = window.setTimeout(poll, delay)
  }

  // The lens stops running while the glasses sleep; reconnect at once when it's visible again.
  const onVisible = () => {
    if (document.visibilityState === 'visible' && (!es || es.readyState === EventSource.CLOSED)) {
      delay = 1000
      open()
    }
  }
  const onOnline = () => {
    delay = 1000
    open()
  }
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('online', onOnline)
  window.addEventListener('offline', () => onState('offline'))

  open()
  return () => {
    stopped = true
    clearTimeout(timer)
    es?.close()
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('online', onOnline)
  }
}
