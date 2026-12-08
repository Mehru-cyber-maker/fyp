import { api, esc, $, toast } from "./api.js";

function cmdText(c) { return `${c.kind}${c.params && Object.keys(c.params).length ? " " + JSON.stringify(c.params) : ""} → ${c.drone}`; }

export const approvals = {
  mount(root, ctx) {
    const canApprove = ["admin", "operator"].includes(ctx.user.role);
    const draw = () => {
      const q = ctx.state.queue;
      root.innerHTML = `<div class="card" style="margin-top:4px"><h2>Waiting for a human decision</h2>${q.length ? q.map((i) => `<div class="inc"><b>${esc(i.id)}</b> · ${esc(i.category_name)} on ${esc(i.drone)} · confidence ${Math.round(i.confidence * 100)}% · <span class="tag ${i.severity === "critical" ? "bad" : "warn"}">${esc(i.severity)}</span>
        <div class="muted">${esc(i.technique || "")}</div><p>${esc(i.proposal.reason)}</p><div class="mono">${i.proposal.commands.map((c) => esc(cmdText(c))).join("<br>")}</div>
        <h3>Evidence</h3>${i.evidence.map((e) => `<div>• [${esc(e.family)}] ${esc(e.message)}</div>`).join("")}
        <div class="row" style="margin-top:8px"><button class="btn good" data-a="approve" data-id="${esc(i.id)}" ${canApprove ? "" : "disabled"}>Approve and sign</button><button class="btn" data-a="deny" data-id="${esc(i.id)}" ${canApprove ? "" : "disabled"}>Decline</button></div></div>`).join("") : `<p class="muted">Nothing is waiting. Aircraft-bound commands are never sent without your approval.</p>`}
        ${canApprove ? "" : `<p class="muted">Your role (${esc(ctx.user.role)}) can read but not approve.</p>`}</div>`;
      root.querySelectorAll("button[data-a]").forEach((b) => b.addEventListener("click", async () => {
        b.disabled = true;
        try { const r = await api(`/incidents/${b.dataset.id}/${b.dataset.a}`, { method: "POST" }); toast(`${r.incident}: ${r.status}`); }
        catch (e) { toast(e.message); }
        ctx.state.queue = await api("/queue"); draw();
      }));
    };
    draw();
    return { refresh: draw };
  },
};

export const incidents = {
  mount(root) {
    root.innerHTML = `<div class="card" style="margin-top:4px"><h2>Incidents</h2><div id="tbl"></div></div><div class="card" style="margin-top:12px"><h2>Report</h2><pre class="mono" id="rep" style="white-space:pre-wrap">Select an incident.</pre></div>`;
    const load = async () => {
      const rows = await api("/incidents");
      $("#tbl", root).innerHTML = `<table><thead><tr><th>ID</th><th>Aircraft</th><th>Category</th><th>Status</th><th>Confidence</th><th>Severity</th><th></th></tr></thead><tbody>${rows.map((r) =>
        `<tr><td>${esc(r.id)}</td><td>${esc(r.drone)}</td><td>${esc(r.category)}</td><td>${esc(r.status)}</td><td>${Math.round(r.confidence * 100)}%</td><td>${esc(r.severity)}</td><td><button class="btn" data-id="${esc(r.id)}">Report</button></td></tr>`).join("")}</tbody></table>`;
      root.querySelectorAll("button[data-id]").forEach((b) => b.addEventListener("click", async () => { $("#rep", root).textContent = await api(`/incidents/${b.dataset.id}/report`); }));
    };
    load();
    return { refresh: () => load().catch(() => {}) };
  },
};

export const copilot = {
  mount(root) {
    root.innerHTML = `<div class="card" style="margin-top:4px"><h2>Operator copilot</h2><div class="chat" id="chat"><p class="muted">Ask about fleet status, the approval queue, a specific aircraft (UAV-03), GPS spoofing, replay or the crypto. It can read state; it cannot send commands.</p></div>
      <form class="row" id="f" style="margin-top:8px"><input id="q" maxlength="500" placeholder="Ask a question" style="min-width:260px" required><button class="btn primary">Ask</button></form></div>`;
    $("#f", root).addEventListener("submit", async (ev) => {
      ev.preventDefault(); const q = $("#q", root).value; $("#q", root).value = "";
      const chat = $("#chat", root); chat.insertAdjacentHTML("beforeend", `<p class="me">You: ${esc(q)}</p>`);
      try { const r = await api("/copilot", { body: { question: q } }); chat.insertAdjacentHTML("beforeend", `<p>${esc(r.answer)} <span class="muted">(${esc(r.source)})</span></p>`); } catch (e) { chat.insertAdjacentHTML("beforeend", `<p class="err">${esc(e.message)}</p>`); }
      chat.scrollTop = chat.scrollHeight;
    });
    return {};
  },
};
