import { engineBase, isMock } from './client'

export type CheckStep = { id: string; label: string }

export const WEBSITE_STEPS: CheckStep[] = [
  { id: 'discover', label: 'Finding the company and its pages' },
  { id: 'archive', label: 'Collecting archived pages' },
  { id: 'analyse', label: 'Analysing changes on the company’s site' },
  { id: 'promises', label: 'Checking past promises against the evidence' },
]

export const WEBSITE_REPORT_STEPS: CheckStep[] = [
  { id: 'live', label: 'Reading the website today' },
  { id: 'archive', label: 'Digging through two years of archived pages' },
  { id: 'analyse', label: 'Spotting changes in pricing, direction and partners' },
  { id: 'promises', label: 'Checking past pledges and deadlines' },
  { id: 'verdict', label: 'Checking the list twice' },
]

const REPLAY_STAGES: CheckStep[] = [
  { id: 'extract', label: 'Extract claims' },
  { id: 'verify', label: 'Check the web' },
  { id: 'history', label: 'Website history' },
  { id: 'comparables', label: 'Comparables' },
  { id: 'verdict', label: 'Verdict' },
]

const DECK_STAGES: CheckStep[] = [
  { id: 'extract', label: 'Reading the deck and extracting claims' },
  { id: 'discover', label: 'Finding the company and its pages' },
  { id: 'archive', label: 'Reading website history and checking promises' },
  { id: 'verify', label: 'Verifying claims against sources' },
  { id: 'verdict', label: 'Preparing the verdict' },
]

export const scanSteps = engineBase && !isMock ? DECK_STAGES : REPLAY_STAGES
