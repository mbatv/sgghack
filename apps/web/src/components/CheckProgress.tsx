import { useEffect, useState } from 'react'
import { Check, LoaderCircle } from 'lucide-react'
import type { CheckStep } from '../api/checkSteps'
import './CheckProgress.css'

export function CheckProgress({ steps, active, startedAt, detail }: {
  steps: CheckStep[]
  active: string
  startedAt?: number
  detail?: string
}) {
  const [mountedAt] = useState(Date.now)
  const [now, setNow] = useState(mountedAt)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const elapsed = Math.max(0, Math.floor((now - (startedAt ?? mountedAt)) / 1000))
  const activeIndex = steps.findIndex((step) => step.id === active)
  const current = steps[activeIndex]

  return (
    <section className="check-progress" aria-label="Check progress">
      <div className="check-progress-head">
        <div className="check-progress-status" role="status">
          <LoaderCircle size={19} className="check-progress-spinner" aria-hidden="true" />
          <div>
            <h2>{current?.label ?? 'Starting the check'}…</h2>
            {detail && <p>{detail}</p>}
          </div>
        </div>
        <span className="check-progress-time num">
          {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')} elapsed
        </span>
      </div>
      <ol className="check-progress-steps">
        {steps.map((step, index) => (
          <li key={step.id} aria-current={index === activeIndex ? 'step' : undefined}>
            {index < activeIndex
              ? <Check size={14} aria-label="Complete" />
              : <span className="check-progress-dot" aria-hidden="true" />}
            {step.label}
          </li>
        ))}
      </ol>
    </section>
  )
}
