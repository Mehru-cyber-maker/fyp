import { api, auth, $, esc, toast } from "./api.js";
import * as overview from "./overview.js";
import * as lab from "./lab.js";
import * as ops from "./ops.js";
import * as sec from "./sec.js";

const VIEWS = [
  ["overview", "Overview", overview], ["approvals", "Approvals", ops.approvals], ["incidents", "Incidents", ops.incidents], ["lab", "Red-team lab", lab],
  ["network", "Network", lab.network], ["crypto", "Crypto", sec.crypto], ["anatomy", "Anatomy", sec.anatomy], ["audit", "Audit", sec.audit],
  ["copilot", "Copilot", ops.copilot], ["admin", "Admin", sec.admin],
];
const ctx = { state: null, user: null, view: null, current: null, ws: null, versions: {} };

function setAuthed(on) { $("#login").classList.toggle("hidden", on); $("#app").classList.toggle("hidden", !on); }

async function login(ev) {
  ev.preventDefault();
  $("#loginErr").textContent = "";
  try {
    const out = await api("/auth/login", { body: { email: $("#email").value, password: $("#password").value, code: $("#code").value || null } });
    auth.set(out.token); await start();
  } catch (e) {
    if (e.status === 401 && e.data && e.data.mfa_required) { $("#codeRow").classList.remove("hidden"); $("#code").focus(); $("#loginErr").textContent = "Enter your authenticator code."; return; }
    $("#loginErr").textContent = e.message;
  }
}

function buildNav() {
  $("#nav").innerHTML = VIEWS.filter(([id]) => id !== "admin" || ctx.user.role === "admin")
    .map(([id, label]) => `<button data-v="${id}" class="${ctx.view === id ? "on" : ""}">${esc(label)}${id === "approvals" ? `<span class="badge hidden" id="qBadge"></span>` : ""}</button>`).join("");
  $("#nav").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => show(b.dataset.v)));
}

function show(id) {
  ctx.view = id; buildNav(); updateBadge();
  const mod = VIEWS.find((v) => v[0] === id)[2];
  ctx.current = null;  // old view must not receive ticks once its DOM is gone
  const host = $("#view"); host.replaceChildren();
  const box = document.createElement("div"); host.append(box);  // each view owns its box, so late async work cannot paint over the next view
  const made = mod.mount(box, ctx);
  ctx.current = made && typeof made.then !== "function" ? made : {};
  history.replaceState(null, "", "#" + id);
}

function updateBadge() {
  const b = $("#qBadge"); if (!b || !ctx.state) return;
  const n = ctx.state.queue.length; b.textContent = n; b.classList.toggle("hidden", n === 0);
}

function renderKpis() {
  const k = ctx.state.kpis;
  const items = [["Sim time", `${k.sim_time}s`], ["Attacks launched", k.attacks_launched], ["Detected", k.attacks_detected], ["Mean time to detect", k.mean_time_to_detect_s == null ? "—" : `${k.mean_time_to_detect_s}s`],
    ["Incidents", k.incidents_total], ["Awaiting approval", k.awaiting_approval], ["False positives", k.false_positives], ["Unapproved commands", k.commands_without_approval]];
  $("#kpis").innerHTML = items.map(([a, b]) => `<div class="kpi"><b>${esc(b)}</b><span>${esc(a)}</span></div>`).join("");
  $("#simClock").textContent = `· t+${k.sim_time}s`;
}

async function refreshAll() { ctx.state = await api("/state"); ctx.versions = { ...ctx.state.versions }; renderKpis(); updateBadge(); ctx.current?.render?.(); }

function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/ws?token=${encodeURIComponent(auth.token)}`);
  ctx.ws = ws;
  ws.onopen = () => { $("#conn").textContent = "live"; $("#conn").classList.add("on"); };
  ws.onclose = () => { $("#conn").textContent = "offline"; $("#conn").classList.remove("on"); if (auth.token) setTimeout(connect, 2000); };
  ws.onmessage = async (m) => {
    const t = JSON.parse(m.data); if (t.type !== "tick" || !ctx.state) return;
    Object.assign(ctx.state, { t: t.t, drones: t.drones, rogue: t.rogue, kpis: t.kpis });
    if (t.log.length) ctx.state.log = ctx.state.log.concat(t.log).slice(-200);
    for (const a of t.alerts) if (a.severity === "critical" || a.severity === "high") toast(`${a.drone}: ${a.message}`);
    renderKpis();
    const v = t.versions, old = ctx.versions;
    if (v.queue !== old.queue || v.incidents !== old.incidents || v.settings !== old.settings) {
      ctx.versions = { ...v };
      try { const s = await api("/state"); ctx.state.queue = s.queue; ctx.state.settings = s.settings; } catch { /* next tick retries */ }
      updateBadge(); ctx.current?.refresh?.();
    }
    ctx.current?.render?.();
  };
}

async function start() {
  try { ctx.user = await api("/auth/me"); } catch { auth.set(null); setAuthed(false); return; }
  $("#whoami").textContent = `${ctx.user.email} · ${ctx.user.role}`;
  setAuthed(true); await refreshAll();
  const want = location.hash.slice(1);
  show(VIEWS.some((v) => v[0] === want) ? want : "overview"); connect();
}

$("#loginForm").addEventListener("submit", login);
$("#logout").addEventListener("click", () => { auth.set(null); ctx.ws?.close(); location.reload(); });
window.addEventListener("resize", () => ctx.current?.render?.());
if (auth.token) start(); else setAuthed(false);
