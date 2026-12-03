import { useEffect, useRef } from 'react'
import { AnimatePresence, animate, motion, useReducedMotion } from 'motion/react'
import type { Claim, Verdict } from '@sgg/shared'
import { useCopy } from '../copy'

const EASE = [0.23, 1, 0.32, 1] as const

function Score({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const reduce = useReducedMotion()
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (reduce) {
      el.textContent = String(value)
      return
    }
    const controls = animate(0, value, {
      duration: 0.9,
      ease: EASE,
      onUpdate: (v) => (el.textContent = String(Math.round(v))),
    })
    return () => controls.stop()
  }, [value, reduce])
  return <span ref={ref} className="num">0</span>
}

export function VerdictPanel({ claims, verdict }: { claims: Claim[]; verdict: Verdict | null }) {
  const copy = useCopy()
  const checked = claims.filter((c) => c.status !== 'pending').length
  const count = (s: Claim['status']) => claims.filter((c) => c.status === s).length
  const latestFlag = [...claims].reverse().find((c) => c.status === 'contradicted')
  const tone = verdict ? { nice: 'nice', naughty: 'naughty', check_twice: 'check' }[verdict.label] : 'idle'

  return (
    <section className={`verdict verdict-${tone}`} aria-labelledby="verdict-title" aria-live="polite">
      <h2 id="verdict-title" className="panel-title">
        Verdict
      </h2>

      <AnimatePresence mode="wait" initial={false}>
        {verdict ? (
          <motion.div
            key="verdict"
            className="verdict-body"
            initial={{ opacity: 0, y: 12, filter: 'blur(6px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            transition={{ duration: 0.45, ease: EASE }}
          >
            <p className="verdict-word display">{copy.verdict[verdict.label]}</p>
            <p className="verdict-score">
              <Score value={verdict.score} />
              <span> / 100</span>
            </p>
            <p className="verdict-summary">{verdict.summary}</p>
          </motion.div>
        ) : (
          <motion.div key="progress" className="verdict-body" exit={{ opacity: 0, transition: { duration: 0.15 } }}>
            <p className="verdict-progress-label num">
              {claims.length === 0 ? 'Reading the deck…' : `${checked} of ${claims.length} claims checked`}
            </p>
            <div className="progress" aria-hidden="true">
              <span style={{ transform: `scaleX(${claims.length ? checked / claims.length : 0})` }} />
            </div>
            <p className="verdict-latest">
              <span className="verdict-latest-label">Latest flag</span>
              <span className={`verdict-latest-text${latestFlag ? ' is-flag' : ''}`} key={latestFlag?.id ?? 'none'}>
                {latestFlag ? latestFlag.text : 'Nothing contradicted so far'}
              </span>
            </p>
          </motion.div>
        )}
      </AnimatePresence>

      <dl className="tally num">
        <div className="tally-supported">
          <dt>{copy.status.supported}</dt>
          <dd>{count('supported')}</dd>
        </div>
        <div className="tally-contradicted">
          <dt>{copy.status.contradicted}</dt>
          <dd>{count('contradicted')}</dd>
        </div>
        <div className="tally-unverified">
          <dt>{copy.status.unverified}</dt>
          <dd>{count('unverified')}</dd>
        </div>
      </dl>
    </section>
  )
}
