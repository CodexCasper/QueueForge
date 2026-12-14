import { useCallback, useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ArrowRight, Activity, Check, Copy, FileText, Flame, Gauge, KeyRound, Layers, Lock, Skull, Archive, Timer, Play } from 'lucide-react'
import Logo from './ui/Logo'
import QueueScene3D, { NODE_INFO } from './QueueScene3D'
import Sandbox from './Sandbox'
import SpotlightCard from './SpotlightCard'
import { api, API_URL } from '../lib/api'

const NAV = [['arch', 'Architecture'], ['sim', 'Interactive Simulator'], ['rel', 'Reliability Guarantees'], ['api', 'API & Docs']]
const jump = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

const reveal = { initial: { opacity: 1, y: 24 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: '-60px' }, transition: { duration: 0.55, ease: 'easeOut' } }

function HealthPill() {
  const [h, setH] = useState(null)
  useEffect(() => {
    let live = true
    const run = async () => { const r = await api.health(); if (live) setH(r.ok ? 'ok' : r.status === 0 ? 'down' : 'degraded') }
    run(); const id = setInterval(run, 15000)
    return () => { live = false; clearInterval(id) }
  }, [])
  const map = { ok: ['bg-ok', 'text-ok', 'API online'], degraded: ['bg-wait', 'text-wait', 'API degraded'], down: ['bg-bad', 'text-bad', 'API unreachable'], null: ['bg-dim', 'text-dim', 'Checking API…'] }
  const [dot, txt, label] = map[h]
  return (
    <span className="hidden items-center gap-2 rounded-full border border-white/10 bg-white/[.03] px-3 py-1 font-mono text-[11.5px] text-mut lg:inline-flex">
      <i className={`h-2 w-2 rounded-full ${dot} ${txt} ${h === 'ok' ? 'animate-pulseRing' : ''}`} />{label}
    </span>
  )
}

function Navbar({ onSignIn, onConsole }) {
  return (
    <header className="fixed inset-x-0 top-0 z-50 flex justify-center px-4" style={{ paddingTop: 'calc(env(safe-area-inset-top,0px) + 12px)' }}>
      <motion.nav initial={{ y: -30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.5 }}
        className="glass flex w-full max-w-[1180px] items-center gap-4 rounded-2xl px-4 py-2.5 shadow-[0_10px_40px_rgba(0,0,0,.4)]">
        <button className="flex items-center gap-2.5 font-display text-[16px] font-extrabold tracking-tight" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} aria-label="QueueForge home">
          <Logo size={28} />QueueForge
        </button>
        <div className="ml-4 hidden items-center gap-1 md:flex">
          {NAV.map(([id, l]) => <button key={id} onClick={() => jump(id)} className="rounded-md px-3 py-1.5 text-[13px] font-medium text-mut transition hover:bg-white/5 hover:text-white">{l}</button>)}
        </div>
        <span className="flex-1" />
        <HealthPill />
        <button className="btn btn-ghost btn-sm hidden sm:inline-flex" onClick={onSignIn}>Sign In</button>
        <button className="btn btn-primary btn-sm" onClick={onConsole}>Open Console<ArrowRight size={14} /></button>
      </motion.nav>
    </header>
  )
}

