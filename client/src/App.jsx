import { useCallback, useEffect, useState } from "react";
import {
  API_BASE_URL,
  authApi,
  dlqApi,
  jobsApi,
  metricsApi,
  setOnSessionExpired,
  workersApi,
} from "./api/client";
import AuthView from "./components/AuthView";
import MetricsOverview from "./components/MetricsOverview";
import JobsPanel from "./components/JobsPanel";
import WorkersPanel from "./components/WorkersPanel";
import DlqPanel from "./components/DlqPanel";

export default function App() {
  const [user, setUser] = useState(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [activeTab, setActiveTab] = useState("jobs");
  const [autoRefresh, setAutoRefresh] = useState(true);

  const [jobs, setJobs] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [dlq, setDlq] = useState([]);
  const [metrics, setMetrics] = useState(null);
  const [health, setHealth] = useState(null);
  const [adminError, setAdminError] = useState("");
  const [jobsError, setJobsError] = useState("");

  const isAdmin = user?.role === "ADMIN";

  useEffect(() => {
    setOnSessionExpired(() => {
      setUser(null);
    });
    return () => setOnSessionExpired(null);
  }, []);

  useEffect(() => {
    let active = true;
    authApi
      .restoreSession()
      .then((profile) => {
        if (active) {
          setUser(profile);
          if (profile.role === "ADMIN") {
            setActiveTab("overview");
          }
        }
      })
      .catch(() => {
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setBootstrapping(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const refreshAll = useCallback(async () => {
    if (!user) return;

    try {
      const [jobsRes, healthRes] = await Promise.all([
        jobsApi.list(),
        metricsApi.health().catch(() => null),
      ]);
      setJobs(jobsRes.data || []);
      setHealth(healthRes);
      setJobsError("");
    } catch (err) {
      setJobsError(err.message || "Failed to load jobs");
    }

    if (user.role === "ADMIN") {
      try {
        const [metricsRes, workersRes, dlqRes] = await Promise.all([
          metricsApi.get(),
          workersApi.list(),
          dlqApi.list(),
        ]);
        setMetrics(metricsRes.data);
        setWorkers(workersRes.data || []);
        setDlq(dlqRes.data || []);
        setAdminError("");
      } catch (err) {
        setAdminError(err.message || "Failed to load admin telemetry");
      }
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    refreshAll();
    if (!autoRefresh) return undefined;

    const timer = setInterval(refreshAll, 5000);
    return () => clearInterval(timer);
  }, [user, autoRefresh, refreshAll]);

  const handleLogout = async () => {
    await authApi.logout();
    setUser(null);
    setJobs([]);
    setWorkers([]);
    setDlq([]);
    setMetrics(null);
  };

  if (bootstrapping) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-sm text-slate-400">
        Restoring QueueForge session...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthView
        onAuthenticated={(loggedInUser) => {
          setUser(loggedInUser);
          setActiveTab(loggedInUser.role === "ADMIN" ? "overview" : "jobs");
        }}
      />
    );
  }

  const tabs = [
    { id: "overview", label: "Overview & Metrics" },
    { id: "jobs", label: "Jobs" },
    { id: "workers", label: "Workers" },
    { id: "dlq", label: "Dead-Letter Queue" },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500/20 text-indigo-400 font-bold text-sm">
              QF
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-semibold text-white">
                  QueueForge
                </h1>
                {health && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      health.status === "ok"
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-rose-500/15 text-rose-300"
                    }`}
                  >
                    DB: {health.database}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400">
                PostgreSQL Job Queue & Worker Telemetry
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <a
              href={`${API_BASE_URL}/openapi.yaml`}
              target="_blank"
              rel="noreferrer"
              className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:border-slate-500 hover:text-white"
            >
              OpenAPI
            </a>
            <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                className="rounded border-slate-700 bg-slate-950 text-indigo-500"
              />
              Auto-poll (5s)
            </label>
            <button
              type="button"
              onClick={refreshAll}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              Refresh
            </button>
            <div className="flex items-center gap-2 border-l border-slate-800 pl-3">
              <span className="text-xs text-slate-300">{user.name}</span>
              <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-300">
                {user.role}
              </span>
              <button
                type="button"
                onClick={handleLogout}
                className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-500/20"
              >
                Logout
              </button>
            </div>
          </div>
        </div>

        <nav className="mx-auto flex max-w-7xl gap-1 px-4 sm:px-6">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`border-b-2 px-3 py-2.5 text-xs font-medium transition ${
                activeTab === tab.id
                  ? "border-indigo-500 text-white"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 space-y-6">
        {jobsError && activeTab === "jobs" && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {jobsError}
          </div>
        )}

        {activeTab === "overview" && (
          <MetricsOverview
            metrics={metrics}
            error={adminError}
            isAdmin={isAdmin}
          />
        )}
        {activeTab === "jobs" && (
          <JobsPanel jobs={jobs} onRefresh={refreshAll} />
        )}
        {activeTab === "workers" && (
          <WorkersPanel
            workers={workers}
            error={adminError}
            isAdmin={isAdmin}
          />
        )}
        {activeTab === "dlq" && (
          <DlqPanel
            entries={dlq}
            error={adminError}
            isAdmin={isAdmin}
            onRefresh={refreshAll}
          />
        )}
      </main>
    </div>
  );
}
