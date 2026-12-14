import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowLeft, Eye, EyeOff, ShieldCheck, KeyRound, RotateCw } from 'lucide-react'
import Logo from './ui/Logo'
import { api } from '../lib/api'
import { useToast } from './ui/Toasts'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Looping, illustrative telemetry: a rotating 3D stack plus drifting counters. */
function Showcase() {
  const [n, setN] = useState({ ready: 14, proc: 3, done: 1284 })
  useEffect(() => {
    const id = setInterval(() => setN((s) => ({
      ready: Math.max(2, s.ready + Math.round((Math.random() - 0.5) * 6)),
      proc: Math.min(5, Math.max(1, s.proc + Math.round((Math.random() - 0.5) * 2))),
      done: s.done + 1 + Math.floor(Math.random() * 3),
    })), 1400)
    return () => clearInterval(id)
  }, [])
  const layers = [['#F59E0B', 'PENDING'], ['#06B6D4', 'PROCESSING'], ['#10B981', 'COMPLETED']]
  return (
    <div className="relative mx-auto mt-2 h-[250px] w-full max-w-[460px] [perspective:900px]" aria-hidden="true">
      <div className="absolute inset-0 grid place-items-center">
        <motion.div className="relative h-40 w-56 [transform-style:preserve-3d]" animate={{ rotateY: [-28, 28, -28], rotateX: [58, 52, 58] }} transition={{ duration: 14, repeat: Infinity, ease: 'easeInOut' }}>
          {layers.map(([c, l], i) => (
            <div key={l} className="absolute inset-0 grid place-items-center rounded-2xl border font-mono text-[11px] font-bold tracking-widest"
              style={{ borderColor: `${c}88`, background: `${c}14`, color: c, transform: `translateZ(${i * 46 - 46}px)`, boxShadow: `0 0 40px ${c}30` }}>{l}</div>
          ))}
        </motion.div>
      </div>
      <div className="absolute inset-x-0 bottom-0 grid grid-cols-3 gap-2">
        {[['ready', n.ready, '#F59E0B'], ['processing', n.proc, '#06B6D4'], ['completed', n.done, '#10B981']].map(([l, v, c]) => (
          <div key={l} className="glass rounded-xl px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-dim">{l}</div>
            <div className="font-mono text-lg font-semibold tnum" style={{ color: c }}>{v.toLocaleString('en-US')}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function AuthView({ onAuthed, onBack }) {
  const toast = useToast()
  const [mode, setMode] = useState('login')
  const [f, setF] = useState({ name: '', email: '', pw: '' })
  const [show, setShow] = useState(false)
  const [errs, setErrs] = useState({})
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const reg = mode === 'register'

  const set = (k) => (e) => { setF((s) => ({ ...s, [k]: e.target.value })); if (errs[k]) setErrs((x) => ({ ...x, [k]: '' })) }

  async function submit(e) {
    e.preventDefault()
    setErr('')
    const v = {}
    if (reg && !f.name.trim()) v.name = 'Enter your name.'
    if (!EMAIL_RE.test(f.email)) v.email = 'Enter a valid email address.'
    if (f.pw.length < 8) v.pw = 'Use at least 8 characters.'
    setErrs(v)
    if (Object.keys(v).length) return
    setBusy(true)
    const r = reg ? await api.register({ name: f.name.trim(), email: f.email, password: f.pw }) : await api.login({ email: f.email, password: f.pw })
    setBusy(false)
    if (!r.ok) { setErr(r.message || 'Something went wrong. Try again.'); return }
    toast(reg ? 'Account created. Welcome to QueueForge.' : `Signed in as ${r.data.user.name}`)
    onAuthed(r.data.user)
  }

  const Field = ({ id, label, type = 'text', k, ph, auto, children }) => (
    <div className="mb-4">
      <label htmlFor={id} className="label">{label}</label>
      <div className="relative">
        <input id={id} type={type} value={f[k]} onChange={set(k)} placeholder={ph} autoComplete={auto} aria-invalid={!!errs[k]} className={`input ${errs[k] ? '!border-bad' : ''} ${children ? 'pr-11' : ''}`} />
        {children}
      </div>
      {errs[k] && <p className="mt-1.5 text-xs text-rose-300">{errs[k]}</p>}
    </div>
  )

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_.95fr]">
      <section className="mesh-bg relative hidden flex-col justify-center gap-8 overflow-hidden border-r border-white/10 p-12 lg:flex">
        <div className="grid-floor opacity-40" />
        <button onClick={onBack} className="relative flex w-fit items-center gap-2.5 font-display text-[17px] font-extrabold" aria-label="Back to landing page"><Logo size={32} />QueueForge</button>
        <div className="relative">
          <h1 className="max-w-[16ch] font-display text-[2.6rem] font-extrabold leading-[1.05] tracking-[-0.03em] [text-wrap:balance]">The operator console for your job queue.</h1>
          <p className="mt-4 max-w-[46ch] text-[15px] leading-relaxed text-mut">Sign in to see queue depth, worker heartbeats and every job&apos;s lease, retry window and last error.</p>
        </div>
        <Showcase />
        <ul className="relative grid max-w-md gap-3 text-[13px] text-mut">
          {[[ShieldCheck, 'Role-based access', 'Developers see their own jobs. Admins see the whole fleet.'], [KeyRound, 'In-memory access tokens', 'Never written to localStorage or sessionStorage.'], [RotateCw, 'Rotating refresh cookies', 'httpOnly, hashed, and revoked as a family on reuse.']].map(([I, t, d]) => (
            <li key={t} className="flex gap-3"><I size={16} className="mt-0.5 shrink-0 text-run" /><span><b className="text-slate-100">{t}.</b> {d}</span></li>
          ))}
        </ul>
      </section>

      <section className="relative grid place-items-center px-5 py-10" style={{ paddingTop: 'calc(env(safe-area-inset-top,0px) + 2.5rem)' }}>
        <div className="absolute left-4 top-4" style={{ marginTop: 'env(safe-area-inset-top,0px)' }}>
          <button className="btn btn-ghost btn-sm" onClick={onBack}><ArrowLeft size={14} />Back to site</button>
        </div>
        <motion.div initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} className="glass w-full max-w-[430px] rounded-2xl p-7 shadow-2xl">
          <Logo size={28} />
          <h2 className="mt-4 font-display text-2xl font-extrabold tracking-tight">{reg ? 'Create your account' : 'Welcome back'}</h2>
          <p className="mt-1 text-[13.5px] text-mut">{reg ? 'New accounts start with the Developer role.' : 'Sign in to the QueueForge console.'}</p>

          <div className="relative mt-5 grid grid-cols-2 rounded-xl border border-line bg-[#0A101D] p-1" role="tablist">
            {[['login', 'Sign in'], ['register', 'Create account']].map(([k, l]) => (
              <button key={k} role="tab" aria-selected={mode === k} onClick={() => { setMode(k); setErrs({}); setErr('') }} className="relative z-10 rounded-lg py-2 text-[13px] font-semibold transition" style={{ color: mode === k ? '#fff' : '#93A0BA' }}>
                {mode === k && <motion.span layoutId="authpill" className="absolute inset-0 -z-10 rounded-lg bg-[#1b2742]" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
                {l}
              </button>
            ))}
          </div>

          <form onSubmit={submit} noValidate className="mt-5">
            {err && <div role="alert" className="mb-4 rounded-lg border border-bad/40 bg-bad/10 px-3 py-2.5 text-[13px] text-rose-200">{err}</div>}
            {reg && Field({ id: 'a-name', label: 'Full name', k: 'name', ph: 'Ada Lovelace', auto: 'name' })}
            {Field({ id: 'a-email', label: 'Work email', type: 'email', k: 'email', ph: 'you@company.com', auto: 'email' })}
            {Field({ id: 'a-pw', label: 'Password', type: show ? 'text' : 'password', k: 'pw', ph: reg ? 'At least 8 characters' : 'Your password', auto: reg ? 'new-password' : 'current-password',
              children: <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-dim hover:text-white">{show ? <EyeOff size={16} /> : <Eye size={16} />}</button> })}
            <button disabled={busy} className="btn btn-primary w-full !py-3">
              {busy && <i className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
              {busy ? (reg ? 'Creating account…' : 'Signing in…') : reg ? 'Create account' : 'Sign in'}
            </button>
          </form>
        </motion.div>
      </section>
    </div>
  )
}
