export const toMs = (ts) => {
  if (ts == null) return NaN
  if (typeof ts === 'number') return ts
  const parsed = new Date(ts).getTime()
  return Number.isFinite(parsed) ? parsed : NaN
}

export const fmt = (n) => (n == null || Number.isNaN(n) ? '–' : Math.round(n).toLocaleString('en-US'))
export const sid = (id) => String(id ?? '').slice(0, 8)

export function rel(ts, now = Date.now()) {
  const tms = toMs(ts)
  if (!Number.isFinite(tms)) return '–'
  const d = now - tms
  const s = Math.round(Math.abs(d) / 1000)
  if (s < 2) return d >= 0 ? 'just now' : 'now'
  let t
  if (s < 60) t = `${s}s`
  else if (s < 3600) t = `${Math.round(s / 60)}m`
  else if (s < 86400) t = `${Math.round(s / 3600)}h`
  else t = `${Math.round(s / 86400)}d`
  return d >= 0 ? `${t} ago` : `in ${t}`
}

export function countdown(ts, now = Date.now()) {
  const tms = toMs(ts)
  if (!Number.isFinite(tms)) return '–'
  const s = Math.ceil((tms - now) / 1000)
  return s <= 0 ? 'ready now' : `in ${s}s`
}

export const STATUS_STYLE = {
  PENDING: 'text-wait bg-wait/10 border-wait/30 shadow-[0_0_14px_rgba(245,158,11,.18)]',
  PROCESSING: 'text-run bg-run/10 border-run/30 shadow-[0_0_14px_rgba(6,182,212,.22)]',
  COMPLETED: 'text-ok bg-ok/10 border-ok/30 shadow-[0_0_14px_rgba(16,185,129,.18)]',
  FAILED: 'text-bad bg-bad/10 border-bad/30 shadow-[0_0_14px_rgba(244,63,94,.2)]',
}

export function priorityTier(p) {
  if (p >= 100) return { label: 'Critical', cls: 'text-vio bg-vio/10 border-vio/30' }
  if (p >= 50) return { label: 'High', cls: 'text-info bg-info/10 border-info/30' }
  if (p >= 0) return { label: 'Normal', cls: 'text-mut bg-slate-400/10 border-slate-400/25' }
  return { label: 'Low', cls: 'text-dim bg-slate-400/5 border-slate-400/15' }
}

/** Counts derived from a job list (used for DEVELOPER, who cannot call /api/metrics). */
export function deriveMetrics(jobs, now = Date.now()) {
  const pending = jobs.filter((j) => j.status === 'PENDING')
  const by = (s) => jobs.filter((j) => j.status === s).length
  return {
    pendingJobs: pending.length,
    readyJobs: pending.filter((j) => toMs(j.nextRunAt) <= now).length,
    delayedJobs: pending.filter((j) => toMs(j.nextRunAt) > now).length,
    processingJobs: by('PROCESSING'),
    completedJobs: by('COMPLETED'),
    failedJobs: by('FAILED'),
    totalJobs: jobs.length,
    totalRetries: jobs.reduce((a, j) => a + Math.max(0, (j.totalAttempts || 0) - 1), 0),
  }
}

export const PRESETS = [
  { id: 'email', name: 'Transactional Email', hint: 'Welcome email · prio 50', jobName: 'email.transactional.welcome', priority: 50, maxAttempts: 3,
    payload: { to: 'new.user@example.com', template: 'welcome_v3', locale: 'en-IN', vars: { firstName: 'Ada' } } },
  { id: 'stripe', name: 'Stripe Payment Webhook', hint: 'invoice.paid · prio 100', jobName: 'webhook.stripe.invoice_paid', priority: 100, maxAttempts: 5,
    payload: { event: 'invoice.paid', eventId: 'evt_1QxZ82', customer: 'cus_Px71', amount: 4900, currency: 'usd', endpoint: 'https://api.acme.io/webhooks/stripe' } },
  { id: 'pdf', name: 'Monthly PDF Report', hint: 'Long-running · prio 10', jobName: 'report.monthly.pdf', priority: 10, maxAttempts: 3,
    payload: { accountId: 'acc_1184', month: '2026-11', format: 'pdf', sections: ['usage', 'billing', 'incidents'] } },
  { id: 'fail', name: 'Simulated Failure Test', hint: 'Exercises retries and the DLQ', jobName: 'sim.failure.test', priority: 0, maxAttempts: 3, danger: true,
    payload: { simulateFailure: true } },
]
