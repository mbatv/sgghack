import { useEffect, useState } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowUpRight, FileSearch } from 'lucide-react'
import type { ChangeEvent, Company, WatchSettings } from '@sgg/shared'
import { DEFAULT_SETTINGS, SIGNALS } from '@sgg/shared'
import { WatchRequestError, watchApi, watchIsLive } from '../api'
import { CheckProgress } from '../../components/CheckProgress'
import { WEBSITE_STEPS } from '../../api/checkSteps'
import { useReceiptFlow } from '../useReceiptFlow'
import { ChangeRow } from '../components/ChangeRow'
import { CompanyStamp } from '../components/CompanyStamp'
import { CoverageMeter } from '../components/CoverageMeter'
import { TimelineStrip } from '../components/TimelineStrip'
import { WatchSettingsForm } from '../components/WatchSettingsForm'
import { RegulationLocked } from '../components/RegulationLocked'
import { safeHref } from '../../safeHref'
import { daysSince, host, monthLabel, shortDate } from '../format'
import '../components/watch.css'
import './watch-pages.css'

function nextSnapshot(f: WatchSettings['frequency']): string {
  const d = new Date()
  if (f === 'daily') d.setDate(d.getDate() + 1)
  else if (f === 'weekly') d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7))
  else d.setMonth(d.getMonth() + 1, 1)
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
}

export function WatchCompany() {
  const { id = '' } = useParams()
  return <WatchCompanyDetail key={id} id={id} />
}

function WatchCompanyDetail({ id }: { id: string }) {
  const [params] = useSearchParams()
  const location = useLocation()
  const [company, setCompany] = useState<Company | null>(null)
  const [events, setEvents] = useState<ChangeEvent[]>([])
  const [missing, setMissing] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [openId, setOpenId] = useState<string | null>(params.get('event'))
  const [freshId, setFreshId] = useState<string | null>(null)
  const [savingSettings, setSavingSettings] = useState(false)
  const [settingsError, setSettingsError] = useState(false)
  const { getReceipt, busyId, noteFor } = useReceiptFlow()

  useEffect(() => {
    let active = true
    let timer: number | undefined
    const load = async (initial: boolean) => {
      try {
        const r = await watchApi.company(id)
        if (!active) return
        setCompany(r.company)
        setLoadError(false)
        setEvents(r.events)
        setOpenId((o) => o ?? r.events[0]?.id ?? null)
        // Refresh findings along with the stages, including the final promise checks.
        if (watchIsLive && r.company.status.kind === 'backfilling') {
          timer = window.setTimeout(() => void load(false), 2000)
        }
      } catch (e) {
        if (!active) return
        if (e instanceof WatchRequestError && e.status === 404 && initial) {
          setMissing(true)
          return
        }
        setLoadError(true)
        timer = window.setTimeout(() => void load(initial), 4000)
      }
    }
    void load(true)
    const unsubscribe = watchApi.subscribe((e) => {
      if (e.type === 'company' && e.company.id === id) {
        setCompany((current) => current?.status.kind === 'backfilling' && watchIsLive ? current : e.company)
      }
      if (e.type === 'event' && e.event.companyId === id) {
        setEvents((list) => [e.event, ...list.filter((x) => x.id !== e.event.id)])
        setFreshId(e.event.id)
        setOpenId(e.event.id)
      }
    })
    return () => {
      active = false
      window.clearTimeout(timer)
      unsubscribe()
    }
  }, [id, loadAttempt])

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
  if (!company) return (
    <main className="scan wrap">
      {loadError ? (
        <div className="rows-empty">
          <p role="alert">Couldn’t reach the watch engine. Retrying automatically.</p>
          <button type="button" className="btn btn-quiet" onClick={() => setLoadAttempt(attempt => attempt + 1)}>Try again</button>
        </div>
      ) : <p role="status">Loading company…</p>}
    </main>
  )

  const settings = company.settings ?? DEFAULT_SETTINGS
  const saveSettings = async (next: WatchSettings) => {
    setSavingSettings(true)
    setSettingsError(false)
    try {
      const result = await watchApi.updateSettings(company.id, next)
      setCompany((current) => current?.id === company.id
        ? { ...current, settings: result.company.settings ?? next }
        : current)
    } catch {
      setSettingsError(true)
    } finally {
      setSavingSettings(false)
    }
  }
  // Look-back range trims the timeline and the changes; the report level filters which changes show.
  const months = company.coverage.months.slice(-settings.range)
  const coverage = { requested: months.length, captured: months.filter((m) => m.captured).length, months }
  const cutoff = months[0]?.month ?? '0000-00'
  // Promises are a track record: a missed deadline from two years ago still matters, so they ignore the look-back.
  const shown = events.filter(
    (e) => (e.signal === 'promises' || e.afterCapturedAt.slice(0, 7) >= cutoff) && (settings.granularity !== 'major' || e.major),
  )
  const hidden = events.length - shown.length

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
      ? `No verified Naughty findings for ${daysSince(s.since)} days`
      : s.kind === 'backfilling'
        ? 'Company check in progress'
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

      {loadError && <p role="status">Showing the last result while we reconnect to the watch engine.</p>}
      {s.kind === 'backfilling' && (
        <CheckProgress
          steps={WEBSITE_STEPS}
          active={s.stage ?? 'archive'}
          startedAt={location.state?.startedAt}
          detail={s.stage === 'archive' && company.tracked.length
            ? `${Math.round(s.progress * 100)}% of tracked pages processed`
            : undefined}
        />
      )}

      <div className="scan-grid">
        <section className="claims" aria-labelledby="changes-title">
          <div className="claims-head">
            <h2 id="changes-title" className="panel-title">
              Changes on the company’s own site
            </h2>
          </div>
          <ul className="rows">
            {shown.map((e) => (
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
          {hidden > 0 && (
            <p className="rows-empty">
              {hidden} more {hidden === 1 ? 'change' : 'changes'} outside these settings (
              {settings.granularity === 'major' ? 'major only, ' : ''}last {settings.range} months).
            </p>
          )}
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
            <TimelineStrip coverage={coverage} onSelect={openMonth} />
            <CoverageMeter coverage={coverage} />
            {settings.granularity === 'every_snapshot' && (
              <ol className="snap-log">
                {[...months].reverse().map((m) => (
                  <li key={m.month} className={m.captured ? '' : 'is-missing'}>
                    <span>{monthLabel(m.month)}</span>
                    <span>{!m.captured ? 'No snapshot' : m.event ? 'Change found' : 'No change'}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section className="history" aria-labelledby="settings-title">
            <h2 id="settings-title" className="panel-title">
              Watch settings
            </h2>
            <WatchSettingsForm value={settings} onChange={saveSettings} idPrefix={`c-${company.id}`} disabled={savingSettings} />
            {savingSettings && <p role="status">Saving settings…</p>}
            {settingsError && <p role="alert">Couldn’t save your watch settings. Try again.</p>}
            <p className="watch-plan-sub">Next snapshot {nextSnapshot(settings.frequency)}.</p>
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
                <li key={`${t.signal}-${t.url}`}>
                  <span>{SIGNALS[t.signal].name}</span>
                  <a href={safeHref(t.url)} target="_blank" rel="noreferrer">
                    {host(t.url)}
                    {new URL(t.url).pathname !== '/' ? new URL(t.url).pathname : ''} <ArrowUpRight size={12} aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          </section>

          <RegulationLocked compact />
        </aside>
      </div>
    </main>
  )
}
