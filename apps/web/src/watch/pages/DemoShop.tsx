import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowRight, Radar } from 'lucide-react'
import type { ChangeEvent, Company, PricingPlan } from '@sgg/shared'
import { watchApi } from '../api'
import { useReceiptFlow } from '../useReceiptFlow'
import { ChangeRow } from '../components/ChangeRow'
import { CompanyStamp } from '../components/CompanyStamp'
import '../components/watch.css'
import './watch-pages.css'

// Our own shop, for the stage: change a price, run the monitor, watch the row flip.
export function DemoShop() {
  const [plans, setPlans] = useState<PricingPlan[]>([])
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [shop, setShop] = useState<Company | null>(null)
  const [event, setEvent] = useState<ChangeEvent | null>(null)
  const [running, setRunning] = useState(false)
  const [slow, setSlow] = useState(false)
  const giveUp = useRef(0)
  const [open, setOpen] = useState(true)
  const { getReceipt, busyId, noteFor } = useReceiptFlow()

  useEffect(() => {
    watchApi.demoShop().then((s) => {
      setPlans(s.plans)
      setDraft(Object.fromEntries(s.plans.map((p) => [p.name, p.price])))
    })
    watchApi.company('northpole').then((r) => setShop(r.company))
    return watchApi.subscribe((e) => {
      if (e.type === 'company' && e.company.id === 'northpole') setShop(e.company)
      if (e.type === 'event' && e.event.companyId === 'northpole') {
        // the real monitor reports back after it has re-read the page, which can take half a minute
        setEvent(e.event)
        setRunning(false)
        setSlow(false)
        clearTimeout(giveUp.current)
      }
    })
  }, [])

  const run = async () => {
    setRunning(true)
    setSlow(false)
    setEvent(null)
    clearTimeout(giveUp.current)
    giveUp.current = window.setTimeout(() => setSlow(true), 45000)
    try {
      for (const p of plans) if (draft[p.name] !== p.price) await watchApi.setDemoPrice(p.name, draft[p.name])
      await watchApi.runDemoCheck()
      const s = await watchApi.demoShop()
      setPlans(s.plans)
    } catch {
      setRunning(false)
      setSlow(true)
    }
  }

  useEffect(() => () => clearTimeout(giveUp.current), [])

  const dirty = plans.some((p) => draft[p.name] !== p.price)

  return (
    <main className="scan wrap">
      <header className="scan-head">
        <div className="scan-title">
          <h1 className="display">Demo shop</h1>
          <p className="watch-sub">
            Our own shop, on the watchlist like any company. Change a price, run the monitor, and see what an investor sees.
          </p>
        </div>
        {shop && (
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={shop.status.kind}
              className="shop-stamp"
              initial={{ opacity: 0, scale: 1.4, rotate: -8 }}
              animate={{ opacity: 1, scale: 1, rotate: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={{ duration: 0.25, ease: [0.23, 1, 0.32, 1] }}
            >
              <CompanyStamp status={shop.status} size="lg" />
            </motion.div>
          </AnimatePresence>
        )}
      </header>

      <div className="scan-grid">
        <section className="shop-site" data-ui aria-labelledby="shop-title">
          <div className="shop-bar">
            <span className="shop-dot" />
            northpole.example/pricing
          </div>
          <div className="shop-body">
            <h2 id="shop-title" className="shop-name">
              North Pole Sleigh Rentals
            </h2>
            <p className="watch-plan-sub">Pricing</p>
            <div className="shop-plans">
              {plans.map((p) => (
                <label key={p.name} className="shop-plan">
                  <span>{p.name}</span>
                  <input
                    value={draft[p.name] ?? ''}
                    onChange={(e) => setDraft((d) => ({ ...d, [p.name]: e.target.value }))}
                    aria-label={`${p.name} price`}
                  />
                </label>
              ))}
            </div>
          </div>
        </section>

        <aside className="side">
          <section className="history">
            <h2 className="panel-title">Monitor</h2>
            <p className="watch-plan-sub">
              Keenable Monitors re-read the pricing page and Elfred compares it with the last snapshot.
            </p>
            <button className="btn shop-run" onClick={run} disabled={running || !dirty}>
              <Radar size={18} aria-hidden="true" />
              {running ? 'Checking the page…' : dirty ? 'Run the monitor' : 'Change a price first'}
            </button>
            {running && (
              <p className="watch-plan-sub" role="status">
                Re-reading the pricing page and comparing it with the last snapshot. This takes up to half a minute.
              </p>
            )}
            {slow && (
              <p className="watch-plan-sub" role="status">
                Still no change reported. Check the watchlist in a moment, or run the monitor again.
              </p>
            )}
            <Link to="/watch" className="watch-back">
              See it on the watchlist <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </section>
        </aside>
      </div>

      {event && (
        <ul className="rows shop-result">
          <ChangeRow
            event={event}
            open={open}
            onToggle={() => setOpen((o) => !o)}
            onReceipt={getReceipt}
            receiptBusy={busyId === event.id}
            receiptNote={noteFor(event.id)}
            fresh
          />
        </ul>
      )}
    </main>
  )
}
