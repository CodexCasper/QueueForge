import { motion } from 'framer-motion'
import { Lock } from 'lucide-react'
import { Rel } from './ui/Badges'
import { sid } from '../lib/format'

export function LockedPanel({ title, text }) {
  return (
    <section>
      <div className="mb-3 flex items-baseline gap-3"><h2 className="m-0 font-display text-[15px] font-bold">{title}</h2><span className="text-xs text-dim">ADMIN only</span></div>
      <div className="glass rounded-2xl px-6 py-10 text-center">
        <Lock size={28} className="mx-auto text-dim" />
        <h3 className="mb-1 mt-3 text-[15px] font-semibold">Requires ADMIN privileges</h3>
        <p className="mx-auto mt-0 max-w-[46ch] text-sm text-mut">{text}</p>
      </div>
    </section>
  )
}

const STATES = {
  Healthy: { c: '#10B981', cls: 'border-ok/30 bg-ok/10 text-ok' },
  Stale: { c: '#F59E0B', cls: 'border-wait/30 bg-wait/10 text-wait' },
  Inactive: { c: '#64748b', cls: 'border-slate-500/30 bg-slate-500/10 text-slate-400' },
}

export default function WorkersPanel({ admin, workers, jobs, loaded }) {
  if (!admin) return <LockedPanel title="Worker Fleet" text="Worker heartbeats and lease holders are visible to operators. Ask an admin if a job of yours looks stuck." />
  return (
    <section aria-label="Worker fleet topology">
      <div className="mb-3 flex flex-wrap items-baseline gap-3"><h2 className="m-0 font-display text-[15px] font-bold">Worker Fleet Topology</h2><span className="text-xs text-dim">Healthy means a heartbeat within the last 15 seconds</span></div>
      <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(230px,1fr))]">
        {!loaded && Array.from({ length: 4 }, (_, i) => <div key={i} className="glass rounded-2xl p-4"><div className="skel h-16" /></div>)}
        {loaded && workers.map((w, i) => {
          const state = w.status === 'INACTIVE' ? 'Inactive' : w.isHealthy ? 'Healthy' : 'Stale'
          const st = STATES[state]
          const job = jobs.find((j) => j.status === 'PROCESSING' && j.workerId === w.id)
          return (
            <motion.article key={w.id} initial={{ opacity: 0, y: 12, rotateX: -12 }} animate={{ opacity: 1, y: 0, rotateX: 0 }} transition={{ delay: i * 0.05 }} style={{ transformPerspective: 800 }}
              className="glass relative overflow-hidden rounded-2xl p-4">
              <div className="absolute inset-x-0 top-0 h-0.5" style={{ background: st.c, boxShadow: `0 0 14px ${st.c}` }} />
              <div className="flex items-center justify-between gap-2">
                <span className={`badge ${st.cls}`}><i className={`h-1.5 w-1.5 rounded-full bg-current ${state === 'Healthy' ? 'animate-pulseRing' : ''}`} />{state}</span>
                <span className="font-mono text-[11px] text-dim">{sid(w.id)}</span>
              </div>
              <div className="mb-1 mt-3 font-mono text-sm font-semibold">{w.workerName}</div>
              {[['Status', w.status], ['Last heartbeat', <Rel key="r" ts={w.lastHeartBeat} />], ['Holding', job ? <span key="h" className="text-run">{sid(job.id)} · v{job.leaseVersion}</span> : <span key="h" className="text-dim">idle</span>]].map(([k, v]) => (
                <div key={k} className="mt-1.5 flex justify-between text-xs text-mut"><span>{k}</span><span className="font-mono text-slate-100">{v}</span></div>
              ))}
            </motion.article>
          )
        })}
      </div>
    </section>
  )
}
