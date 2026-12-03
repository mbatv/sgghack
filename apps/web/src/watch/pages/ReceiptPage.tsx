import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Check, Link2, Printer } from 'lucide-react'
import type { Receipt } from '@sgg/shared'
import { CATEGORY_LABEL } from '@sgg/shared'
import { watchApi } from '../api'
import { safeHref } from '../../safeHref'
import { host } from '../format'
import './receipt.css'

function stamp(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
}

// A till-style record of one change: what was captured, when, and the hashes that prove it.
export function ReceiptPage() {
  const { id = '' } = useParams()
  const [r, setR] = useState<Receipt | null>(null)
  const [missing, setMissing] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    watchApi.receipt(id).then(setR).catch(() => setMissing(true))
  }, [id])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(location.href)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      // clipboard blocked
    }
  }

  if (missing) {
    return (
      <main className="scan wrap">
        <p className="rows-empty">No Change Report with this number.</p>
        <Link className="btn" to="/watch">
          <ArrowLeft size={18} aria-hidden="true" /> Watchlist
        </Link>
      </main>
    )
  }
  if (!r) return <main className="scan wrap" />

  return (
    <main className="receipt-page wrap">
      <div className="receipt-actions">
        <Link to="/watch" className="watch-back">
          <ArrowLeft size={15} aria-hidden="true" /> Watchlist
        </Link>
        <span className="receipt-buttons">
          <button className="btn btn-quiet btn-small" onClick={() => window.print()}>
            <Printer size={15} aria-hidden="true" /> Print
          </button>
          <button className="btn btn-quiet btn-small" onClick={copy}>
            {copied ? <Check size={15} aria-hidden="true" /> : <Link2 size={15} aria-hidden="true" />}
            {copied ? 'Link copied' : 'Copy link'}
          </button>
        </span>
      </div>

      <article className="receipt" aria-label={`Change Report ${r.id}`}>
        <header className="receipt-head">
          <p className="receipt-brand display">Elfred</p>
          <p>Change Report</p>
          <p className="receipt-id num">{r.id}</p>
        </header>

        <dl className="receipt-lines">
          <div>
            <dt>Page</dt>
            <dd>
              <a href={safeHref(r.url)} target="_blank" rel="noreferrer">
                {host(r.url)}
                {(() => {
                  try {
                    const p = new URL(r.url).pathname
                    return p === '/' ? '' : p
                  } catch {
                    return ''
                  }
                })()}
              </a>
            </dd>
          </div>
          <div>
            <dt>Change</dt>
            <dd>{CATEGORY_LABEL[r.category]}</dd>
          </div>
          <div className="receipt-change">
            <dt>Was</dt>
            <dd>{r.oldValue}</dd>
          </div>
          <div className="receipt-change is-now">
            <dt>Now</dt>
            <dd>{r.newValue}</dd>
          </div>
        </dl>

        <dl className="receipt-lines receipt-proof">
          <div>
            <dt>Captured</dt>
            <dd className="num">{stamp(r.capturedBefore)}</dd>
          </div>
          <div>
            <dt>Hash</dt>
            <dd>
              <code>{r.hashBefore}</code>
            </dd>
          </div>
          <div>
            <dt>Captured</dt>
            <dd className="num">{stamp(r.capturedAfter)}</dd>
          </div>
          <div>
            <dt>Hash</dt>
            <dd>
              <code>{r.hashAfter}</code>
            </dd>
          </div>
          <div>
            <dt>Source</dt>
            <dd>{r.source === 'time_machine' ? 'Keenable Time Machine' : 'Elfred watch'}</dd>
          </div>
          <div>
            <dt>Signature</dt>
            <dd>
              <code>{r.signature}</code>
            </dd>
          </div>
        </dl>

        <footer className="receipt-foot">
          <a href={safeHref(r.verifyUrl)}>Verify this Change Report</a>
          <p>A record of what was captured and when. Not legal advice.</p>
        </footer>
      </article>
    </main>
  )
}
