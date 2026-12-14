import { motion } from 'framer-motion'
import { FileText, LogOut, Plus, RefreshCw } from 'lucide-react'
import Logo from './ui/Logo'
import { openApiUrl } from '../lib/api'

const INTERVALS = [['Pause', 0], ['2s', 2000], ['5s', 5000], ['10s', 10000]]
const PAGES = [['overview', 'Overview'], ['jobs', 'Jobs'], ['fleet', 'Fleet & DLQ']]

function Ring({ progress, paused }) {
  const r = 9, c = 2 * Math.PI * r
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r={r} fill="none" stroke="#1E293B" strokeWidth="2.5" />
      <circle cx="12" cy="12" r={r} fill="none" stroke={paused ? '#475569' : '#06B6D4'} strokeWidth="2.5" strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={paused ? c * 0.75 : c * (1 - progress)} transform="rotate(-90 12 12)" style={{ transition: 'stroke-dashoffset .1s linear' }} />
    </svg>
  )
}

export default function HeaderBar({ user, healthy, interval, setIntervalMs, progress, onRefresh, onEnqueue, onProfile, onLogout, onHome, onSpec, page, setPage }) {
  const admin = user.role === 'ADMIN'
  const initials = (user.name || user.email || 'QF').split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase()
  return (
    <header className="sticky z-40 border-b border-white/10 bg-[#050811]/80 backdrop-blur-xl" style={{ top: 'env(safe-area-inset-top,0px)' }}>
      <div className="mx-auto flex max-w-[1360px] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5" style={{ paddingLeft: 'max(16px,env(safe-area-inset-left,0px))', paddingRight: 'max(16px,env(safe-area-inset-right,0px))' }}>
        <button onClick={onHome} className="flex items-center gap-2.5 font-display text-base font-extrabold tracking-tight" aria-label="QueueForge landing page"><Logo size={28} />QueueForge</button>
        <span className={`inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[.03] px-3 py-1 font-mono text-xs ${healthy ? 'text-mut' : 'text-rose-300'}`}>
          <i className={`h-2 w-2 rounded-full bg-current ${healthy ? 'animate-pulseRing text-ok' : 'text-bad'}`} />
          PostgreSQL · {healthy ? 'connected' : 'unreachable'}
        </span>
        <span className="flex-1" />

        <div className="flex items-center gap-2">
          <Ring progress={progress} paused={!interval} />
          <div className="inline-flex rounded-lg border border-line bg-card p-0.5" role="group" aria-label="Auto refresh interval">
            {INTERVALS.map(([l, v]) => (
              <button key={l} aria-pressed={interval === v} onClick={() => setIntervalMs(v)} className="relative rounded-md px-2.5 py-1 font-mono text-xs transition" style={{ color: interval === v ? '#fff' : '#93A0BA' }}>
                {interval === v && <motion.span layoutId="interval-pill" className="absolute inset-0 rounded-md bg-[#1b2742]" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
                <span className="relative">{l}</span>
              </button>
            ))}
          </div>
          <button className="btn !p-2" title="Refresh now" aria-label="Refresh now" onClick={onRefresh}><RefreshCw size={15} /></button>
        </div>

        <a className="btn hidden md:inline-flex" href={openApiUrl} target="_blank" rel="noreferrer"><FileText size={14} />OpenAPI Spec</a>
        <button className="btn btn-primary" onClick={onEnqueue}><Plus size={15} />Enqueue Job<kbd className="rounded border border-white/20 bg-white/15 px-1.5 font-mono text-[10px]">N</kbd></button>
        <button onClick={onProfile} title={`${user.name} · profile and security`} aria-label="Open profile and security" className="grid h-8 w-8 place-items-center rounded-full bg-gradient-to-br from-info to-run text-xs font-bold text-[#06101f]">{initials}</button>
        <span className={`badge ${admin ? 'border-vio/30 bg-vio/10 text-vio' : 'border-info/30 bg-info/10 text-info'}`}>{user.role}</span>
        <button className="btn btn-ghost btn-sm" onClick={onLogout}><LogOut size={14} /><span className="hidden sm:inline">Logout</span></button>
      </div>

      <nav className="mx-auto flex max-w-[1360px] gap-1 px-4 pb-2" aria-label="Console pages" style={{ paddingLeft: 'max(16px,env(safe-area-inset-left,0px))' }}>
        {PAGES.map(([k, l]) => (
          <button key={k} onClick={() => setPage(k)} aria-current={page === k ? 'page' : undefined} className="relative rounded-lg px-3 py-1.5 text-[13px] font-medium transition hover:text-white" style={{ color: page === k ? '#fff' : '#93A0BA' }}>
            {page === k && <motion.span layoutId="page-pill" className="absolute inset-0 rounded-lg border border-white/10 bg-white/[.06]" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
            <span className="relative">{l}{k === 'fleet' && !admin && <span className="ml-1.5 text-[10px] text-dim">admin</span>}</span>
          </button>
        ))}
      </nav>
    </header>
  )
}
