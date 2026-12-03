import type { ClaimStatus } from '@sgg/shared'

// Scripted agent runs for the home-page console. Times are ms from the start of the claim's run.

export type Finding = 'supports' | 'contradicts' | 'nothing'

export interface SourceDef {
  id: string
  label: string
}

export const SOURCES: SourceDef[] = [
  { id: 'deck', label: 'Pitch deck' },
  { id: 'web', label: 'Web search' },
  { id: 'site', label: 'Company website' },
  { id: 'archive', label: 'Time Machine' },
  { id: 'people', label: 'People profiles' },
  { id: 'funding', label: 'Funding data' },
]

export interface SourceRun {
  call: string // the tool call, shown as code
  result: string
  finding: Finding
  start: number
  ms: number
  pages: number
}

export interface ClaimRun {
  claim: string
  page: number
  verdict: Exclude<ClaimStatus, 'pending'>
  confidence: number
  conclusion: string
  runs: Record<string, SourceRun>
}

export const RUNS: ClaimRun[] = [
  {
    claim: '40 enterprise customers across Europe',
    page: 4,
    verdict: 'contradicted',
    confidence: 0.92,
    conclusion: 'customer logos 40 → 12 (−70%) since Dec 2025',
    runs: {
      deck: { call: 'extract(deck.pdf, p.4)', result: 'claim: customers = 40', finding: 'nothing', start: 0, ms: 420, pages: 1 },
      web: { call: 'search("Sledway enterprise customers")', result: '8 results · 0 confirm 40', finding: 'nothing', start: 350, ms: 900, pages: 8 },
      site: { call: 'fetch("sledway.example/customers")', result: '12 logos today', finding: 'contradicts', start: 500, ms: 1100, pages: 1 },
      archive: { call: 'timemachine(".../customers", "2025-12")', result: '40 logos in Dec 2025', finding: 'contradicts', start: 700, ms: 1500, pages: 6 },
      people: { call: 'search("Sledway account managers")', result: '2 profiles · no signal', finding: 'nothing', start: 900, ms: 1000, pages: 5 },
      funding: { call: 'select("Sledway", ["customers"])', result: 'no customer data', finding: 'nothing', start: 1100, ms: 800, pages: 2 },
    },
  },
  {
    claim: 'Raised a €2M seed led by Polar Ventures',
    page: 12,
    verdict: 'supported',
    confidence: 0.95,
    conclusion: '3 independent sources match €2M seed, 2025',
    runs: {
      deck: { call: 'extract(deck.pdf, p.12)', result: 'claim: seed = €2M', finding: 'nothing', start: 0, ms: 400, pages: 1 },
      web: { call: 'search("Sledway seed round Polar")', result: 'announcement, Mar 2025', finding: 'supports', start: 300, ms: 1000, pages: 6 },
      site: { call: 'fetch("sledway.example/about")', result: '“Backed by Polar”', finding: 'supports', start: 450, ms: 900, pages: 1 },
      archive: { call: 'timemachine(".../about", "2025-06")', result: 'no change', finding: 'nothing', start: 650, ms: 1200, pages: 3 },
      people: { call: 'search("Polar Ventures partner Sledway")', result: 'board seat listed', finding: 'supports', start: 850, ms: 1100, pages: 4 },
      funding: { call: 'select("Sledway", ["rounds"])', result: 'Seed · €2M · 2025', finding: 'supports', start: 1000, ms: 900, pages: 2 },
    },
  },
  {
    claim: 'Team of 35 people',
    page: 9,
    verdict: 'contradicted',
    confidence: 0.88,
    conclusion: 'team page 31 → 14; 16 current employee profiles',
    runs: {
      deck: { call: 'extract(deck.pdf, p.9)', result: 'claim: headcount = 35', finding: 'nothing', start: 0, ms: 380, pages: 1 },
      web: { call: 'search("Sledway team size")', result: '5 results · no count', finding: 'nothing', start: 300, ms: 850, pages: 5 },
      site: { call: 'fetch("sledway.example/team")', result: '14 people listed', finding: 'contradicts', start: 450, ms: 1000, pages: 1 },
      archive: { call: 'timemachine(".../team", "2025-12")', result: '31 people in Dec 2025', finding: 'contradicts', start: 650, ms: 1400, pages: 6 },
      people: { call: 'search("works at Sledway")', result: '16 current profiles', finding: 'contradicts', start: 800, ms: 1300, pages: 16 },
      funding: { call: 'select("Sledway", ["employees"])', result: '11–50 band', finding: 'nothing', start: 1000, ms: 800, pages: 1 },
    },
  },
  {
    claim: 'Signed a pilot with DHL',
    page: 4,
    verdict: 'unverified',
    confidence: 0.61,
    conclusion: 'no public trace either way · ask for the contract',
    runs: {
      deck: { call: 'extract(deck.pdf, p.4)', result: 'claim: pilot = DHL', finding: 'nothing', start: 0, ms: 400, pages: 1 },
      web: { call: 'search("Sledway DHL pilot")', result: '0 relevant results', finding: 'nothing', start: 300, ms: 1100, pages: 9 },
      site: { call: 'fetch("sledway.example/news")', result: 'no mention', finding: 'nothing', start: 450, ms: 900, pages: 1 },
      archive: { call: 'timemachine(".../news", "2026-06")', result: 'no mention', finding: 'nothing', start: 650, ms: 1200, pages: 4 },
      people: { call: 'search("DHL innovation Sledway")', result: 'no signal', finding: 'nothing', start: 800, ms: 1000, pages: 6 },
      funding: { call: 'select("Sledway", ["partners"])', result: 'no data', finding: 'nothing', start: 950, ms: 700, pages: 1 },
    },
  },
]

export function runLength(run: ClaimRun): number {
  return Math.max(...Object.values(run.runs).map((r) => r.start + r.ms)) + 600
}
