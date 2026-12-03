import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'motion/react'
import { ArrowRight, Plus } from 'lucide-react'
import type { Company, WatchSettings } from '@sgg/shared'
import { CATEGORY_LABEL, DEFAULT_SETTINGS, WATCH_PRODUCTS } from '@sgg/shared'
import { watchApi } from '../api'
import { useWatchMe } from '../useWatchMe'
import { CompanyStamp } from '../components/CompanyStamp'
import { CoverageMeter } from '../components/CoverageMeter'
import { WatchSettingsForm } from '../components/WatchSettingsForm'
import { RegulationLocked } from '../components/RegulationLocked'
import { daysSince, shortDate } from '../format'
import '../components/watch.css'
import './watch-pages.css'

const EASE = [0.23, 1, 0.32, 1] as const

// Nice first by longest streak, then changes by most recent, backfilling last.
function rank(c: Company): [number, number] {
  switch (c.status.kind) {
    case 'naughty':
      return [0, -new Date(c.status.on).getTime()]
    case 'changed':
    case 'unclear':
      return [1, -new Date(c.status.on).getTime()]
    case 'nice':
      return [2, -daysSince(c.status.since)]
    case 'backfilling':
      return [3, 0]
  }
}

function tone(c: Company) {
  return c.status.kind === 'nice' ? 'supported' : c.status.kind === 'backfilling' ? 'pending' : c.status.kind === 'naughty' ? 'contradicted' : 'unverified'
}

function headline(c: Company): string {
  if (c.status.kind === 'backfilling') return 'Collecting snapshots…'
  if (c.status.kind === 'nice') return `No silent changes for ${daysSince(c.status.since)} days`
  if (!c.latest) return 'Changed'
  return `${CATEGORY_LABEL[c.latest.category]}: ${c.latest.before} → ${c.latest.after}`
}

export function WatchPage() {
  const { me, refresh } = useWatchMe()
  const [companies, setCompanies] = useState<Company[] | null>(null)
  const [fresh, setFresh] = useState<string | null>(null)
  const [url, setUrl] = useState('')
  const [settings, setSettings] = useState<WatchSettings>(DEFAULT_SETTINGS)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    watchApi.list('mine').then((r) => setCompanies(r.companies))
    return watchApi.subscribe((e) => {
      if (e.type !== 'company') return
      setCompanies((list) => {
        if (!list) return list
        const i = list.findIndex((c) => c.id === e.company.id)
        if (i === -1) return [...list, e.company]
        const next = list.slice()
        next[i] = e.company
        return next
      })
      if (e.company.status.kind !== 'backfilling') setFresh(e.company.id)
    })
  }, [])

  const add = async (ev: FormEvent) => {
    ev.preventDefault()
    if (!url.trim()) return
    setBusy(true)
    setError(null)
    try {
      const r = await watchApi.addCompany(url, settings)
      if ('error' in r) {
        const { checkoutUrl } = await watchApi.checkout('watchlist')
        location.assign(checkoutUrl)
        return
      }
      setCompanies((list) => [...(list ?? []).filter((c) => c.id !== r.company.id), r.company])
      setUrl('')
      refresh()
    } catch {
      setError('Couldn’t add that company. Check the address and try again.')
    } finally {
      setBusy(false)
    }
  }

  const sorted = companies ? [...companies].sort((a, b) => {
    const [ra, sa] = rank(a)
    const [rb, sb] = rank(b)
    return ra - rb || sa - sb
  }) : null

  return (
    <main className="scan wrap">
      <header className="scan-head">
        <div className="scan-title">
          <h1 className="display">Watchlist</h1>
          <p className="watch-sub">
            Elfred keeps checking each company’s pricing, positioning and customers pages, and the deck claims behind them.
            Every change comes with a dated, quoted source.
          </p>
        </div>
        <div className="watch-plan">
          <span className="watch-plan-line">
            {me?.watchlist ? `${WATCH_PRODUCTS.watchlist.name} active` : `${WATCH_PRODUCTS.watchlist.name} · ${WATCH_PRODUCTS.watchlist.price}`}
          </span>
          <span className="watch-plan-sub num">
            {me ? `${me.credits} receipt ${me.credits === 1 ? 'credit' : 'credits'}` : '…'}
          </span>
        </div>
      </header>

      <form className="watch-add" onSubmit={add}>
        <label className="visually-hidden" htmlFor="watch-url">
          Company website
        </label>
        <input id="watch-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Add a company: company.com" />
        <button className="btn" type="submit" disabled={busy || !url.trim()}>
          <Plus size={18} aria-hidden="true" /> {me?.watchlist ? 'Watch' : `Watch · ${WATCH_PRODUCTS.watchlist.price}`}
        </button>
      </form>
      <div className="watch-add-settings">
        <WatchSettingsForm value={settings} onChange={setSettings} idPrefix="add" />
      </div>
      {error && <p className="field-hint is-error">{error}</p>}

      <ul className="rows watch-rows">
        {sorted?.map((c) => (
          <motion.li
            key={c.id}
            layout="position"
            className={`row row-${tone(c)}${fresh === c.id ? ' is-fresh' : ''}`}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.26, ease: EASE }}
          >
            <Link to={`/watch/${c.id}`} className="row-head watch-row">
              <span className="row-edge" aria-hidden="true" />
              <span className="row-main">
                <span className="row-text">
                  <b>{c.name}</b> <span className="watch-domain">{c.domain}</span>
                </span>
                <span className="row-meta">{headline(c)}</span>
              </span>
              <CoverageMeter coverage={c.coverage} compact />
              <CompanyStamp status={c.status} />
              <ArrowRight className="row-chevron" size={18} aria-hidden="true" />
            </Link>
          </motion.li>
        ))}
      </ul>
      {sorted?.length === 0 && <p className="rows-empty">Nothing watched yet. Add a company above, or press Watch on a deck report.</p>}
      {sorted && sorted.length > 0 && (
        <p className="watch-foot">
          {sorted.filter((c) => c.status.kind === 'nice').length} nice ·{' '}
          {sorted.filter((c) => c.status.kind === 'changed' || c.status.kind === 'naughty').length} changed · last check{' '}
          {shortDate(new Date().toISOString())}
        </p>
      )}

      <RegulationLocked />
    </main>
  )
}
