import { useRef, useState } from 'react'

/** Perspective-tilt card with a cursor-tracking spotlight and specular border. */
export default function SpotlightCard({ children, color = '#06B6D4', className = '', pad = 'p-6', tilt = 9 }) {
  const ref = useRef(null)
  const [s, set] = useState({ rx: 0, ry: 0, x: 50, y: 50, on: false })
  const move = (e) => {
    const r = ref.current.getBoundingClientRect()
    const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height
    set({ rx: (py - 0.5) * -tilt, ry: (px - 0.5) * tilt, x: px * 100, y: py * 100, on: true })
  }
  const reset = () => set({ rx: 0, ry: 0, x: 50, y: 50, on: false })
  return (
    <div
      ref={ref} onPointerMove={move} onPointerLeave={reset}
      className={`group relative rounded-2xl p-px transition-transform duration-200 ease-out will-change-transform ${className}`}
      style={{
        transform: `perspective(900px) rotateX(${s.rx}deg) rotateY(${s.ry}deg) translateZ(0)`,
        background: s.on
          ? `radial-gradient(260px circle at ${s.x}% ${s.y}%, ${color}aa, rgba(148,163,184,.12) 60%)`
          : 'rgba(148,163,184,.12)',
      }}
    >
      <div className={`relative h-full overflow-hidden rounded-[15px] bg-[#0b1120] ${pad}`}>
        <div
          className="pointer-events-none absolute inset-0 transition-opacity duration-200"
          style={{ opacity: s.on ? 1 : 0, background: `radial-gradient(320px circle at ${s.x}% ${s.y}%, ${color}22, transparent 70%)` }}
        />
        <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/20 to-transparent" />
        <div className="relative">{children}</div>
      </div>
    </div>
  )
}
