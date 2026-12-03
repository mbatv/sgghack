import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowUpRight, FileSearch } from 'lucide-react'
import type { ChangeEvent, Company } from '@sgg/shared'
import { SIGNALS } from '@sgg/shared'
import { watchApi } from '../api'
import { useReceiptFlow } from '../useReceiptFlow'
import { ChangeRow } from '../components/ChangeRow'
import { CompanyStamp } from '../components/CompanyStamp'
import { CoverageMeter } from '../components/CoverageMeter'
import { TimelineStrip } from '../components/TimelineStrip'
import { safeHref } from '../../safeHref'
import { daysSince, host, shortDate } from '../format'
import '../components/watch.css'
import './watch-pages.css'

export function WatchCompany() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const [company, setCompany] = useState<Company | null>(null)
  const [events, setEvents] = useState<ChangeEvent[]>([])
  const [missing, setMissing] = useState(false)
  const [openId, setOpenId] = useState<string | null>(params.get('event'))
  const [freshId, setFreshId] = useState<string | null>(null)
  const { getReceipt, busyId, noteFor } = useReceiptFlow()

  useEffect(() => {
    watchApi
      .company(id)
      .then((r) => {
        setCompany(r.company)
        setEvents(r.events)
        setOpenId((o) => o ?? r.events[0]?.id ?? null)
      })
      .catch(() => setMissing(true))
    return watchApi.subscribe((e) => {
      if (e.type === 'company' && e.company.id === id) setCompany(e.company)
      if (e.type === 'event' && e.event.companyId === id) {
        setEvents((list) => [e.event, ...list.filter((x) => x.id !== e.event.id)])
        setFreshId(e.event.id)
        setOpenId(e.event.id)
      }
    })
  }, [id])

  if (missing) {
    return (
      <main className="scan wrap">
        <p className="rows-empty">This company isn’t on your watchlist.</p>
        <Link className="btn" to="/watch">
          <ArrowLeft size={18} aria-hidden="true" /> Watchlist
        </Link>
      </main>
    )
  }
  if (!company) return <main className="scan wrap" />

  const openMonth = (month: string) => {
    const e = events.find((x) => x.afterCapturedAt.startsWith(month))
    if (e) {
      setOpenId(e.id)
      document.getElementById(`change-${e.id}`)?.closest('li')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }

  const s = company.status
  const streak =
    s.kind === 'nice'
      ? `No silent changes for ${daysSince(s.since)} days`
      : s.kind === 'backfilling'
        ? 'Collecting snapshots from the Time Machine'
        : `Last change ${shortDate(s.on)}`

  return (
    <main className="scan wrap">
      <header className="scan-head">
        <div className="scan-title">
          <Link to="/watch" className="watch-back">
            <ArrowLeft size={15} aria-hidden="true" /> Watchlist
          </Link>
          <h1 className="display">{company.name}</h1>
          <a className="scan-url" href={safeHref(`https://${company.domain}`)} target="_blank" rel="noreferrer">
            {company.domain}
          </a>
        </div>
        <div className="watch-company-status">
          <CompanyStamp status={company.status} size="lg" />
          <span className="watch-plan-sub">
            {streak} · watching since {shortDate(company.watchingSince)}
          </span>
          {company.scanId && (
            <Link to={`/scan/${company.scanId}`} className="btn btn-quiet btn-small">
              <FileSearch size={15} aria-hidden="true" /> Deck report
            </Link>
          )}
        </div>
      </header>

      <div className="scan-grid">
        <section className="claims" aria-labelledby="changes-title">
          <div className="claims-head">
            <h2 id="changes-title" className="panel-title">
              Changes on the company’s own site
            </h2>
          </div>
          <ul className="rows">
            {events.map((e) => (
              <ChangeRow
                key={e.id}
                event={e}
                open={openId === e.id}
                onToggle={() => setOpenId((o) => (o === e.id ? null : e.id))}
                onReceipt={getReceipt}
                receiptBusy={busyId === e.id}
                receiptNote={noteFor(e.id)}
                fresh={freshId === e.id}
              />
            ))}
          </ul>
          {events.length === 0 && (
            <p className="rows-empty">
              {company.status.kind === 'backfilling'
                ? 'Reading the history. Changes appear here as soon as two snapshots differ.'
                : 'No changes since we started watching.'}
            </p>
          )}
        </section>

        <aside className="side">
          <section className="history" aria-labelledby="snap-title">
            <h2 id="snap-title" className="panel-title">
              Snapshots <span className="panel-title-note">Keenable Time Machine</span>
            </h2>
            <TimelineStrip coverage={company.coverage} onSelect={openMonth} />
            <CoverageMeter coverage={company.coverage} />
          </section>

          <section className="history" aria-labelledby="now-title">
            <h2 id="now-title" className="panel-title">
              What the site says now
            </h2>
            {company.facts.pricing && (
              <table className="watch-plans">
                <caption className="visually-hidden">Current pricing</caption>
                <tbody>
                  {company.facts.pricing.map((p) => (
                    <tr key={p.name}>
                      <th scope="row">{p.name}</th>
                      <td className="num">{p.price}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {company.facts.positioning && <blockquote className="watch-quote">{company.facts.positioning}</blockquote>}
            {company.facts.customers && (
              <p className="watch-plan-sub">
                {company.facts.customers.length} customer logos: {company.facts.customers.slice(0, 6).join(', ')}
                {company.facts.customers.length > 6 ? '…' : ''}
              </p>
            )}
            {!company.facts.pricing && !company.facts.positioning && !company.facts.customers && (
              <p className="watch-plan-sub">Facts appear after the first snapshot is read.</p>
            )}
            <ul className="watch-tracked">
              {company.tracked.map((t) => (
                <li key={t.url}>
                  <span>{SIGNALS[t.signal].name}</span>
                  <a href={safeHref(t.url)} target="_blank" rel="noreferrer">
                    {host(t.url)}
                    {new URL(t.url).pathname !== '/' ? new URL(t.url).pathname : ''} <ArrowUpRight size={12} aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </main>
  )
}
