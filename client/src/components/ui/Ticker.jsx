import { useEffect, useRef, useState } from 'react'
import { animate } from 'framer-motion'
import { fmt } from '../../lib/format'

/** Number-ticking counter: animates between values with tabular numerals. */
export default function Ticker({ value, className = '' }) {
  const [shown, setShown] = useState(value ?? 0)
  const prev = useRef(value ?? 0)
  useEffect(() => {
    if (value == null) return
    const c = animate(prev.current, value, { duration: 0.55, ease: 'easeOut', onUpdate: (v) => setShown(v) })
    prev.current = value
    return () => c.stop()
  }, [value])
  return <span className={`tnum font-mono ${className}`}>{value == null ? '–' : fmt(shown)}</span>
}
