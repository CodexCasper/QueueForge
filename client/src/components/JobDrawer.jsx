import { Copy, RotateCcw } from 'lucide-react'
import { Drawer } from './ui/Layers'
import JsonView from './ui/JsonView'
import { StatusBadge, PriorityBadge, Rel, Countdown } from './ui/Badges'
import { sid } from '../lib/format'
import { useToast } from './ui/Toasts'

async function copyText(text, toast, label) {
  try { await navigator.clipboard.writeText(text); toast(`${label} copied to clipboard`, 'info') }
  catch { toast('Clipboard is blocked here. Select the text and copy it manually.', 'warn') }
}

const Cell = ({ k, children }) => (
  <div className="min-w-0 bg-[#0b1120] px-3.5 py-3">
    <div className="mb-1 text-[10px] font-semibold uppercase tracking-[.09em] text-dim">{k}</div>
    <div className="break-words font-mono text-[13px]">{children}</div>
  </div>
)

export default function JobDrawer({ job, workers, onClose, onRetry }) {
  const toast = useToast()
  const open = !!job
  const wk = job && workers.find((w) => w.id === job.workerId)
  return (
    <Drawer open={open} onClose={onClose} title="Job Inspector" subtitle={job?.id}
      footer={job && <>
        <button className="btn" onClick={() => copyText(job.id, toast, 'Job ID')}><Copy size={14} />Copy ID</button>
        {job.status === 'FAILED' && <button className="btn btn-primary" onClick={() => onRetry(job.id)}><RotateCcw size={14} />Retry job</button>}
        <button className="btn btn-ghost" onClick={onClose}>Close</button>
      </>}>
      {job && <>
        <div className="flex flex-wrap items-center gap-2.5">
          <h3 className="m-0 min-w-[200px] flex-1 break-words font-display text-lg font-bold">{job.jobName}</h3>
          <StatusBadge status={job.status} /><PriorityBadge value={job.priority} />
        </div>
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-white/10 bg-white/10">
          <Cell k="Attempts">{job.attempts} / {job.maxAttempts}</Cell>
          <Cell k="Lifetime attempts">{job.totalAttempts}</Cell>
          <Cell k="Lease version">v{job.leaseVersion}</Cell>
          <Cell k="Worker">{job.workerId ? `${wk ? wk.workerName + ' · ' : ''}${sid(job.workerId)}` : '–'}</Cell>
          <Cell k="Next run">{job.status === 'PENDING' ? <Countdown ts={job.nextRunAt} /> : '–'}</Cell>
          <Cell k="Lease expires">{job.status === 'PROCESSING' && job.leaseExpiresAt ? <Countdown ts={job.leaseExpiresAt} /> : '–'}</Cell>
          <Cell k="Created"><Rel ts={job.createdAt} /></Cell>
          <Cell k="Updated"><Rel ts={job.updatedAt} /></Cell>
        </div>
        {job.lastError && (
          <div role="alert" className="whitespace-pre-wrap break-words rounded-xl border border-bad/40 bg-bad/10 p-3.5 font-mono text-[12.5px] leading-relaxed text-rose-200">
            <span className="mb-1.5 block font-sans text-[10.5px] font-semibold uppercase tracking-[.09em] text-rose-400">Last error</span>{job.lastError}
          </div>
        )}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="label !mb-0">Payload · JSONB</span>
            <button className="btn btn-sm" onClick={() => copyText(JSON.stringify(job.payload, null, 2), toast, 'Payload JSON')}><Copy size={13} />Copy JSON</button>
          </div>
          <JsonView value={job.payload} />
        </div>
      </>}
    </Drawer>
  )
}
