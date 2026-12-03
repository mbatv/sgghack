import { motion } from 'motion/react'
import type { Comparable } from '@sgg/shared'
import { safeHref } from '../safeHref'

export function Comparables({ rows }: { rows: Comparable[] }) {
  return (
    <motion.section
      className="comparables"
      aria-labelledby="comparables-title"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.23, 1, 0.32, 1] }}
    >
      <h2 id="comparables-title" className="panel-title">
        Comparables
      </h2>
      <table>
        <thead>
          <tr>
            <th scope="col">Company</th>
            <th scope="col">Funding</th>
            <th scope="col">Pricing</th>
            <th scope="col">Source</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <th scope="row">{r.name}</th>
              <td>{r.funding ?? '—'}</td>
              <td>{r.pricing ?? '—'}</td>
              <td>
                <a href={safeHref(r.sourceUrl)} target="_blank" rel="noreferrer">
                  {(() => {
                    try {
                      return new URL(r.sourceUrl).hostname
                    } catch {
                      return 'Link'
                    }
                  })()}
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </motion.section>
  )
}
