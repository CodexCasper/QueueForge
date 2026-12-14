export const API_BASE_URL = (
  import.meta.env.VITE_API_URL || "http://localhost:5000"
).replace(/\/+$/, "");

let inMemoryAccessToken = null;
let inFlightRefresh = null;
let onSessionExpiredHandler = null;

export class ApiClientError extends Error {
  constructor(status, message, data = null) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export function setAccessToken(token) {
  inMemoryAccessToken = token || null;
}

export function getAccessToken() {
  return inMemoryAccessToken;
}

export function setOnSessionExpired(handler) {
  onSessionExpiredHandler = handler;
}

async function parseResponse(res) {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

async function refreshAccessToken() {
  if (inFlightRefresh) {
    return inFlightRefresh;
  }

  inFlightRefresh = (async () => {
    const res = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
      method: "POST",
      credentials: "include",
    });

    const payload = await parseResponse(res);
    if (!res.ok || !payload?.data?.accessToken) {
      inMemoryAccessToken = null;
      throw new ApiClientError(
        res.status,
        payload?.message || "Session expired"
      );
    }

    inMemoryAccessToken = payload.data.accessToken;
    return inMemoryAccessToken;
  })();

  try {
    return await inFlightRefresh;
  } finally {
    inFlightRefresh = null;
  }
}

export async function apiRequest(
  path,
  { method = "GET", body, skipAuthRefresh = false } = {}
) {
  const buildHeaders = () => {
    const headers = {};
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (inMemoryAccessToken) {
      headers.Authorization = `Bearer ${inMemoryAccessToken}`;
    }
    return headers;
  };

  let res = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers: buildHeaders(),
    credentials: "include",
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401 && !skipAuthRefresh) {
    try {
      await refreshAccessToken();
      res = await fetch(`${API_BASE_URL}${path}`, {
        method,
        headers: buildHeaders(),
        credentials: "include",
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (refreshError) {
      if (typeof onSessionExpiredHandler === "function") {
        onSessionExpiredHandler();
      }
      throw refreshError;
    }
  }

  const payload = await parseResponse(res);
  if (!res.ok) {
    throw new ApiClientError(
      res.status,
      payload?.message || `Request failed with status ${res.status}`,
      payload
    );
  }

  return payload;
}

export const authApi = {
  async login(email, password) {
    const res = await apiRequest("/api/auth/login", {
      method: "POST",
      body: { email, password },
      skipAuthRefresh: true,
    });
    setAccessToken(res.data.accessToken);
    return res.data;
  },
  async register(name, email, password) {
    const res = await apiRequest("/api/auth/register", {
      method: "POST",
      body: { name, email, password },
      skipAuthRefresh: true,
    });
    setAccessToken(res.data.accessToken);
    return res.data;
  },
  async restoreSession() {
    await refreshAccessToken();
    const profile = await apiRequest("/api/users/me", {
      skipAuthRefresh: true,
    });
    return profile.data;
  },
  async logout() {
    try {
      await apiRequest("/api/auth/logout", {
        method: "POST",
        skipAuthRefresh: true,
      });
    } catch {
      // Clear local token even if server session already expired
    } finally {
      setAccessToken(null);
    }
  },
};

export const jobsApi = {
  list: () => apiRequest("/api/jobs"),
  get: (id) => apiRequest(`/api/jobs/${id}`),
  create: (job) => apiRequest("/api/jobs", { method: "POST", body: job }),
  retry: (id) => apiRequest(`/api/jobs/${id}/retry`, { method: "PATCH" }),
};

export const workersApi = {
  list: () => apiRequest("/api/workers"),
};

export const dlqApi = {
  list: () => apiRequest("/api/dlq"),
  replay: (id) => apiRequest(`/api/dlq/${id}/replay`, { method: "PATCH" }),
  remove: (id) => apiRequest(`/api/dlq/${id}`, { method: "DELETE" }),
};

export const metricsApi = {
  get: () => apiRequest("/api/metrics"),
  health: async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/health`, {
        credentials: "include",
      });
      const payload = await parseResponse(res);
      return {
        ok: res.ok && payload?.database !== "disconnected",
        status: res.status,
        database: payload?.database || (res.ok ? "connected" : "disconnected"),
        raw: payload,
      };
    } catch {
      return {
        ok: false,
        status: 0,
        database: "unreachable",
        raw: null,
      };
    }
  },
};

export const usersApi = {
  me: () => apiRequest("/api/users/me"),
  updateProfile: (data) =>
    apiRequest("/api/users/me", { method: "PATCH", body: data }),
  changePassword: async (currentPassword, newPassword) => {
    const res = await apiRequest("/api/users/change-password", {
      method: "PATCH",
      body: { currentPassword, newPassword },
      skipAuthRefresh: true,
    });
    setAccessToken(null);
    return res;
  },
};
