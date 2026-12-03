import type { Coverage } from '@sgg/shared'

// Months with a snapshot out of months requested. Missing months are shown as missing, never guessed.
export function CoverageMeter({ coverage, compact = false }: { coverage: Coverage; compact?: boolean }) {
  return (
    <span className={`coverage${compact ? ' is-compact' : ''}`}>
      <span className="coverage-cells" aria-hidden="true">
        {coverage.months.map((m) => (
          <span key={m.month} className={`coverage-cell${m.captured ? ' is-captured' : ''}`} />
        ))}
      </span>
      <span className="coverage-text num">
        {coverage.captured} of {coverage.requested} months
      </span>
    </span>
  )
}
