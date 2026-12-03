import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { X } from 'lucide-react'
import { PlanTiles } from './PlanTiles'
import './PricingModal.css'

const EASE = [0.23, 1, 0.32, 1] as const

export function PricingModal({ open, reason, onClose }: { open: boolean; reason?: string; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const previous = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    panel.current?.focus()
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
      previous?.focus()
    }
  }, [open, onClose])

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.15 } }}
          transition={{ duration: 0.2 }}
          onMouseDown={(e) => e.target === e.currentTarget && onClose()}
        >
          <motion.div
            ref={panel}
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pricing-modal-title"
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.15 } }}
            transition={{ duration: 0.24, ease: EASE }}
          >
            <div className="modal-head">
              <div>
                <h2 id="pricing-modal-title" className="display">
                  Buy reports
                </h2>
                {reason && <p className="modal-reason">{reason}</p>}
              </div>
              <button className="toggle" onClick={onClose} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <PlanTiles compact />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
