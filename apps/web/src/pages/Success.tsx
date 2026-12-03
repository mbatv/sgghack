import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'motion/react'
import { ArrowRight } from 'lucide-react'
import { useCredits } from '../credits'
import './Success.css'

const EASE = [0.23, 1, 0.32, 1] as const
const POLL_MS = 1500
const GIVE_UP_MS = 30000

function creditsBefore(): number | null {
  try {
    const v = sessionStorage.getItem('nn.creditsBefore')
    return v === null ? null : Number(v)
  } catch {
    return null
  }
}

// CREEM redirects here after payment. The webhook adds credits a moment later, so poll until they show up.
export function Success() {
  const { refresh } = useCredits()
  const [credits, setCredits] = useState<number | null>(null)
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    const before = creditsBefore()
    const started = Date.now()
    let timer = 0
    let stopped = false

    const tick = async () => {
      const c = await refresh()
      if (stopped) return
      if (c !== null && (before === null || c > before)) {
        setCredits(c)
        try {
          sessionStorage.removeItem('nn.creditsBefore')
        } catch {
          // ignore
        }
        return
      }
      if (Date.now() - started > GIVE_UP_MS) {
        setSlow(true)
        return
      }
      timer = window.setTimeout(tick, POLL_MS)
    }
    tick()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [refresh])

  return (
    <main className="success wrap">
      {credits === null ? (
        <section className="success-body" aria-live="polite">
          <h1 className="display">Confirming payment</h1>
          <p>{slow ? 'Payment received. Your reports can take a minute to appear; refresh this page shortly.' : 'This takes a few seconds.'}</p>
        </section>
      ) : (
        <motion.section
          className="success-body"
          aria-live="polite"
          initial={{ opacity: 0, y: 16, filter: 'blur(6px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          transition={{ duration: 0.45, ease: EASE }}
        >
          <h1 className="display">Payment received</h1>
          <p className="success-count">
            <span className="num">{credits}</span> {credits === 1 ? 'report' : 'reports'} ready to run.
          </p>
          <Link className="btn" to="/">
            Run diligence <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </motion.section>
      )}
    </main>
  )
}
