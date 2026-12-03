import { useEffect, useState } from 'react'
import { Check, Gift } from 'lucide-react'
import type { CheckStep } from '../api/checkSteps'
import { SantaSleigh } from './SantaSleigh'
import './CheckProgress.css'

// How far through the current step we are: creeps towards 90% so the sleigh never stalls, but never claims a step is done.
function withinStep(seconds: number): number {
  return 0.9 * (1 - Math.exp(-seconds / 40))
}

export function CheckProgress({ steps, active, startedAt, detail }: {
  steps: CheckStep[]
  active: string
  startedAt?: number
  detail?: string
}) {
  const [mountedAt] = useState(Date.now)
  const [now, setNow] = useState(mountedAt)
  const [stepStart, setStepStart] = useState({ id: active, at: mountedAt })
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [])
  if (stepStart.id !== active) setStepStart({ id: active, at: now })

  const elapsed = Math.max(0, Math.floor((now - (startedAt ?? mountedAt)) / 1000))
  const activeIndex = Math.max(0, steps.findIndex((step) => step.id === active))
  const current = steps[activeIndex]
  const fraction = Math.min(0.98, (activeIndex + withinStep((now - stepStart.at) / 1000)) / steps.length)
  const percent = Math.round(fraction * 100)

  return (
    <section className="check-progress" aria-label="Check progress">
      <div className="check-progress-head">
        <div className="check-progress-status" role="status">
          <div>
            <h2>{current?.label ?? 'Starting the check'}…</h2>
            {detail && <p>{detail}</p>}
          </div>
        </div>
        <span className="check-progress-time num">
          {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')} elapsed
        </span>
      </div>

      <div
        className="sleigh-track"
        role="progressbar"
        aria-label="Check progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${percent}%: ${current?.label ?? 'starting'}`}
      >
        <div className="sleigh-rail">
          <div className="sleigh-fill" style={{ width: `${percent}%` }} />
        </div>
        <div className="sleigh-rider" style={{ left: `${percent}%` }}>
          <span className="sleigh-sparkles" aria-hidden="true" />
          <SantaSleigh className="sleigh-svg" />
        </div>
        <Gift className="sleigh-goal" size={22} aria-hidden="true" />
      </div>

      <ol className="check-progress-steps">
        {steps.map((step, index) => (
          <li key={step.id} aria-current={index === activeIndex ? 'step' : undefined}
            className={index < activeIndex ? 'is-done' : undefined}>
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
