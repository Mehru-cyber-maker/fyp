import { api, esc, $, toast, fmt } from "./api.js";

const ATTACKS = [["gps_drift", "GPS slow drift"], ["gps_jump", "GPS sudden jump"], ["jam", "Control-link jamming"], ["flood", "Telemetry flood"],
  ["cmd_inject", "Forged command (spoofed sender)"], ["replay", "Replay captured command"], ["param_tamper", "Parameter tamper (FENCE_ENABLE=0)"], ["rogue_drone", "Rogue node on mesh"]];

export function mount(root, ctx) {
  const S = () => ctx.state.settings;
  root.innerHTML = `<div class="grid g3" style="margin-top:4px">
    <div class="card"><h2>Inject attack <span class="tag warn">simulation only</span></h2>
      <label>Attack<select id="kind">${ATTACKS.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join("")}</select></label>
      <label>Target<select id="drone">${ctx.state.drones.map((d) => `<option>${esc(d.id)}</option>`).join("")}</select></label>
      <div class="row"><button class="btn bad" id="go">Launch</button><button class="btn" id="clear">Clear all attacks</button></div>
      <p class="muted">Nothing leaves this process: attacks act on the built-in simulator only.</p></div>
    <div class="card"><h2>Defence switches</h2>
      <label class="toggle"><input type="checkbox" id="sig"> Enforce command signatures</label>
      <label class="toggle"><input type="checkbox" id="rep"> Replay guard (age and counter)</label>
      <label class="toggle"><input type="checkbox" id="auto"> Automatic red team</label>
      <label class="toggle"><input type="checkbox" id="truth"> Show ground truth on map</label>
      <label>Sim speed<select id="speed"><option>1</option><option>4</option><option>10</option></select></label>
      <p class="muted">Turn signing or the replay guard off, launch the matching attack, and the command succeeds; turn it back on and it is rejected.</p></div>
    <div class="card" style="grid-column:1/-1"><h2>Detection results</h2><div id="res"></div></div></div>`;
  const sync = () => { const s = S(); $("#sig", root).checked = s.signing_enforced; $("#rep", root).checked = s.replay_guard; $("#auto", root).checked = s.auto_redteam; $("#truth", root).checked = s.show_truth; $("#speed", root).value = String(s.speed); };
  const patch = async (body) => { try { ctx.state.settings = await api("/lab/settings", { body }); sync(); } catch (e) { toast(e.message); sync(); } };
  for (const [id, key] of [["sig", "signing_enforced"], ["rep", "replay_guard"], ["auto", "auto_redteam"], ["truth", "show_truth"]]) $("#" + id, root).addEventListener("change", (e) => patch({ [key]: e.target.checked }));
  $("#speed", root).addEventListener("change", (e) => patch({ speed: Number(e.target.value) }));
  $("#go", root).addEventListener("click", async () => { try { const r = await api("/lab/attack", { body: { kind: $("#kind", root).value, drone: $("#drone", root).value } }); toast("Launched: " + r.label); } catch (e) { toast(e.message); } });
  $("#clear", root).addEventListener("click", async () => { try { await api("/lab/clear", { body: {} }); toast("Attacks cleared"); } catch (e) { toast(e.message); } });
  const results = async () => {
    const r = await api("/lab/results"), fams = ["rules", "twin", "crypto", "net", "ml"];
    $("#res", root).innerHTML = r.results.length ? `<table><thead><tr><th>Attack</th><th>Target</th>${fams.map((f) => `<th>${f}</th>`).join("")}</tr></thead><tbody>${r.results.map((a) =>
      `<tr><td>${esc(a.attack)}</td><td>${esc(a.drone)}</td>${fams.map((f) => `<td>${a.latency[f] == null ? "—" : fmt.s(a.latency[f])}</td>`).join("")}</tr>`).join("")}</tbody></table><p class="muted">Seconds from launch to first alert per detector family. — means that family never fired for this attack.</p>` : `<p class="muted">No attacks launched yet.</p>`;
  };
  sync(); results(); let n = 0;
  return { render() { if (++n % 10 === 0) results().catch(() => {}); }, refresh() { sync(); results().catch(() => {}); } };
}

export const network = {
  mount(root) {
    root.innerHTML = `<div class="grid g2" style="margin-top:4px"><div class="card"><h2>Devices on the link network</h2><div id="dev"></div></div><div class="card"><h2>Packet tap</h2><div class="log" id="pk"></div></div></div>`;
    const load = async () => {
      const n = await api("/network");
      $("#dev", root).innerHTML = `<table><thead><tr><th>IP</th><th>MAC</th><th>Label</th><th>Allowed</th><th></th></tr></thead><tbody>${n.devices.map((d) =>
        `<tr><td>${esc(d.ip)}</td><td class="mono">${esc(d.mac)}</td><td>${esc(d.label)}</td><td><span class="tag ${d.allowed ? "ok" : "bad"}">${d.allowed ? "yes" : "unknown"}</span></td><td>${n.blocked.includes(d.ip) ? "blocked" : ""}</td></tr>`).join("")}</tbody></table>`;
      $("#pk", root).innerHTML = n.packets.map((p) => `<div class="${p.flag ? "hot" : ""}">[${p.t.toFixed(0)}s] ${esc(p.text)}</div>`).join("");
    };
    load(); let i = 0;
    return { render() { if (++i % 10 === 0) load().catch(() => {}); } };
  },
};
