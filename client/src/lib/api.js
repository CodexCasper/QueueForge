import {
  API_BASE_URL,
  authApi,
  dlqApi,
  jobsApi,
  metricsApi,
  setOnSessionExpired,
  usersApi,
  workersApi,
} from '../api/client'

export const API_URL = API_BASE_URL
export const openApiUrl = `${API_BASE_URL}/openapi.yaml`
export const setSessionExpiredHandler = setOnSessionExpired

async function wrap(fn) {
  try {
    const payload = await fn()
    return {
      ok: true,
      status: 200,
      data: payload?.data ?? payload,
      message: payload?.message,
      raw: payload,
    }
  } catch (err) {
    return {
      ok: false,
      status: err?.status ?? 0,
      data: err?.data?.data ?? null,
      message: err?.message || `Cannot reach the API at ${API_BASE_URL}`,
      raw: err?.data ?? null,
    }
  }
}

export const api = {
  async health() {
    const res = await metricsApi.health()
    return {
      ok: Boolean(res?.ok),
      status: res?.status ?? 0,
      data: res?.raw ?? res,
      message: res?.raw?.message,
      raw: res?.raw ?? res,
    }
  },

  register: ({ name, email, password }) => wrap(() => authApi.register(name, email, password)),
  login: ({ email, password }) => wrap(() => authApi.login(email, password)),
  logout: () => wrap(() => authApi.logout()),
  async restoreSession() {
    try {
      return await authApi.restoreSession()
    } catch {
      return null
    }
  },

  me: () => wrap(() => usersApi.me()),
  updateMe: (body) => wrap(() => usersApi.updateProfile(body)),
  changePassword: ({ currentPassword, newPassword }) =>
    wrap(() => usersApi.changePassword(currentPassword, newPassword)),

  listJobs: () => wrap(() => jobsApi.list()),
  getJob: (id) => wrap(() => jobsApi.get(id)),
  createJob: (body) => wrap(() => jobsApi.create(body)),
  retryJob: (id) => wrap(() => jobsApi.retry(id)),

  workers: () => wrap(() => workersApi.list()),
  dlq: () => wrap(() => dlqApi.list()),
  replayDlq: (id) => wrap(() => dlqApi.replay(id)),
  deleteDlq: (id) => wrap(() => dlqApi.remove(id)),
  metrics: () => wrap(() => metricsApi.get()),
}