function Hero({ onConsole }) {
  const [selected, setSelected] = useState('vault')
  const [burst, setBurst] = useState(0)
  const [poison, setPoison] = useState(0)
  const [stats, setStats] = useState({ done: 0, retry: 0, dlq: 0 })
  const onStat = useCallback((k) => setStats((s) => ({ ...s, [k]: s[k] + 1 })), [])
  const info = NODE_INFO[selected] || null
  const chips = [['producer', 'Producers'], ['vault', 'Vault'], ['workers', 'Workers'], ['sink', 'Sink'], ['dlq', 'DLQ']]

  return (
    <section className="relative isolate overflow-hidden pt-28 sm:pt-32">
      <div className="mesh-bg absolute inset-0 -z-20" />
      <div className="grid-floor -z-10 opacity-60" />
      <div className="mx-auto grid max-w-[1180px] gap-10 px-4 pb-16 lg:grid-cols-[minmax(0,.9fr)_minmax(0,1.1fr)] lg:items-center lg:gap-6" style={{ paddingLeft: 'max(16px,env(safe-area-inset-left,0px))', paddingRight: 'max(16px,env(safe-area-inset-right,0px))' }}>
        <div className="min-w-0">
          <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}
            className="inline-flex items-center gap-2 rounded-full border border-run/30 bg-run/10 px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-[.12em] text-run">
            <i className="h-1.5 w-1.5 animate-pulseRing rounded-full bg-current" />PostgreSQL · Express 5 · Prisma 7
          </motion.div>
          <motion.h1 initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2, duration: 0.6 }}
            className="mt-5 font-display text-[clamp(2.4rem,5.4vw,4.1rem)] font-extrabold leading-[1.02] tracking-[-0.035em] [text-wrap:balance]">
            Durable Background Jobs.{' '}
            <span className="bg-gradient-to-r from-info via-run to-ok bg-clip-text text-transparent">Zero Black Boxes.</span>
          </motion.h1>
          <motion.p initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.32, duration: 0.6 }} className="mt-5 max-w-[52ch] text-[16px] leading-relaxed text-mut">
            Workers claim jobs with <code className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[13px] text-slate-200">FOR UPDATE SKIP LOCKED</code>, hold fenced leases that survive crashes, retry with full-jitter backoff, and park poison pills in an archive dead-letter queue you can replay. Every step is visible.
          </motion.p>
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.44, duration: 0.6 }} className="mt-8 flex flex-wrap gap-3">
            <button className="btn btn-primary !px-5 !py-3 !text-sm" onClick={onConsole}>Launch Command Center<ArrowRight size={16} /></button>
            <button className="btn !px-5 !py-3 !text-sm" onClick={() => jump('engine')}><Play size={14} />Explore Live 3D Engine</button>
          </motion.div>
          <motion.dl initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.7 }} className="mt-10 grid max-w-md grid-cols-3 gap-4 border-t border-white/10 pt-5">
            {[['43/43', 'integration + failure tests'], ['-100…100', 'priority range'], ['1…10', 'attempts per job']].map(([a, b]) => (
              <div key={b}><dt className="font-mono text-lg font-semibold text-white tnum">{a}</dt><dd className="mt-0.5 text-[11.5px] leading-snug text-dim">{b}</dd></div>
            ))}
          </motion.dl>
        </div>

        <motion.div id="engine" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.3, duration: 0.7 }} className="min-w-0 scroll-mt-28">
          <div className="glass relative overflow-hidden rounded-3xl">
            <div className="relative h-[340px] sm:h-[420px]"><QueueScene3D selected={selected} onSelect={setSelected} burst={burst} poison={poison} onStat={onStat} /></div>
            <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-wrap items-center gap-1.5 p-3">
              {chips.map(([id, l]) => (
                <button key={id} onClick={() => setSelected(id)} className="pointer-events-auto rounded-full border px-2.5 py-1 font-mono text-[10.5px] font-semibold uppercase tracking-wider transition"
                  style={{ color: NODE_INFO[id].color, borderColor: selected === id ? NODE_INFO[id].color : 'rgba(148,163,184,.18)', background: selected === id ? `${NODE_INFO[id].color}1f` : 'rgba(5,8,17,.5)' }}>{l}</button>
              ))}
            </div>
            <div className="border-t border-white/10 bg-[#070b15]/80 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <button className="btn btn-sm btn-primary" onClick={() => setBurst((n) => n + 1)}><Flame size={13} />Simulate Burst</button>
                <button className="btn btn-sm btn-danger" onClick={() => setPoison((n) => n + 1)}><Skull size={13} />Inject Poison Pill</button>
                <div className="ml-auto flex gap-4 font-mono text-[11.5px] tnum">
                  <span className="text-ok">{stats.done} done</span><span className="text-wait">{stats.retry} retried</span><span className="text-bad">{stats.dlq} dead-lettered</span>
                </div>
              </div>
              <AnimatePresence mode="wait">
                {info && (
                  <motion.div key={selected} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-3.5 min-h-[76px]">
                    <div className="font-display text-sm font-bold" style={{ color: info.color }}>{info.title}</div>
                    <p className="mt-1 text-[12.5px] leading-relaxed text-mut">{info.body}</p>
                  </motion.div>
                )}
              </AnimatePresence>
              {!info && <p className="mt-3.5 min-h-[76px] text-[12.5px] text-dim">Select a node to see how that part of the engine works.</p>}
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  )
}

