import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { motion } from 'motion/react'
import { api, engineBase, isMock } from '../api/client'
import { useCredits } from '../credits'
import type { WatchProduct } from '@sgg/shared'
import { watchApi } from '../watch/api'
import { useCopy } from '../copy'
import { useTheme } from '../theme/ThemeProvider'
import { FooterForest } from '../theme/ChristmasDecor'
import { Dropzone } from '../components/Dropzone'
import { HistoryScrub } from '../components/HistoryScrub'
import { AgentConsole } from '../components/AgentConsole'
import { CheckProgress } from '../components/CheckProgress'
import { scanSteps, WEBSITE_REPORT_STEPS } from '../api/checkSteps'
import '../components/PlanTiles.css'
import './Home.css'

const rise = {
  hidden: { opacity: 0, y: 24 },
  show: (i: number) => ({ opacity: 1, y: 0, transition: { delay: 0.08 * i, duration: 0.6, ease: [0.22, 1, 0.36, 1] as const } }),
}

const REPORT = [
  {
    title: 'Claims and evidence',
    text: 'Each extracted claim marked verified, contradicted or unverified, with the quote and link behind it.',
  },
  {
    title: 'What the website used to say',
    text: 'The customers, team, pricing and home pages compared with 6 and 12 months ago: vanished logos, a shrinking team, quiet pivots, price changes.',
  },
  {
    title: 'A score and what to ask',
    text: 'One score out of 100 and the open questions to raise on the next founder call.',
  },
]

