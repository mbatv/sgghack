import type { ScanStage } from '@sgg/shared'
import { scanSteps } from '../api/checkSteps'

export function StageLine({ stage, done }: { stage: ScanStage | null; done: boolean }) {
  const stages = scanSteps
  const current = done ? stages.length : stage ? stages.findIndex((s) => s.id === stage) : -1
  return (
    <ol className="stages" aria-label="Scan progress">
      {stages.map((s, i) => {
        const state = i < current ? 'done' : i === current ? 'current' : 'todo'
        return (
          <li key={s.id} className={`stage stage-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
            {s.label}
          </li>
        )
      })}
    </ol>
  )
}
