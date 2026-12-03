import type { Coverage } from '@sgg/shared'
import { monthLabel } from '../format'

// One tick per month from Jan 2025 to now: filled where a snapshot exists, hollow where it's missing,
// a marker where an event happened. Source: Keenable Time Machine.
export function TimelineStrip({ coverage, onSelect }: { coverage: Coverage; onSelect?: (month: string) => void }) {
  const first = coverage.months[0]?.month
  const last = coverage.months.at(-1)?.month
  return (
    <div className="timeline">
      <ol className="timeline-ticks" aria-label="Snapshots by month">
        {coverage.months.map((m) => (
          <li key={m.month}>
            <button
              type="button"
              className={`tick${m.captured ? ' is-captured' : ' is-missing'}${m.event ? ' has-event' : ''}`}
              onClick={() => onSelect?.(m.month)}
              disabled={!m.event || !onSelect}
              aria-label={`${monthLabel(m.month)}: ${m.captured ? 'snapshot' : 'no snapshot'}${m.event ? ', change found' : ''}`}
              title={`${monthLabel(m.month)}${m.captured ? '' : ' · no snapshot'}${m.event ? ' · change' : ''}`}
            />
          </li>
        ))}
      </ol>
      <div className="timeline-axis">
        <span>{first && monthLabel(first)}</span>
        <span>Snapshots via Keenable Time Machine</span>
        <span>{last && monthLabel(last)}</span>
      </div>
    </div>
  )
}
