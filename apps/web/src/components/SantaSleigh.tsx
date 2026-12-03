// Santa on his sleigh, pulled by a team of three reindeer (Rudolph in front). Drawn facing right so it rides along the candy-cane progress bar.
export function SantaSleigh({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 210 56" width="210" height="56" aria-hidden="true" focusable="false">
      {/* a team of reindeer, Rudolph leading with his red nose */}
      {[96, 140, 184].map((x, i) => (
        <g key={x} className="sleigh-deer" transform={`translate(${x - 96} ${i % 2 ? -2 : 0})`}
          style={{ animationDelay: `${i * 0.18}s` }}>
          <path d="M96 30c0-5 5-8 11-7l3-6 2 1-2 6c3 1 5 3 5 6 0 2-2 3-4 3h-3l-1 12h-3l-1-10h-4l-1 10h-3l-1-11c-1 0-2-1-2-2" fill="#8a5a33" />
          <path d="M108 17l-3-7m3 7 3-6m-6-1-3-2m9 2 3-3" stroke="#6b4426" strokeWidth="1.8" strokeLinecap="round" fill="none" />
          <circle cx="117" cy="29" r={i === 2 ? 2.6 : 1.6} fill={i === 2 ? '#e3263a' : '#3b2414'} />
          <circle cx="110" cy="24" r="1" fill="#1b1b1b" />
          <path d="M98 31h16" stroke="#e3263a" strokeWidth="2" />
          <circle cx="106" cy="32.5" r="1.3" fill="#f5c451" />
        </g>
      ))}
      {/* reins */}
      <path d="M58 26C72 22 86 27 98 31C118 33 130 31 142 31C162 33 174 31 186 31" stroke="#f5c451" strokeWidth="1.4" fill="none" />
      {/* santa */}
      <g>
        <path d="M37 13c2-7 12-9 17-3l4 9H38z" fill="#e3263a" />
        <circle cx="56" cy="19" r="2.6" fill="#fff8ee" />
        <rect x="36" y="18" width="20" height="4" rx="2" fill="#fff8ee" />
        <circle cx="45" cy="25" r="5.5" fill="#f2c7a5" />
        <path d="M38 27c2 9 12 9 14 0-3 2-11 2-14 0z" fill="#fff8ee" />
        <path d="M34 32h24l2 10H32z" fill="#e3263a" />
        <path d="M54 33l7-5" stroke="#e3263a" strokeWidth="4" strokeLinecap="round" />
      </g>
      {/* sack of presents */}
      <path d="M18 25c-4 2-6 10-2 16h14c3-6 1-13-3-16-2-2-7-2-9 0z" fill="#3fa86a" />
      <rect x="21" y="18" width="8" height="8" rx="1" fill="#f5c451" />
      <path d="M25 18v8M21 22h8" stroke="#e3263a" strokeWidth="1.5" />
      {/* sleigh body */}
      <path d="M10 34h56c4 0 6 3 5 7l-2 4H18C13 45 10 40 10 34z" fill="#b3122b" />
      <path d="M12 36h56" stroke="#f5c451" strokeWidth="2" />
      {/* runner */}
      <path d="M8 51h58c6 0 9-3 9-7" stroke="#f5c451" strokeWidth="2.6" fill="none" strokeLinecap="round" />
      <path d="M24 45v6M56 45v6" stroke="#f5c451" strokeWidth="2.2" />
    </svg>
  )
}
