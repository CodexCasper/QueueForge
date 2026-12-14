import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Zap, Flame, Skull, RotateCcw, Cpu, Archive } from 'lucide-react'

/* Interactive local simulation of the QueueForge claim / retry / DLQ loop for the Landing Page. */
const NAMES = ['email.welcome', 'webhook.stripe', 'report.pdf', 'sms.otp', 'crm.sync', 'image.resize']
const WORKERS = ['worker-01', 'worker-02']
const BASE_MS = 700, CAP_MS = 8000

let uid = 1
const mk = (kind, now) => ({
  id: (uid++).toString(16).padStart(4, '0') + Math.random().toString(16).slice(2, 6),
  name: kind === 'fail' ? 'sim.failure.test' : NAMES[Math.floor(Math.random() * NAMES.length)],
  prio: kind === 'high' ? 100 : 0,
  fail: kind === 'fail', status: 'PENDING', attempts: 0, max: 3, lease: 0, nextAt: now, created: now, worker: null, leaseVer: 0,
})
const initial = () => {
  const now = Date.now()
  return { jobs: [mk('normal', now), mk('high', now + 1), mk('normal', now + 2)], workers: WORKERS.map((n) => ({ n, job: null, until: 0 })), log: [{ t: now, m: 'Sandbox ready. Enqueue a job to watch the engine work.' }], done: 0, dlq: [] }
}

function step(s, now) {
  let { jobs, workers, log, done, dlq } = s
  const L = (m) => { log = [{ t: now, m }, ...log].slice(0, 7) }
  jobs = jobs.map((j) => ({ ...j }))
  workers = workers.map((w) => ({ ...w }))
  dlq = [...dlq]

  workers.forEach((w) => {
    if (!w.job || w.until > now) return
    const j = jobs.find((x) => x.id === w.job)
    w.job = null
    if (!j) return
    if (j.fail) {
      if (j.attempts >= j.max) {
        j.status = 'DLQ'; dlq.unshift(j); L(`${j.name} exhausted ${j.max}/${j.max} attempts → archived in DeadLetterJob`)
      } else {
        const ceil = Math.min(CAP_MS, BASE_MS * 2 ** j.attempts)
        const wait = Math.round(Math.random() * ceil)
        j.status = 'PENDING'; j.nextAt = now + wait; j.worker = null
        L(`${j.name} failed (attempt ${j.attempts}/${j.max}) → retry in ${(wait / 1000).toFixed(1)}s · full jitter in [0, ${(ceil / 1000).toFixed(1)}s]`)
      }
    } else {
      j.status = 'COMPLETED'; done += 1; L(`${j.name} ${j.id.slice(0, 4)} completed on ${j.worker}`)
    }
  })
  jobs = jobs.filter((j) => j.status !== 'DLQ')

  workers.forEach((w) => {
    if (w.job) return
    const ready = jobs.filter((j) => j.status === 'PENDING' && j.nextAt <= now).sort((a, b) => b.prio - a.prio || a.created - b.created)[0]
    if (!ready) return
    ready.status = 'PROCESSING'; ready.worker = w.n; ready.attempts += 1; ready.leaseVer += 1
    w.job = ready.id; w.until = now + 1300 + Math.random() * 1200
    L(`${w.n} claimed ${ready.name} · FOR UPDATE SKIP LOCKED · prio ${ready.prio} · lease v${ready.leaseVer}`)
  })
  jobs = jobs.filter((j) => j.status !== 'COMPLETED')
  return { jobs, workers, log, done, dlq }
}

const BTN = 'btn text-[13px]'

