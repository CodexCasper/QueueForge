import { useMemo } from 'react'
import { motion } from 'framer-motion'
import { Lock, ShieldAlert } from 'lucide-react'
import SpotlightCard from './SpotlightCard'
import Ticker from './ui/Ticker'
import Spark from './ui/Spark'
import { StatusBadge, PriorityBadge, Rel } from './ui/Badges'
import { sid, toMs } from '../lib/format'

const stagger = { hidden: {}, show: { transition: { staggerChildren: 0.06 } } }
const item = { hidden: { opacity: 0, y: 14 }, show: { opacity: 1, y: 0, transition: { duration: 0.4 } } }

function Tile({ title, color, children, locked }) {
  return (
    <motion.div variants={item} className="min-w-0">
      <SpotlightCard color={locked ? '#475569' : color} pad="p-5" tilt={5} className="h-full">
        <div className="flex min-h-[140px] flex-col gap-2.5">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[.09em] text-mut">
            <i className={`h-2 w-2 rounded-full bg-current ${locked ? '' : 'animate-pulseRing'}`} style={{ color: locked ? '#475569' : color }} />{title}
          </div>
          {children}
        </div>
      </SpotlightCard>
    </motion.div>
  )
}

const Split = ({ parts }) => {
  const total = Math.max(parts.reduce((a, p) => a + p[0], 0), 1)
  return <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-[#0a101d]">{parts.map(([v, c], i) => <i key={i} className="block h-full" style={{ width: `${(v / total) * 100}%`, background: c }} />)}</div>
}
const Pair = ({ label, children }) => <div><div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-dim">{label}</div>{children}</div>
const Locked = ({ text }) => <div className="mt-auto flex items-center gap-2.5 text-[12.5px] text-dim"><Lock size={16} className="shrink-0" />{text}</div>

export function KpiGrid({ m, hist, loaded, admin, busyWorkers }) {
  if (!loaded || !m) {
    return <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <div key={i} className="glass rounded-2xl p-5"><div className="skel h-3 w-2/5" /><div className="skel mt-4 h-9 w-1/2" /><div className="skel mt-6 h-2 w-full" /></div>)}</div>
  }
  return (
    <motion.div variants={stagger} initial="hidden" animate="show" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Live telemetry">
      <Tile title="Queue Depth" color="#F59E0B">
        <div className="flex items-end justify-between gap-2"><Ticker value={m.pendingJobs} className="text-[38px] font-semibold leading-none tracking-tight" /><Spark values={hist.depth} color="#F59E0B" /></div>
        <Split parts={[[m.readyJobs || 0, '#06B6D4'], [m.delayedJobs || 0, '#F59E0B']]} />
        <div className="flex gap-4 text-xs text-mut"><span>Ready <b className="font-mono text-slate-100">{m.readyJobs}</b></span><span>Delayed <b className="font-mono text-slate-100">{m.delayedJobs}</b></span></div>
      </Tile>
      <Tile title="Active Processing" color="#06B6D4">
        <div className="flex items-end justify-between gap-2"><Ticker value={m.processingJobs} className="text-[38px] font-semibold leading-none tracking-tight text-cyan-300" /><Spark values={hist.proc} color="#06B6D4" /></div>
        <div className="mt-auto text-xs text-mut">{admin ? <><b className="font-mono text-slate-100">{busyWorkers}</b> of <b className="font-mono text-slate-100">{m.totalWorkers}</b> workers holding a lease</> : 'Your jobs currently leased by a worker'}</div>
      </Tile>
      <Tile title="Completed" color="#10B981">
        <div className="flex items-end justify-between gap-2"><Ticker value={m.completedJobs} className="text-[38px] font-semibold leading-none tracking-tight" /><Spark values={hist.done} color="#10B981" /></div>
        <div className="mt-auto text-xs text-mut"><b className="font-mono text-slate-100">{m.totalRetries}</b> retries absorbed</div>
      </Tile>
      {admin ? (
        <Tile title="Failed & Un-replayed DLQ" color="#F43F5E">
          <div className="grid grid-cols-2 gap-3"><Pair label="Failed jobs"><Ticker value={m.failedJobs} className="text-[28px] font-semibold leading-none text-rose-300" /></Pair><Pair label="Un-replayed"><Ticker value={m.activeDlqCount} className="text-[28px] font-semibold leading-none text-rose-300" /></Pair></div>
          <div className="mt-auto text-xs text-mut"><b className="font-mono text-slate-100">{m.totalDlqCount}</b> archived in total</div>
        </Tile>
      ) : (
        <Tile title="Failed" color="#F43F5E">
          <Ticker value={m.failedJobs} className="text-[38px] font-semibold leading-none text-rose-300" />
          <div className="mt-auto text-xs text-mut">Retry your failed jobs from the Jobs page.</div>
        </Tile>
      )}
      {admin ? (
        <Tile title="Worker Fleet Health" color="#10B981">
          <div className="grid grid-cols-3 gap-2">
            {[['Healthy', m.activeWorkers, 'text-emerald-300'], ['Stale', m.staleWorkers, 'text-amber-300'], ['Inactive', m.inactiveWorkers, 'text-slate-400']].map(([l, v, c]) => <Pair key={l} label={l}><Ticker value={v} className={`text-[28px] font-semibold leading-none ${c}`} /></Pair>)}
          </div>
          <div className="mt-auto"><Split parts={[[m.activeWorkers || 0, '#10B981'], [m.staleWorkers || 0, '#F59E0B'], [m.inactiveWorkers || 0, '#475569']]} /></div>
          <div className="text-xs text-mut">Heartbeat threshold <b className="font-mono text-slate-100">15s</b></div>
        </Tile>
      ) : <Tile title="Worker Fleet Health" locked><Locked text="Requires ADMIN privileges" /></Tile>}
      {admin ? (
        <Tile title="Latency Telemetry" color="#3B82F6">
          <div className="grid grid-cols-2 gap-3">
            <Pair label="Avg queue wait"><span className="font-mono text-[26px] font-semibold leading-none tnum"><Ticker value={m.avgQueueWaitMs} /><span className="ml-1 text-[13px] text-dim">ms</span></span></Pair>
            <Pair label="Avg execution"><span className="font-mono text-[26px] font-semibold leading-none tnum"><Ticker value={m.avgExecutionDurationMs} /><span className="ml-1 text-[13px] text-dim">ms</span></span></Pair>
          </div>
          <div className="mt-auto text-xs text-mut">Rolling window of recent completions</div>
        </Tile>
      ) : <Tile title="Latency Telemetry" locked><Locked text="Requires ADMIN privileges" /></Tile>}
    </motion.div>
  )
}

