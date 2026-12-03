import type { Scan } from '@sgg/shared'

// Placeholder scan of a fictional company, used by the mock until the real demo deck's output replaces it.
export const demoScan: Scan = {
  id: 'demo',
  company: 'Sledway',
  url: 'https://sledway.example',
  status: 'done',
  claims: [
    {
      id: 'c1', type: 'customers', page: 4, status: 'unverified',
      text: '40 enterprise customers across Europe',
      reasoning: 'The site shows fewer logos today. The logos cannot establish how many customers Sledway has.',
      sources: [
        { url: 'https://sledway.example/customers', title: 'Sledway customers page (today)', quote: '12 logos shown under ‘Trusted by’', date: '2026-12-03' },
        { url: 'https://archive.example/2025/sledway.example/customers', title: 'Customers page, Dec 2025 snapshot', quote: '40 logos shown under ‘Trusted by’', date: '2025-12-01' },
      ],
    },
    {
      id: 'c2', type: 'traction', page: 5, status: 'supported',
      text: '€1.2M ARR, growing 18% month on month',
      reasoning: 'ARR figure matches a founder interview from October; growth rate is not independently confirmed but is consistent.',
      sources: [{ url: 'https://news.example/sledway-interview', title: 'Interview with Sledway CEO', quote: 'We crossed €1.2M in annual recurring revenue this autumn.', date: '2026-10-14' }],
    },
    {
      id: 'c3', type: 'funding', page: 12, status: 'supported',
      text: 'Raised a €2M seed round led by Polar Ventures',
      reasoning: 'The round is listed in the investor portfolio and in a funding announcement.',
      sources: [{ url: 'https://polarventures.example/portfolio', title: 'Polar Ventures portfolio', quote: 'Sledway — Seed, 2025', date: '2026-02-01' }],
    },
    {
      id: 'c4', type: 'team', page: 9, status: 'unverified',
      text: 'Founding team from Google and Spotify',
      reasoning: 'One co-founder lists Spotify on a public profile. No public trace of a Google role was found.',
      sources: [{ url: 'https://profiles.example/sledway-cto', title: 'CTO public profile', quote: 'Senior Engineer, Spotify (2018–2022)' }],
    },
    {
      id: 'c5', type: 'team', page: 9, status: 'unverified',
      text: 'Team of 35 people',
      reasoning: 'The team page lists fewer people than last year. It does not give a total headcount.',
      sources: [{ url: 'https://archive.example/2025/sledway.example/team', title: 'Team page, Dec 2025 snapshot', quote: '31 team members listed', date: '2025-12-01' }],
    },
    {
      id: 'c6', type: 'market', page: 3, status: 'supported',
      text: 'European last-mile logistics is a €90B market',
      reasoning: 'Within the range reported by two industry reports (€80–100B).',
      sources: [{ url: 'https://research.example/last-mile-europe', title: 'Last-mile logistics in Europe 2026', quote: 'valued at roughly €92 billion', date: '2026-03-20' }],
    },
    {
      id: 'c7', type: 'product', page: 6, status: 'supported',
      text: 'Route planning cuts delivery cost by 22%',
      reasoning: 'A published case study reports a 21–23% cost reduction for one customer.',
      sources: [{ url: 'https://sledway.example/case-study-nordfresh', title: 'Case study: Nordfresh', quote: 'delivery cost per drop fell 22%', date: '2026-06-02' }],
    },
    {
      id: 'c8', type: 'customers', page: 4, status: 'unverified',
      text: 'Signed a pilot with DHL',
      reasoning: 'No public source mentions a pilot. Absence of evidence is not proof; ask for the contract.',
      sources: [],
    },
    {
      id: 'c9', type: 'traction', page: 5, status: 'supported',
      text: '1.4 million deliveries routed in 2026',
      reasoning: 'Matches the live counter on the homepage.',
      sources: [{ url: 'https://sledway.example', title: 'Sledway homepage', quote: '1,412,880 deliveries routed this year', date: '2026-12-03' }],
    },
    {
      id: 'c10', type: 'product', page: 7, status: 'unverified',
      text: 'Self-serve plans from €49 per month',
      reasoning: 'The site used to list the €49 plan and now directs visitors to sales. Current availability is unclear.',
      sources: [{ url: 'https://archive.example/2026-07/sledway.example/pricing', title: 'Pricing page, Jul 2026 snapshot', quote: 'Starter — €49/month', date: '2026-07-15' }],
    },
    {
      id: 'c11', type: 'funding', page: 12, status: 'unverified',
      text: 'Series A term sheet in hand',
      reasoning: 'Nothing public either way, as expected for an unannounced round.',
      sources: [],
    },
    {
      id: 'c12', type: 'market', page: 3, status: 'supported',
      text: 'No direct competitor in the Nordics',
      reasoning: 'Two regional competitors exist but target couriers rather than retailers; the claim holds narrowly.',
      sources: [{ url: 'https://news.example/nordic-logistics-startups', title: 'Nordic logistics startups to watch', quote: 'courier-focused players such as …', date: '2026-05-10' }],
    },
  ],
  history: [
    {
      page: 'customers', thenDate: '2025-12-01', nowDate: '2026-12-03',
      thenValue: '40 logos', nowValue: '12 logos',
      finding: 'The site now displays 12 logos. The current customer count is unverified.',
      severity: 'warn', archiveUrl: 'https://archive.example/2025/sledway.example/customers',
    },
    {
      page: 'team', thenDate: '2025-12-01', nowDate: '2026-12-03',
      thenValue: '31 people', nowValue: '14 people',
      finding: 'The team page lists fewer people. Total headcount is unverified.',
      severity: 'warn', archiveUrl: 'https://archive.example/2025/sledway.example/team',
    },
    {
      page: 'pricing', thenDate: '2026-07-15', nowDate: '2026-12-03',
      thenValue: 'From €49/mo', nowValue: 'Contact sales',
      finding: 'Self-serve pricing removed; moved to sales-led.',
      severity: 'warn', archiveUrl: 'https://archive.example/2026-07/sledway.example/pricing',
    },
    {
      page: 'home', thenDate: '2025-12-01', nowDate: '2026-12-03',
      thenValue: 'Delivery software for couriers', nowValue: 'Route AI for retailers',
      finding: 'Quiet pivot from couriers to retailers.',
      severity: 'info', archiveUrl: 'https://archive.example/2025/sledway.example',
    },
  ],
  comparables: [
    { name: 'Routeboard', funding: '€6M Series A', pricing: 'From €99/mo', sourceUrl: 'https://routeboard.example/pricing' },
    { name: 'Lastleg', funding: '€1.5M seed', pricing: 'Per delivery, €0.04', sourceUrl: 'https://lastleg.example' },
    { name: 'Fjordfleet', funding: 'Bootstrapped', pricing: 'Contact sales', sourceUrl: 'https://fjordfleet.example' },
  ],
  verdict: {
    label: 'check_twice',
    score: 75,
    summary: 'Six of 12 claims are supported. The other six need more evidence, including current customer count, headcount, and self-serve pricing.',
  },
}
