import type { Claim, LiveEvent } from '@sgg/shared'

// Three scripted founder lines, looping, so the lens can be checked without the backend.
const SCRIPT: { said: string; claim: Claim }[] = [
  {
    said: 'We have 40 enterprise customers across Europe.',
    claim: {
      id: 'm1', type: 'customers', status: 'contradicted',
      text: '40 enterprise customers across Europe',
      reasoning: 'Customers page shows 12 logos today, down from 40 in December 2025.',
      sources: [{ url: 'https://sledway.example/customers', title: 'Customers page', quote: '12 logos shown' }],
    },
  },
  {
    said: 'We raised a two million euro seed round led by Polar Ventures.',
    claim: {
      id: 'm2', type: 'funding', status: 'supported',
      text: 'Raised €2M seed led by Polar Ventures',
      reasoning: 'Listed in the Polar Ventures portfolio as a 2025 seed investment.',
      sources: [{ url: 'https://polarventures.example/portfolio', title: 'Portfolio', quote: 'Sledway — Seed, 2025' }],
    },
  },
  {
    said: "And we're about to sign a pilot with DHL.",
    claim: {
      id: 'm3', type: 'customers', status: 'unverified',
      text: 'Pilot with DHL',
      reasoning: 'No public source mentions it. Ask for the contract.',
      sources: [],
    },
  },
]

export function mockStream(onEvent: (e: LiveEvent) => void) {
  onEvent({ type: 'status', listening: true })
  let round = 0
  const play = () => {
    SCRIPT.forEach((s, i) => {
      const id = `${s.claim.id}-${round}`
      setTimeout(() => onEvent({ type: 'claim', said: s.said, claim: { ...s.claim, id, status: 'pending', reasoning: undefined, sources: [] } }), 1500 + i * 5000)
      setTimeout(() => onEvent({ type: 'claim', said: s.said, claim: { ...s.claim, id } }), 3000 + i * 5000)
    })
    round++
    setTimeout(play, SCRIPT.length * 5000 + 4000)
  }
  play()
}
