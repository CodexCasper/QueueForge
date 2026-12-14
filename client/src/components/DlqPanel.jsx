import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronRight, Copy, RotateCcw, Trash2, Check } from 'lucide-react'
import { LockedPanel } from './WorkersPanel'
import JsonView from './ui/JsonView'
import { Rel } from './ui/Badges'
import { sid } from '../lib/format'
import { api } from '../lib/api'
import { useToast } from './ui/Toasts'

export default function DlqPanel({ admin, dlq, loaded, onChanged }) {
  const toast = useToast()
  const [filter, setFilter] = useState('TRIAGE')
  const [open, setOpen] = useState(() => new Set())
  const [confirm, setConfirm] = useState(null)
  if (!admin) return <LockedPanel title="Dead-Letter Queue" text="Jobs that exhaust every attempt are archived here for triage and replay by an admin. You can retry your own failed jobs from the Jobs page." />

  const triage = dlq.filter((d) => !d.replayedAt), hist = dlq.filter((d) => d.replayedAt)
  const rows = filter === 'TRIAGE' ? triage : filter === 'REPLAYED' ? hist : dlq
  const toggle = (id) => setOpen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })

  async function replay(d) {
    const r = await api.replayDlq(d.id)
    if (r.ok) { toast(`Replayed ${d.jobName} to the queue. Attempts reset, lifetime count kept.`); onChanged() }
    else toast(r.message || 'Replay failed', r.status === 409 ? 'warn' : 'err')
  }
  async function del(d) {
    const r = await api.deleteDlq(d.id)
    setConfirm(null)
    if (r.ok) { toast(`Deleted archive record for ${d.jobName}`, 'info'); onChanged() } else toast(r.message || 'Delete failed', 'err')
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('Payload JSON copied to clipboard', 'info') } catch { toast('Clipboard is blocked here. Select the text and copy it manually.', 'warn') }
  }

  const tabs = [['TRIAGE', 'Needs triage', triage.length], ['REPLAYED', 'Replayed', hist.length], ['ALL', 'All', dlq.length]]
  return (
    <section aria-label="Dead-letter queue triage">
      <div className="mb-3 flex flex-wrap items-baseline gap-3"><h2 className="m-0 font-display text-[15px] font-bold">DLQ Triage Workbench</h2><span className="text-xs text-dim">Immutable archive. Replay re-queues the original job.</span></div>
      <div className="glass overflow-hidden rounded-2xl">
        <div className="flex flex-wrap gap-1 border-b border-white/10 p-3" role="tablist">
          {tabs.map(([k, l, n]) => (
            <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)} className="relative flex items-center gap-2 rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition hover:text-white" style={{ color: filter === k ? '#fff' : '#93A0BA' }}>
              {filter === k && <motion.span layoutId="dlq-tab" className="absolute inset-0 rounded-lg border border-line bg-[#17223a]" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
              <span className="relative">{l}</span><span className={`relative font-mono text-[11px] ${filter === k ? 'text-run' : 'text-dim'}`}>{n}</span>
            </button>
          ))}
        </div>

        {!loaded && <div className="p-4"><div className="skel h-12" /></div>}
        {loaded && rows.length === 0 && (
          <div className="px-5 py-12 text-center text-mut">
            <Check size={30} className="mx-auto text-ok" />
            <h3 className="mb-1 mt-3 text-[15px] font-semibold text-slate-100">{filter === 'TRIAGE' ? 'No poison pills' : 'Nothing here yet'}</h3>
            <p className="m-0 text-sm">{filter === 'TRIAGE' ? 'Every exhausted job has been replayed or cleared. Enqueue a Simulated Failure Test to see one arrive.' : 'Replayed entries appear here after you replay a job.'}</p>
          </div>
        )}
        <AnimatePresence initial={false}>
          {rows.map((d) => {
            const isOpen = open.has(d.id), replayed = !!d.replayedAt
            const errMsg = d.failureReason || d.errorMessage || 'Unknown failure'
            return (
              <motion.div key={d.id} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, height: 0 }}
                className="border-b border-white/5 border-l-[3px] px-4 py-3.5 last:border-b-0" style={{ borderLeftColor: replayed ? '#10B981' : '#F43F5E' }}>
                <div className="flex flex-wrap items-center gap-2.5">
                  <b className="break-words text-[13.5px]">{d.jobName}</b>
                  {replayed
                    ? <span className="badge border-ok/30 bg-ok/10 text-ok">Replayed&nbsp;<Rel ts={d.replayedAt} /></span>
                    : <span className="badge border-bad/30 bg-bad/10 text-bad"><i className="h-1.5 w-1.5 rounded-full bg-current" />Poison pill</span>}
                  <span className="font-mono text-[11px] text-dim">job {sid(d.originalJobId)}</span>
                  <span className="text-xs text-mut">failed <Rel ts={d.failedAt} /></span>
                  <div className="ml-auto flex flex-wrap gap-1.5">
                    <button className="btn btn-sm btn-ghost" aria-expanded={isOpen} onClick={() => toggle(d.id)}><ChevronRight size={14} className={`transition ${isOpen ? 'rotate-90' : ''}`} />Inspect</button>
                    <button className="btn btn-sm btn-primary" disabled={replayed} onClick={() => replay(d)}><RotateCcw size={13} />Replay to Queue</button>
                    {confirm === d.id
                      ? <><button className="btn btn-sm btn-danger" onClick={() => del(d)}>Confirm delete</button><button className="btn btn-sm btn-ghost" onClick={() => setConfirm(null)}>Cancel</button></>
                      : <button className="btn btn-sm btn-danger" onClick={() => setConfirm(d.id)}><Trash2 size={13} />Delete</button>}
                  </div>
                </div>
                {!isOpen && <div className="mt-2 break-words font-mono text-xs text-rose-300">{errMsg.split('\n')[0]}</div>}
                {isOpen && (
                  <div className="mt-3 grid gap-3">
                    <div className="whitespace-pre-wrap break-words rounded-xl border border-bad/40 bg-bad/10 p-3.5 font-mono text-[12.5px] leading-relaxed text-rose-200">
                      <span className="mb-1.5 block font-sans text-[10.5px] font-semibold uppercase tracking-[.09em] text-rose-400">Failure reason</span>{errMsg}
                    </div>
                    <div>
                      <div className="mb-2 flex items-center justify-between"><span className="label !mb-0">Archived payload</span><button className="btn btn-sm" onClick={() => copy(JSON.stringify(d.payload, null, 2))}><Copy size={13} />Copy JSON</button></div>
                      <JsonView value={d.payload} />
                    </div>
                  </div>
                )}
              </motion.div>
            )
          })}
        </AnimatePresence>
      </div>
    </section>
  )
}
