import type { ChangeEvent, Company, Coverage, WatchList } from '@sgg/shared'
import { MAJOR_CATEGORIES } from '@sgg/shared'

// Mock data for building the UI before Henry's backend is connected.
// Only fictional companies carry events. The real companies in "In this room" stay Backfilling
// until real snapshots arrive: we never invent a change for a real company.

const MONTHS = Array.from({ length: 24 }, (_, i) => {
  const d = new Date(Date.UTC(2025, i, 1))
  return d.toISOString().slice(0, 7)
})

function coverage(missing: number[], eventMonths: string[] = []): Coverage {
  const months = MONTHS.map((month, i) => ({ month, captured: !missing.includes(i), event: eventMonths.includes(month) }))
  return { requested: months.length, captured: months.filter((m) => m.captured).length, months }
}

const EMPTY: Coverage = { requested: 24, captured: 0, months: MONTHS.map((month) => ({ month, captured: false })) }

function ev(e: Omit<ChangeEvent, 'major'>): ChangeEvent {
  return { ...e, major: MAJOR_CATEGORIES.includes(e.category) }
}

export const EVENTS: ChangeEvent[] = [
  ev({
    id: 'e-quill-1', companyId: 'quillmint', companyName: 'Quillmint', signal: 'pricing', category: 'price_up',
    before: 'Pro €20 / month', after: 'Pro €25 / month',
    beforeQuote: 'Pro — €20 per seat, billed monthly', afterQuote: 'Pro — €25 per seat, billed monthly',
    beforeCapturedAt: '2026-02-11T08:12:00Z', afterCapturedAt: '2026-03-04T09:40:00Z',
    source: 'time_machine', url: 'https://quillmint.example/pricing',
  }),
  ev({
    id: 'e-quill-2', companyId: 'quillmint', companyName: 'Quillmint', signal: 'positioning', category: 'repositioned',
    before: 'The AI writing assistant for developers', after: 'The coding agent for your whole team',
    beforeQuote: 'Quillmint is the AI writing assistant for developers.', afterQuote: 'Quillmint is the coding agent for your whole team.',
    beforeCapturedAt: '2025-08-02T10:00:00Z', afterCapturedAt: '2025-09-14T10:00:00Z',
    source: 'time_machine', url: 'https://quillmint.example',
  }),
  ev({
    id: 'e-forge-1', companyId: 'promptforge', companyName: 'Promptforge', signal: 'pricing', category: 'free_tier_removed',
    before: 'Free: 50 runs / month', after: 'No free plan',
    beforeQuote: 'Free — 50 runs a month, no card needed', afterQuote: 'Start a 14-day trial of Team',
    beforeCapturedAt: '2026-08-20T07:30:00Z', afterCapturedAt: '2026-09-18T07:30:00Z',
    source: 'time_machine', url: 'https://promptforge.example/pricing',
  }),
  ev({
    id: 'e-forge-2', companyId: 'promptforge', companyName: 'Promptforge', signal: 'pricing', category: 'plan_added',
    before: '—', after: 'Enterprise, contact sales',
    beforeQuote: '', afterQuote: 'Enterprise — talk to our team',
    beforeCapturedAt: '2026-03-01T07:30:00Z', afterCapturedAt: '2026-04-02T07:30:00Z',
    source: 'time_machine', url: 'https://promptforge.example/pricing',
  }),
  ev({
    id: 'e-medlark-1', companyId: 'medlark', companyName: 'Medlark', signal: 'customers', category: 'customer_removed',
    before: '9 partner clinics listed', after: '6 partner clinics listed',
    beforeQuote: 'Trusted by 9 clinics across the Nordics', afterQuote: 'Trusted by clinics across the Nordics',
    beforeCapturedAt: '2026-05-06T12:00:00Z', afterCapturedAt: '2026-06-09T12:00:00Z',
    source: 'time_machine', url: 'https://medlark.example/partners',
  }),
  ev({
    id: 'e-pulse-1', companyId: 'pulsebay', companyName: 'Pulsebay', signal: 'positioning', category: 'unclear',
    before: 'Remote monitoring for cardiology', after: 'Remote care, end to end',
    beforeQuote: 'Remote monitoring built for cardiology teams', afterQuote: 'Remote care, end to end',
    beforeCapturedAt: '2026-10-01T12:00:00Z', afterCapturedAt: '2026-11-03T12:00:00Z',
    source: 'time_machine', url: 'https://pulsebay.example',
  }),
]

const latest = (id: string) => EVENTS.filter((e) => e.companyId === id).sort((a, b) => b.afterCapturedAt.localeCompare(a.afterCapturedAt))[0]

function backfilling(id: string, name: string, domain: string, progress: number): Company {
  return {
    id, name, domain, status: { kind: 'backfilling', progress }, watchingSince: '2026-12-03',
    tracked: [
      { signal: 'pricing', url: `https://${domain}/pricing` },
      { signal: 'positioning', url: `https://${domain}` },
      { signal: 'customers', url: `https://${domain}/customers` },
    ],
    coverage: { ...EMPTY, captured: Math.round(progress * 24), months: EMPTY.months.map((m, i) => ({ ...m, captured: i < progress * 24 })) },
    facts: {},
  }
}

