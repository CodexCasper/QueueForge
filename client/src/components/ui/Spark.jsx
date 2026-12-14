export default function Spark({ values, color }) {
  const n = values.length
  if (n < 2) return <div className="h-8 w-[110px]" />
  const mx = Math.max(...values, 1), mn = Math.min(...values, 0), span = Math.max(mx - mn, 1)
  const pts = values.map((v, i) => [(i / (n - 1)) * 100, 27 - ((v - mn) / span) * 22])
  const line = pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')
  const last = pts[n - 1]
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" width="110" height="32" aria-hidden="true">
      <polygon points={`0,30 ${line} 100,30`} fill={color} opacity=".14" />
      <polyline points={line} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="2.4" fill={color} />
    </svg>
  )
}
