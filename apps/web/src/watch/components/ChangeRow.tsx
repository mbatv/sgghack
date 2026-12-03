import { motion } from 'motion/react'
import { ArrowRight, ArrowUpRight, ChevronDown, FileText } from 'lucide-react'
import type { ChangeEvent, EventCategory } from '@sgg/shared'
import { CATEGORY_LABEL, SIGNALS } from '@sgg/shared'
import { safeHref } from '../../safeHref'
import { host, shortDate } from '../format'

const EASE = [0.23, 1, 0.32, 1] as const

// Colour by what the change means for a buyer: red breaks a Nice streak, green is good news, amber is worth a look.
const GOOD: EventCategory[] = ['price_down', 'plan_added', 'customer_added', 'headcount_up', 'promise_kept']
function tone(e: ChangeEvent): 'contradicted' | 'supported' | 'unverified' | 'pending' {
  if (e.category === 'unclear') return 'pending'
  if (e.major) return 'contradicted'
  if (GOOD.includes(e.category)) return 'supported'
  return 'unverified'
}

// One dated change, in the same row style as a claim on the report. Opens to the quoted evidence and the receipt.
export function ChangeRow({
  event,
  open,
  onToggle,
  showCompany = false,
  onReceipt,
  receiptBusy = false,
  receiptNote,
  fresh = false,
}: {
  event: ChangeEvent
  open: boolean
  onToggle: () => void
  showCompany?: boolean
  onReceipt?: (e: ChangeEvent) => void
  receiptBusy?: boolean
  receiptNote?: string | null
  fresh?: boolean
}) {
  const t = tone(event)
  const detailId = `change-${event.id}`
  return (
    <motion.li
      className={`row row-${t}${open ? ' is-open' : ''}${fresh ? ' is-fresh' : ''}`}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.26, ease: EASE }}
    >
      <button className="row-head" onClick={onToggle} aria-expanded={open} aria-controls={detailId}>
        <span className="row-edge" aria-hidden="true" />
        <span className="row-main">
          <span className="row-text">
            {showCompany && <b className="change-company">{event.companyName} · </b>}
            {event.before} <ArrowRight size={14} className="change-arrow" aria-hidden="true" /> {event.after}
          </span>
          <span className="row-meta">
            {SIGNALS[event.signal].name} · {shortDate(event.afterCapturedAt)}
            {event.relatedClaim && ' · re-flags a deck claim'}
          </span>
        </span>
        <span className={`stamp stamp-${t}`}>{CATEGORY_LABEL[event.category]}</span>
        <ChevronDown className="row-chevron" size={18} aria-hidden="true" />
      </button>

      <div className="row-detail" id={detailId} role="region" aria-label="Evidence" inert={!open}>
        <div className="row-detail-inner">
          {event.relatedClaim && (
            <p className="row-reasoning change-claim">
              The deck says “{event.relatedClaim.text}”{event.relatedClaim.page ? ` (page ${event.relatedClaim.page})` : ''}. This
              change on the company’s own site no longer supports it.
            </p>
          )}
          {event.category === 'unclear' && (
            <p className="row-reasoning">Claude couldn’t classify this change, so here is the raw text from both snapshots.</p>
          )}
          <ul className="row-sources change-sides">
            <li>
              <span className="change-when">Before · {shortDate(event.beforeCapturedAt)}</span>
              <blockquote>{event.beforeQuote || event.before}</blockquote>
            </li>
            <li>
              <span className="change-when">After · {shortDate(event.afterCapturedAt)}</span>
              <blockquote>{event.afterQuote || event.after}</blockquote>
            </li>
          </ul>
          <div className="change-foot">
            <span className="change-source">{event.source === 'time_machine' ? 'Keenable Time Machine' : 'Elfred watch'}</span>
            <a href={safeHref(event.url)} target="_blank" rel="noreferrer" className="change-url">
              {host(event.url)} <ArrowUpRight size={13} aria-hidden="true" />
            </a>
            {onReceipt && (
              <button className="btn btn-small change-receipt" onClick={() => onReceipt(event)} disabled={receiptBusy}>
                <FileText size={15} aria-hidden="true" />
                {receiptBusy ? 'Signing…' : 'Get the receipt · 1 credit'}
              </button>
            )}
          </div>
          {receiptNote && <p className="change-note">{receiptNote}</p>}
        </div>
      </div>
    </motion.li>
  )
}
