import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import type { Product } from '@sgg/shared'
import { PRODUCTS } from '@sgg/shared'
import { api } from '../api/client'
import { useCredits } from '../credits'
import './PlanTiles.css'

const PLANS: { id: Product; who: string; includes: string[] }[] = [
  {
    id: 'single',
    who: 'For one deck you’re about to take a call on.',
    includes: ['One full report', 'Claim-by-claim sources', 'Website history check'],
  },
  {
    id: 'founder',
    who: 'For founders: see what an investor will see, and fix it first.',
    includes: ['One report on your own deck', 'Every flag with its source', 'Re-run after you fix it'],
  },
  {
    id: 'live',
    who: 'Verdicts in your glasses while the founder is still pitching.',
    includes: ['One live meeting', 'Claims checked as they are said', 'Ray-Ban Display lens view'],
  },
  {
    id: 'pack10',
    who: 'For angels, scouts and small funds without an analyst.',
    includes: ['Ten full reports', 'Comparables table', 'Shareable report links', '€9.90 per report'],
  },
]

export function PlanTiles({ compact = false }: { compact?: boolean }) {
  const { credits, liveCredits } = useCredits()
  const [busy, setBusy] = useState<Product | null>(null)
  const [error, setError] = useState(false)

  const buy = async (p: Product) => {
    setBusy(p)
    setError(false)
    try {
      // Remembered so /success can tell when the webhook has added the new credits.
      try {
        sessionStorage.setItem('nn.creditsBefore', String((p === 'live' ? liveCredits : credits) ?? 0))
      } catch {
        // ignore
      }
      const { checkoutUrl } = await api.checkout(p)
      window.location.assign(checkoutUrl)
    } catch {
      setError(true)
      setBusy(null)
    }
  }

  return (
    <div className={`plans-wrap${compact ? ' is-compact' : ''}`}>
      <div className="plans">
        {PLANS.map((p, i) => {
          const prod = PRODUCTS[p.id]
          return (
            <div key={p.id} className={`plan plan-${i + 1}`}>
              <div className="plan-body">
                <h3 className="plan-name">{prod.name}</h3>
                <p className="plan-price display num">€{prod.priceEur}</p>
                <p className="plan-who">{p.who}</p>
                <ul>
                  {p.includes.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              </div>
              <button className="plan-buy" onClick={() => buy(p.id)} disabled={busy !== null}>
                {busy === p.id
                  ? 'Opening checkout…'
                  : p.id === 'live'
                    ? 'Buy 1 meeting'
                    : `Buy ${prod.credits === 1 ? '1 report' : `${prod.credits} reports`}`}
                <ArrowRight size={18} aria-hidden="true" />
              </button>
            </div>
          )
        })}
      </div>
      <p className="plans-note">
        {error ? 'Checkout didn’t open. Try again.' : 'Secure checkout by CREEM. If a scan fails, the credit goes back automatically.'}
      </p>
    </div>
  )
}