function normaliseUrl(v: string): string | null {
  const s = v.trim()
  if (!s) return null
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`)
    return u.hostname.includes('.') ? u.toString() : null
  } catch {
    return null
  }
}

export function Home({ onNeedCredits }: { onNeedCredits: () => void }) {
  const navigate = useNavigate()
  const { skin } = useTheme()
  const copy = useCopy()
  const { refresh } = useCredits()
  const [file, setFile] = useState<File | null>(null)
  const [url, setUrl] = useState('')
  const [pending, setPending] = useState<{ website: boolean; startedAt: number } | null>(null)
  const busy = pending !== null
  const [error, setError] = useState<string | null>(null)

  const live = !!engineBase && !isMock
  const [opening, setOpening] = useState<WatchProduct | null>(null)
  const [checkoutError, setCheckoutError] = useState(false)
  const purchase = async (product: WatchProduct) => {
    setOpening(product)
    setCheckoutError(false)
    try {
      const { checkoutUrl } = await watchApi.checkout(product)
      location.assign(checkoutUrl)
    } catch {
      setOpening(null)
      setCheckoutError(true)
    }
  }

  const site = live ? url.trim() : normaliseUrl(url)
  // The website is enough: without a deck Elfred checks the site's own claims and history.
  // A deck alone is enough too: the engine reads the company name from the deck.
  const deckOnly = live && !!file && !url.trim()
  const ready = (!!site || deckOnly) && !busy

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if ((!site && !deckOnly) || busy) return
    const startedAt = Date.now()
    const website = !file && live
    setPending({ website, startedAt })
    setError(null)
    try {
      const res = await api.startScan(file, site ?? '')
      if ('error' in res) {
        onNeedCredits()
        return
      }
      refresh()
      navigate(`/${res.scanId.startsWith('w_') ? 'website-check' : 'scan'}/${res.scanId}`, { state: { startedAt } })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t start the check. Try again in a moment.')
    } finally {
      setPending(null)
    }
  }

  return (
    <main className="home">
      <section className="hero wrap">
        <div className="hero-split">
          <div className="hero-left">
            <div className="hero-top">
              <motion.h1 className="hero-title display" variants={rise} initial="hidden" animate="show" custom={0}>
                Due diligence <br />
                in minutes
              </motion.h1>
              <motion.div className="hero-sub" variants={rise} initial="hidden" animate="show" custom={1}>
                <p>
                  Elfred checks claims from a pitch deck against the web and the company’s own site history. You can open the sources from the report.
                </p>
                {copy.aside && <p className="hero-aside">{copy.aside}</p>}
              </motion.div>
            </div>
            <motion.form className="scan-form" onSubmit={submit} variants={rise} initial="hidden" animate="show" custom={2}>
              <Dropzone file={file} onFile={setFile} />
              <div className="url-field">
                <label className="visually-hidden" htmlFor="company-url">
                  Company name or website
                </label>
                <input
                  id="company-url"
                  type="text"
                  autoComplete="off"
                  placeholder={live ? "Company name or website" : "company.com"}
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  aria-describedby="url-hint"
                />
                <p id="url-hint" className={`field-hint${url && !site ? ' is-error' : ''}`}>
                  {url && !site ? 'Enter a company website.' : live ? 'Add a PDF to check its claims too.' : 'Their website, for the history check'}
                </p>
              </div>
              <div className="submit-col">
                <button className="btn scan-btn" type="submit" disabled={!ready}>
                  {busy ? copy.scanning : 'Run diligence'} <ArrowRight size={18} aria-hidden="true" />
                </button>
                <p className="field-hint">
                  {error ??
                    (deckOnly
                      ? 'Company taken from the deck · uses 1 report credit'
                      : !site
                      ? live ? 'Upload a deck or enter a company name or website to start' : 'Add the company’s website to start'
                      : file ? 'Uses 1 report credit' : 'Website-only check · uses 1 report credit')}
                </p>
              </div>
            </motion.form>
          </div>
          <motion.div className="hero-right" variants={rise} initial="hidden" animate="show" custom={2}>
            {pending ? (
              <CheckProgress
                steps={pending.website ? WEBSITE_REPORT_STEPS : scanSteps}
                active=""
                startedAt={pending.startedAt}
                detail={pending.website ? undefined : file ? 'Uploading the PDF' : undefined}
              />
            ) : <AgentConsole />}
          </motion.div>
        </div>
        <motion.dl className="hero-sources" variants={rise} initial="hidden" animate="show" custom={3}>
          <div>
            <dt>Sources</dt>
            <dd>Pitch deck, web search, company website, Time Machine archive, people profiles, funding data</dd>
          </div>
          <div>
            <dt>Under the hood</dt>
            <dd>Keenable search, fetch and Time Machine. Claude for reading and reasoning.</dd>
          </div>
          <div>
            <dt>Typical run</dt>
            <dd>Up to 15 checkable claims per deck</dd>
          </div>
        </motion.dl>
      </section>

      <HistoryScrub />

      <section className="report wrap" aria-labelledby="report-title">
        <h2 id="report-title" className="section-title display">
          One report per deck
        </h2>
        <dl className="report-list">
          {REPORT.map((r) => (
            <div key={r.title}>
              <dt>{r.title}</dt>
              <dd>{r.text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="pricing wrap" id="pricing" aria-labelledby="pricing-title">
        <h2 id="pricing-title" className="section-title display">
          Upcoming Watch plans and Change Reports
        </h2>
        <div className="plans watch-prices">
          {([
            [null, 'Free', '€0', 'Watch 3 pages. Includes 1 Change Report.'],
            ['receipts', 'Change Report pack S', '€5', 'One-time purchase of 10 Change Reports.'],
            ['reports50', 'Change Report pack L', '€20', 'One-time purchase of 50 Change Reports.'],
            ['watchlist', 'Watch', '€9 / month', 'Watch 25 pages with change alerts and 10 Change Reports each month.'],
            [null, 'Pro', '€49 / month', 'Planned. Monitor 100 pages with 100 Change Reports each month, team API access and timeline export.'],
          ] as const).map(([product, name, price, description]) => (
            <article key={name} className="plan">
              <div className="plan-body">
                <h3 className="plan-name">{name}</h3>
                <p className="watch-tier-price num">{price.split(' / ')[0]}<small>{price.includes(' / ') ? 'per ' + price.split(' / ')[1] : name === 'Free' ? 'free tier' : 'one-time purchase'}</small></p>
                <p className="plan-who">{description}</p>
              </div>
              {product && <button className="plan-buy" disabled={opening !== null} onClick={() => purchase(product)}>
                {opening === product ? 'Opening checkout…' : product === 'watchlist' ? 'Subscribe' : 'Buy pack'}
                <ArrowRight size={16} aria-hidden="true" />
              </button>}
            </article>
          ))}
        </div>
        {checkoutError && <p role="alert">Checkout is unavailable for this plan. Please try again later.</p>}
        <p>A Change Report shows the dated before-and-after evidence. If there’s no snapshot, the credit is refunded.</p>
        <Link to="/watch" className="btn">Open Watchlist <ArrowRight size={18} aria-hidden="true" /></Link>
      </section>

      <footer className="footer wrap">
        {skin === 'xmas' && <FooterForest />}
        <p className="footer-brand display">{copy.brand}</p>
        <p className="footer-meta">
          Search and page history by Keenable. Payments by CREEM. Built at Arctic Express, December 2026.
        </p>
      </footer>
    </main>
  )
}
