import './christmas.css'

// Christmas-skin decorations. Absolutely positioned and aria-hidden: they never move content.

const BULB_COLORS = ['#ff4f61', '#f6c445', '#49d17d', '#5bb8ff', '#ff8fd0']
const SWAGS = 4
const PER_SWAG = 6

// A string of lights that sags between five hooks under the top bar.
export function StringLights() {
  const bulbs = []
  for (let s = 0; s < SWAGS; s++) {
    for (let k = 0; k < PER_SWAG; k++) {
      const u = (k + 0.5) / PER_SWAG
      const x = ((s + u) / SWAGS) * 100
      const y = 4 + 60 * u * (1 - u) // same curve as the wire: Q control at 34 in a 40-high box
      const i = s * PER_SWAG + k
      bulbs.push(
        <span
          key={i}
          className="bulb"
          style={{
            left: `${x}%`,
            top: `${(y / 40) * 100}%`,
            ['--bulb' as string]: BULB_COLORS[i % BULB_COLORS.length],
            animationDelay: `${(i * 0.37) % 2.2}s`,
          }}
        />,
      )
    }
  }
  const wire = Array.from({ length: SWAGS }, (_, s) => {
    const x0 = (s / SWAGS) * 1000
    const x1 = ((s + 1) / SWAGS) * 1000
    return `M${x0} 4 Q ${(x0 + x1) / 2} 34 ${x1} 4`
  }).join(' ')
  return (
    <div className="lights" aria-hidden="true">
      <svg viewBox="0 0 1000 40" preserveAspectRatio="none">
        <path d={wire} vectorEffect="non-scaling-stroke" />
      </svg>
      {bulbs}
    </div>
  )
}

// A row of snowy pines that stands on top of the footer.
export function FooterForest() {
  const trees = Array.from({ length: 22 }, (_, i) => {
    const x = i * 68 + ((i * 37) % 29)
    const h = 56 + ((i * 53) % 44)
    const w = h * 0.6
    const base = 120
    const tiers = [0, 1, 2].map((t) => {
      const top = base - h + t * h * 0.24
      const bottom = base - h * (0.4 - t * 0.2)
      const half = (w / 2) * (0.55 + t * 0.22)
      return `M${x} ${top} L${x + half} ${bottom} L${x - half} ${bottom} Z`
    })
    return (
      <g key={i} className={i % 2 ? 'ftree is-back' : 'ftree'}>
        {tiers.map((d, k) => (
          <path key={k} d={d} />
        ))}
        <path className="fsnow" d={`M${x} ${base - h} L${x + w * 0.1} ${base - h + h * 0.12} L${x - w * 0.1} ${base - h + h * 0.12} Z`} />
      </g>
    )
  })
  return (
    <svg className="footer-forest" viewBox="0 0 1500 130" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      {trees}
      <path className="fground" d="M0 118 Q 375 104 750 116 T 1500 112 V130 H0 Z" />
    </svg>
  )
}