export function RoleBanner() {
  return (
    <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} role="note"
      className="flex gap-3.5 rounded-xl border border-info/30 bg-gradient-to-r from-info/15 to-info/[.03] px-4 py-3.5 text-[13.5px] text-blue-100">
      <ShieldAlert size={20} className="mt-0.5 shrink-0 text-info" />
      <p className="m-0"><b className="text-white">You&apos;re signed in as a Developer.</b> Worker fleet health, the dead-letter queue and system-wide latency need <b className="text-white">ADMIN</b> privileges, so those panels are locked. You can still enqueue jobs, inspect them and retry your own failed jobs. Counts here cover your jobs only.</p>
    </motion.div>
  )
}

/* ---------- animated lifecycle pipeline ---------- */
export function Pipeline({ m, jobs, admin, loaded, onStage }) {
  const retrying = useMemo(() => jobs.filter((j) => j.status === 'PENDING' && j.attempts > 0).length, [jobs])
  if (!loaded || !m) return <div className="glass rounded-2xl p-4"><div className="skel h-[230px]" /></div>
  const dlqN = admin ? m.activeDlqCount : m.failedJobs
  const E = {
    claim: 'M200 117H388', ack: 'M560 100C650 100 690 62 782 62', dead: 'M560 134C650 134 690 172 782 172',
    fail: 'M474 160V196', back: 'M388 238H110V160',
  }
  const dots = (id, n, color, dur = 2.4) => Array.from({ length: Math.min(n || 0, 4) }, (_, i) => (
    <circle key={id + i} r="3.2" fill={color} style={{ filter: `drop-shadow(0 0 4px ${color})` }}>
      <animateMotion dur={`${dur}s`} begin={`${-(i * dur) / Math.max(Math.min(n || 0, 4), 1)}s`} repeatCount="indefinite"><mpath href={`#e-${id}`} /></animateMotion>
    </circle>
  ))
  const Node = ({ x, y, w, h, label, count, sub, color, stage }) => (
    <g className="cursor-pointer" tabIndex={0} role="button" aria-label={`${label}: ${count}`} onClick={() => onStage(stage)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onStage(stage))}>
      <rect x={x} y={y} width={w} height={h} rx="12" fill="#0a101d" stroke={color} strokeWidth="1.2" />
      <text x={x + 16} y={y + 23} fill="#93A0BA" fontSize="10.5" fontWeight="600" letterSpacing="1.2" fontFamily="JetBrains Mono, monospace">{label.toUpperCase()}</text>
      <text x={x + 16} y={y + h - 25} fill={color} fontSize="26" fontWeight="600" fontFamily="JetBrains Mono, monospace">{count}</text>
      <text x={x + 16} y={y + h - 9} fill="#5E6B87" fontSize="10.5" fontFamily="Inter, sans-serif">{sub}</text>
    </g>
  )
  const Edge = ({ id, d, color, label, lx, ly }) => (
    <g>
      <path id={`e-${id}`} d={d} fill="none" stroke="#1E293B" strokeWidth="1.6" />
      <path d={d} fill="none" stroke={color} strokeOpacity=".5" strokeWidth="1.4" className="flow" />
      {label && <text x={lx} y={ly} fill="#5E6B87" fontSize="10.5" fontFamily="Inter, sans-serif">{label}</text>}
    </g>
  )
  return (
    <div className="glass overflow-x-auto rounded-2xl p-4">
      <svg viewBox="0 0 1000 284" className="block h-auto w-full min-w-[720px]" role="group" aria-label="Job lifecycle pipeline">
        <Edge id="claim" d={E.claim} color="#06B6D4" label="claim · leaseVersion++" lx={226} ly={106} />
        <Edge id="ack" d={E.ack} color="#10B981" label="ack" lx={640} ly={66} />
        <Edge id="dead" d={E.dead} color="#F43F5E" label="attempts ≥ max" lx={626} ly={182} />
        <Edge id="fail" d={E.fail} color="#F59E0B" label="fail" lx={484} ly={182} />
        <Edge id="back" d={E.back} color="#F59E0B" label="backoff + full jitter → nextRunAt" lx={150} ly={254} />
        {dots('claim', Math.max(m.readyJobs || 0, m.processingJobs ? 1 : 0), '#06B6D4')}
        {dots('ack', Math.min(m.processingJobs || 0, 3), '#10B981', 2.8)}
        {dots('dead', dlqN ? 1 : 0, '#F43F5E', 3.2)}
        {dots('fail', retrying, '#F59E0B', 1.6)}
        {dots('back', retrying, '#F59E0B', 3.6)}
        <Node x={20} y={80} w={180} h={74} label="Pending" count={m.pendingJobs} sub={`ready ${m.readyJobs} · delayed ${m.delayedJobs}`} color="#F59E0B" stage="PENDING" />
        <Node x={390} y={80} w={170} h={80} label="Processing" count={m.processingJobs} sub="leased to a worker" color="#06B6D4" stage="PROCESSING" />
        <Node x={784} y={22} w={180} h={74} label="Completed" count={m.completedJobs} sub="ack'd by handler" color="#10B981" stage="COMPLETED" />
        <Node x={784} y={134} w={180} h={74} label={admin ? 'DLQ · un-replayed' : 'Failed'} count={dlqN} sub={admin ? 'archived, awaiting triage' : 'retry from the Jobs page'} color="#F43F5E" stage="FAILED" />
        <Node x={390} y={196} w={170} h={72} label="Retrying" count={retrying} sub="attempts left" color="#F59E0B" stage="PENDING" />
      </svg>
    </div>
  )
}

/* ---------- recent activity ---------- */
export function Activity({ jobs, onOpen }) {
  const rows = [...jobs].sort((a, b) => toMs(b.updatedAt) - toMs(a.updatedAt)).slice(0, 7)
  return (
    <div className="glass overflow-hidden rounded-2xl">
      {rows.length === 0 && <p className="p-6 text-center text-sm text-mut">No activity yet. Enqueue a job to get started.</p>}
      {rows.map((j) => (
        <button key={j.id} onClick={() => onOpen(j.id)} className="flex w-full items-center gap-3 border-b border-white/5 px-4 py-3 text-left transition last:border-0 hover:bg-info/5">
          <StatusBadge status={j.status} />
          <span className="min-w-0 flex-1"><span className="block truncate text-[13.5px] font-medium">{j.jobName}</span><span className="font-mono text-[11px] text-dim">{sid(j.id)}</span></span>
          <PriorityBadge value={j.priority} />
          <Rel ts={j.updatedAt} className="w-20 text-right text-xs text-mut" />
        </button>
      ))}
    </div>
  )
}
