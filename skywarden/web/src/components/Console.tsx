"use client";
import { useCallback, useEffect, useState } from "react";
import { engine, openSocket, type Incident, type State } from "@/lib/engine";
import { AirspaceMap } from "./AirspaceMap";
import { track } from "./PostHogProvider";
import { Admin, Anatomy, Audit, Crypto, Incidents, Network } from "./Views";

const ATTACKS: [string, string][] = [["gps_drift", "GPS slow drift"], ["gps_jump", "GPS sudden jump"], ["jam", "Control-link jamming"], ["flood", "Telemetry flood"],
  ["cmd_inject", "Forged command"], ["replay", "Replay captured command"], ["param_tamper", "Parameter tamper"], ["rogue_drone", "Rogue node on mesh"]];
type Tab = "overview" | "approvals" | "incidents" | "lab" | "network" | "crypto" | "anatomy" | "audit" | "copilot" | "admin";

export function Console({ role, plan }: { role: string; plan: string }) {
  const [s, setS] = useState<State | null>(null);
  const [live, setLive] = useState(false);
  const [tab, setTab] = useState<Tab>("overview");
  const [toast, setToast] = useState("");
  const [err, setErr] = useState("");
  const canAct = role === "admin" || role === "operator";
  const say = (m: string) => { setToast(m); setTimeout(() => setToast(""), 4500); };

  const reload = useCallback(async () => { try { setS(await engine<State>("/state")); setErr(""); } catch (e) { setErr((e as Error).message); } }, []);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    let stop: (() => void) | undefined, versions: Record<string, number> = {}, cancelled = false;
    openSocket((m) => {
      if (m.type !== "tick") return;
      setS((p) => (p ? { ...p, t: m.t, drones: m.drones, rogue: m.rogue, kpis: m.kpis, log: m.log.length ? [...p.log, ...m.log].slice(-120) : p.log } : p));
      for (const a of m.alerts) if (a.severity === "critical" || a.severity === "high") say(`${a.drone}: ${a.message}`);
      if (m.versions.queue !== versions.queue || m.versions.settings !== versions.settings) { versions = m.versions; void reload(); }
    }, setLive).then((close) => { if (cancelled) close(); else stop = close; });
    return () => { cancelled = true; stop?.(); };
  }, [reload]);

  if (!s) return <div className="grid"><div className="card">{err ? <>Cannot reach the engine: {err}</> : "Connecting to the engine…"}</div></div>;
  const k = s.kpis;
  const kp: [string, string | number | null][] = [["Sim time", `${k.sim_time}s`], ["Attacks launched", k.attacks_launched], ["Detected", k.attacks_detected], ["Mean time to detect", k.mean_time_to_detect_s == null ? "—" : `${k.mean_time_to_detect_s}s`],
    ["Incidents", k.incidents_total], ["Awaiting approval", k.awaiting_approval], ["False positives", k.false_positives], ["Unapproved commands", k.commands_without_approval]];

  async function decide(i: Incident, verb: "approve" | "deny") {
    try { const r = await engine<{ status: string }>(`/incidents/${i.id}/${verb}`, {}); track(`incident_${verb}`, { id: i.id }); say(`${i.id}: ${r.status}`); } catch (e) { say((e as Error).message); }
    await reload();
  }
  async function act(fn: () => Promise<unknown>, ok: string) { try { await fn(); say(ok); } catch (e) { say((e as Error).message); } await reload(); }

  return (
    <>
      <div className="kpis">{kp.map(([a, b]) => <div className="kpi" key={a}><b>{b ?? "—"}</b><span>{a}</span></div>)}</div>
      <div className="tabs" role="tablist">
        {(["overview", "approvals", "incidents", "lab", "network", "crypto", "anatomy", "audit", "copilot", ...(role === "admin" ? ["admin"] : [])] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
            {t[0].toUpperCase() + t.slice(1)}{t === "approvals" && s.queue.length ? ` (${s.queue.length})` : ""}
          </button>))}
        <span className="muted" style={{ marginLeft: "auto" }}>{live ? "● live" : "○ reconnecting"}</span>
      </div>

      {tab === "overview" && (
        <div className="grid g2">
          <div className="card"><h2>Airspace</h2><AirspaceMap s={s} /></div>
          <div className="card"><h2>Mission log</h2><div className="log">{s.log.slice(-40).map((l) => <div key={l.seq} className={l.level}>[{l.t.toFixed(0)}s] <b>{l.role}</b> {l.tool} — {l.detail}</div>)}</div></div>
          <div className="card" style={{ gridColumn: "1/-1" }}><h2>Fleet</h2>
            <table><thead><tr><th>Aircraft</th><th>Status</th><th>Mode</th><th>Nav</th><th>Battery</th><th>Residual</th><th>Anomaly</th><th>Link</th></tr></thead>
              <tbody>{s.drones.map((d) => <tr key={d.id}><td>{d.id}</td><td><span className={`tag ${d.status}`}>{d.status}</span></td><td>{d.mode}</td><td>{d.nav_mode}</td><td>{d.battery.toFixed(0)}%</td><td>{d.residual.toFixed(1)} m</td><td>{d.anomaly.toFixed(2)}</td><td>{d.session?.alg ?? "—"}</td></tr>)}</tbody></table></div>
        </div>)}

      {tab === "approvals" && (
        <div className="grid"><div className="card"><h2>Waiting for a human decision</h2>
          {s.queue.length === 0 && <p className="muted">Nothing is waiting. Aircraft-bound commands are never sent without an approver.</p>}
          {s.queue.map((i) => (
            <div className="inc" key={i.id}><b>{i.id}</b> · {i.category_name} on {i.drone} · {Math.round(i.confidence * 100)}% · <span className="tag attack">{i.severity}</span>
              <div className="muted">{i.technique}</div><p>{i.proposal.reason}</p>
              <div style={{ fontFamily: "monospace" }}>{i.proposal.commands.map((c, n) => <div key={n}>{c.kind} {Object.keys(c.params).length ? JSON.stringify(c.params) : ""} → {c.drone}</div>)}</div>
              {i.evidence.map((e, n) => <div key={n}>• [{e.family}] {e.message}</div>)}
              <div className="row" style={{ marginTop: 8 }}>
                <button className="btn good" disabled={!canAct} onClick={() => decide(i, "approve")}>Approve and sign</button>
                <button className="btn" disabled={!canAct} onClick={() => decide(i, "deny")}>Decline</button></div></div>))}
          {!canAct && <p className="muted">Your role ({role}) can read but not approve. Pro accounts are made operators after checkout; sign in again to refresh your role.</p>}
        </div></div>)}

      {tab === "lab" && <Lab s={s} canAct={canAct} plan={plan} act={act} />}
      {tab === "incidents" && <Incidents />}
      {tab === "network" && <Network />}
      {tab === "crypto" && <Crypto canRekey={canAct} isAdmin={role === "admin"} />}
      {tab === "anatomy" && <Anatomy />}
      {tab === "audit" && <Audit isAdmin={role === "admin"} />}
      {tab === "admin" && role === "admin" && <Admin />}
      {tab === "copilot" && <Copilot />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </>
  );
}

