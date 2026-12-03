import type { Claim, ClaimStatus, LiveEvent } from '@sgg/shared'
import { connect, type ConnState } from './connection'
import { speakVerdict } from './speak'
import { mockStream } from './mock'
import './style.css'

// Elfred lens: one live verdict at a time on the 600×600 Ray-Ban Display.
// The display is additive (black = see-through), so the page is black and all colour sits on bright type.
// Input: the Neural Band and touchpad arrive as keydown ArrowUp/Down/Left/Right and Enter.

const params = new URLSearchParams(location.search)
const room = (params.get('room') ?? 'demo').replace(/[^a-z0-9-]/gi, '').slice(0, 32) || 'demo'
const skin = params.get('skin') === 'plain' ? 'plain' : 'xmas'
const speak = params.get('speak') === '1'
function apiOrigin(): string {
  const paired = params.get('api')
  if (paired) {
    try {
      const url = new URL(paired)
      if (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost')) return url.origin
    } catch {
      // Fall back to the configured engine.
    }
  }
  return String(import.meta.env.VITE_WATCH_API ?? import.meta.env.VITE_API_BASE ?? '').replace(/\/+$/, '')
}
const API = apiOrigin()
const MAX_CARDS = 12

const LABELS: Record<'xmas' | 'plain', Record<ClaimStatus, string>> = {
  xmas: { pending: 'Checking', supported: 'Nice', contradicted: 'Naughty', unverified: 'Check twice' },
  plain: { pending: 'Checking', supported: 'Verified', contradicted: 'Contradicted', unverified: 'Unverified' },
}

const CONN_TEXT: Record<ConnState, string> = {
  connecting: 'Connecting',
  live: 'Live',
  retrying: 'Reconnecting',
  offline: 'Offline',
}

interface Card {
  claim: Claim
  said: string
}

const state = {
  cards: [] as Card[],
  index: -1, // card on screen; follows the newest unless the wearer paged back
  listening: true,
  conn: 'connecting' as ConnState,
  freshId: null as string | null,
}

const root = document.getElementById('lens')!
document.documentElement.dataset.skin = skin
root.focus() // keydown goes to the focused document; make sure it's ours

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (text !== undefined) node.textContent = text // never innerHTML: every string here came from the network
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
  const following = state.index === state.cards.length - 1
  root.replaceChildren()

  // Header: brand + connection
  const head = el('header', 'head')
  head.append(el('span', 'brand', 'Elfred'))
  const live = state.conn === 'live'
  const conn = el('span', `conn conn-${live ? (state.listening ? 'live' : 'paused') : state.conn}`)
  conn.append(el('span', 'dot'), document.createTextNode(live ? (state.listening ? 'Listening' : 'Paused') : CONN_TEXT[state.conn]))
  head.append(conn)
  root.append(head)

  const card = state.cards[state.index]
  if (!card) {
    const empty = el('section', 'empty')
    empty.append(el('p', 'empty-title', 'Ready'), el('p', 'empty-text', 'Verdicts on what the founder says appear here.'))
    root.append(empty)
  } else {
    const { claim, said } = card
    const section = el('section', `card card-${claim.status}${state.freshId === claim.id ? ' is-fresh' : ''}`)
    const text = LABELS[skin][claim.status]
    const label = el('p', `label${text.length > 8 ? ' is-long' : ''}`)
    label.append(el('span', 'label-mark'), document.createTextNode(text))
    section.append(label)
    section.append(el('p', 'said', `“${trim(said || claim.text, 84)}”`))
    if (claim.status === 'pending') {
      section.append(el('p', 'evidence evidence-pending', 'Searching the web and the company’s site history…'))
    } else {
      const evidence = claim.reasoning ?? claim.sources[0]?.quote
      if (evidence) section.append(el('p', 'evidence', trim(evidence, 120)))
      const src = claim.sources[0] ? host(claim.sources[0].url) : ''
      if (src) section.append(el('p', 'source', src))
    }
    root.append(section)
  }

  // Footer: tally + position
  const flags = state.cards.filter((c) => c.claim.status === 'contradicted').length
  const checked = state.cards.filter((c) => c.claim.status !== 'pending').length
  const foot = el('footer', 'foot')
  const tally = el('span', 'tally')
  if (state.cards.length > 0) {
    const f = el('b', flags > 0 ? 'tally-flags' : '', String(flags))
    tally.append(f, document.createTextNode(` ${flags === 1 ? 'flag' : 'flags'} · ${checked} checked`))
  }
  foot.append(tally)
  if (state.cards.length > 1) {
    foot.append(el('span', `pos${following ? '' : ' is-back'}`, following ? `Latest · ${state.cards.length}` : `${state.index + 1} of ${state.cards.length}`))
  }
  root.append(foot)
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
        if (state.cards.length > MAX_CARDS) {
          state.cards.shift()
          if (!following) state.index = Math.max(0, state.index - 1)
        }
        if (following) state.index = state.cards.length - 1
        state.freshId = following ? e.claim.id : null
      } else {
        const before = state.cards[i].claim.status
        state.cards[i] = { claim: e.claim, said: e.said || state.cards[i].said }
        state.freshId = i === state.index && before !== e.claim.status ? e.claim.id : null
      }
      if (speak) speakVerdict(e.claim)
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

// Neural Band / touchpad: swipe = arrow keys, pinch / tap = Enter. Escape and Backspace are the system's back,
// so they are left alone and the wearer can always leave the app.
document.addEventListener('keydown', (e) => {
  switch (e.key) {
    case 'ArrowLeft':
    case 'ArrowUp':
      page(-1)
      break
    case 'ArrowRight':
    case 'ArrowDown':
      page(1)
      break
    case 'Enter':
      page(state.cards.length) // jump back to the newest verdict
      break
    default:
      return
  }
  e.preventDefault()
})

// Ask the screen to stay on during a meeting where supported; harmless where it isn't.
async function keepAwake() {
  try {
    await (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<unknown> } }).wakeLock?.request('screen')
  } catch {
    // not allowed or not supported
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    keepAwake()
    root.focus()
  }
})
keepAwake()

render()
if (params.has('mock')) {
  state.conn = 'live'
  mockStream(onEvent)
} else {
  connect({
    base: API,
    room,
    onEvent,
    onState: (s) => {
      state.conn = s
      render()
    },
  })
}