const PILLARS = [
  { I: Lock, c: '#06B6D4', t: 'Atomic claiming', k: 'FOR UPDATE SKIP LOCKED', d: 'One query picks the highest-priority ready row and locks it. Concurrent workers skip locked rows instead of waiting, so no job runs twice and no worker blocks.' },
  { I: KeyRound, c: '#A78BFA', t: 'Fenced leases', k: 'leaseVersion++', d: 'Every claim stamps a lease and bumps a monotonic token. A worker that wakes up after its lease was reclaimed holds a stale token, so its writes are rejected.' },
  { I: Timer, c: '#F59E0B', t: 'Full-jitter backoff', k: 'nextRunAt = rand(0, base·2ⁿ)', d: 'Failures reschedule into the future with exponential growth and randomness, so a downstream outage does not turn into a synchronized retry stampede.' },
  { I: Archive, c: '#F43F5E', t: 'Archive DLQ', k: 'onDelete: Restrict', d: 'Exhausted jobs leave an immutable DeadLetterJob record that cannot be orphaned. Replay resets attempts to 0 and keeps the lifetime total.' },
  { I: Layers, c: '#3B82F6', t: 'Rotating sessions', k: 'SHA-256 token families', d: 'Short-lived access tokens stay in memory. Refresh tokens are hashed, rotated on every use and grouped in families, so a replayed token revokes the whole family.' },
  { I: Gauge, c: '#10B981', t: 'Live telemetry', k: 'heartbeat + latency', d: 'Queue depth split into ready and delayed, healthy versus stale workers from heartbeat age, and average queue wait and execution time in milliseconds.' },
]

const FAILURES = [
  ['A worker dies mid-job', 'The lease expires, a reaper requeues the job, and leaseVersion fences anything the dead worker tries to write later.'],
  ['Two workers race for one row', 'SKIP LOCKED gives it to exactly one. The other moves on to the next ready job.'],
  ['A downstream API goes down', 'Attempts back off exponentially with full jitter, so the fleet does not hammer it in lockstep.'],
  ['A job can never succeed', 'After maxAttempts it is marked FAILED and archived in the DLQ with its payload and error, ready to inspect and replay.'],
  ['A refresh token leaks', 'Reuse of a rotated token is detected and the whole token family is revoked.'],
]

const SNIPPETS = {
  cURL: `curl -X POST ${API_URL}/api/jobs \\
  -H "Authorization: Bearer $ACCESS_TOKEN" \\
  -H "Content-Type: application/json" \\
  --cookie "refreshToken=…" \\
  -d '{
    "jobName": "webhook.stripe.invoice_paid",
    "payload": { "eventId": "evt_1QxZ82", "amount": 4900 },
    "priority": 100,
    "maxAttempts": 5
  }'`,
  JavaScript: `const res = await fetch(\`\${API_URL}/api/jobs\`, {
  method: "POST",
  credentials: "include",          // httpOnly refresh cookie
  headers: {
    "Content-Type": "application/json",
    Authorization: \`Bearer \${accessToken}\`, // kept in memory only
  },
  body: JSON.stringify({
    jobName: "webhook.stripe.invoice_paid",
    payload: { eventId: "evt_1QxZ82", amount: 4900 },
    priority: 100,
    maxAttempts: 5,
  }),
});
const { success, data } = await res.json();`,
  Response: `{
  "success": true,
  "data": {
    "id": "7f3a91c2-4b1e-4d7a-9c0e-2a6f8d41b3e5",
    "jobName": "webhook.stripe.invoice_paid",
    "status": "PENDING",
    "priority": 100,
    "attempts": 0,
    "maxAttempts": 5,
    "totalAttempts": 0,
    "leaseVersion": 0,
    "nextRunAt": "2026-12-11T04:21:07.412Z",
    "workerId": null,
    "lastError": null
  }
}`,
}

