import { AnimatePresence, motion } from 'motion/react'
import type { ClaimStatus } from '@sgg/shared'
import { useCopy } from '../copy'
import './StatusStamp.css'

const EASE = [0.23, 1, 0.32, 1] as const

// The label crossfades with a little blur and scale when the status changes, so the flip reads as one stamp landing.
export function StatusStamp({ status, animate = false }: { status: ClaimStatus; animate?: boolean }) {
  const copy = useCopy()
  if (!animate) return <span className={`stamp stamp-${status}`}>{copy.status[status]}</span>

  return (
    <span className="stamp-slot">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={status}
          className={`stamp stamp-${status}`}
          initial={{ opacity: 0, scale: 0.9, filter: 'blur(4px)' }}
          animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
          exit={{ opacity: 0, scale: 0.96, filter: 'blur(2px)', transition: { duration: 0.12 } }}
          transition={{ duration: 0.24, ease: EASE }}
        >
          {copy.status[status]}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}
