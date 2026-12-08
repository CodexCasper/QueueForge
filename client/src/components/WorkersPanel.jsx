export default function WorkersPanel({ workers, error, isAdmin }) {
  if (!isAdmin) {
    return (
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-6 text-sm text-amber-200">
        Worker fleet inspection requires the <span className="font-semibold">ADMIN</span> role.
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

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
      <h2 className="text-base font-semibold text-white mb-4">
        Workers ({workers.length})
      </h2>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="py-2 pr-3 font-medium">Worker</th>
              <th className="py-2 px-3 font-medium">Status</th>
              <th className="py-2 px-3 font-medium">Health</th>
              <th className="py-2 px-3 font-medium">Last Heartbeat</th>
              <th className="py-2 pl-3 font-medium">Registered</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {workers.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-slate-500">
                  No workers registered yet.
                </td>
              </tr>
            ) : (
              workers.map((worker) => (
                <tr key={worker.id} className="hover:bg-slate-800/30">
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-slate-200">
                      {worker.workerName}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {worker.id}
                    </div>
                  </td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                        worker.status === "ACTIVE"
                          ? "bg-indigo-500/15 text-indigo-300 border-indigo-500/30"
                          : "bg-slate-800 text-slate-400 border-slate-700"
                      }`}
                    >
                      {worker.status}
                    </span>
                  </td>
                  <td className="py-2.5 px-3">
                    {worker.isHealthy ? (
                      <span className="inline-block rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                        Healthy
                      </span>
                    ) : worker.status === "ACTIVE" ? (
                      <span className="inline-block rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                        Stale
                      </span>
                    ) : (
                      <span className="inline-block rounded-full border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-400">
                        Offline
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-slate-300">
                    {new Date(worker.lastHeartBeat).toLocaleString()}
                  </td>
                  <td className="py-2.5 pl-3 text-slate-400">
                    {new Date(worker.createdAt).toLocaleString()}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
