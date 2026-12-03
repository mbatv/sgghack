import type { Claim } from '@sgg/shared'

// Optional (?speak=1): say the verdict in the open-ear speakers. Meta supports window.speechSynthesis in Web Apps;
// `volume` is ignored on the glasses, so the wearer sets it with a two-finger swipe.
const spoken = new Set<string>()

const WORD: Record<string, string> = {
  contradicted: 'Contradicted',
  unverified: 'Unverified',
  supported: 'Verified',
}

export function speakVerdict(claim: Claim) {
  const key = `${claim.id}:${claim.status}` // a changed verdict is read again
  if (!('speechSynthesis' in window) || claim.status === 'pending' || spoken.has(key)) return
  spoken.add(key)
  const detail = claim.reasoning ? `. ${claim.reasoning.split(/(?<=\.)\s/)[0]}` : ''
  const u = new SpeechSynthesisUtterance(`${WORD[claim.status]}${detail}`)
  u.rate = 1.1
  speechSynthesis.cancel() // never queue a backlog: the newest verdict is the one that matters
  speechSynthesis.speak(u)
}
