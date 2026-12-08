import { useMemo, useState } from "react";
import { jobsApi } from "../api/client";

const STATUS_BADGES = {
  PENDING: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  PROCESSING: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
  COMPLETED: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  FAILED: "bg-rose-500/15 text-rose-300 border-rose-500/30",
};

export default function JobsPanel({ jobs, onRefresh }) {
  const [jobName, setJobName] = useState("send-email");
  const [payloadText, setPayloadText] = useState('{\n  "delayMs": 500\n}');
  const [priority, setPriority] = useState(0);
  const [maxAttempts, setMaxAttempts] = useState(3);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [actionError, setActionError] = useState("");
  const [retryingId, setRetryingId] = useState(null);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [query, setQuery] = useState("");

  const filteredJobs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return jobs.filter((job) => {
      if (statusFilter !== "ALL" && job.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        job.jobName.toLowerCase().includes(q) ||
        job.id.toLowerCase().includes(q)
      );
    });
  }, [jobs, statusFilter, query]);

  const handleEnqueue = async (e) => {
    e.preventDefault();
    setFormError("");

    let parsedPayload;
    try {
      parsedPayload = JSON.parse(payloadText);
      if (
        !parsedPayload ||
        typeof parsedPayload !== "object" ||
        Array.isArray(parsedPayload)
      ) {
        throw new Error("Payload must be a JSON object");
      }
    } catch (err) {
      setFormError(err.message || "Invalid JSON payload");
      return;
    }

    setSubmitting(true);
    try {
      await jobsApi.create({
        jobName: jobName.trim(),
        payload: parsedPayload,
        priority: Number(priority),
        maxAttempts: Number(maxAttempts),
      });
      await onRefresh();
    } catch (err) {
      setFormError(err.message || "Failed to enqueue job");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetry = async (id) => {
    setActionError("");
    setRetryingId(id);
    try {
      await jobsApi.retry(id);
      await onRefresh();
    } catch (err) {
      setActionError(err.message || "Failed to retry job");
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 h-fit">
        <h2 className="text-base font-semibold text-white mb-4">Enqueue Job</h2>

        {formError && (
          <div className="mb-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {formError}
          </div>
        )}

        <form onSubmit={handleEnqueue} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Job Name
            </label>
            <input
              type="text"
              required
              maxLength={100}
              value={jobName}
              onChange={(e) => setJobName(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Priority (-100..100)
              </label>
              <input
                type="number"
                min={-100}
                max={100}
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Max Attempts (1..20)
              </label>
              <input
                type="number"
                min={1}
                max={20}
                value={maxAttempts}
                onChange={(e) => setMaxAttempts(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              JSON Payload
            </label>
            <textarea
              rows={5}
              value={payloadText}
              onChange={(e) => setPayloadText(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50 transition"
          >
            {submitting ? "Enqueuing..." : "Enqueue Job"}
          </button>
        </form>
      </div>

      <div className="lg:col-span-2 rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-base font-semibold text-white">
            Jobs ({filteredJobs.length})
          </h2>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              placeholder="Search name or ID..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none"
            >
              <option value="ALL">All Statuses</option>
              <option value="PENDING">PENDING</option>
              <option value="PROCESSING">PROCESSING</option>
              <option value="COMPLETED">COMPLETED</option>
              <option value="FAILED">FAILED</option>
            </select>
          </div>
        </div>

        {actionError && (
          <div className="mb-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {actionError}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="py-2 pr-3 font-medium">Job</th>
                <th className="py-2 px-3 font-medium">Status</th>
                <th className="py-2 px-3 font-medium">Priority</th>
                <th className="py-2 px-3 font-medium">Attempts</th>
                <th className="py-2 px-3 font-medium">Last Error</th>
                <th className="py-2 pl-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filteredJobs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    No matching jobs found.
                  </td>
                </tr>
              ) : (
                filteredJobs.map((job) => (
                  <tr key={job.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-slate-200">
                        {job.jobName}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {job.id}
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                          STATUS_BADGES[job.status] ||
                          "bg-slate-800 text-slate-300 border-slate-700"
                        }`}
                      >
                        {job.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-300">
                      {job.priority}
                    </td>
                    <td className="py-2.5 px-3 text-slate-300">
                      {job.attempts}/{job.maxAttempts}{" "}
                      <span className="text-slate-500">
                        (total {job.totalAttempts ?? job.attempts})
                      </span>
                    </td>
                    <td className="py-2.5 px-3 max-w-[200px] truncate text-rose-300/90">
                      {job.lastError || "—"}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      {job.status === "FAILED" ? (
                        <button
                          type="button"
                          disabled={retryingId === job.id}
                          onClick={() => handleRetry(job.id)}
                          className="rounded-md bg-amber-500/20 border border-amber-500/40 px-2.5 py-1 text-[11px] font-medium text-amber-300 hover:bg-amber-500/30 disabled:opacity-50"
                        >
                          {retryingId === job.id ? "Retrying..." : "Retry"}
                        </button>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
