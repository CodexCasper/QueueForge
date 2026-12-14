import { STATUS_STYLE, priorityTier, rel, countdown } from '../../lib/format'
import { useNow } from '../../hooks/useTick'

export function StatusBadge({ status }) {
  return (
    <span className={`badge ${STATUS_STYLE[status] || ''}`}>
      {status === 'PROCESSING' && <i className="h-1.5 w-1.5 animate-pulseRing rounded-full bg-current" />}
      {status}
    </span>
  )
}

export function PriorityBadge({ value }) {
  const t = priorityTier(value)
  return <span className={`badge ${t.cls}`}>{t.label}<span className="opacity-70">{value}</span></span>
}

export function Rel({ ts, className = '' }) {
  const now = useNow()
  return <span className={`tnum font-mono ${className}`}>{rel(ts, now)}</span>
}

export function Countdown({ ts, className = '' }) {
  const now = useNow()
  return <span className={`tnum font-mono ${className}`}>{countdown(ts, now)}</span>
}