function Lab({ s, canAct, plan, act }: { s: State; canAct: boolean; plan: string; act: (f: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const [kind, setKind] = useState("gps_drift");
  const [drone, setDrone] = useState("UAV-01");
  if (!canAct) return <div className="grid"><div className="card"><h2>Red-team lab</h2><p>The lab needs the operator role. {plan === "free" ? "Upgrade to Pro from the top bar." : "Sign in again if you just upgraded."}</p></div></div>;
  const set = (patch: Record<string, unknown>) => act(() => engine("/lab/settings", patch), "Updated");
  return (
    <div className="grid g2">
      <div className="card"><h2>Inject attack <span className="tag rtl">simulation only</span></h2>
        <div className="row"><select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Attack">{ATTACKS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <select value={drone} onChange={(e) => setDrone(e.target.value)} aria-label="Target">{s.drones.map((d) => <option key={d.id}>{d.id}</option>)}</select>
          <button className="btn bad" onClick={() => act(() => engine("/lab/attack", { kind, drone }), "Launched")}>Launch</button>
          <button className="btn" onClick={() => act(() => engine("/lab/clear", {}), "Cleared")}>Clear all</button></div></div>
      <div className="card"><h2>Defence switches</h2>
        <label><input type="checkbox" checked={s.settings.signing_enforced} onChange={(e) => set({ signing_enforced: e.target.checked })} style={{ width: "auto" }} /> Enforce command signatures</label>
        <label><input type="checkbox" checked={s.settings.replay_guard} onChange={(e) => set({ replay_guard: e.target.checked })} style={{ width: "auto" }} /> Replay guard</label>
        <label><input type="checkbox" checked={s.settings.show_truth} onChange={(e) => set({ show_truth: e.target.checked })} style={{ width: "auto" }} /> Show ground truth</label></div>
    </div>);
}

function Copilot() {
  const [q, setQ] = useState(""); const [lines, setLines] = useState<{ me: boolean; text: string }[]>([]);
  async function ask(e: React.FormEvent) {
    e.preventDefault(); const text = q; setQ(""); setLines((l) => [...l, { me: true, text }]);
    try { const r = await engine<{ answer: string; source: string }>("/copilot", { question: text }); setLines((l) => [...l, { me: false, text: `${r.answer} (${r.source})` }]); }
    catch (er) { setLines((l) => [...l, { me: false, text: (er as Error).message }]); }
  }
  return <div className="grid"><div className="card"><h2>Operator copilot</h2>
    {lines.map((l, i) => <p key={i} style={{ color: l.me ? "var(--acc)" : undefined }}>{l.me ? "You: " : ""}{l.text}</p>)}
    <form className="row" onSubmit={ask}><input value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} required placeholder="Ask about status, the queue, UAV-03…" style={{ minWidth: 260 }} /><button className="btn primary">Ask</button></form></div></div>;
}
