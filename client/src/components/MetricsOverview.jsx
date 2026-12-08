function StatCard({ label, value, subtext, accent = "text-white" }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
        {label}
      </p>
      <p className={`mt-2 text-2xl font-semibold ${accent}`}>{value}</p>
      {subtext && <p className="mt-1 text-xs text-slate-500">{subtext}</p>}
    </div>
  );
}

export default function MetricsOverview({ metrics, error, isAdmin }) {
  if (!isAdmin) {
    return (
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-6 text-sm text-amber-200">
        Operational metrics require the <span className="font-semibold">ADMIN</span>{" "}
        role. You are signed in as a <span className="font-semibold">DEVELOPER</span>{" "}
        and can enqueue, monitor, and retry your own jobs in the Jobs tab.
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-300">
        {error}
      </div>
    );
  }

  if (!metrics) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-sm text-slate-400">
        Loading queue metrics...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400 mb-3">
          Queue Depth & Job Lifecycle
        </h2>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <StatCard
            label="Ready"
            value={metrics.readyJobs}
            subtext="nextRunAt <= now"
            accent="text-sky-400"
          />
          <StatCard
            label="Delayed"
            value={metrics.delayedJobs}
            subtext="Backoff scheduled"
            accent="text-amber-300"
          />
          <StatCard
            label="Processing"
            value={metrics.processingJobs}
            subtext="Active lease held"
            accent="text-indigo-400"
          />
          <StatCard
            label="Completed"
            value={metrics.completedJobs}
            accent="text-emerald-400"
          />
          <StatCard
            label="Failed"
            value={metrics.failedJobs}
            subtext={`${metrics.totalRetries} total retries`}
            accent="text-rose-400"
          />
          <StatCard label="Total Jobs" value={metrics.totalJobs} />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400 mb-3">
            Worker Fleet Health
          </h2>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <StatCard
              label="Healthy"
              value={metrics.activeWorkers}
              accent="text-emerald-400"
            />
            <StatCard
              label="Stale"
              value={metrics.staleWorkers}
              accent="text-amber-400"
            />
            <StatCard
              label="Inactive"
              value={metrics.inactiveWorkers}
              accent="text-slate-400"
            />
            <StatCard label="Total" value={metrics.totalWorkers} />
          </div>
        </div>

        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400 mb-3">
            DLQ & Latency Telemetry
          </h2>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <StatCard
              label="Active DLQ"
              value={metrics.activeDlqCount}
              subtext={`${metrics.totalDlqCount} archived`}
              accent="text-rose-400"
            />
            <StatCard
              label="Avg Wait"
              value={`${metrics.avgQueueWaitMs} ms`}
              accent="text-sky-300"
            />
            <StatCard
              label="Avg Exec"
              value={`${metrics.avgExecutionDurationMs} ms`}
              accent="text-indigo-300"
            />
            <StatCard
              label="Total Retries"
              value={metrics.totalRetries}
              accent="text-amber-300"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
