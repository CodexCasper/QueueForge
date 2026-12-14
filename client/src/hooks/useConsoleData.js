import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { deriveMetrics } from '../lib/format'

const EMPTY = { jobs: [], workers: [], dlq: [], metrics: null, healthy: true }

/**
 * Polls the REST API. DEVELOPERs only call /health and /api/jobs (they would get 403
 * on the admin routes), so role-gated panels never surface raw 403 errors.
 */
export function useConsoleData(user, intervalMs) {
  const admin = user?.role === 'ADMIN'
  const [data, setData] = useState(EMPTY)
  const [loaded, setLoaded] = useState(false)
  const [hist, setHist] = useState({ depth: [], proc: [], done: [] })
  const [progress, setProgress] = useState(0)
  const busy = useRef(false)
  const nextAt = useRef(Date.now() + intervalMs)

  const refresh = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    try {
      const [h, jobs, workers, dlq, metrics] = await Promise.all([
        api.health(),
        api.listJobs(),
        admin ? api.workers() : null,
        admin ? api.dlq() : null,
        admin ? api.metrics() : null,
      ])
      setData((d) => {
        const nextJobs = jobs.ok && Array.isArray(jobs.data) ? jobs.data : d.jobs
        return {
          jobs: nextJobs,
          workers: workers?.ok && Array.isArray(workers.data) ? workers.data : d.workers,
          dlq: dlq?.ok && Array.isArray(dlq.data) ? dlq.data : d.dlq,
          metrics: admin ? (metrics?.ok && metrics.data ? metrics.data : d.metrics) : deriveMetrics(nextJobs),
          healthy: h.ok && h.data?.database !== 'disconnected' && h.raw?.database !== 'disconnected',
        }
      })
      setLoaded(true)
    } finally {
      busy.current = false
      nextAt.current = Date.now() + intervalMs
    }
  }, [admin, intervalMs])

  // sparkline history follows the metrics
  useEffect(() => {
    if (!data.metrics) return
    const m = data.metrics
    setHist((h) => {
      const push = (a, v) => [...a, v ?? 0].slice(-40)
      return { depth: push(h.depth, m.pendingJobs), proc: push(h.proc, m.processingJobs), done: push(h.done, m.completedJobs) }
    })
  }, [data.metrics])

  useEffect(() => { refresh() }, [refresh])

  useEffect(() => {
    const id = setInterval(() => {
      if (!intervalMs) { setProgress(0); return }
      const left = nextAt.current - Date.now()
      setProgress(Math.max(0, Math.min(1, 1 - left / intervalMs)))
      if (left <= 0) refresh()
    }, 100)
    return () => clearInterval(id)
  }, [intervalMs, refresh])

  const resetTimer = useCallback(() => { nextAt.current = Date.now() + intervalMs }, [intervalMs])
  useEffect(resetTimer, [resetTimer])

  return { ...data, loaded, hist, progress, refresh }
}
