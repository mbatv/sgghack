import { useState, type ReactNode } from 'react'
import { CalendarClock, Compass, Gift, HandCoins, Handshake, ScrollText, Search, Users } from 'lucide-react'
import type { ChangeEvent, Company, CompanyPromise, EventCategory } from '@sgg/shared'
import { useReceiptFlow } from '../useReceiptFlow'
import { shortDate } from '../format'
import { safeHref } from '../../safeHref'
import { ChangeRow } from './ChangeRow'
import { CoverageMeter } from './CoverageMeter'
import { TimelineStrip } from './TimelineStrip'
import './verdict-report.css'

type Verdict = 'naughty' | 'nice' | 'check_twice'

const VERDICT: Record<Verdict, { title: string; line: string }> = {
  naughty: { title: 'Naughty', line: 'Elfred found a verified broken pledge or a material change in the last 90 days.' },
  nice: { title: 'Nice', line: 'No verified broken pledges or material changes in recent history.' },
  check_twice: { title: 'Check it Twice', line: 'Not enough verified history to call it either way. Read the findings below.' },
}

type GroupId = 'pledges' | 'direction' | 'partners' | 'pricing' | 'team' | 'unclear'

const GROUPS: { id: GroupId; title: string; empty: string; icon: ReactNode; categories: EventCategory[] }[] = [
  {
    id: 'pledges', title: 'Broken pledges and delays', empty: 'No broken pledges or missed deadlines found',
    icon: <CalendarClock size={18} aria-hidden="true" />,
    categories: ['promise_missed', 'promise_overdue', 'promise_unrealistic', 'promise_dropped', 'promise_kept', 'price_pledge_breached'],
  },
  {
    id: 'direction', title: 'Changes in direction', empty: 'Same story throughout',
    icon: <Compass size={18} aria-hidden="true" />, categories: ['repositioned'],
  },
  {
    id: 'partners', title: 'Disappearing sponsors and partners', empty: 'No partners or customers quietly removed',
    icon: <Handshake size={18} aria-hidden="true" />, categories: ['customer_removed', 'partner_disappeared', 'customer_added'],
  },
  {
    id: 'pricing', title: 'Pricing changes', empty: 'Prices held steady',
    icon: <HandCoins size={18} aria-hidden="true" />,
    categories: ['price_up', 'price_down', 'plan_removed', 'price_not_shown', 'plan_added', 'free_tier_removed'],
  },
  {
    id: 'team', title: 'Team and disclosures', empty: 'No team changes or contradicted disclosures',
    icon: <Users size={18} aria-hidden="true" />, categories: ['headcount_down', 'headcount_up', 'employee_misrepresented'],
  },
  {
    id: 'unclear', title: 'Worth checking twice', empty: 'Nothing ambiguous',
    icon: <Search size={18} aria-hidden="true" />, categories: ['unclear'],
  },
]

const PROMISE_TONE: Record<CompanyPromise['status'], 'naughty' | 'nice' | 'check'> = {
  kept: 'nice', missed: 'naughty', unrealistic: 'naughty', price_breached: 'naughty', employee_misrepresented: 'naughty',
  partner_disappeared: 'naughty', overdue: 'check', dropped: 'check', unclear: 'check', pending: 'check',
}
const PROMISE_LABEL: Record<CompanyPromise['status'], string> = {
  kept: 'Kept', missed: 'Broken', unrealistic: 'Unrealistic', price_breached: 'Price pledge broken',
  employee_misrepresented: 'Disclosure contradicted', partner_disappeared: 'Partner gone', overdue: 'Past its deadline',
  dropped: 'Quietly dropped', unclear: 'Unclear', pending: 'Not due yet',
}

function verdictOf(company: Company): Verdict {
  if (company.verdict) return company.verdict.status
  const k = company.status.kind
  return k === 'naughty' ? 'naughty' : k === 'nice' ? 'nice' : 'check_twice'
}

function groupOf(category: EventCategory): GroupId {
  return GROUPS.find((g) => g.categories.includes(category))?.id ?? 'unclear'
}