export default function Sandbox() {
  const [s, setS] = useState(initial)
  useEffect(() => {
    const id = setInterval(() => setS((cur) => step(cur, Date.now())), 300)
    return () => clearInterval(id)
  }, [])
  const add = (kind) => setS((cur) => ({ ...cur, jobs: [...cur.jobs, mk(kind, Date.now())], log: [{ t: Date.now(), m: `Enqueued ${kind === 'fail' ? 'a failing job' : kind === 'high' ? 'a priority-100 job' : 'a normal job'}` }, ...cur.log].slice(0, 7) }))
  const reset = () => setS(initial())
  const replay = (j) => setS((cur) => ({ ...cur, dlq: cur.dlq.filter((x) => x.id !== j.id), jobs: [...cur.jobs, { ...j, status: 'PENDING', attempts: 0, nextAt: Date.now(), fail: false }], log: [{ t: Date.now(), m: `Replayed ${j.name}: attempts reset to 0, lifetime count kept. The handler is fixed this time.` }, ...cur.log].slice(0, 7) }))

  const pending = s.jobs.filter((j) => j.status === 'PENDING').sort((a, b) => b.prio - a.prio || a.created - b.created)
  const now = Date.now()

  return (
    <div className="glass overflow-hidden rounded-2xl">
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 p-3.5">
        <button className={`${BTN} btn-primary`} onClick={() => add('normal')}><Zap size={14} />Enqueue Normal Job</button>
        <button className={BTN} onClick={() => add('high')}><Flame size={14} className="text-vio" />Enqueue High-Priority Job</button>
        <button className={`${BTN} btn-danger`} onClick={() => add('fail')}><Skull size={14} />Inject Failing Job</button>
        <button className={`${BTN} btn-ghost ml-auto`} onClick={reset}><RotateCcw size={14} />Reset</button>
      </div>

      <div className="grid gap-px bg-white/10 md:grid-cols-3">
        <section className="min-w-0 bg-[#0a0f1d] p-4">
          <h4 className="kicker !text-wait">Priority Vault · {pending.length}</h4>
          <div className="mt-3 flex min-h-[170px] flex-col gap-2">
            <AnimatePresence initial={false}>
              {pending.map((j) => {
                const delayed = j.nextAt > now
                return (
                  <motion.div key={j.id} layout initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }}
                    className={`rounded-lg border px-3 py-2 ${delayed ? 'border-wait/40 bg-wait/5' : 'border-white/10 bg-white/[.03]'}`}>
                    <div className="flex items-center justify-between gap-2 text-[12.5px] font-medium"><span className="truncate">{j.name}</span><span className={`font-mono text-[10.5px] ${j.prio >= 100 ? 'text-vio' : 'text-dim'}`}>prio {j.prio}</span></div>
                    <div className="mt-0.5 font-mono text-[11px] text-dim">
                      {delayed ? <span className="text-wait">backoff · retry in {((j.nextAt - now) / 1000).toFixed(1)}s</span> : 'ready'} · attempt {j.attempts}/{j.max}
                    </div>
                  </motion.div>
                )
              })}
            </AnimatePresence>
            {!pending.length && <p className="m-auto text-center text-xs text-dim">Vault is empty.</p>}
          </div>
        </section>

        <section className="min-w-0 bg-[#0a0f1d] p-4">
          <h4 className="kicker">Worker Fleet</h4>
          <div className="mt-3 flex flex-col gap-2.5">
            {s.workers.map((w) => {
              const j = s.jobs.find((x) => x.id === w.job)
              return (
                <div key={w.n} className={`rounded-lg border px-3 py-3 transition ${j ? 'border-run/50 bg-run/5 shadow-[0_0_24px_rgba(6,182,212,.12)]' : 'border-white/10 bg-white/[.02]'}`}>
                  <div className="flex items-center gap-2 font-mono text-[12.5px] font-semibold"><Cpu size={14} className={j ? 'text-run' : 'text-dim'} />{w.n}
                    <span className={`ml-auto h-1.5 w-1.5 rounded-full ${j ? 'animate-pulseRing text-run' : 'text-ok'} bg-current`} /></div>
                  <div className="mt-1.5 min-h-[34px] text-[12px] text-mut">
                    {j ? <><span className="text-slate-100">{j.name}</span><br /><span className="font-mono text-[11px] text-run">lease v{j.leaseVer} · attempt {j.attempts}/{j.max}</span></> : 'Idle, polling the vault'}
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        <section className="min-w-0 bg-[#0a0f1d] p-4">
          <h4 className="kicker !text-ok">Outcomes</h4>
          <div className="mt-3 rounded-lg border border-ok/25 bg-ok/5 px-3 py-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-mut">Completed</div>
            <div className="font-mono text-2xl font-semibold text-ok tnum">{s.done}</div>
          </div>
          <div className="mt-2.5 rounded-lg border border-bad/30 bg-bad/5 px-3 py-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-mut"><Archive size={12} />Dead-letter vault · {s.dlq.length}</div>
            <div className="mt-1.5 flex flex-col gap-1.5">
              <AnimatePresence initial={false}>
                {s.dlq.slice(0, 3).map((j) => (
                  <motion.div key={j.id} layout initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-mono text-rose-300">{j.name}</span>
                    <button className="btn btn-sm !px-2 !py-1" onClick={() => replay(j)}>Replay</button>
                  </motion.div>
                ))}
              </AnimatePresence>
              {!s.dlq.length && <span className="text-xs text-dim">Nothing poisoned yet.</span>}
            </div>
          </div>
        </section>
      </div>

      <div className="border-t border-white/10 bg-[#070b15] px-4 py-3 font-mono text-[11.5px] leading-6 text-dim" aria-live="off">
        {s.log.map((l, i) => (
          <div key={l.t + '-' + i} className={i === 0 ? 'text-slate-300' : ''}>
            <span className="mr-2 text-slate-600">{new Date(l.t).toLocaleTimeString('en-GB')}</span>{l.m}
          </div>
        ))}
      </div>
    </div>
  )
}
