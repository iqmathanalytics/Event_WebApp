import axios from "axios";

const localBaseURL = "http://localhost:5000";
const rawConfiguredBaseURL = (import.meta.env.VITE_API_BASE_URL || "").trim().replace(/\/+$/, "");
/** Never ship a LAN/localhost API host in production builds (shell env can override .env.production). */
const looksLikePrivateDevApi = /^https?:\/\/(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/i.test(
  rawConfiguredBaseURL
);
/** Shell/deploy env often leaks production VITE_API_BASE_URL into `vite` — that breaks local CORS/sign-in. */
const looksLikeRemoteProdApi = /bookmytickets\.us/i.test(rawConfiguredBaseURL);
const configuredBaseURL =
  import.meta.env.PROD && looksLikePrivateDevApi
    ? ""
    : !import.meta.env.PROD && looksLikeRemoteProdApi
      ? ""
      : rawConfiguredBaseURL;
const sameOriginProdBaseURL =
  typeof window !== "undefined"
    ? `${window.location.origin}/api`
    : "https://www.bookmytickets.us/api";
const baseURL = configuredBaseURL || (import.meta.env.PROD ? sameOriginProdBaseURL : localBaseURL);
export const API_BASE_URL = baseURL;

/** Mark requests that may fail with 401 on public pages — do not redirect to login. */
export const optionalAuthRequest = { optionalAuth: true };

const api = axios.create({
  baseURL,
  timeout: 15000
});

/**
 * POST that survives SPA navigation (fetch keepalive). Use for track-click / track-view.
 */
export function postKeepalive(path, data = {}) {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${baseURL}${normalizedPath}`;
  const headers = { "Content-Type": "application/json" };
  const token = localStorage.getItem("accessToken");
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  return fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(data ?? {}),
    keepalive: true
  }).then(async (res) => {
    let json = {};
    try {
      json = await res.json();
    } catch {
      json = {};
    }
    if (!res.ok) {
      const err = new Error(json?.message || `Request failed (${res.status})`);
      err.response = { status: res.status, data: json };
      throw err;
    }
    return json;
  });
}
const refreshClient = axios.create({
  baseURL,
  timeout: 15000
});
let refreshPromise = null;

function decodeJwtExpSec(token) {
  if (!token) {
    return 0;
  }
  try {
    const part = token.split(".")[1];
    if (!part) {
      return 0;
    }
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    const json = JSON.parse(atob(normalized));
    return Number(json.exp) || 0;
  } catch {
    return 0;
  }
}

export async function refreshAccessTokenFromStorage() {
  const storedRefreshToken = localStorage.getItem("refreshToken");
  if (!storedRefreshToken) {
    throw new Error("No refresh token");
  }

  if (!refreshPromise) {
    refreshPromise = refreshClient
      .post("/auth/refresh-token", { refreshToken: storedRefreshToken })
      .then((response) => response?.data?.data)
      .finally(() => {
        refreshPromise = null;
      });
  }

  const refreshedAuth = await refreshPromise;
  if (!refreshedAuth?.accessToken || !refreshedAuth?.refreshToken || !refreshedAuth?.user) {
    throw new Error("Invalid refresh response");
  }

  localStorage.setItem("accessToken", refreshedAuth.accessToken);
  localStorage.setItem("refreshToken", refreshedAuth.refreshToken);
  localStorage.setItem("user", JSON.stringify(refreshedAuth.user));
  return refreshedAuth.accessToken;
}

export async function ensureAccessTokenFresh({ force = false } = {}) {
  const storedRefreshToken = localStorage.getItem("refreshToken");
  const accessToken = localStorage.getItem("accessToken");
  if (!storedRefreshToken) {
    return accessToken;
  }
  const expSec = decodeJwtExpSec(accessToken);
  const expiresSoon = !accessToken || expSec * 1000 < Date.now() + 120_000;
  if (!force && !expiresSoon) {
    return accessToken;
  }
  return refreshAccessTokenFromStorage();
}

function redirectToLogin() {
  if (typeof window === "undefined" || !window.location) {
    return;
  }
  const isStaffArea =
    window.location.pathname.startsWith("/organizer") || window.location.pathname.startsWith("/admin");
  const loginPath = isStaffArea ? "/admin" : "/login";
  if (window.location.pathname === loginPath) {
    return;
  }
  // Keep invite/accept deep links (and other return paths) across forced re-auth.
  const candidate = `${window.location.pathname}${window.location.search || ""}${window.location.hash || ""}`;
  const next =
    candidate.startsWith("/") && !candidate.startsWith("//") && candidate !== loginPath ? candidate : null;
  if (next) {
    window.location.href = `${loginPath}?next=${encodeURIComponent(next)}`;
    return;
  }
  window.location.href = loginPath;
}

function clearAuthStorage() {
  localStorage.removeItem("accessToken");
  localStorage.removeItem("refreshToken");
  localStorage.removeItem("user");
}

api.interceptors.request.use(async (config) => {
  const skipRefresh =
    Boolean(config.optionalAuth) ||
    Boolean(config.skipAuthRefresh) ||
    String(config.url || "").includes("/auth/refresh-token");
  if (!skipRefresh && localStorage.getItem("refreshToken")) {
    try {
      await ensureAccessTokenFresh();
    } catch {
      /* 401 handler may recover; do not block the request */
    }
  }
  const token = localStorage.getItem("accessToken");
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const status = error?.response?.status;
    const originalRequest = error?.config;
    const requestUrl = originalRequest?.url || "";
    const isAuthRequest =
      requestUrl.includes("/auth/login") ||
      requestUrl.includes("/auth/register") ||
      requestUrl.includes("/auth/google") ||
      requestUrl.includes("/auth/refresh-token") ||
      requestUrl.includes("/auth/forgot-password") ||
      requestUrl.includes("/auth/reset-password") ||
      requestUrl.includes("/auth/set-password") ||
      requestUrl.includes("/bookings/guest");
    const isOptionalAuth = Boolean(originalRequest?.optionalAuth);

    if (status === 401 && !isAuthRequest && originalRequest && !originalRequest.__isRetryRequest) {
      const storedRefreshToken = localStorage.getItem("refreshToken");
      if (!storedRefreshToken) {
        if (!isOptionalAuth) {
          clearAuthStorage();
          redirectToLogin();
        }
        return Promise.reject(error);
      }

      try {
        await refreshAccessTokenFromStorage();
        const refreshedAuth = {
          accessToken: localStorage.getItem("accessToken"),
          refreshToken: localStorage.getItem("refreshToken"),
          user: JSON.parse(localStorage.getItem("user") || "null")
        };

        originalRequest.__isRetryRequest = true;
        originalRequest.headers = originalRequest.headers || {};
        originalRequest.headers.Authorization = `Bearer ${refreshedAuth.accessToken}`;
        return api(originalRequest);
      } catch (_refreshErr) {
        if (!isOptionalAuth) {
          clearAuthStorage();
          redirectToLogin();
        }
        return Promise.reject(error);
      }
    }

    return Promise.reject(error);
  }
);

export default api;
