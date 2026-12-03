import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { motion } from 'motion/react'
import { api } from '../api/client'
import { watchApi, watchIsLive } from '../watch/api'
import { useCredits } from '../credits'
import { WATCH_PRODUCTS } from '@sgg/shared'
import { useCopy } from '../copy'
import { useTheme } from '../theme/ThemeProvider'
import { FooterForest } from '../theme/ChristmasDecor'
import { Dropzone } from '../components/Dropzone'
import { HistoryScrub } from '../components/HistoryScrub'
import { AgentConsole } from '../components/AgentConsole'
import { CheckProgress } from '../components/CheckProgress'
import { scanSteps, WEBSITE_STEPS } from '../api/checkSteps'
import { PlanTiles } from '../components/PlanTiles'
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

  const site = watchIsLive ? url.trim() : normaliseUrl(url)
  // The website is enough: without a deck Elfred checks the site's own claims and history.
  const ready = !!site && !busy

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!site || busy) return
    const startedAt = Date.now()
    const website = !file && watchIsLive
    setPending({ website, startedAt })
    setError(null)
    try {
      // Website only, with the real engine connected: hand the site to the engine. It finds the site and LinkedIn,
      // reads the Time Machine history, extracts pricing, customers, team and promises and judges them.
      if (website) {
        const added = await watchApi.addCompany(site)
        if ('error' in added) {
          try {
            sessionStorage.setItem('nn.pendingAdd', site)
          } catch {
            // ignore
          }
          const { checkoutUrl } = await watchApi.checkout('watchlist')
          location.assign(checkoutUrl)
          return
        }
        navigate(`/watch/${added.company.id}`, { state: { startedAt } })
        return
      }
      const res = await api.startScan(file, site)
      if ('error' in res) {
        onNeedCredits()
        return
      }
      refresh()
      navigate(`/scan/${res.scanId}`, { state: { startedAt } })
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
                  placeholder={watchIsLive ? "Company name or website" : "company.com"}
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  aria-describedby="url-hint"
                />
                <p id="url-hint" className={`field-hint${url && !site ? ' is-error' : ''}`}>
                  {url && !site ? 'Enter a company website.' : watchIsLive ? 'Attach a PDF to check the deck.' : 'Their website, for the history check'}
                </p>
              </div>
              <div className="submit-col">
                <button className="btn scan-btn" type="submit" disabled={!ready}>
                  {busy ? copy.scanning : 'Run diligence'} <ArrowRight size={18} aria-hidden="true" />
                </button>
                <p className="field-hint">
                  {error ??
                    (!site
                      ? 'Add the company’s website to start'
                      : file
                        ? 'Uses 1 report credit'
                        : watchIsLive
                          ? 'Live check of the site, its history and promises'
                          : 'Website-only check · uses 1 report credit')}
                </p>
              </div>
            </motion.form>
          </div>
          <motion.div className="hero-right" variants={rise} initial="hidden" animate="show" custom={2}>
            {pending ? (
              <CheckProgress
                steps={pending.website ? WEBSITE_STEPS : scanSteps}
                active={pending.website ? 'discover' : ''}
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
          Pay per report
        </h2>
        <PlanTiles />
        <Link to="/watch" className="watch-band">
          <span className="watch-band-title">Keep watching</span>
          <span className="watch-band-text">
            Add a company to your Watchlist after a report. Elfred re-checks its pricing, positioning and customers pages and
            tells you when they change. {WATCH_PRODUCTS.watchlist.price}, up to 25 companies. Signed receipts{' '}
            {WATCH_PRODUCTS.receipts.price} for {WATCH_PRODUCTS.receipts.note.split(' ')[0]}.
          </span>
          <ArrowRight size={20} aria-hidden="true" />
        </Link>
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
