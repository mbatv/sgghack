import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import type { ChangeEvent, Company, Scan } from '@sgg/shared'
import { api } from '../api/client'
import { WEBSITE_REPORT_STEPS } from '../api/checkSteps'
import { CheckProgress } from '../components/CheckProgress'
import { useCredits } from '../credits'
import { safeHref } from '../safeHref'
import { watchApi } from '../watch/api'
import { VerdictReport } from '../watch/components/VerdictReport'
import '../watch/components/watch.css'
import '../watch/pages/watch-pages.css'
import './Scan.css'

// The live read is page text: drop markdown links, emphasis, headings and table pipes so quotes read cleanly.
function cleanQuote(text: string): string {
  const cells = text.trim().startsWith('|')
    ? text.split('|').map((c) => c.trim()).filter((c) => c && !/^:?-{2,}:?$/.test(c))
    : null
  const flat = cells ? cells.join(' · ') : text
  return flat
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/(\*\*|__|\*|`)(.+?)\1/g, '$2')
    .replace(/\s+/g, ' ')
    .trim()
}

function useCompany(id: string | undefined) {
  const [state, setState] = useState<{ company: Company; events: ChangeEvent[] } | null>(null)
  useEffect(() => {
    if (!id) return
    let stopped = false
    let timer: number
    const load = async () => {
      try {
        const r = await watchApi.company(id)
        if (stopped) return
        setState(r)
        if (r.company.status.kind === 'backfilling') timer = window.setTimeout(load, 3000)
      } catch {
        if (!stopped) timer = window.setTimeout(load, 4000)
      }
    }
    void load()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [id])
  return state
}

export function WebsiteCheck() {
  const { id = '' } = useParams()
  return <WebsiteCheckReport key={id} id={id} />
}

function WebsiteCheckReport({ id }: { id: string }) {
  const route = useLocation()
  const navigate = useNavigate()
  const { refresh } = useCredits()
  const [report, setReport] = useState<Scan>()
  const [loadingError, setLoadingError] = useState(false)
  const [adding, setAdding] = useState(false)
  const [watchError, setWatchError] = useState<string | null>(null)

  useEffect(() => {
    let stopped = false
    let timer: number
    let failures = 0

    async function load() {
      try {
        const next = await api.getScan(id)
        if (stopped) return
        if (!next.website) {
          setLoadingError(true)
          return
        }
        failures = 0
        setLoadingError(false)
        setReport(next)
        if (next.status === 'failed') void refresh()
        if (next.status !== 'running') return
      } catch {
        if (stopped) return
        if (++failures >= 3) {
          setLoadingError(true)
          return
        }
      }
      timer = window.setTimeout(load, 1500)
    }

    void load()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [id, refresh])

  const monitor = async () => {
    if (!report) return
    setAdding(true)
    setWatchError(null)
    try {
      // The check already found the company: watch that one instead of looking it up again from the URL.
      const result = report.companyId
        ? await watchApi.watchFromScan(report.id).catch(() => watchApi.addCompany(report.url))
        : await watchApi.addCompany(report.url)
      if ('error' in result) {
        sessionStorage.setItem('nn.pendingAdd', report.url)
        try {
          const { checkoutUrl } = await watchApi.checkout('watchlist')
          location.assign(checkoutUrl)
        } catch {
          sessionStorage.removeItem('nn.pendingAdd')
          setWatchError('Watching needs the Watchlist plan, and checkout is unavailable right now. Try again in a minute.')
        }
        return
      }
      navigate(`/watch/${result.company.id}`)
    } catch (e) {
      setWatchError(e instanceof Error && e.message ? `Couldn’t start monitoring: ${e.message}` : 'Couldn’t start monitoring. Try again.')
    } finally {
      setAdding(false)
    }
  }

  const live = report?.website?.live ?? []
  const history = report?.website?.history ?? []
  const running = !loadingError && (!report || report.status === 'running')
  const verdict = useCompany(report?.status === 'done' ? report.companyId : undefined)
  const quotes = live
    .map((page) => ({ ...page, quotes: [...new Set(page.quotes.map(cleanQuote).filter((q) => q.length > 2))] }))
    .filter((page) => page.quotes.length)

  const siteToday = (
    <section className="history site-today" aria-labelledby="today-title">
      <h2 id="today-title" className="panel-title">What the site says today</h2>
      {verdict?.company.facts.positioning && <blockquote className="watch-quote">{verdict.company.facts.positioning}</blockquote>}
      {verdict?.company.facts.pricing && (
        <table className="watch-plans">
          <caption className="visually-hidden">Current pricing</caption>
          <tbody>
            {verdict.company.facts.pricing.map((p) => (
              <tr key={p.name}><th scope="row">{p.name}</th><td className="num">{p.price}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {verdict?.company.facts.customers && (
        <p className="watch-plan-sub">
          {verdict.company.facts.customers.length} customer logos: {verdict.company.facts.customers.slice(0, 6).join(', ')}
          {verdict.company.facts.customers.length > 6 ? '…' : ''}
        </p>
      )}
      {quotes.map((page) => (
        <div key={page.url}>
          <h3><a href={safeHref(page.sourceUrl ?? page.url)} target="_blank" rel="noreferrer">{new URL(page.url).pathname === '/' ? 'Homepage' : new URL(page.url).pathname}</a></h3>
          <ul>{page.quotes.slice(0, 4).map((q) => <li key={q}>{q}</li>)}</ul>
        </div>
      ))}
    </section>
  )

  return (
    <main className="scan wrap">
      <header className="scan-head">
        <div className="scan-title">
          <Link to="/">New check</Link>
          <h1>{verdict ? verdict.company.name : 'Website diligence'}</h1>
          {report && <a className="scan-url" href={safeHref(report.url)}>{report.url}</a>}
        </div>
        {report?.status === 'done' && live.some(page => page.status !== 'failed') && (
          <div>
            <button className="btn" onClick={monitor} disabled={adding}>
              {adding ? 'Opening Watchlist…' : 'Monitor this website'}
            </button>
            {watchError && <p role="alert">{watchError}</p>}
          </div>
        )}
      </header>
      {loadingError && <p role="alert">Couldn’t load this report. Reload the page to try again.</p>}
      {report?.status === 'failed' && <p role="alert">The website check failed. Your report credit was returned.</p>}
      {running && (
        <CheckProgress
          steps={WEBSITE_REPORT_STEPS}
          active={report?.website?.stage ?? 'live'}
          startedAt={route.state?.startedAt ?? (report?.startedAt ? Date.parse(report.startedAt) : undefined)}
        />
      )}
      {report?.status === 'done' && report.companyId && !verdict && <p role="status">Opening Santa’s ledger…</p>}
      {verdict && verdict.company.status.kind === 'backfilling' && (
        <p role="status">Elfred is still reading part of the history. Findings below update as it finishes.</p>
      )}
      {verdict ? (
        <VerdictReport company={verdict.company} events={verdict.events} aside={siteToday} />
      ) : report?.status === 'done' && !report.companyId && (
        <div className="scan-grid">
          {siteToday}
          <section className="history" aria-label="Website history">
            <h2 className="panel-title">Website history</h2>
            {history.map(page => (
              <p key={page.url}>
                <a href={safeHref(page.url)}>{page.url}</a>: {page.status === 'failed'
                  ? 'history lookup failed'
                  : `${page.dates.length} monthly ${page.dates.length === 1 ? 'capture' : 'captures'}`}
              </p>
            ))}
          </section>
        </div>
      )}
    </main>
  )
}
