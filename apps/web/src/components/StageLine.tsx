import type { ScanStage } from '@sgg/shared'
import { engineBase, isMock } from '../api/client'

const STAGES: { id: ScanStage; label: string }[] = [
  { id: 'extract', label: 'Extract claims' },
  { id: 'verify', label: 'Check the web' },
  { id: 'history', label: 'Website history' },
  { id: 'comparables', label: 'Comparables' },
  { id: 'verdict', label: 'Verdict' },
]

export function StageLine({ stage, done }: { stage: ScanStage | null; done: boolean }) {
  const stages = engineBase && !isMock ? STAGES.filter((s) => s.id !== 'comparables') : STAGES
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
