import { motion } from 'motion/react'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import type { HistoryDiff, ScanStage } from '@sgg/shared'
import { safeHref } from '../safeHref'

const EASE = [0.23, 1, 0.32, 1] as const
const ORDER: ScanStage[] = ['extract', 'verify', 'history', 'comparables', 'verdict']

const PAGE_NAME: Record<HistoryDiff['page'], string> = {
  home: 'Homepage',
  pricing: 'Pricing page',
  customers: 'Customers page',
  team: 'Team page',
}

function monthYear(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
}

export function HistoryPanel({ history, stage }: { history: HistoryDiff[]; stage: ScanStage | null }) {
  const reached = stage !== null && ORDER.indexOf(stage) >= ORDER.indexOf('history')

  return (
    <section className="history" aria-labelledby="history-title">
      <h2 id="history-title" className="panel-title">
        Website history <span className="panel-title-note">Time Machine</span>
      </h2>

      {history.length === 0 && (
        <p className="history-empty">
          {reached ? 'Rewinding the company’s website…' : 'Runs after the claims are checked.'}
        </p>
      )}

      <ul className="history-list">
        {history.map((d) => (
          <motion.li
            key={d.page}
            className={`diff diff-${d.severity}`}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, ease: EASE }}
          >
            <p className="diff-page">{PAGE_NAME[d.page]}</p>
            <p className="diff-change">
              <span className="diff-then">
                <span className="diff-date">{monthYear(d.thenDate)}</span>
                {d.thenValue}
              </span>
              <ArrowRight size={20} aria-hidden="true" />
              <span className="diff-now">
                <span className="diff-date">Today</span>
                {d.nowValue}
              </span>
            </p>
            <p className="diff-finding">{d.finding}</p>
            <a className="diff-link" href={safeHref(d.archiveUrl)} target="_blank" rel="noreferrer">
              Archived page <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          </motion.li>
        ))}
      </ul>
    </section>
  )
}
