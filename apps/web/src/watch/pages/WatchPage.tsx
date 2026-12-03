import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'motion/react'
import { ArrowRight, ChevronDown, Plus, SlidersHorizontal } from 'lucide-react'
import type { Company, WatchSettings } from '@sgg/shared'
import { CATEGORY_LABEL, DEFAULT_SETTINGS, FREQUENCY_OPTIONS, GRANULARITY_OPTIONS, WATCH_PRODUCTS } from '@sgg/shared'
import { watchApi, watchIsLive } from '../api'
import { CheckProgress } from '../../components/CheckProgress'
import { WEBSITE_STEPS } from '../../api/checkSteps'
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
  if (c.status.kind === 'backfilling') {
    const stage = c.status.stage ?? 'archive'
    return WEBSITE_STEPS.find((step) => step.id === stage)?.label ?? 'Checking company…'
  }
  if (c.status.kind === 'naughty' && c.verdict) return c.verdict.reason
  if (c.status.kind === 'nice') return `No verified Naughty findings for ${daysSince(c.status.since)} days`
  if (!c.latest) return 'Changed'
  const { before, after, category } = c.latest
  const hasBefore = before && before.trim() !== '—' && before.trim() !== '-'
  return `${CATEGORY_LABEL[category]}: ${hasBefore ? `${before} → ` : ''}${after}`
}

export function WatchPage() {
  const { me, refresh } = useWatchMe()
  const [companies, setCompanies] = useState<Company[] | null>(null)
  const [fresh, setFresh] = useState<string | null>(null)
  const [url, setUrl] = useState('')
  const [settings, setSettings] = useState<WatchSettings>(DEFAULT_SETTINGS)
  const [showSettings, setShowSettings] = useState(false)
  const [busy, setBusy] = useState(false)
  const [recentAdd, setRecentAdd] = useState<{ id?: string; startedAt: number } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [loadError, setLoadError] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)

  useEffect(() => {
    let active = true
    watchApi.list('mine').then(
      ({ companies }) => { if (active) setCompanies(companies) },
      () => { if (active) setLoadError(true) },
    )
    return () => { active = false }
  }, [loadAttempt])

  const loaded = companies !== null

  useEffect(() => {
    if (!loaded) return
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
  }, [loaded])

  const checkingId = recentAdd?.id
  useEffect(() => {
    if (!checkingId || !watchIsLive) return
    let active = true
    let timer: number | undefined
    const poll = async () => {
      try {
        const { company } = await watchApi.company(checkingId)
        if (!active) return
        setCompanies((list) => list?.map((item) => item.id === checkingId ? company : item) ?? list)
        if (company.status.kind !== 'backfilling') return
      } catch {
        // The shared stream can still report progress while a refresh is retried.
      }
      if (active) timer = window.setTimeout(() => void poll(), 3000)
    }
    timer = window.setTimeout(() => void poll(), 3000)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [checkingId])

  const add = async (ev: FormEvent) => {
    ev.preventDefault()
    if (!url.trim() || busy) return
    const startedAt = Date.now()
    setBusy(true)
    setRecentAdd({ startedAt })
    setError(null)
    try {
      const r = await watchApi.addCompany(url, settings)
      if ('error' in r) {
        const { checkoutUrl } = await watchApi.checkout('watchlist')
        location.assign(checkoutUrl)
        return
      }
      setCompanies((list) => [...(list ?? []).filter((c) => c.id !== r.company.id), r.company])
      setRecentAdd({ id: r.company.id, startedAt })
      setUrl('')
      refresh()
    } catch (e) {
      setRecentAdd(null)
      // the engine explains a full watchlist, today's limit or a company it can't find
      setError(e instanceof Error && e.constructor === Error ? e.message : 'Couldn’t add that company. Check the address and try again.')
    } finally {
      setBusy(false)
    }
  }

  const addedStatus = companies?.find((c) => c.id === recentAdd?.id)?.status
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
            {me ? `${me.credits} Change Report ${me.credits === 1 ? 'credit' : 'credits'}` : '…'}
          </span>
        </div>
      </header>

      <form className="watch-add" onSubmit={add}>
        <label className="visually-hidden" htmlFor="watch-url">
          Company website
        </label>
        <input id="watch-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Add a company: company.com" />
        <button className="btn" type="submit" disabled={!loaded || busy || !url.trim()}>
          <Plus size={18} aria-hidden="true" /> {me?.watchlist ? 'Watch' : `Watch · ${WATCH_PRODUCTS.watchlist.price}`}
        </button>
      </form>
      <div className="watch-add-settings">
        <button
          type="button"
          className="watch-settings-toggle"
          onClick={() => setShowSettings((v) => !v)}
          aria-expanded={showSettings}
          aria-controls="add-settings"
        >
          <SlidersHorizontal size={15} aria-hidden="true" />
          New companies: {FREQUENCY_OPTIONS.find((o) => o.value === settings.frequency)?.label.toLowerCase()} snapshots ·{' '}
          {settings.range} months back · {GRANULARITY_OPTIONS.find((o) => o.value === settings.granularity)?.label.toLowerCase()}
          <ChevronDown size={15} className={showSettings ? 'is-flipped' : ''} aria-hidden="true" />
        </button>
        {showSettings && (
          <div id="add-settings" className="watch-settings-panel">
            <WatchSettingsForm value={settings} onChange={setSettings} idPrefix="add" />
          </div>
        )}
      </div>
      {watchIsLive && recentAdd && (busy || addedStatus?.kind === 'backfilling') && (
        <CheckProgress
          steps={WEBSITE_STEPS}
          active={addedStatus?.kind === 'backfilling' ? addedStatus.stage ?? 'archive' : 'discover'}
          startedAt={recentAdd.startedAt}
        />
      )}
      {error && <p className="field-hint is-error">{error}</p>}

      {loadError ? (
        <div className="rows-empty">
          <p role="alert">Couldn’t load your watchlist.</p>
          <button type="button" className="btn btn-quiet" onClick={() => {
            setLoadError(false)
            setLoadAttempt((attempt) => attempt + 1)
          }}>Try again</button>{' '}
          <a className="btn btn-quiet" href="/watch?mock=1">Open demo</a>
        </div>
      ) : !loaded && <p className="rows-empty" role="status">Loading watchlist…</p>}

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
