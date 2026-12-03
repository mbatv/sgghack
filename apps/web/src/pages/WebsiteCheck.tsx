import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import type { Scan } from '@sgg/shared'
import { api } from '../api/client'
import { WEBSITE_REPORT_STEPS } from '../api/checkSteps'
import { CheckProgress } from '../components/CheckProgress'
import { useCredits } from '../credits'
import { safeHref } from '../safeHref'
import { watchApi } from '../watch/api'
import './Scan.css'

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
  const [watchError, setWatchError] = useState(false)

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
    setWatchError(false)
    try {
      const result = await watchApi.addCompany(report.url)
      if ('error' in result) {
        sessionStorage.setItem('nn.pendingAdd', report.url)
        const { checkoutUrl } = await watchApi.checkout('watchlist')
        location.assign(checkoutUrl)
        return
      }
      navigate(`/watch/${result.company.id}`)
    } catch {
      setWatchError(true)
    } finally {
      setAdding(false)
    }
  }

  const live = report?.website?.live ?? []
  const history = report?.website?.history ?? []
  const running = !loadingError && (!report || report.status === 'running')

  return (
    <main className="scan wrap">
      <header className="scan-head">
        <div className="scan-title">
          <Link to="/">New check</Link>
          <h1>Website diligence</h1>
          {report && <a className="scan-url" href={safeHref(report.url)}>{report.url}</a>}
        </div>
        {report?.status === 'done' && live.some(page => page.status !== 'failed') && (
          <div>
            <button className="btn" onClick={monitor} disabled={adding}>
              {adding ? 'Opening Watchlist…' : 'Monitor this website'}
            </button>
            {watchError && <p role="alert">Couldn’t start monitoring. Try again.</p>}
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
      <div className="scan-grid">
        <section aria-label="Live findings">
          <h2>Live findings</h2>
          {live.map(page => (
            <article key={page.url}>
              <h3><a href={safeHref(page.url)}>{page.url}</a></h3>
              {page.sourceUrl && <p>Read from <a href={safeHref(page.sourceUrl)}>{page.sourceUrl}</a></p>}
              {page.status === 'failed' && <p>Couldn’t read this page live.</p>}
              {page.status === 'partial' && <p>Some findings couldn’t be checked.</p>}
              {page.status === 'ok' && !page.quotes.length && <p>No findings could be verified from this page.</p>}
              {!!page.quotes.length && <ul>{page.quotes.map(quote => <li key={quote}>{quote}</li>)}</ul>}
            </article>
          ))}
        </section>
        <section aria-label="Website history">
          <h2>Website history</h2>
          {history.map(page => (
            <article key={page.url}>
              <h3><a href={safeHref(page.url)}>{page.url}</a></h3>
              {page.status === 'empty' && <p>No archived captures in the checked period.</p>}
              {page.status === 'failed' && <p>History lookup failed. Any captures retrieved are listed below.</p>}
              {!!page.dates.length && (
                <details>
                  <summary>{page.dates.length} monthly {page.dates.length === 1 ? 'capture' : 'captures'}</summary>
                  <ul>{page.dates.map(date => <li key={date}><time dateTime={date}>{date.slice(0, 10)}</time></li>)}</ul>
                </details>
              )}
            </article>
          ))}
        </section>
      </div>
    </main>
  )
}