// The watchlist's Naughty or Nice verdict for one company, laid out as Santa's ledger.
export function VerdictReport({ company, events, aside }: { company: Company; events: ChangeEvent[]; aside?: ReactNode }) {
  const [openId, setOpenId] = useState<string | null>(events.find((e) => e.major)?.id ?? null)
  const [today] = useState(() => new Date().toISOString())
  const { getReceipt, busyId, noteFor } = useReceiptFlow()
  const v = verdictOf(company)
  const naughtyCount = events.filter((e) => e.major && !e.provisional).length
  // Newest analysis can list the same pledge twice (from two pages): keep one, worst outcomes first.
  const order = { naughty: 0, check: 1, nice: 2 }
  const promises = [...new Map((company.promises ?? []).map((p) => [`${p.quote}|${p.deadline}`, p])).values()]
    .sort((a, b) => order[PROMISE_TONE[a.status]] - order[PROMISE_TONE[b.status]]
      || Number(a.status === 'unclear' || a.status === 'pending') - Number(b.status === 'unclear' || b.status === 'pending')
      || b.madeOn.localeCompare(a.madeOn))
  const brokenPledges = promises.filter((p) => PROMISE_TONE[p.status] === 'naughty').length
  const byGroup = new Map<GroupId, ChangeEvent[]>()
  for (const e of events) {
    // Promise outcomes are already on the pledge list above; keep only the ones it doesn't show.
    if (e.signal === 'promises' && promises.length && e.category.startsWith('promise_')) continue
    byGroup.set(groupOf(e.category), [...(byGroup.get(groupOf(e.category)) ?? []), e])
  }

  return (
    <>
      <section className={`verdict-hero verdict-${v}`} aria-labelledby="verdict-title">
        <div className="verdict-seal" aria-hidden="true">
          <span className="verdict-seal-ring">
            <b>{VERDICT[v].title}</b>
            <span>Elfred · {shortDate(today)}</span>
          </span>
        </div>
        <div className="verdict-copy">
          <p className="verdict-kicker">Santa’s list says</p>
          <h2 id="verdict-title" className="display">{company.name} is <em>{VERDICT[v].title}</em></h2>
          <p className="verdict-line">{company.verdict?.reason ?? VERDICT[v].line}</p>
          <dl className="verdict-stats">
            <div><dt>Naughty findings</dt><dd className="num">{naughtyCount}</dd></div>
            <div><dt>Changes spotted</dt><dd className="num">{events.length}</dd></div>
            <div><dt>Pledges checked</dt><dd className="num">{promises.length}{brokenPledges ? <small> · {brokenPledges} broken</small> : null}</dd></div>
            <div><dt>History read</dt><dd className="num">{company.coverage.captured}/{company.coverage.requested} months</dd></div>
          </dl>
        </div>
      </section>

      <nav className="ledger-index" aria-label="Findings by type">
        {GROUPS.filter((g) => g.id !== 'unclear' || byGroup.has('unclear')).map((g) => {
          const list = byGroup.get(g.id) ?? []
          const bad = list.some((e) => e.major && !e.provisional) || (g.id === 'pledges' && brokenPledges > 0)
          const count = list.length + (g.id === 'pledges' ? promises.length : 0)
          return (
            <a key={g.id} href={count ? `#ledger-${g.id}` : undefined} className={`ledger-card${bad ? ' is-bad' : count ? ' is-some' : ''}`}>
              {g.icon}
              <span className="ledger-card-title">{g.title}</span>
              <span className="ledger-card-count num">{count ? count : '✓'}</span>
              {!count && <span className="ledger-card-empty">{g.empty}</span>}
            </a>
          )
        })}
      </nav>

      <div className="scan-grid">
        <div className="ledger">
          {promises.length > 0 && (
            <section className="ledger-section" id="ledger-pledges" aria-labelledby="pledges-title">
              <h2 id="pledges-title" className="panel-title"><ScrollText size={18} aria-hidden="true" /> Pledges on the list</h2>
              <ol className="pledges">
                {promises.map((p) => (
                  <li key={`${p.madeOn}-${p.what}`} className={`pledge pledge-${PROMISE_TONE[p.status]}`}>
                    <div className="pledge-head">
                      <b>{p.what}</b>
                      <span className={`pledge-chip pledge-chip-${PROMISE_TONE[p.status]}`}>{PROMISE_LABEL[p.status]}</span>
                    </div>
                    {p.quote && <blockquote>“{p.quote}”</blockquote>}
                    <p className="pledge-meta">
                      Said {shortDate(p.madeOn)}
                      {(p.deadlineText || p.deadline) && <> · promised for {p.deadlineText ?? shortDate(p.deadline!)}</>}
                      {p.evidence[0] && <> · <a href={safeHref(p.evidence[0].url)} target="_blank" rel="noreferrer">evidence</a></>}
                    </p>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {GROUPS.map((g) => {
            const list = byGroup.get(g.id)
            if (!list?.length) return null
            return (
              <section key={g.id} className="ledger-section" id={g.id === 'pledges' && promises.length ? undefined : `ledger-${g.id}`}
                aria-labelledby={`group-${g.id}`}>
                <h2 id={`group-${g.id}`} className="panel-title">{g.icon} {g.title}</h2>
                <ul className="rows">
                  {list.map((e) => (
                    <ChangeRow key={e.id} event={e} open={openId === e.id}
                      onToggle={() => setOpenId((o) => (o === e.id ? null : e.id))}
                      onReceipt={getReceipt} receiptBusy={busyId === e.id} receiptNote={noteFor(e.id)} />
                  ))}
                </ul>
              </section>
            )
          })}

          {events.length === 0 && promises.length === 0 && (
            <p className="rows-empty ledger-empty"><Gift size={18} aria-hidden="true" /> Elfred read the history and found nothing to put on either list.</p>
          )}
        </div>

        <aside className="side">
          <section className="history" aria-labelledby="snap-title">
            <h2 id="snap-title" className="panel-title">
              Snapshots <span className="panel-title-note">Keenable Time Machine</span>
            </h2>
            <TimelineStrip coverage={company.coverage} onSelect={(month) => {
              const e = events.find((x) => x.afterCapturedAt.startsWith(month))
              if (e) {
                setOpenId(e.id)
                document.getElementById(`change-${e.id}`)?.closest('li')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
              }
            }} />
            <CoverageMeter coverage={company.coverage} />
          </section>
          {aside}
        </aside>
      </div>
    </>
  )
}
