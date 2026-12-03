import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'motion/react'
import { ArrowRight } from 'lucide-react'
import { useCredits } from '../credits'
import type { PendingAdd } from '@sgg/shared'
import { watchApi } from '../watch/api'
import { refreshWatchMe } from '../watch/useWatchMe'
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
// Watchlist and receipt-pack purchases: wait for the plan or the credits to show, then send the user on.
// A website check bought with the watchlist: the engine adds it (or refunds), so wait for its outcome instead.
const ADD_GIVE_UP_MS = 6 * 60000 // finding a company's website can take a few minutes
const FINAL = new Set<PendingAdd['status']>(['added', 'failed', 'refunded', 'refund_failed', 'refund_unknown'])

function WatchSuccess({ product }: { product: 'watchlist' | 'receipts' }) {
  const [ready, setReady] = useState<{ credits: number; watchlist: boolean } | null>(null)
  const [added, setAdded] = useState<{ id: string; name: string } | null>(null)
  const [outcome, setOutcome] = useState<PendingAdd | null>(null)
  const [slow, setSlow] = useState(false)
  // Only the checkout that carried a website check returns with add=1; anything else drops a stale one.
  const [pendingAdd] = useState(() => {
    const params = new URLSearchParams(location.search)
    try {
      const site = product === 'watchlist' && params.get('add') === '1' ? sessionStorage.getItem('nn.pendingAdd') : null
      if (!site) sessionStorage.removeItem('nn.pendingAdd')
      return site
    } catch {
      return null
    }
  })
  const [orderId] = useState(() => new URLSearchParams(location.search).get('order_id')) // added by CREEM

  useEffect(() => {
    const started = Date.now()
    let timer = 0
    let stopped = false
    const tick = async () => {
      try {
        const me = await watchApi.me()
        if (stopped) return
        if (pendingAdd) {
          const p = me.pendingAdd
          // nn.pendingAdd stays until a later return page without add=1, so a reload still shows this result
          if (p && (orderId ? p.orderId === orderId : p.query === pendingAdd) && FINAL.has(p.status)) {
            setOutcome(p)
            setReady(me)
            refreshWatchMe()
            return
          }
        } else if (product === 'watchlist' ? me.watchlist : me.credits > 0) {
          // finish the Watch that sent the user to checkout
          let pending: string | null = null
          try {
            pending = sessionStorage.getItem('nn.pendingWatch')
            sessionStorage.removeItem('nn.pendingWatch')
          } catch {
            // ignore
          }
          if (product === 'watchlist' && pending) {
            const r = await watchApi.watchFromScan(pending).catch(() => null)
            if (r && !('error' in r)) setAdded({ id: r.company.id, name: r.company.name })
          }
          setReady(me)
          refreshWatchMe()
          return
        }
      } catch {
        // try again below
      }
      if (Date.now() - started > (pendingAdd ? ADD_GIVE_UP_MS : GIVE_UP_MS)) return setSlow(true)
      timer = window.setTimeout(tick, POLL_MS)
    }
    tick()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [product, pendingAdd, orderId])

  const refunded = outcome?.status === 'refunded'
  const needsHelp = outcome?.status === 'refund_failed' || outcome?.status === 'refund_unknown'
  const companyId = outcome?.status === 'added' ? outcome.companyId : null
  const waiting = pendingAdd
    ? slow
      ? `Payment received. Elfred is still looking for ${pendingAdd}; refresh this page in a minute.`
      : `Payment received. Elfred is looking for ${pendingAdd} and its website; this can take a few minutes.`
    : slow
      ? 'Payment received. It can take a minute to show; refresh this page shortly.'
      : 'This takes a few seconds.'

  return (
    <main className="success wrap">
      {ready === null ? (
        <section className="success-body" aria-live="polite">
          <h1 className="display">Confirming payment</h1>
          <p>{waiting}</p>
        </section>
      ) : (
        <motion.section
          className="success-body"
          aria-live="polite"
          initial={{ opacity: 0, y: 16, filter: 'blur(6px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          transition={{ duration: 0.45, ease: EASE }}
        >
          <h1 className="display">
            {refunded ? 'Payment refunded' : needsHelp ? 'Company not found' : product === 'watchlist' ? 'Watchlist active' : 'Receipts added'}
          </h1>
          <p className="success-count">
            {outcome?.message ? (
              outcome.message
            ) : product === 'watchlist' ? (
              added ? `${added.name} is on your watchlist. Elfred tells you when it changes.` : 'Watch up to 25 companies. Elfred tells you when they change.'
            ) : (
              <>
                <span className="num">{ready.credits}</span> receipt credits ready.
              </>
            )}
          </p>
          {refunded ? (
            <Link className="btn" to="/">
              Back to Elfred <ArrowRight size={18} aria-hidden="true" />
            </Link>
          ) : (
            <Link className="btn" to={companyId ? `/watch/${companyId}` : added ? `/watch/${added.id}` : '/watch'}>
              {companyId ? `Open ${pendingAdd}` : added ? `Open ${added.name}` : 'Open the watchlist'} <ArrowRight size={18} aria-hidden="true" />
            </Link>
          )}
        </motion.section>
      )}
    </main>
  )
}

export function Success() {
  const product = new URLSearchParams(location.search).get('product')
  if (product === 'watchlist' || product === 'receipts') return <WatchSuccess product={product} />
  return <ReportSuccess />
}

function ReportSuccess() {
  const { refresh } = useCredits()
  const [credits, setCredits] = useState<number | null>(null)
  const isLive = new URLSearchParams(location.search).get('product') === 'live'
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    const live = new URLSearchParams(location.search).get('product') === 'live'
    const before = creditsBefore()
    const started = Date.now()
    let timer = 0
    let stopped = false

    const tick = async () => {
      const me = await refresh()
      if (stopped) return
      const c = me ? (live ? (me.liveCredits ?? 0) : me.credits) : null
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
            <span className="num">{credits}</span>{' '}
            {isLive ? (credits === 1 ? 'live meeting' : 'live meetings') : credits === 1 ? 'report' : 'reports'} ready.
          </p>
          <Link className="btn" to={isLive ? '/live' : '/'}>
            {isLive ? 'Start live mode' : 'Run diligence'} <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </motion.section>
      )}
    </main>
  )
}