export const COMPANIES: Company[] = [
  // In this room: real sponsors, waiting for real snapshots from the backend.
  backfilling('creem', 'CREEM', 'creem.io', 0.35),
  backfilling('keenable', 'Keenable', 'keenable.ai', 0.6),
  backfilling('boat', 'Boat', 'boat.dev', 0.2),
  backfilling('verda', 'Verda', 'verda.com', 0.45),
  backfilling('lovable', 'Lovable', 'lovable.dev', 0.1),
  backfilling('framer', 'Framer', 'framer.com', 0.5),
  {
    id: 'quillmint', name: 'Quillmint', domain: 'quillmint.example',
    status: { kind: 'changed', on: '2026-03-04', category: 'price_up' }, watchingSince: '2025-01-01',
    tracked: [
      { signal: 'pricing', url: 'https://quillmint.example/pricing' },
      { signal: 'positioning', url: 'https://quillmint.example' },
      { signal: 'customers', url: 'https://quillmint.example/customers' },
    ],
    coverage: coverage([3, 4, 11, 15, 19], ['2026-03', '2025-09']),
    latest: latest('quillmint'),
    facts: {
      pricing: [{ name: 'Hobby', price: 'Free' }, { name: 'Pro', price: '€25 / seat / month' }, { name: 'Team', price: '€45 / seat / month' }],
      positioning: 'The coding agent for your whole team',
      customers: ['Lumo', 'Kiito', 'Satama', 'Routa'],
    },
  },
  {
    id: 'stackbird', name: 'Stackbird', domain: 'stackbird.example',
    status: { kind: 'nice', since: '2025-01-01' }, watchingSince: '2025-01-01',
    tracked: [
      { signal: 'pricing', url: 'https://stackbird.example/pricing' },
      { signal: 'positioning', url: 'https://stackbird.example' },
      { signal: 'customers', url: 'https://stackbird.example/customers' },
    ],
    coverage: coverage([7, 8]),
    facts: {
      pricing: [{ name: 'Starter', price: 'Free' }, { name: 'Growth', price: '€19 / month' }],
      positioning: 'Deploy previews for every branch',
      customers: ['Halla', 'Kelo', 'Tunturi'],
    },
  },
  {
    id: 'promptforge', name: 'Promptforge', domain: 'promptforge.example',
    status: { kind: 'changed', on: '2026-09-18', category: 'free_tier_removed' }, watchingSince: '2025-01-01',
    tracked: [
      { signal: 'pricing', url: 'https://promptforge.example/pricing' },
      { signal: 'positioning', url: 'https://promptforge.example' },
      { signal: 'customers', url: 'https://promptforge.example/customers' },
    ],
    coverage: coverage([0, 1, 2, 9], ['2026-09', '2026-04']),
    latest: latest('promptforge'),
    facts: {
      pricing: [{ name: 'Team', price: '€39 / month' }, { name: 'Enterprise', price: 'Contact sales' }],
      positioning: 'Prompt testing for production AI',
      customers: ['Aalto', 'Kide'],
    },
  },
  {
    id: 'medlark', name: 'Medlark', domain: 'medlark.example',
    status: { kind: 'changed', on: '2026-06-09', category: 'customer_removed' }, watchingSince: '2025-01-01',
    tracked: [
      { signal: 'positioning', url: 'https://medlark.example' },
      { signal: 'customers', url: 'https://medlark.example/partners' },
    ],
    coverage: coverage([5, 6, 12, 13, 20], ['2026-06']),
    latest: latest('medlark'),
    facts: { positioning: 'Clinic scheduling that patients like', customers: ['Clinic Aurora', 'Kallio Health', 'Ranta Care', 'Niemi Clinic', 'Puro Medical', 'Harju Health'] },
  },
  {
    id: 'carewell', name: 'Carewell', domain: 'carewell.example',
    status: { kind: 'nice', since: '2025-03-01' }, watchingSince: '2025-01-01',
    tracked: [
      { signal: 'positioning', url: 'https://carewell.example' },
      { signal: 'customers', url: 'https://carewell.example/customers' },
    ],
    coverage: coverage([0, 1, 16]),
    facts: { positioning: 'Home care visits, planned in minutes', customers: ['Suvi Care', 'Tähti Homes'] },
  },
  {
    id: 'pulsebay', name: 'Pulsebay', domain: 'pulsebay.example',
    status: { kind: 'unclear', on: '2026-11-03' }, watchingSince: '2025-01-01',
    tracked: [{ signal: 'positioning', url: 'https://pulsebay.example' }],
    coverage: coverage([2, 3, 4, 5, 6], ['2026-11']),
    latest: latest('pulsebay'),
    facts: { positioning: 'Remote care, end to end' },
  },
  {
    id: 'northpole', name: 'North Pole Sleigh Rentals', domain: 'northpole.example',
    status: { kind: 'nice', since: '2025-01-01' }, watchingSince: '2025-01-01',
    tracked: [{ signal: 'pricing', url: 'https://northpole.example/pricing' }],
    coverage: coverage([]),
    facts: { pricing: [{ name: 'Reindeer day pass', price: '€49' }, { name: 'Sleigh weekend', price: '€199' }] },
  },
]

export const LISTS: WatchList[] = [
  { id: 'room', name: 'In this room', kind: 'room', companyIds: ['creem', 'keenable', 'boat', 'verda', 'lovable', 'framer'] },
  { id: 'ai', name: 'AI dev tools', kind: 'ai', companyIds: ['quillmint', 'stackbird', 'promptforge'] },
  { id: 'health', name: 'Healthcare', kind: 'sector', companyIds: ['medlark', 'carewell', 'pulsebay'] },
  { id: 'northpole', name: 'North Pole', kind: 'northpole', companyIds: ['northpole'] },
  { id: 'mine', name: 'My list', kind: 'mine', paid: true, companyIds: [] },
  { id: 'regulation', name: 'Regulation watch', kind: 'regulation', locked: true, companyIds: [] },
]
