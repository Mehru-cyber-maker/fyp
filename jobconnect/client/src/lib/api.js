const BASE = import.meta.env.VITE_API_URL || '/api/v1';

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status; this.code = code; this.details = details || {};
  }
}

let accessToken = null;
let onAuthLost = () => {};
export const setAccessToken = (t) => { accessToken = t; };
export const setAuthLostHandler = (fn) => { onAuthLost = fn; };

let refreshing = null;
async function refresh() {
  refreshing ??= fetch(`${BASE}/auth/refresh`, { method: 'POST', credentials: 'include' })
    .then(async (r) => {
      if (!r.ok) return null;
      const j = await r.json();
      accessToken = j.data.accessToken;
      return j.data;
    })
    .catch(() => null)
    .finally(() => { refreshing = null; });
  return refreshing;
}
export { refresh as refreshSession };

export async function api(path, { method = 'GET', body, query, form, auth = true, raw = false } = {}, retry = true) {
  const qs = query ? '?' + new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString() : '';
  const headers = {};
  if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(`${BASE}${path}${qs}`, { method, headers, credentials: 'include', body: form ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection and try again.');
  }
  if (res.status === 401 && auth && retry && path !== '/auth/login') {
    const s = await refresh();
    if (s) return api(path, { method, body, query, form, auth, raw }, false);
    accessToken = null; onAuthLost();
  }
  if (raw) return res;
  if (res.status === 204) return null;
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON error page */ }
  if (!res.ok) throw new ApiError(res.status, json?.error?.code || 'ERROR', json?.message || `Request failed (${res.status})`, json?.error?.details);
  return json?.data ?? null;
}

// Authenticated file download (the API requires the Bearer token, so a plain <a href> would not work).
export async function downloadFile(path, filename) {
  const res = await api(path, { raw: true });
  if (!res.ok) throw new ApiError(res.status, 'DOWNLOAD_FAILED', 'Could not download the file');
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}
