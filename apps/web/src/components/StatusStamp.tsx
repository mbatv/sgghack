import type { ClaimStatus } from '@sgg/shared'
import { useCopy } from '../copy'
import './StatusStamp.css'

export function StatusStamp({ status }: { status: ClaimStatus }) {
  const copy = useCopy()
  return <span className={`stamp stamp-${status}`}>{copy.status[status]}</span>
}
