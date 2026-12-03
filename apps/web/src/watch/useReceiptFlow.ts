import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { ChangeEvent } from '@sgg/shared'
import { watchApi } from './api'
import { refreshWatchMe } from './useWatchMe'

// "Get the receipt": spend a credit and open the receipt; out of credits goes to CREEM checkout for a pack;
// a missing snapshot returns the credit and says so.
export function useReceiptFlow() {
  const navigate = useNavigate()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [note, setNote] = useState<{ id: string; text: string } | null>(null)

  const getReceipt = async (e: ChangeEvent) => {
    setBusyId(e.id)
    setNote(null)
    try {
      const r = await watchApi.getReceipt(e.id)
      if ('error' in r) {
        if (r.error === 'no_credits') {
          const { checkoutUrl } = await watchApi.checkout('receipts')
          location.assign(checkoutUrl)
          return
        }
        setNote({ id: e.id, text: 'No snapshot for this one, so there is nothing to sign. Your credit was returned.' })
        return
      }
      refreshWatchMe()
      navigate(`/receipt/${r.id}`)
    } catch {
      setNote({ id: e.id, text: 'Couldn’t sign the Change Report. Try again in a moment.' })
    } finally {
      setBusyId(null)
    }
  }

  return { getReceipt, busyId, noteFor: (id: string) => (note?.id === id ? note.text : null) }
}
