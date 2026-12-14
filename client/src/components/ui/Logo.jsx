import { useId } from 'react'

export default function Logo({ size = 28 }) {
  const id = useId()
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4a8cf7" /><stop offset="1" stopColor="#06B6D4" />
        </linearGradient>
      </defs>
      <path d="M16 2l12 7v14l-12 7L4 23V9z" fill="rgba(6,182,212,.08)" stroke={`url(#${id})`} strokeWidth="2" strokeLinejoin="round" />
      <path d="M16 2v28M4 9l12 7 12-7" stroke={`url(#${id})`} strokeWidth="1" opacity=".35" fill="none" />
      <rect x="9.5" y="10" width="13" height="3" rx="1.5" fill={`url(#${id})`} />
      <rect x="9.5" y="14.5" width="9" height="3" rx="1.5" fill={`url(#${id})`} opacity=".75" />
      <rect x="9.5" y="19" width="5" height="3" rx="1.5" fill={`url(#${id})`} opacity=".5" />
    </svg>
  )
}
