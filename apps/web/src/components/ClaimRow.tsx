import { motion } from 'motion/react'
import { ChevronDown, ArrowUpRight } from 'lucide-react'
import type { Claim } from '@sgg/shared'
import { StatusStamp } from './StatusStamp'
import { safeHref } from '../safeHref'

const EASE = [0.23, 1, 0.32, 1] as const

function host(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function formatDate(iso?: string): string | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
}

export function ClaimRow({ claim, open, onToggle }: { claim: Claim; open: boolean; onToggle: () => void }) {
  const pending = claim.status === 'pending'
  const detailId = `claim-${claim.id}-detail`

  return (
    <motion.li
      className={`row row-${claim.status}${open ? ' is-open' : ''}`}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.26, ease: EASE }}
    >
      <button
        className="row-head"
        onClick={onToggle}
        disabled={pending}
        aria-expanded={open}
        aria-controls={detailId}
      >
        <span className="row-edge" aria-hidden="true" />
        <span className="row-main">
          <span className="row-text">{claim.text}</span>
          <span className="row-meta">
            <span className="row-type">{claim.type}</span>
            {claim.page ? ` · page ${claim.page}` : ''}
            {!pending && ` · ${claim.sources.length} ${claim.sources.length === 1 ? 'source' : 'sources'}`}
          </span>
        </span>
        <StatusStamp status={claim.status} animate />
        <ChevronDown className="row-chevron" size={18} aria-hidden="true" />
      </button>

      <div className="row-detail" id={detailId} role="region" aria-label="Evidence" inert={!open}>
        <div className="row-detail-inner">
          {claim.reasoning && <p className="row-reasoning">{claim.reasoning}</p>}
          {claim.sources.length > 0 ? (
            <ul className="row-sources">
              {claim.sources.map((s) => (
                <li key={s.url}>
                  <blockquote>{s.quote}</blockquote>
                  <a href={safeHref(s.url)} target="_blank" rel="noreferrer">
                    {s.title}
                    <span className="row-source-host">
                      {host(s.url)}
                      {formatDate(s.date) && ` · ${formatDate(s.date)}`}
                    </span>
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="row-nosource">No public source found either way. Ask the founder for evidence.</p>
          )}
        </div>
      </div>
    </motion.li>
  )
}
