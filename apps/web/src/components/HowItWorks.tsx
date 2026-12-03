import { motion } from 'motion/react'
import type { ClaimStatus } from '@sgg/shared'
import { StatusStamp } from './StatusStamp'
import './HowItWorks.css'

interface Step {
  title: string
  text: string
  status: ClaimStatus
  lines: string[]
}

// One real-looking claim, shown further along in each field.
const STEPS: Step[] = [
  {
    title: 'Extract every claim',
    text: 'Traction, customers, team, funding, product and market claims are pulled from the deck with their page numbers.',
    status: 'pending',
    lines: ['Customers · page 4'],
  },
  {
    title: 'Search the web',
    text: 'Each claim is searched across news, filings, profiles and the company’s own pages.',
    status: 'pending',
    lines: ['Customers · page 4', '6 sources read, none confirm 40'],
  },
  {
    title: 'Rewind the website',
    text: 'Time Machine compares the customers, team, pricing and home pages with 6 and 12 months ago.',
    status: 'pending',
    lines: ['Customers · page 4', '6 sources read, none confirm 40', 'Customers page: 40 logos in Dec 2025, 12 today'],
  },
  {
    title: 'Decide, with sources',
    text: 'Every claim ends verified, contradicted or unverified, with the quote and the link behind it.',
    status: 'contradicted',
    lines: ['Customers · page 4', '6 sources read, none confirm 40', 'Customers page: 40 logos in Dec 2025, 12 today'],
  },
]

export function HowItWorks() {
  return (
    <section className="how" aria-labelledby="how-title">
      <h2 id="how-title" className="how-title display wrap">
        How a claim gets checked
      </h2>
      <div className="how-strip">
        {STEPS.map((s, i) => (
          <motion.div
            key={s.title}
            className={`how-field how-field-${i + 1}`}
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.3 }}
            transition={{ delay: i * 0.08, duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="how-card" data-ui>
              <p className="how-card-claim">“40 enterprise customers across Europe”</p>
              <ul className="how-card-lines">
                {s.lines.map((l, j) => (
                  <motion.li
                    key={l}
                    initial={j === s.lines.length - 1 && i > 0 ? { opacity: 0, x: -8 } : false}
                    whileInView={{ opacity: 1, x: 0 }}
                    viewport={{ once: true }}
                    transition={{ delay: 0.3 + i * 0.08 }}
                  >
                    {l}
                  </motion.li>
                ))}
              </ul>
              <StatusStamp status={s.status} />
            </div>
            <div className="how-text">
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </div>
          </motion.div>
        ))}
      </div>
    </section>
  )
}
