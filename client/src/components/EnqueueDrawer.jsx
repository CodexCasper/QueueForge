import { useEffect, useMemo, useState } from 'react'
import { Check, X, Zap } from 'lucide-react'
import { Drawer } from './ui/Layers'
import { api } from '../lib/api'
import { PRESETS, sid } from '../lib/format'
import { useToast } from './ui/Toasts'

const BLANK = { jobName: '', payload: '{\n  \n}', priority: 0, maxAttempts: 3 }

export default function EnqueueDrawer({ open, onClose, onCreated }) {
  const toast = useToast()
  const [f, setF] = useState(BLANK)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) setF(BLANK) }, [open])

  const parsed = useMemo(() => {
    try {
      const v = JSON.parse(f.payload)
      if (!v || typeof v !== 'object' || Array.isArray(v)) return { err: 'Payload must be a JSON object, like {"key": "value"}.' }
      return { v }
    } catch (e) { return { err: e.message.replace(/^JSON\.parse: /, '') } }
  }, [f.payload])
  const prioOk = Number.isInteger(f.priority) && f.priority >= -100 && f.priority <= 100
  const valid = !parsed.err && f.jobName.trim().length > 0 && prioOk

  const apply = (p) => setF({ jobName: p.jobName, payload: JSON.stringify(p.payload, null, 2), priority: p.priority, maxAttempts: p.maxAttempts })

  async function submit() {
    if (!valid || busy) return
    setBusy(true)
    const r = await api.createJob({ jobName: f.jobName.trim(), payload: parsed.v, priority: f.priority, maxAttempts: f.maxAttempts })
    setBusy(false)
    if (r.ok) { toast(`Enqueued ${r.data.jobName} · ${sid(r.data.id)}`); onCreated(); onClose() }
    else toast(r.message || 'Could not enqueue job', 'err')
  }

  return (
    <Drawer open={open} onClose={onClose} title="Enqueue Job" subtitle="Higher priority runs first. Ties run oldest first."
      footer={<>
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={!valid || busy} onClick={submit}><Zap size={14} />{busy ? 'Enqueuing…' : 'Enqueue'}</button>
      </>}>
      <div onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && submit()} className="flex flex-col gap-5">
        <div>
          <span className="label">Start from a preset</span>
          <div className="grid gap-2 sm:grid-cols-2">
            {PRESETS.map((p) => (
              <button key={p.id} type="button" onClick={() => apply(p)} className={`flex flex-col gap-0.5 rounded-xl border bg-[#0A101D] px-3.5 py-2.5 text-left transition hover:border-slate-500 ${p.danger ? 'border-bad/40' : 'border-line'}`}>
                <b className={`text-[13px] ${p.danger ? 'text-rose-300' : ''}`}>{p.name}</b><span className="text-xs text-dim">{p.hint}</span>
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="label" htmlFor="e-name">Job name</label>
          <input id="e-name" data-autofocus className="input" maxLength={120} placeholder="e.g. email.transactional.welcome" value={f.jobName} onChange={(e) => setF({ ...f, jobName: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="e-payload">Payload (JSON object)</label>
          <textarea id="e-payload" spellCheck={false} className="input min-h-[180px] resize-y font-mono !text-[12.5px] leading-relaxed" value={f.payload} onChange={(e) => setF({ ...f, payload: e.target.value })} />
          <div className="mt-2 flex items-center gap-2 font-mono text-xs">
            {parsed.err ? <><X size={13} className="shrink-0 text-bad" /><span className="text-rose-300">{parsed.err}</span></>
              : <><Check size={13} className="shrink-0 text-ok" /><span className="text-mut">Valid JSON · {Object.keys(parsed.v).length} top-level key{Object.keys(parsed.v).length === 1 ? '' : 's'}</span></>}
            {!parsed.err && <button type="button" className="btn btn-ghost btn-sm ml-auto" onClick={() => setF({ ...f, payload: JSON.stringify(parsed.v, null, 2) })}>Format</button>}
          </div>
        </div>
        <div className="flex flex-wrap gap-x-8 gap-y-4">
          <div>
            <label className="label" htmlFor="e-prio">Priority (-100 to 100)</label>
            <div className="flex flex-wrap items-center gap-2">
              {[0, 10, 50, 100].map((v) => (
                <button key={v} type="button" aria-pressed={f.priority === v} onClick={() => setF({ ...f, priority: v })}
                  className={`rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold transition ${f.priority === v ? 'border-info bg-info/20 text-white' : 'border-line bg-[#0A101D] text-mut hover:text-white'}`}>{v}</button>
              ))}
              <input id="e-prio" type="number" min={-100} max={100} step={1} className="input !w-24" value={Number.isNaN(f.priority) ? '' : f.priority}
                onChange={(e) => setF({ ...f, priority: e.target.value === '' ? NaN : Number(e.target.value) })} />
            </div>
            {!prioOk && <p className="mt-1.5 text-xs text-rose-300">Priority must be a whole number from -100 to 100.</p>}
          </div>
          <div>
            <label className="label" htmlFor="e-max">Max attempts</label>
            <select id="e-max" className="input !w-24" value={f.maxAttempts} onChange={(e) => setF({ ...f, maxAttempts: Number(e.target.value) })}>
              {Array.from({ length: 10 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
            </select>
          </div>
        </div>
      </div>
    </Drawer>
  )
}
