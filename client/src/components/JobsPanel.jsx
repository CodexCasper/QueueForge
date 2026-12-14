import { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { Inbox, RotateCcw, Search } from 'lucide-react'
import { StatusBadge, PriorityBadge, Rel, Countdown } from './ui/Badges'
import { sid, toMs } from '../lib/format'

const TABS = [['ALL', 'All'], ['PENDING', 'Pending'], ['PROCESSING', 'Processing'], ['COMPLETED', 'Completed'], ['FAILED', 'Failed']]
const BAR = { PENDING: '#F59E0B', PROCESSING: '#06B6D4', COMPLETED: '#10B981', FAILED: '#F43F5E' }

export default function JobsPanel({ jobs, loaded, admin, filter, setFilter, onOpen, onRetry, onEnqueue }) {
  const [q, setQ] = useState('')
  const counts = useMemo(() => {
    const c = { ALL: jobs.length }
    jobs.forEach((j) => { c[j.status] = (c[j.status] || 0) + 1 })
    return c
  }, [jobs])
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase()
    return jobs.filter((j) => (filter === 'ALL' || j.status === filter) && (!s || j.jobName.toLowerCase().includes(s) || j.id.toLowerCase().includes(s)))
  }, [jobs, filter, q])
  const shown = rows.slice(0, 80)

  return (
    <section aria-label="Jobs explorer">
      <div className="mb-3 flex flex-wrap items-baseline gap-3">
        <h2 className="m-0 font-display text-[15px] font-bold">{admin ? 'Jobs Explorer' : 'My Jobs'}</h2>
        <span className="text-xs text-dim">{admin ? 'All jobs across the fleet, ordered by priority then FIFO' : 'Jobs you created, plus unowned legacy jobs'}</span>
      </div>
      <div className="glass overflow-hidden rounded-2xl">
        <div className="flex flex-wrap items-center gap-3 border-b border-white/10 p-3">
          <div className="relative min-w-[220px] max-w-sm flex-1">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-dim" />
            <input id="job-search" type="search" className="input !pl-9" placeholder="Search by job name or UUID" aria-label="Search jobs" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="Filter by status">
            {TABS.map(([k, l]) => (
              <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)} className="relative flex items-center gap-2 rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition hover:text-white" style={{ color: filter === k ? '#fff' : '#93A0BA' }}>
                {filter === k && <motion.span layoutId="job-tab" className="absolute inset-0 rounded-lg border border-line bg-[#17223a]" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
                <span className="relative">{l}</span><span className={`relative font-mono text-[11px] ${filter === k ? 'text-run' : 'text-dim'}`}>{counts[k] || 0}</span>
              </button>
            ))}
          </div>
        </div>

        {!loaded ? (
          Array.from({ length: 6 }, (_, i) => <div key={i} className="flex gap-4 border-b border-white/5 p-4"><div className="skel h-4 flex-[2]" /><div className="skel h-4 flex-1" /><div className="skel h-4 flex-1" /><div className="skel h-4 flex-1" /></div>)
        ) : rows.length === 0 ? (
          <div className="px-5 py-12 text-center text-mut">
            <Inbox size={34} className="mx-auto text-dim" />
            <h3 className="mb-1 mt-3 text-[15px] font-semibold text-slate-100">{jobs.length ? 'No jobs match' : 'The queue is empty'}</h3>
            <p className="mb-4 mt-0 text-sm">{jobs.length ? (q ? `Nothing matches "${q}" in this view.` : 'No jobs are in this state right now.') : 'Enqueue a job to watch it move through the pipeline.'}</p>
            {jobs.length ? <button className="btn" onClick={() => { setQ(''); setFilter('ALL') }}>Clear filters</button> : <button className="btn btn-primary" onClick={onEnqueue}>Enqueue Job</button>}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-left text-[10.5px] uppercase tracking-[.09em] text-dim">
                  {['Job', 'Status', 'Priority', 'Attempts', 'Created', 'Next run'].map((h) => <th key={h} className="whitespace-nowrap px-4 py-2.5 font-semibold">{h}</th>)}<th />
                </tr>
              </thead>
              <tbody>
                {shown.map((j) => (
                  <tr key={j.id} tabIndex={0} onClick={() => onOpen(j.id)} onKeyDown={(e) => e.key === 'Enter' && onOpen(j.id)} className="cursor-pointer border-b border-white/5 transition last:border-0 hover:bg-info/5">
                    <td className="max-w-[320px] px-4 py-3"><div className="break-words text-[13.5px] font-medium">{j.jobName}</div><div className="font-mono text-[11px] text-dim">{j.id}</div></td>
                    <td className="px-4 py-3"><StatusBadge status={j.status} /></td>
                    <td className="px-4 py-3"><PriorityBadge value={j.priority} /></td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <div className="h-1.5 w-24 overflow-hidden rounded-full bg-[#0a101d]"><div className="h-full rounded-full transition-all" style={{ width: `${Math.min(100, (j.attempts / Math.max(1, j.maxAttempts)) * 100)}%`, background: BAR[j.status] }} /></div>
                        <span className="font-mono text-xs tnum">{j.attempts}/{j.maxAttempts}</span>
                      </div>
                      {j.totalAttempts > j.attempts && <div className="font-mono text-[11px] text-dim">lifetime {j.totalAttempts}</div>}
                    </td>
                    <td className="px-4 py-3 text-xs text-mut"><Rel ts={j.createdAt} /></td>
                    <td className="px-4 py-3 text-xs">
                      {j.status === 'PENDING' ? <Countdown ts={j.nextRunAt} className={toMs(j.nextRunAt) > Date.now() ? 'text-wait' : 'text-mut'} /> : j.status === 'PROCESSING' ? <span className="font-mono text-run">lease v{j.leaseVersion}</span> : <span className="text-dim">–</span>}
                    </td>
                    <td className="px-4 py-3 text-right">{j.status === 'FAILED' && <button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); onRetry(j.id) }}><RotateCcw size={13} />Retry</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > shown.length && <div className="border-t border-white/10 px-4 py-2.5 text-xs text-dim">Showing the first {shown.length} of {rows.length} jobs. Narrow the search to see the rest.</div>}
          </div>
        )}
      </div>
    </section>
  )
}
