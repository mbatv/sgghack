import './festive.css'

// Decorations for the /christmas page. All are aria-hidden: they carry mood, not content.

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

// Deterministic pseudo-random so the forest is the same on every render.
function rand(seed: number) {
  const x = Math.sin(seed * 999.7) * 10000
  return x - Math.floor(x)
}

function tree(x: number, h: number, key: string, cls: string, star: boolean) {
  const w = h * 0.62
  const base = 172
  const tiers = [0, 1, 2].map((t) => {
    const top = base - h + t * h * 0.24
    const bottom = base - h * (0.42 - t * 0.21)
    const half = (w / 2) * (0.55 + t * 0.22)
    return `M${x} ${top} L${x + half} ${bottom} L${x - half} ${bottom} Z`
  })
  const tip = base - h
  return (
    <g key={key} className={cls}>
      <rect x={x - h * 0.04} y={base - h * 0.2} width={h * 0.08} height={h * 0.2} className="trunk" />
      {tiers.map((d, i) => (
        <path key={i} d={d} />
      ))}
      <path d={`M${x} ${tip} L${x + w * 0.11} ${tip + h * 0.13} L${x - w * 0.11} ${tip + h * 0.13} Z`} className="snowcap" />
      {star && (
        <path
          className="star"
          d={`M${x} ${tip - 14} l3.5 7 7.7 1.1 -5.6 5.4 1.3 7.7 -6.9 -3.6 -6.9 3.6 1.3 -7.7 -5.6 -5.4 7.7 -1.1z`}
        />
      )}
    </g>
  )
}

// A snowy pine forest, full width, between the hero and the next section.
export function Forest() {
  const back = Array.from({ length: 26 }, (_, i) => tree(i * 58 + rand(i) * 30, 70 + rand(i + 50) * 50, `b${i}`, 'tree back', false))
  const front = Array.from({ length: 16 }, (_, i) =>
    tree(i * 92 + 30 + rand(i + 9) * 40, 110 + rand(i + 20) * 60, `f${i}`, 'tree', i % 5 === 2),
  )
  return (
    <div className="forest" aria-hidden="true">
      <svg viewBox="0 0 1440 200" preserveAspectRatio="xMidYMax slice">
        {back}
        {front}
        <path className="ground" d="M0 168 Q 240 150 480 166 T 960 162 T 1440 160 V200 H0 Z" />
      </svg>
    </div>
  )
}

function Cane({ className }: { className: string }) {
  const d = 'M34 112 V40 A18 18 0 0 0 -2 40'
  return (
    <svg className={`cane ${className}`} viewBox="-12 10 60 112">
      <path d={d} className="cane-base" />
      <path d={d} className="cane-stripe" />
    </svg>
  )
}

export function CandyCanes() {
  return (
    <span className="canes" aria-hidden="true">
      <Cane className="cane-a" />
      <Cane className="cane-b" />
    </span>
  )
}

// A drift of snow sitting on the top edge of a block.
export function SnowDrift() {
  return (
    <svg className="drift" viewBox="0 0 1440 60" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0 60 V34 Q 90 8 200 26 T 420 22 T 640 30 T 860 18 T 1080 28 T 1300 16 T 1440 26 V60 Z" />
    </svg>
  )
}
