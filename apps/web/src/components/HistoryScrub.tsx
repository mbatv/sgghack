import { useEffect, useRef, useState } from 'react'
import { useReducedMotion } from 'motion/react'
import './HistoryScrub.css'

// Interactive Time Machine example: the customers page of the demo company, snapshot by snapshot.

const SNAPSHOTS = [
  { label: 'Dec 2025', logos: 40 },
  { label: 'Mar 2026', logos: 31 },
  { label: 'Jun 2026', logos: 22 },
  { label: 'Sep 2026', logos: 15 },
  { label: 'Today', logos: 12 },
]

const DECK_CLAIM = 40

// Fictional customer wordmarks; the order is the order they disappear in reverse (the first 12 survive).
const NAMES = [
  'Nordfresh', 'Kauppa', 'Pakkas', 'Vihreä', 'Lumo', 'Satama', 'Kiito', 'Routa', 'Pohja', 'Halla',
  'Kelo', 'Tunturi', 'Revontuli', 'Aalto', 'Kide', 'Myrsky', 'Saaristo', 'Kuura', 'Paikka', 'Tuisku',
  'Hanki', 'Kaamos', 'Jäkälä', 'Polku', 'Virta', 'Kallio', 'Selkä', 'Ranta', 'Lahti', 'Niemi',
  'Koski', 'Salmi', 'Harju', 'Kangas', 'Suvi', 'Tähti', 'Ilta', 'Aamu', 'Puro', 'Lehto',
]

const SIGNALS = [
  ['Vanished customer logos', 'The deck still counts them; the website stopped showing them.'],
  ['A shrinking team page', 'Headcount claims checked against who is still listed.'],
  ['Pricing quietly removed', 'Self-serve plans that turned into “Contact sales”.'],
  ['A pivot in the headline', 'What the company said it did a year ago, word for word.'],
]

export function HistoryScrub() {
  const reduce = useReducedMotion()
  const root = useRef<HTMLElement>(null)
  const [i, setI] = useState(reduce ? SNAPSHOTS.length - 1 : 0)
  const [touched, setTouched] = useState(false)
  const [seen, setSeen] = useState(false)

  useEffect(() => {
    const el = root.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setSeen(true), { threshold: 0.45 })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  // Play through the history once when it first comes into view, unless the visitor grabs the slider.
  useEffect(() => {
    if (reduce || touched || !seen || i >= SNAPSHOTS.length - 1) return
    const t = window.setTimeout(() => setI((n) => n + 1), i === 0 ? 900 : 750)
    return () => clearTimeout(t)
  }, [reduce, touched, seen, i])

  const snap = SNAPSHOTS[i]
  const gap = DECK_CLAIM - snap.logos

  return (
    <section className="history-scrub wrap" ref={root} aria-labelledby="history-scrub-title">
      <div className="hs-text">
        <h2 id="history-scrub-title" className="section-title display">
          Rewind the website
        </h2>
        <p className="hs-lead">
          Websites change; decks don’t. Time Machine compares a company’s own pages with what they said 6 and 12 months ago. Drag through the
          history of this customers page.
        </p>
        <dl className="hs-signals">
          {SIGNALS.map(([t, d]) => (
            <div key={t}>
              <dt>{t}</dt>
              <dd>{d}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="hs-frame" data-ui>
        <div className="hs-bar">
          <span className="hs-url">sledway.example/customers</span>
          <span className="hs-date num">{snap.label === 'Today' ? 'Live page' : `Snapshot · ${snap.label}`}</span>
        </div>

        <div className="hs-page">
          <p className="hs-page-title">Trusted by teams across Europe</p>
          <ul className="hs-logos" aria-label={`${snap.logos} customer logos shown`}>
            {NAMES.map((n, k) => (
              <li key={n} className={k < snap.logos ? '' : 'is-gone'} aria-hidden={k >= snap.logos}>
                {n}
              </li>
            ))}
          </ul>
        </div>

        <div className="hs-readout">
          <div>
            <span className="hs-readout-label">Deck, page 4</span>
            <span className="hs-readout-value num">{DECK_CLAIM} customers</span>
          </div>
          <div>
            <span className="hs-readout-label">Website, {snap.label.toLowerCase() === 'today' ? 'today' : snap.label}</span>
            <span className={`hs-readout-value num${gap > 0 ? ' is-off' : ''}`}>{snap.logos} logos</span>
          </div>
          <div>
            <span className="hs-readout-label">Gap</span>
            <span className={`hs-readout-value num${gap > 0 ? ' is-off' : ''}`}>{gap > 0 ? `−${gap}` : 'none'}</span>
          </div>
        </div>

        <div className="hs-scrub">
          <label className="visually-hidden" htmlFor="hs-range">
            Snapshot date
          </label>
          <input
            id="hs-range"
            type="range"
            min={0}
            max={SNAPSHOTS.length - 1}
            step={1}
            value={i}
            aria-valuetext={snap.label}
            onChange={(e) => {
              setTouched(true)
              setI(Number(e.target.value))
            }}
            style={{ ['--p' as string]: `${(i / (SNAPSHOTS.length - 1)) * 100}%` }}
          />
          <ol className="hs-ticks" aria-hidden="true">
            {SNAPSHOTS.map((s, k) => (
              <li key={s.label} className={k === i ? 'is-current' : ''}>
                <button type="button" tabIndex={-1} onClick={() => (setTouched(true), setI(k))}>
                  {s.label}
                </button>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  )
}