function CodeCard() {
  const [tab, setTab] = useState('cURL')
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try { await navigator.clipboard.writeText(SNIPPETS[tab]); setCopied(true); setTimeout(() => setCopied(false), 1400) } catch { /* clipboard blocked */ }
  }
  return (
    <div className="glass overflow-hidden rounded-2xl">
      <div className="flex items-center gap-1 border-b border-white/10 px-3 py-2">
        <span className="mr-2 flex gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-bad/70" /><i className="h-2.5 w-2.5 rounded-full bg-wait/70" /><i className="h-2.5 w-2.5 rounded-full bg-ok/70" /></span>
        {Object.keys(SNIPPETS).map((k) => (
          <button key={k} onClick={() => setTab(k)} className="relative rounded-md px-3 py-1.5 font-mono text-xs font-medium text-mut transition hover:text-white" style={{ color: tab === k ? '#fff' : undefined }}>
            {tab === k && <motion.span layoutId="codetab" className="absolute inset-0 rounded-md bg-white/10" />}
            <span className="relative">{k}</span>
          </button>
        ))}
        <button className="btn btn-ghost btn-sm ml-auto" onClick={copy}>{copied ? <Check size={13} className="text-ok" /> : <Copy size={13} />}{copied ? 'Copied' : 'Copy'}</button>
      </div>
      <pre className="m-0 max-h-[360px] overflow-auto p-5 font-mono text-[12.5px] leading-relaxed text-slate-300">{SNIPPETS[tab]}</pre>
    </div>
  )
}

