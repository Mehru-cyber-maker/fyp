export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
let token = null;
try { token = sessionStorage.getItem("sw_token"); } catch { /* storage blocked */ }
export const auth = {
  get token() { return token; },
  set(t) { token = t; try { t ? sessionStorage.setItem("sw_token", t) : sessionStorage.removeItem("sw_token"); } catch { /* ignore */ } },
};
export async function api(path, opts = {}) {
  const res = await fetch("/api" + path, {
    method: opts.method || (opts.body ? "POST" : "GET"),
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const ct = res.headers.get("content-type") || "";
  const data = ct.includes("json") ? await res.json() : await res.text();
  if (!res.ok) {
    const err = new Error((data && data.detail) || res.statusText);
    err.status = res.status; err.data = data;
    throw err;
  }
  return data;
}
let toastTimer;
export function toast(msg) {
  const el = $("#toast"); el.textContent = msg; el.classList.remove("hidden");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add("hidden"), 4500);
}
export const fmt = { s: (n) => (n == null ? "—" : `${n.toFixed(1)} s`), pct: (n) => `${Math.round(n * 100)}%` };
