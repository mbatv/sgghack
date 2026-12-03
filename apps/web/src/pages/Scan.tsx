import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Check, Eye, Link2 } from 'lucide-react'
import type { ClaimStatus } from '@sgg/shared'
import { useScan } from '../api/useScan'
import { useCredits } from '../credits'
import { refreshWatchMe } from '../watch/useWatchMe'
import { useCopy } from '../copy'
import { StageLine } from '../components/StageLine'
import { scanSteps } from '../api/checkSteps'
import { CheckProgress } from '../components/CheckProgress'
import { ClaimRow } from '../components/ClaimRow'
import { VerdictPanel } from '../components/VerdictPanel'
import { HistoryPanel } from '../components/HistoryPanel'
import { Comparables } from '../components/Comparables'
import { watchApi } from '../watch/api'
import './Scan.css'
import { safeHref } from '../safeHref'

type Filter = 'all' | Exclude<ClaimStatus, 'pending'>

export function Scan() {
  const { id = '' } = useParams()
  const scan = useScan(id)
  const route = useLocation()
  const startedAt = route.state?.startedAt ?? (scan.startedAt ? Date.parse(scan.startedAt) : undefined)
  const checked = scan.claims.filter((claim) => claim.status !== 'pending').length
  const copy = useCopy()
  const { refresh } = useCredits()
  const [watchError, setWatchError] = useState<string | null>(null)
  const refunded = scan.error?.refunded
  useEffect(() => {
    if (refunded) {
      void refresh()
      refreshWatchMe()
    }
  }, [refunded, refresh])
  const [filter, setFilter] = useState<Filter>('all')
  const [openId, setOpenId] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const navigate = useNavigate()
  const [watching, setWatching] = useState(false)

  // Keep watching the company behind this deck: its site is re-checked and the deck's claims re-flagged on change.
  const watch = async () => {
    setWatchError(null)
    setWatching(true)
    try {
      const r = await watchApi.watchFromScan(id)
      if ('error' in r) {
        // remembered so the success page can finish adding this company after payment
        try {
          sessionStorage.setItem('nn.pendingWatch', id)
        } catch {
          // ignore
        }
        const { checkoutUrl } = await watchApi.checkout('watchlist')
        location.assign(checkoutUrl)
        return
      }
      navigate(`/watch/${r.company.id}`)
    } catch (e) {
      setWatchError(e instanceof Error && e.constructor === Error ? e.message : "Couldn’t add this report’s company. Try again.")
    } finally {
      setWatching(false)
    }
  }

  const visible = useMemo(
    () => (filter === 'all' ? scan.claims : scan.claims.filter((c) => c.status === filter)),
    [scan.claims, filter],
  )

  const share = async () => {
    try {
      await navigator.clipboard.writeText(location.href)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      // clipboard blocked: nothing to do
    }
  }

  const filters: { id: Filter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'contradicted', label: copy.status.contradicted },
    { id: 'unverified', label: copy.status.unverified },
    { id: 'supported', label: copy.status.supported },
  ]

  if (scan.status === 'failed') {
    return (
      <main className="scan wrap">
        <section className="scan-failed">
          <h1 className="display">The scan stopped</h1>
          <p>{scan.error?.message}</p>
          {refunded && <p>Your credit has been refunded.</p>}
          <Link className="btn" to="/">
            <ArrowLeft size={18} aria-hidden="true" /> Try again
          </Link>
        </section>
      </main>
    )
  }

  return (
    <main className="scan wrap">
      <header className="scan-head">
        <div className="scan-title">
          <h1 className="display">{scan.company ?? 'Deck diligence'}</h1>
          {scan.url && (
            <a className="scan-url" href={safeHref(scan.url)} target="_blank" rel="noreferrer">
              {scan.url.replace(/^https?:\/\//, '')}
            </a>
          )}
        </div>
        <div className="scan-actions">
          {scan.status === 'done' && <StageLine stage={scan.stage} done />}
          <button className="btn btn-small" onClick={watch} disabled={scan.status !== 'done' || watching}>
            <Eye size={16} aria-hidden="true" />
            {watching ? 'Adding…' : `Watch ${scan.company ?? 'company'}`}
          </button>
          <button className="btn btn-quiet btn-small" onClick={share} disabled={scan.status !== 'done'}>
            {copied ? <Check size={16} aria-hidden="true" /> : <Link2 size={16} aria-hidden="true" />}
            {copied ? 'Link copied' : 'Share report'}
          </button>
        </div>
        {watchError && <p role="alert">{watchError}</p>}
      </header>

      {scan.status === 'running' && (
        <CheckProgress
          key={id}
          steps={scanSteps}
          active={scan.stage ?? ''}
          startedAt={startedAt}
          detail={scan.stage === 'verify' && scan.claims.length
            ? `${checked} of ${scan.claims.length} claims checked`
            : undefined}
        />
      )}

      <div className="scan-grid">
        <section className="claims" aria-labelledby="claims-title">
          <div className="claims-head">
            <h2 id="claims-title" className="panel-title">
              Claims from the deck
            </h2>
            <div className="filters" role="group" aria-label="Filter claims">
              {filters.map((f) => (
                <button
                  key={f.id}
                  className={`filter${filter === f.id ? ' is-active' : ''}`}
                  aria-pressed={filter === f.id}
                  onClick={() => setFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <ul className="rows">
            {visible.map((c) => (
              <ClaimRow
                key={c.id}
                claim={c}
                open={openId === c.id}
                onToggle={() => setOpenId((o) => (o === c.id ? null : c.id))}
              />
            ))}
          </ul>
          {scan.claims.length === 0 && <p className="rows-empty">{scan.status === 'done' ? 'No checkable claims were found in this deck.' : copy.scanning}</p>}
          {scan.claims.length > 0 && visible.length === 0 && <p className="rows-empty">No claims in this group.</p>}
        </section>

        <aside className="side">
          <VerdictPanel claims={scan.claims} verdict={scan.verdict} />
          <HistoryPanel history={scan.history} stage={scan.stage} done={scan.status === 'done'} />
        </aside>
      </div>

      {scan.comparables && scan.comparables.length > 0 && <Comparables rows={scan.comparables} />}
    </main>
  )
}
