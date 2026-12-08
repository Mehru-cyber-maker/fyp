import { api, esc, $, toast } from "./api.js";

export const crypto = {
  mount(root, ctx) {
    root.innerHTML = `<div class="grid g2" style="margin-top:4px"><div class="card"><h2>Link sessions</h2><p class="muted" id="cap"></p><div id="sess"></div></div>
      <div class="card"><h2>Mosca's inequality</h2><div class="row"><label>Secrecy years X<input type="number" id="x" value="10" min="0" max="100"></label><label>Migration years Y<input type="number" id="y" value="5" min="0" max="100"></label><label>Years to quantum computer Z<input type="number" id="z" value="15" min="0" max="100"></label></div><p id="mo"></p>
      <p class="muted">Z is your own assumption, not a prediction.</p></div>
      <div class="card" style="grid-column:1/-1"><h2>Benchmark (this host)</h2><button class="btn" id="bm">Run benchmark</button> <span class="muted">admin only; pure-Python PQC is slow by design</span><div id="bt"></div></div></div>`;
    const load = async () => {
      const s = await api("/crypto/status");
      $("#cap", root).textContent = `KEM ${s.capabilities.kem} · signatures ${s.signer} (${s.signature_bytes} bytes) · ${s.capabilities.implementation}`;
      $("#sess", root).innerHTML = `<table><thead><tr><th>Aircraft</th><th>Algorithm</th><th>Gen</th><th>Handshake</th><th></th></tr></thead><tbody>${s.sessions.map((r) =>
        `<tr><td>${esc(r.drone)}</td><td>${esc(r.alg)}</td><td>${r.generation}</td><td>${r.handshake_bytes} B · ${r.handshake_ms} ms</td><td><button class="btn" data-d="${esc(r.drone)}">Rekey</button></td></tr>`).join("")}</tbody></table>`;
      root.querySelectorAll("button[data-d]").forEach((b) => b.addEventListener("click", async () => { try { await api("/crypto/rekey", { body: { drone: b.dataset.d } }); toast("Rekeyed " + b.dataset.d); load(); } catch (e) { toast(e.message); } }));
    };
    const mosca = async () => { const m = await api(`/crypto/mosca?x=${$("#x", root).value}&y=${$("#y", root).value}&z=${$("#z", root).value}`);
      $("#mo", root).innerHTML = `X+Y = ${m.sum} years vs Z = ${m.z}: <span class="tag ${m.at_risk ? "bad" : "ok"}">${m.at_risk ? "already at risk" : "margin " + m.margin_years + " years"}</span>`; };
    ["x", "y", "z"].forEach((id) => $("#" + id, root).addEventListener("input", () => mosca().catch(() => {})));
    $("#bm", root).addEventListener("click", async (ev) => { ev.target.disabled = true; try { const b = await api("/crypto/benchmark");
      $("#bt", root).innerHTML = `<table><thead><tr><th>Algorithm</th><th>Kind</th><th>Public key</th><th>Ciphertext/sig</th><th>keygen ms</th><th>op1 ms</th><th>op2 ms</th><th>MAVLink frames</th></tr></thead><tbody>${b.rows.map((r) => `<tr><td>${esc(r.name)}${r.quantum_safe ? " ✓" : ""}</td><td>${esc(r.kind)}</td><td>${r.public_key}</td><td>${r.ciphertext}</td><td>${r.keygen_ms}</td><td>${esc(r.op1)} ${r.op1_ms}</td><td>${esc(r.op2)} ${r.op2_ms}</td><td>${r.mavlink_frames}</td></tr>`).join("")}</tbody></table><p class="muted">${esc(b.note)}</p>`; } catch (e) { toast(e.message); } ev.target.disabled = false; });
    load(); mosca();
    return {};
  },
};

