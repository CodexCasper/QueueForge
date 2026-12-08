import { useState } from "react";
import { dlqApi } from "../api/client";

export default function DlqPanel({ entries, error, isAdmin, onRefresh }) {
  const [busyId, setBusyId] = useState(null);
  const [actionError, setActionError] = useState("");

  if (!isAdmin) {
    return (
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-6 text-sm text-amber-200">
        Dead-Letter Queue inspection and replay require the{" "}
        <span className="font-semibold">ADMIN</span> role.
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

  const handleReplay = async (id) => {
    setActionError("");
    setBusyId(id);
    try {
      await dlqApi.replay(id);
      await onRefresh();
    } catch (err) {
      setActionError(err.message || "Failed to replay DLQ job");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id) => {
    setActionError("");
    setBusyId(id);
    try {
      await dlqApi.remove(id);
      await onRefresh();
    } catch (err) {
      setActionError(err.message || "Failed to delete DLQ record");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
      <h2 className="text-base font-semibold text-white mb-4">
        Dead-Letter Queue Archive ({entries.length})
      </h2>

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
              <th className="py-2 px-3 font-medium">Failure Reason</th>
              <th className="py-2 px-3 font-medium">Attempts</th>
              <th className="py-2 px-3 font-medium">Failed At</th>
              <th className="py-2 px-3 font-medium">Replay State</th>
              <th className="py-2 pl-3 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {entries.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-slate-500">
                  Dead-Letter Queue is empty.
                </td>
              </tr>
            ) : (
              entries.map((item) => {
                const alreadyReplayed = Boolean(item.replayedAt);
                return (
                  <tr key={item.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-slate-200">
                        {item.jobName}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        orig: {item.originalJobId}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 max-w-[260px] text-rose-300">
                      {item.failureReason}
                    </td>
                    <td className="py-2.5 px-3 text-slate-300">
                      {item.attempts}/{item.maxAttempts}
                    </td>
                    <td className="py-2.5 px-3 text-slate-400">
                      {new Date(item.failedAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3">
                      {alreadyReplayed ? (
                        <span className="inline-block rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                          Replayed{" "}
                          {new Date(item.replayedAt).toLocaleTimeString()}
                        </span>
                      ) : (
                        <span className="inline-block rounded-full border border-rose-500/30 bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-300">
                          Pending Replay
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pl-3 text-right space-x-2">
                      <button
                        type="button"
                        disabled={alreadyReplayed || busyId === item.id}
                        onClick={() => handleReplay(item.id)}
                        className="rounded-md border border-indigo-500/40 bg-indigo-500/20 px-2.5 py-1 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/30 disabled:opacity-40"
                      >
                        Replay
                      </button>
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => handleDelete(item.id)}
                        className="rounded-md border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/25 disabled:opacity-40"
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