export default function LandingPage({ onSignIn, onConsole }) {
  return (
    <div className="relative">
      <Navbar onSignIn={onSignIn} onConsole={onConsole} />
      <Hero onConsole={onConsole} />

      <main className="mx-auto max-w-[1180px] space-y-28 px-4 pb-24 pt-10" style={{ paddingLeft: 'max(16px,env(safe-area-inset-left,0px))', paddingRight: 'max(16px,env(safe-area-inset-right,0px))' }}>
        <section id="sim" className="scroll-mt-28">
          <motion.div {...reveal} className="mb-8 max-w-2xl">
            <div className="kicker">Interactive simulator</div>
            <h2 className="mt-2 font-display text-3xl font-extrabold tracking-tight [text-wrap:balance] sm:text-4xl">Break something before you sign in.</h2>
            <p className="mt-3 text-mut">Enqueue jobs and watch two workers claim by priority. Inject a failing job to see the lease version rise, the backoff window widen with each attempt, and the job land in the dead-letter vault. Replay it from there.</p>
          </motion.div>
          <motion.div {...reveal}><Sandbox /></motion.div>
        </section>

        <section id="arch" className="scroll-mt-28">
          <motion.div {...reveal} className="mb-8 max-w-2xl">
            <div className="kicker">Core engineering pillars</div>
            <h2 className="mt-2 font-display text-3xl font-extrabold tracking-tight [text-wrap:balance] sm:text-4xl">Six mechanisms that make a queue reliable.</h2>
          </motion.div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {PILLARS.map((p, i) => (
              <motion.div key={p.t} {...reveal} transition={{ ...reveal.transition, delay: (i % 3) * 0.08 }} className="min-w-0">
                <SpotlightCard color={p.c} className="h-full">
                  <div className="mb-4 grid h-10 w-10 place-items-center rounded-xl border" style={{ color: p.c, borderColor: `${p.c}55`, background: `${p.c}14` }}><p.I size={18} /></div>
                  <h3 className="font-display text-[17px] font-bold">{p.t}</h3>
                  <code className="mt-1.5 inline-block max-w-full break-words rounded bg-white/5 px-1.5 py-0.5 font-mono text-[11.5px]" style={{ color: p.c }}>{p.k}</code>
                  <p className="mt-3 text-[13.5px] leading-relaxed text-mut">{p.d}</p>
                </SpotlightCard>
              </motion.div>
            ))}
          </div>
        </section>

        <section id="rel" className="scroll-mt-28">
          <motion.div {...reveal} className="mb-8 max-w-2xl">
            <div className="kicker">Reliability guarantees</div>
            <h2 className="mt-2 font-display text-3xl font-extrabold tracking-tight [text-wrap:balance] sm:text-4xl">What happens when things go wrong.</h2>
          </motion.div>
          <motion.div {...reveal} className="glass divide-y divide-white/10 overflow-hidden rounded-2xl">
            {FAILURES.map(([a, b]) => (
              <div key={a} className="grid gap-1 px-5 py-4 sm:grid-cols-[minmax(0,.8fr)_minmax(0,1.6fr)] sm:gap-8">
                <div className="flex items-center gap-2.5 font-display text-[14.5px] font-bold"><Activity size={15} className="shrink-0 text-bad" />{a}</div>
                <p className="text-[13.5px] leading-relaxed text-mut">{b}</p>
              </div>
            ))}
          </motion.div>
        </section>

        <section id="api" className="scroll-mt-28">
          <div className="grid gap-8 lg:grid-cols-[minmax(0,.7fr)_minmax(0,1.3fr)] lg:items-center">
            <motion.div {...reveal}>
              <div className="kicker">API & docs</div>
              <h2 className="mt-2 font-display text-3xl font-extrabold tracking-tight [text-wrap:balance] sm:text-4xl">One endpoint to enqueue.</h2>
              <p className="mt-3 text-mut">Every response uses the same envelope: <code className="font-mono text-[13px] text-slate-200">{'{ success, data?, message? }'}</code>. Developers see their own jobs, admins see everything.</p>
              <div className="mt-6 flex flex-wrap gap-3">
                <a className="btn" href={`${API_URL}/openapi.yaml`} target="_blank" rel="noreferrer"><FileText size={14} />OpenAPI Spec</a>
                <button className="btn btn-primary" onClick={onConsole}>Try it in the console<ArrowRight size={14} /></button>
              </div>
            </motion.div>
            <motion.div {...reveal} className="min-w-0"><CodeCard /></motion.div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/10 bg-[#04060d]">
        <div className="mx-auto grid max-w-[1180px] gap-8 px-4 py-10 sm:grid-cols-[1.3fr_1fr_1fr]" style={{ paddingLeft: 'max(16px,env(safe-area-inset-left,0px))', paddingRight: 'max(16px,env(safe-area-inset-right,0px))' }}>
          <div>
            <div className="flex items-center gap-2.5 font-display text-[16px] font-extrabold"><Logo size={26} />QueueForge</div>
            <p className="mt-3 max-w-xs text-[13px] leading-relaxed text-dim">A PostgreSQL-backed job engine with its internals on display.</p>
          </div>
          <nav className="flex flex-col gap-2 text-[13px] text-mut" aria-label="Sections">
            <span className="mb-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-dim">Explore</span>
            {NAV.map(([id, l]) => <button key={id} className="w-fit hover:text-white" onClick={() => jump(id)}>{l}</button>)}
          </nav>
          <div className="flex flex-col gap-2 text-[13px] text-mut">
            <span className="mb-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-dim">Console</span>
            <button className="w-fit hover:text-white" onClick={onSignIn}>Sign in</button>
            <button className="w-fit hover:text-white" onClick={onConsole}>Open console</button>
          </div>
        </div>
        <div className="border-t border-white/5 py-4 text-center font-mono text-[11px] text-dim">Express 5 · Prisma 7 · PostgreSQL · React 19</div>
      </footer>
    </div>
  )
}
