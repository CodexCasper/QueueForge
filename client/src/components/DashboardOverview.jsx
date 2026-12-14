import { useEffect, useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import HeaderBar from './HeaderBar'
import { KpiGrid, Pipeline, RoleBanner, Activity } from './MetricsOverview'
import JobsPanel from './JobsPanel'
import JobDrawer from './JobDrawer'
import EnqueueDrawer from './EnqueueDrawer'
import WorkersPanel from './WorkersPanel'
import DlqPanel from './DlqPanel'
import ProfileModal from './ProfileModal'
import SpecModal from './SpecModal'
import { useToast } from './ui/Toasts'
import { useConsoleData } from '../hooks/useConsoleData'
import { api } from '../lib/api'

/** Console shell: command header, live polling, and the three console pages. */
export default function DashboardOverview({ user, onLogout, onHome, onUserUpdated, onPasswordChanged }) {
  const toast = useToast()
  const admin = user.role === 'ADMIN'
  const [interval, setIntervalMs] = useState(2000)
  const d = useConsoleData(user, interval)
  const [page, setPage] = useState('overview')
  const [filter, setFilter] = useState('ALL')
  const [jobId, setJobId] = useState(null)
  const [enqueueOpen, setEnqueueOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [specOpen, setSpecOpen] = useState(false)

  const anyLayer = enqueueOpen || profileOpen || specOpen || !!jobId
  useEffect(() => {
    const onKey = (e) => {
      if (anyLayer || e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target
      if (t && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable)) return
      if (['n', 'N', 'c', 'C'].includes(e.key)) { e.preventDefault(); setEnqueueOpen(true) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [anyLayer])

  const busyWorkers = useMemo(() => new Set(d.jobs.filter((j) => j.status === 'PROCESSING' && j.workerId).map((j) => j.workerId)).size, [d.jobs])
  const job = useMemo(() => d.jobs.find((j) => j.id === jobId) || null, [d.jobs, jobId])

  async function retry(id) {
    const r = await api.retryJob(id)
    if (r.ok) { toast('Job re-queued. Attempts reset to 0.'); d.refresh() } else toast(r.message || 'Retry failed', r.status === 409 ? 'warn' : 'err')
  }
  const showStage = (stage) => { setFilter(stage); setPage('jobs') }

  return (
    <div className="relative min-h-screen bg-obsidian">
      <div className="mesh-bg pointer-events-none fixed inset-0 -z-0 opacity-90" />
      <div className="relative z-10">
        <HeaderBar user={user} healthy={d.healthy} interval={interval} setIntervalMs={setIntervalMs} progress={d.progress}
          onRefresh={d.refresh} onEnqueue={() => setEnqueueOpen(true)} onProfile={() => setProfileOpen(true)} onLogout={onLogout} onHome={onHome} onSpec={() => setSpecOpen(true)}
          page={page} setPage={setPage} />

        <main className="mx-auto flex max-w-[1360px] flex-col gap-6 px-4 pb-24 pt-6" style={{ paddingLeft: 'max(16px,env(safe-area-inset-left,0px))', paddingRight: 'max(16px,env(safe-area-inset-right,0px))' }}>
          <motion.div key={page} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="flex flex-col gap-6">
            {page === 'overview' && <>
              {!admin && <RoleBanner />}
              <KpiGrid m={d.metrics} hist={d.hist} loaded={d.loaded} admin={admin} busyWorkers={busyWorkers} />
              <section>
                <div className="mb-3 flex flex-wrap items-baseline gap-3"><h2 className="m-0 font-display text-[15px] font-bold">Job Lifecycle</h2><span className="text-xs text-dim">Live counts. Select a stage to filter the Jobs page.</span></div>
                <Pipeline m={d.metrics} jobs={d.jobs} admin={admin} loaded={d.loaded} onStage={showStage} />
              </section>
              <section>
                <div className="mb-3 flex flex-wrap items-baseline gap-3"><h2 className="m-0 font-display text-[15px] font-bold">Recent Activity</h2><button className="text-xs text-run hover:underline" onClick={() => showStage('ALL')}>View all jobs</button></div>
                <Activity jobs={d.jobs} onOpen={setJobId} />
              </section>
            </>}
            {page === 'jobs' && (
              <>
                {!admin && <RoleBanner />}
                <JobsPanel jobs={d.jobs} loaded={d.loaded} admin={admin} filter={filter} setFilter={setFilter} onOpen={setJobId} onRetry={retry} onEnqueue={() => setEnqueueOpen(true)} />
              </>
            )}
            {page === 'fleet' && <>
              {!admin && <RoleBanner />}
              <WorkersPanel admin={admin} workers={d.workers} jobs={d.jobs} loaded={d.loaded} />
              <DlqPanel admin={admin} dlq={d.dlq} loaded={d.loaded} onChanged={d.refresh} />
            </>}
          </motion.div>
        </main>
      </div>

      <JobDrawer job={job} workers={d.workers} onClose={() => setJobId(null)} onRetry={retry} />
      <EnqueueDrawer open={enqueueOpen} onClose={() => setEnqueueOpen(false)} onCreated={d.refresh} />
      <ProfileModal open={profileOpen} user={user} onClose={() => setProfileOpen(false)} onUpdated={onUserUpdated} onPasswordChanged={() => { setProfileOpen(false); onPasswordChanged() }} />
      <SpecModal open={specOpen} onClose={() => setSpecOpen(false)} />
    </div>
  )
}