export const anatomy = {
  async mount(root) {
    root.innerHTML = `<div class="grid g2" style="margin-top:4px"><div class="card"><h2>Drone anatomy</h2><svg id="svg" viewBox="0 0 560 340" width="100%" role="img" aria-label="Drone component map"></svg></div><div class="card" id="det"><p class="muted">Select a component.</p></div></div>`;
    const cat = await api("/catalog"), svg = $("#svg", root);
    svg.innerHTML = cat.map((c, i) => `<g class="node ${c.lab_attack ? "hit" : ""}" data-i="${i}" tabindex="0" role="button" aria-label="${esc(c.name)}"><rect x="${20 + (i % 3) * 180}" y="${15 + Math.floor(i / 3) * 80}" width="165" height="62" rx="8"/><text x="${28 + (i % 3) * 180}" y="${42 + Math.floor(i / 3) * 80}">${esc(c.name)}</text><text x="${28 + (i % 3) * 180}" y="${60 + Math.floor(i / 3) * 80}" style="opacity:.6">${c.lab_attack ? "lab attack available" : "reference only"}</text></g>`).join("");
    const pick = (i) => { const c = cat[i]; svg.querySelectorAll(".node").forEach((n) => n.classList.toggle("on", Number(n.dataset.i) === i));
      $("#det", root).innerHTML = `<h2>${esc(c.name)}</h2><p>${esc(c.role)}</p><h3>Threats</h3><ul>${c.threats.map((t) => `<li>${esc(t)}</li>`).join("")}</ul><h3>Mitigations</h3><ul>${c.mitigations.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>${c.mitre.length ? `<p class="muted">MITRE ATT&amp;CK for ICS (author-assigned, verify): ${c.mitre.map(esc).join(", ")}</p>` : ""}${c.lab_attack ? `<p>Reproducible in the lab as <span class="mono">${esc(c.lab_attack)}</span>.</p>` : ""}`; };
    svg.querySelectorAll(".node").forEach((n) => { n.addEventListener("click", () => pick(Number(n.dataset.i))); n.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") pick(Number(n.dataset.i)); }); });
    return {};
  },
};

export const audit = {
  mount(root, ctx) {
    root.innerHTML = `<div class="card" style="margin-top:4px"><h2>Audit log <span id="v" class="tag"></span></h2><div class="row"><button class="btn" id="vb">Verify chain</button>${ctx.user.role === "admin" ? `<button class="btn" id="tb">Tamper demo (on a copy)</button>` : ""}</div><p id="tm" class="muted"></p><div id="rows"></div></div>`;
    const load = async () => { const rows = await api("/audit?limit=60");
      $("#rows", root).innerHTML = `<table><thead><tr><th>#</th><th>Actor</th><th>Action</th><th>Detail</th><th>Hash</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${r.id}</td><td>${esc(r.actor)}</td><td>${esc(r.action)}</td><td class="mono">${esc(JSON.stringify(r.detail)).slice(0, 140)}</td><td class="mono">${esc(r.hash.slice(0, 12))}…</td></tr>`).join("")}</tbody></table>`; };
    const ver = async () => { const v = await api("/audit/verify"); const t = $("#v", root); t.textContent = v.ok ? `chain intact · ${v.checked} entries` : `BROKEN at #${v.broken_at}`; t.className = "tag " + (v.ok ? "ok" : "bad"); };
    $("#vb", root).addEventListener("click", ver);
    $("#tb", root)?.addEventListener("click", async () => { try { const r = await api("/audit/tamper-demo", { method: "POST" }); $("#tm", root).textContent = `Edited row #${r.copy_edited_row} in a copy: ${r.detected ? "tampering detected at #" + r.broken_at : "not detected"}. Real log still intact: ${r.real_log.ok}.`; } catch (e) { toast(e.message); } });
    load(); ver(); let n = 0;
    return { render() { if (++n % 25 === 0) { load().catch(() => {}); ver().catch(() => {}); } } };
  },
};

export const admin = {
  mount(root, ctx) {
    root.innerHTML = `<div class="grid g2" style="margin-top:4px"><div class="card"><h2>Users</h2><div id="u"></div></div><div class="card"><h2>Add user</h2><form id="f"><label>Email<input id="e" type="email" required></label><label>Password (10+ characters)<input id="p" type="password" minlength="10" required></label>
      <label>Role<select id="r"><option>analyst</option><option>operator</option><option>admin</option></select></label><button class="btn primary">Create</button></form>
      <h2 style="margin-top:16px">Your MFA</h2><button class="btn" id="mf">Set up authenticator</button><div id="mo"></div></div></div>`;
    const load = async () => { const u = await api("/users");
      $("#u", root).innerHTML = `<table><thead><tr><th>Email</th><th>Role</th><th>MFA</th><th></th></tr></thead><tbody>${u.map((x) => `<tr><td>${esc(x.email)}</td><td>${esc(x.role)}</td><td>${x.mfa ? "on" : "off"}</td><td>${x.disabled ? "disabled" : `<button class="btn" data-id="${x.id}">Disable</button>`}</td></tr>`).join("")}</tbody></table>`;
      root.querySelectorAll("button[data-id]").forEach((b) => b.addEventListener("click", async () => { try { await api(`/users/${b.dataset.id}/disable`, { method: "POST" }); load(); } catch (e) { toast(e.message); } })); };
    $("#f", root).addEventListener("submit", async (ev) => { ev.preventDefault(); try { await api("/users", { body: { email: $("#e", root).value, password: $("#p", root).value, role: $("#r", root).value } }); ev.target.reset(); load(); toast("User created"); } catch (e) { toast(e.message); } });
    $("#mf", root).addEventListener("click", async () => { const s = await api("/auth/mfa/setup", { method: "POST" });
      $("#mo", root).innerHTML = `<p>Add this key to your authenticator app, then enter a code:</p><p class="mono">${esc(s.secret)}</p><p class="mono">${esc(s.uri)}</p><div class="row"><input id="c" inputmode="numeric" maxlength="8" placeholder="123456"><button class="btn" id="ce">Enable</button></div>`;
      $("#ce", root).addEventListener("click", async () => { try { await api("/auth/mfa/enable", { body: { code: $("#c", root).value } }); toast("MFA enabled"); $("#mo", root).innerHTML = ""; } catch (e) { toast(e.message); } }); });
    load();
    return {};
  },
};
