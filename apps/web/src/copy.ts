import type { ClaimStatus, VerdictLabel } from '@sgg/shared'
import { useTheme } from './theme/ThemeProvider'

export const PRODUCT_NAME = 'Elfred'
export const TAGLINE = 'Your due-diligence elf. Checks every claim, twice.'

// Same product in both skins. Plain speaks VC; Christmas keeps the facts and adds the joke in the labels.
const PLAIN = {
  brand: PRODUCT_NAME,
  aside: TAGLINE as string | null,
  status: {
    pending: 'Checking',
    supported: 'Verified',
    contradicted: 'Contradicted',
    unverified: 'Unverified',
  } satisfies Record<ClaimStatus, string>,
  verdict: {
    nice: 'Clean',
    naughty: 'Red flags',
    check_twice: 'Needs diligence',
  } satisfies Record<VerdictLabel, string>,
  scanning: 'Verifying claims…',
}

const XMAS: typeof PLAIN = {
  brand: PRODUCT_NAME,
  aside: TAGLINE,
  status: {
    pending: 'Checking',
    supported: 'Nice',
    contradicted: 'Naughty',
    unverified: 'Check twice',
  },
  verdict: {
    nice: 'Nice list',
    naughty: 'Naughty list',
    check_twice: 'Check twice',
  },
  scanning: 'Checking the list…',
}

export type Copy = typeof PLAIN

export function useCopy(): Copy {
  const { skin } = useTheme()
  return skin === 'xmas' ? XMAS : PLAIN
}
