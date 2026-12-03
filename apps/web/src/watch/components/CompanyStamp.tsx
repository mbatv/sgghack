import type { CompanyStatus } from '@sgg/shared'
import { CATEGORY_LABEL } from '@sgg/shared'
import { daysSince, shortDate } from '../format'
import './watch.css'

// Status stamps from the UX doc: Nice seal with its streak, Changed with its date,
// Naughty with its category, Check it Twice (thin history or an unclear change), and Backfilling while history loads.
export function CompanyStamp({ status, size = 'md' }: { status: CompanyStatus; size?: 'md' | 'lg' }) {
  switch (status.kind) {
    case 'nice':
      return (
        <span className={`cstamp cstamp-nice cstamp-${size}`}>
          <b>Nice</b>
          <span className="num">{daysSince(status.since)} days</span>
        </span>
      )
    case 'changed':
      return (
        <span className={`cstamp cstamp-changed cstamp-${size}`}>
          <b>Changed</b>
          <span>{shortDate(status.on)}</span>
        </span>
      )
    case 'naughty':
      return (
        <span className={`cstamp cstamp-naughty cstamp-${size}`}>
          <b>Naughty</b>
          <span>{CATEGORY_LABEL[status.category]}</span>
        </span>
      )
    case 'unclear':
      return (
        <span className={`cstamp cstamp-unclear cstamp-${size}`}>
          <b>Check it Twice</b>
          <span>{shortDate(status.on)}</span>
        </span>
      )
    case 'backfilling':
      return (
        <span className={`cstamp cstamp-backfilling cstamp-${size}`}>
          <b>{status.stage === 'analyse' || status.stage === 'promises' ? 'Analysing' : 'Backfilling'}</b>
          {(!status.stage || status.stage === 'archive') && (
            <span className="num">{Math.round(status.progress * 100)}%</span>
          )}
        </span>
      )
  }
}
