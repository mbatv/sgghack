import { useState } from 'react'
import { Lock } from 'lucide-react'

// A padlocked feature: tapping it shows one sentence and "Coming soon". No checkout, no form.
export function LockedTile({ title, sentence, compact = false }: { title: string; sentence: string; compact?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={`locked${compact ? ' is-compact' : ''}${open ? ' is-open' : ''}`}>
      <button type="button" className="locked-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <Lock size={15} aria-hidden="true" />
        <span>{title}</span>
      </button>
      {open && (
        <p className="locked-panel" role="status">
          {sentence} <b>Coming soon.</b>
        </p>
      )}
    </div>
  )
}
