import { Link } from 'react-router-dom'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import type { ChangeEvent } from '@sgg/shared'
import { CATEGORY_LABEL, SIGNALS } from '@sgg/shared'
import { safeHref } from '../../safeHref'
import { host, shortDate } from '../format'

// One dated change: what it was, what it is, the quoted text from each snapshot, and where it came from.
export function EventCard({
  event,
  showCompany = false,
  onReceipt,
  busy = false,
}: {
  event: ChangeEvent
  showCompany?: boolean
  onReceipt?: (e: ChangeEvent) => void
  busy?: boolean
}) {
  const unclear = event.category === 'unclear'
  return (
    <article className={`event${event.major ? ' is-major' : ''}${unclear ? ' is-unclear' : ''}`}>
      <header className="event-head">
        {showCompany && (
          <Link to={`/company/${event.companyId}`} className="event-company">
            {event.companyName}
          </Link>
        )}
        <span className="event-cat">{CATEGORY_LABEL[event.category]}</span>
        <span className="event-meta">
          {SIGNALS[event.signal].name} · {shortDate(event.afterCapturedAt)}
        </span>
      </header>

      <div className="event-diff">
        <div className="event-side">
          <span className="event-when">Before · {shortDate(event.beforeCapturedAt)}</span>
          <p className="event-value">{event.before}</p>
          {event.beforeQuote && <blockquote>{event.beforeQuote}</blockquote>}
        </div>
        <ArrowRight className="event-arrow" size={20} aria-hidden="true" />
        <div className="event-side is-after">
          <span className="event-when">After · {shortDate(event.afterCapturedAt)}</span>
          <p className="event-value">{event.after}</p>
          {event.afterQuote && <blockquote>{event.afterQuote}</blockquote>}
        </div>
      </div>

      {unclear && <p className="event-note">Claude couldn’t classify this change. The raw text from both snapshots is above.</p>}

      <footer className="event-foot">
        <span className={`source-tag source-${event.source}`}>
          {event.source === 'time_machine' ? 'Keenable Time Machine' : 'Our watch'}
        </span>
        <a href={safeHref(event.url)} target="_blank" rel="noreferrer" className="event-url">
          {host(event.url)} <ArrowUpRight size={13} aria-hidden="true" />
        </a>
        {onReceipt && (
          <button className="btn btn-small event-receipt" onClick={() => onReceipt(event)} disabled={busy}>
            {busy ? 'Signing…' : 'Get the receipt, 1 credit'}
          </button>
        )}
      </footer>
    </article>
  )
}
