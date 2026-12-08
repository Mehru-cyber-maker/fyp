import { esc, $, api } from "./api.js";

const COLORS = { ok: "#3ecf8e", attack: "#ff5c6c", rtl: "#f5b84b" };

export function drawMap(canvas, S) {
  const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth, h = Math.round(w * 0.62);
  if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); canvas.style.height = h + "px"; }
  const c = canvas.getContext("2d"); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
  const [x0, y0, x1, y1] = S.sector;
  const sx = (x) => ((x - x0) / (x1 - x0)) * w, sy = (y) => h - ((y - y0) / (y1 - y0)) * h, sc = w / (x1 - x0);
  c.strokeStyle = "rgba(141,162,192,.18)"; c.lineWidth = 1;
  for (let x = Math.ceil(x0 / 200) * 200; x < x1; x += 200) { c.beginPath(); c.moveTo(sx(x), 0); c.lineTo(sx(x), h); c.stroke(); }
  for (let y = Math.ceil(y0 / 200) * 200; y < y1; y += 200) { c.beginPath(); c.moveTo(0, sy(y)); c.lineTo(w, sy(y)); c.stroke(); }
  for (const z of S.nfz) {
    c.beginPath(); c.arc(sx(z.x), sy(z.y), z.r * sc, 0, 7); c.fillStyle = "rgba(255,92,108,.14)"; c.fill(); c.strokeStyle = "#ff5c6c"; c.setLineDash([5, 4]); c.stroke(); c.setLineDash([]);
    c.fillStyle = "#ff5c6c"; c.font = "11px system-ui"; c.fillText("no-fly zone", sx(z.x) - 28, sy(z.y) + 4);
  }
  c.fillStyle = "#5aa9ff"; c.fillRect(sx(S.home[0]) - 4, sy(S.home[1]) - 4, 8, 8);
  for (const d of S.drones) {
    c.strokeStyle = "rgba(90,169,255,.35)"; c.beginPath(); (d.path || []).forEach((p, i) => (i ? c.lineTo(sx(p[0]), sy(p[1])) : c.moveTo(sx(p[0]), sy(p[1])))); c.closePath(); c.stroke();
    if (d.true_x != null && Math.hypot(d.true_x - d.x, d.true_y - d.y) > 3) {  // ground truth shown only in demo mode
      c.strokeStyle = getComputedStyle(document.body).color; c.setLineDash([3, 3]); c.beginPath(); c.arc(sx(d.true_x), sy(d.true_y), 7, 0, 7); c.stroke(); c.setLineDash([]);
      c.beginPath(); c.moveTo(sx(d.x), sy(d.y)); c.lineTo(sx(d.true_x), sy(d.true_y)); c.stroke();
    }
    if (d.twin_x != null && Math.hypot(d.twin_x - d.x, d.twin_y - d.y) > 3) { c.strokeStyle = "#f5b84b"; c.strokeRect(sx(d.twin_x) - 4, sy(d.twin_y) - 4, 8, 8); }
    c.fillStyle = COLORS[d.status] || COLORS.ok; c.beginPath(); c.arc(sx(d.x), sy(d.y), 6, 0, 7); c.fill();
    c.fillStyle = getComputedStyle(document.body).color; c.font = "11px system-ui"; c.fillText(d.id.replace("UAV-", ""), sx(d.x) + 9, sy(d.y) + 4);
  }
  if (S.rogue && S.rogue.x != null) { c.strokeStyle = "#ff5c6c"; c.strokeRect(sx(S.rogue.x) - 6, sy(S.rogue.y) - 6, 12, 12); c.fillStyle = "#ff5c6c"; c.fillText("rogue", sx(S.rogue.x) + 9, sy(S.rogue.y)); }
}

export function fleetTable(drones) {
  return `<table><thead><tr><th>Aircraft</th><th>Status</th><th>Mode</th><th>Nav</th><th>Battery</th><th>Residual</th><th>Anomaly</th><th>Link</th></tr></thead><tbody>${drones.map((d) =>
    `<tr><td>${esc(d.id)}</td><td><span class="tag ${esc(d.status)}">${esc(d.status)}</span></td><td>${esc(d.mode)}${d.mode !== d.gcs_mode ? ` <span class="muted">(GCS ${esc(d.gcs_mode)})</span>` : ""}</td><td>${esc(d.nav_mode)}</td><td>${d.battery.toFixed(0)}%</td><td>${d.residual.toFixed(1)} m</td><td>${(d.anomaly || 0).toFixed(2)}</td><td>${esc(d.session ? d.session.alg : "—")} · ${d.rssi.toFixed(0)} dBm</td></tr>`).join("")}</tbody></table>`;
}

export function logHtml(items) {
  return items.map((l) => `<div class="${esc(l.level)}">[${l.t.toFixed(0)}s] <b>${esc(l.role)}</b> ${esc(l.tool)} — ${esc(l.detail)}</div>`).join("");
}

export function mount(root, ctx) {
  root.innerHTML = `<div class="grid g2" style="margin-top:4px"><div class="card"><h2>Airspace</h2><canvas id="map"></canvas>
    <p class="muted" style="margin:6px 0 0">Dots are what the ground station believes. White dashed ring = true position (lab view only). Amber square = inertial twin.</p></div>
    <div class="card"><h2>Mission log</h2><div class="log" id="log"></div></div></div>
    <div class="card" style="margin-top:12px"><h2>Fleet</h2><div id="fleet"></div></div>`;
  const render = () => {
    const S = ctx.state; if (!S) return;
    const map = $("#map", root); if (!map) return;
    drawMap(map, S); $("#fleet", root).innerHTML = fleetTable(S.drones);
    const log = $("#log", root), stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 8;
    log.innerHTML = logHtml(S.log); if (stick) log.scrollTop = log.scrollHeight;
  };
  render();
  return { render };
}
