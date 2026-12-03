import { Lock } from 'lucide-react'

// Next step, shown locked: regulation as a framework on top of the same snapshots and receipts.
const STEPS = [
  {
    title: 'Map exposure',
    text: 'Sector and region per company decide which rules apply: EU AI Act, GDPR, DORA for fintech, MDR for health tech, MiCA for crypto.',
  },
  {
    title: 'Watch the source',
    text: 'Regulator and EUR-Lex pages are snapshotted with Keenable Time Machine and Monitors, with the same dated Change Reports.',
  },
  {
    title: 'Link it to your list',
    text: '“This change affects 3 of your companies”, with the deadline and what each company has to do.',
  },
]

export function RegulationLocked({ compact = false }: { compact?: boolean }) {
  if (compact) {
    return (
      <section className="history reg-locked is-compact" aria-labelledby="reg-title-c">
        <h2 id="reg-title-c" className="panel-title reg-title">
          <Lock size={15} aria-hidden="true" /> Regulation exposure
          <span className="reg-tag">Next step</span>
        </h2>
        <p className="watch-plan-sub">
          Which rules touch this company, and when the regulator’s page changes. We’re assessing regulations next.
        </p>
      </section>
    )
  }
  return (
    <section className="reg-locked" aria-labelledby="reg-title">
      <div className="reg-head">
        <h2 id="reg-title" className="panel-title reg-title">
          <Lock size={16} aria-hidden="true" /> Regulation watch
          <span className="reg-tag">Next step</span>
        </h2>
        <p className="watch-sub">
          What changed on the regulator’s page, and which of your companies it touches. We’re assessing regulations next.
        </p>
      </div>
      <ol className="reg-steps">
        {STEPS.map((s) => (
          <li key={s.title}>
            <b>{s.title}</b>
            <span>{s.text}</span>
          </li>
        ))}
      </ol>
      <button className="btn btn-quiet btn-small reg-btn" disabled>
        <Lock size={14} aria-hidden="true" /> Coming next
      </button>
    </section>
  )
}
