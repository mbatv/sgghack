import type { Claim, ClaimStatus, LiveEvent } from '@sgg/shared'
import { mockStream } from './mock'
import './style.css'

// Elfred lens: shows one live verdict at a time on the 600×600 Ray-Ban Display.
// Black is transparent on the waveguide, so the page is black with bright type.

const params = new URLSearchParams(location.search)
const room = (params.get('room') ?? 'demo').replace(/[^a-z0-9-]/gi, '').slice(0, 32) || 'demo'
const skin = params.get('skin') === 'plain' ? 'plain' : 'xmas'
const API = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') ?? ''
const MAX_CARDS = 10

const LABELS: Record<'xmas' | 'plain', Record<ClaimStatus, string>> = {
  xmas: { pending: 'Checking…', supported: '✅ Nice', contradicted: '😈 Naughty', unverified: '⚠️ Check twice' },
  plain: { pending: 'Checking…', supported: 'Verified', contradicted: 'Contradicted', unverified: 'Unverified' },
}

interface Card {
  claim: Claim
  said: string
}

const state = {
  cards: [] as Card[],
  index: -1, // card on screen; follows the newest while the wearer hasn't paged back
  listening: false,
  connected: false,
  freshId: null as string | null,
}

const root = document.getElementById('lens')!
document.documentElement.dataset.skin = skin

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (text !== undefined) node.textContent = text // never innerHTML: all text comes from the network
  return node
}

function host(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

function trim(s: string, max: number): string {
  const t = s.trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

function render() {
  root.replaceChildren()

  const head = el('header', 'head')
  head.append(el('span', 'brand', 'Elfred'))
  const status = el('span', `status ${state.connected ? (state.listening ? 'is-live' : 'is-idle') : 'is-off'}`)
  status.append(el('span', 'dot'), document.createTextNode(state.connected ? (state.listening ? 'Listening' : 'Paused') : 'Connecting'))
  head.append(status)
  root.append(head)

  const card = state.cards[state.index]
  if (!card) {
    const empty = el('section', 'empty')
    empty.append(el('p', 'empty-title', 'Ready'), el('p', 'empty-text', 'Claims from the pitch will appear here.'))
    root.append(empty)
    return
  }

  const { claim, said } = card
  const section = el('section', `card card-${claim.status}${state.freshId === claim.id ? ' is-fresh' : ''}`)
  section.append(el('p', 'label', LABELS[skin][claim.status]))
  section.append(el('p', 'said', `“${trim(said || claim.text, 90)}”`))
  if (claim.status !== 'pending') {
    const evidence = claim.reasoning ?? claim.sources[0]?.quote
    if (evidence) section.append(el('p', 'evidence', trim(evidence, 140)))
    const src = claim.sources[0] ? host(claim.sources[0].url) : ''
    if (src) section.append(el('p', 'source', src))
  }
  root.append(section)

  if (state.cards.length > 1) {
    root.append(el('footer', 'pager', `${state.index + 1} of ${state.cards.length}`))
  }
}

function onEvent(e: LiveEvent) {
  switch (e.type) {
    case 'status':
      state.listening = e.listening
      break
    case 'claim': {
      const i = state.cards.findIndex((c) => c.claim.id === e.claim.id)
      const following = state.index === state.cards.length - 1
      if (i === -1) {
        state.cards.push({ claim: e.claim, said: e.said })
        if (state.cards.length > MAX_CARDS) state.cards.shift()
        if (following || state.index === -1) state.index = state.cards.length - 1
        else state.index = Math.min(state.index, state.cards.length - 1)
        state.freshId = e.claim.id
      } else {
        state.cards[i] = { claim: e.claim, said: e.said || state.cards[i].said }
        state.freshId = i === state.index ? e.claim.id : state.freshId
      }
      break
    }
    case 'transcript':
    case 'error':
      return
  }
  render()
  state.freshId = null
}

function page(delta: number) {
  if (state.cards.length === 0) return
  state.index = Math.max(0, Math.min(state.cards.length - 1, state.index + delta))
  render()
}

// Neural Band swipes and the touchpad arrive as arrow keys; taps as Enter.
document.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') page(-1)
  else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') page(1)
  else if (e.key === 'Enter' || e.key === ' ') page(state.index === state.cards.length - 1 ? -(state.cards.length - 1) : 1)
})

let touchX = 0
document.addEventListener('touchstart', (e) => (touchX = e.touches[0].clientX), { passive: true })
document.addEventListener(
  'touchend',
  (e) => {
    const dx = e.changedTouches[0].clientX - touchX
    if (Math.abs(dx) > 40) page(dx < 0 ? 1 : -1)
  },
  { passive: true },
)

function connect() {
  const es = new EventSource(`${API}/api/live/${encodeURIComponent(room)}/events`)
  es.onopen = () => {
    state.connected = true
    render()
  }
  es.onmessage = (m) => {
    try {
      onEvent(JSON.parse(m.data) as LiveEvent)
    } catch {
      // ignore a malformed event rather than blank the lens
    }
  }
  es.onerror = () => {
    state.connected = false
    render()
    es.close()
    setTimeout(connect, 2000)
  }
}

render()
if (params.has('mock')) {
  state.connected = true
  mockStream(onEvent)
} else {
  connect()
}
