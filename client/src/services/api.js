import axios from 'axios';

/**
 * HTTP client + in-memory session store.
 *
 * - The access token (15 min JWT) lives only in this module's memory, never in
 *   Web Storage, so an XSS payload cannot read a long-lived credential from disk.
 * - The refresh token is an httpOnly cookie scoped to /api/auth; JS never sees it.
 *   `withCredentials` makes the browser send it on cross-origin deployments too.
 * - A 401 triggers one single-flight refresh shared by every concurrent request,
 *   then each failed request is retried once with the new token.
 * - Tabs coordinate over BroadcastChannel('auth') (session sharing + logout
 *   fan-out) and serialise refreshes with the Web Locks API where available, so
 *   two tabs never present the same rotating refresh token at once.
 */

const resolveBaseUrl = () => {
  const envUrl = import.meta.env.VITE_API_URL;
  if (envUrl) {
    const clean = envUrl.trim().replace(/\/+$/, '');
    return clean.endsWith('/api') ? clean : `${clean}/api`;
  }
  // Same-origin: the Vite dev proxy, nginx, or the Vercel rewrite forwards /api.
  return '/api';
};

export const API_BASE_URL = resolveBaseUrl();

const API = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 30_000,
});

// A bare client for /auth/refresh so it never re-enters the interceptors below.
const refreshClient = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 15_000,
});

// Tokens used to be persisted in localStorage; remove any leftover copy.
try {
  localStorage.removeItem('token');
} catch {
  /* storage unavailable (privacy mode) */
}

// ---------------------------------------------------------------------------
// Session store + listeners
// ---------------------------------------------------------------------------

let accessToken = null;
const listeners = new Set();

/**
 * Subscribe to session changes. Events:
 *   { type: 'session', user, accessToken }  signed in / token refreshed
 *   { type: 'logout', reason }               session ended (here or in another tab)
 */
export const subscribeAuth = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const emit = (event) => {
  listeners.forEach((listener) => {
    try {
      listener(event);
    } catch (err) {
      console.error('Auth listener failed:', err);
    }
  });
};

export const getAccessToken = () => accessToken;

// ---------------------------------------------------------------------------
// Cross-tab coordination
// ---------------------------------------------------------------------------

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('auth') : null;

const broadcast = (message) => {
  try {
    channel?.postMessage(message);
  } catch {
    /* channel closed */
  }
};

/** Adopt a session (login/register/refresh/password change) and optionally share it with other tabs. */
export const setSession = ({ user, accessToken: token }, { broadcast: share = true } = {}) => {
  accessToken = token || null;
  emit({ type: 'session', user: user ?? null, accessToken });
  if (share && token) broadcast({ type: 'session', user, accessToken: token });
};

/** Drop the in-memory session. `broadcast` also signs out the other tabs. */
export const clearSession = ({ reason = 'logout', broadcast: share = true } = {}) => {
  accessToken = null;
  emit({ type: 'logout', reason });
  if (share) broadcast({ type: 'logout', reason });
};

if (channel) {
  channel.onmessage = ({ data }) => {
    if (!data || typeof data !== 'object') return;
    if (data.type === 'session' && data.accessToken) {
      setSession({ user: data.user, accessToken: data.accessToken }, { broadcast: false });
    } else if (data.type === 'logout') {
      clearSession({ reason: data.reason || 'logout', broadcast: false });
    }
  };
}

// ---------------------------------------------------------------------------
// Single-flight refresh
// ---------------------------------------------------------------------------

export class SessionExpiredError extends Error {
  constructor(cause) {
    super('Your session has expired. Please sign in again.');
    this.name = 'SessionExpiredError';
    this.cause = cause;
  }
}

let refreshPromise = null;

const withRefreshLock = (fn) => {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request('auth-refresh', fn);
  }
  return fn();
};

const performRefresh = (staleToken) =>
  withRefreshLock(async () => {
    // Another tab may have refreshed while we waited for the lock and shared the
    // result over the channel; reuse it instead of rotating the cookie again.
    if (accessToken && accessToken !== staleToken) {
      return { user: null, accessToken };
    }
    try {
      const res = await refreshClient.post('/auth/refresh');
      const session = res.data?.data;
      if (!session?.accessToken) throw new Error('Malformed refresh response');
      setSession(session);
      return session;
    } catch (err) {
      const status = err.response?.status;
      // 401: no/expired/revoked cookie. 403: origin rejected. Both are definitive.
      if (status === 401 || status === 403) throw new SessionExpiredError(err);
      throw err; // network/5xx: keep the session, let the caller surface the error
    }
  });

/**
 * Refresh the access token using the httpOnly cookie. Concurrent callers share one
 * request. `staleToken` is the token that was rejected (null on app start).
 * Rejects with SessionExpiredError when the server refuses the refresh cookie.
 */
export const refreshSession = (staleToken = accessToken) => {
  if (!refreshPromise) {
    refreshPromise = performRefresh(staleToken).finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
};

// ---------------------------------------------------------------------------
// Interceptors
// ---------------------------------------------------------------------------

const NO_REFRESH_PATHS = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout'];

const isNoRefreshPath = (url = '') => NO_REFRESH_PATHS.some((path) => url.split('?')[0].endsWith(path));

API.interceptors.request.use((config) => {
  if (accessToken && !config.headers.Authorization) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  return config;
});

API.interceptors.response.use(
  (response) => response,
  async (error) => {
    const { config, response } = error;
    if (!config || response?.status !== 401 || config._retried || isNoRefreshPath(config.url)) {
      return Promise.reject(error);
    }

    config._retried = true;
    const sentHeader = config.headers?.Authorization;
    const staleToken = typeof sentHeader === 'string' ? sentHeader.replace(/^Bearer\s+/i, '') : null;

    try {
      const session = await refreshSession(staleToken);
      config.headers.Authorization = `Bearer ${session.accessToken}`;
      return API(config);
    } catch (refreshError) {
      if (refreshError instanceof SessionExpiredError) {
        clearSession({ reason: 'expired' });
      }
      return Promise.reject(error);
    }
  }
);

// ---------------------------------------------------------------------------
// Error helpers
// ---------------------------------------------------------------------------

/** Human-readable message for an axios error, using the API envelope when present. */
export const getErrorMessage = (err, fallback = 'Something went wrong. Please try again.') => {
  const data = err?.response?.data;
  if (err?.response?.status === 429 || data?.code === 'RATE_LIMITED') {
    return data?.message || 'Too many requests. Please wait a moment and try again.';
  }
  if (data?.message) return data.message;
  if (err?.code === 'ECONNABORTED') return 'The request timed out. Please try again.';
  if (err && !err.response && err.request) return 'Cannot reach the server. Check your connection.';
  return fallback;
};

/** Field-level validation errors from a 400 response: [{ field, message }]. */
export const getFieldErrors = (err) => {
  const errors = err?.response?.data?.errors;
  return Array.isArray(errors) ? errors.filter((e) => e && typeof e.field === 'string') : [];
};

/**
 * Push server-side field errors into a react-hook-form instance. Returns true when
 * at least one error matched a known field.
 */
export const applyFieldErrors = (err, setError, knownFields) => {
  let applied = false;
  getFieldErrors(err).forEach(({ field, message }) => {
    if (knownFields.includes(field)) {
      setError(field, { type: 'server', message });
      applied = true;
    }
  });
  return applied;
};

/** RFC 4122 v4 id for Idempotency-Key headers (crypto.randomUUID needs a secure context). */
export const newIdempotencyKey = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

export default API;
