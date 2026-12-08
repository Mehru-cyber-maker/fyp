"use client";
import { useCallback, useEffect, useState } from "react";
import { engine } from "@/lib/engine";

function useLoad<T>(path: string, every?: number) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => { try { setData(await engine<T>(path)); setErr(""); } catch (e) { setErr((e as Error).message); } }, [path]);
  useEffect(() => { void load(); if (!every) return; const t = setInterval(load, every); return () => clearInterval(t); }, [load, every]);
  return { data, err, reload: load };
}
const Card = ({ title, children }: { title: string; children: React.ReactNode }) => <div className="card"><h2>{title}</h2>{children}</div>;
const Err = ({ e }: { e: string }) => (e ? <p style={{ color: "var(--bad)" }} role="alert">{e}</p> : null);

type Inc = { id: string; drone: string; category: string; status: string; confidence: number; severity: string };
export function Incidents() {
  const { data, err } = useLoad<Inc[]>("/incidents", 5000);
  const [report, setReport] = useState("");
  async function open(id: string) { try { setReport(await engine<string>(`/incidents/${id}/report`)); } catch (e) { setReport((e as Error).message); } }
  return (
    <div className="grid"><Card title="Incidents"><Err e={err} />
      {data && !data.length && <p className="muted">No incidents yet.</p>}
      {data && data.length > 0 && <table><thead><tr><th>ID</th><th>Aircraft</th><th>Category</th><th>Status</th><th>Confidence</th><th>Severity</th><th /></tr></thead>
        <tbody>{data.map((r) => <tr key={r.id}><td>{r.id}</td><td>{r.drone}</td><td>{r.category}</td><td>{r.status}</td><td>{Math.round(r.confidence * 100)}%</td><td>{r.severity}</td><td><button className="btn" onClick={() => open(r.id)}>Report</button></td></tr>)}</tbody></table>}
    </Card>{report && <Card title="Report"><pre style={{ whiteSpace: "pre-wrap", margin: 0 }}>{report}</pre></Card>}</div>);
}

type Net = { devices: { ip: string; mac: string; label: string; allowed: boolean }[]; packets: { t: number; text: string; flag: boolean }[]; blocked: string[] };
export function Network() {
  const { data, err } = useLoad<Net>("/network", 2000);
  return (
    <div className="grid g2"><Card title="Devices on the link network"><Err e={err} />
      <table><thead><tr><th>IP</th><th>MAC</th><th>Label</th><th>Allowed</th><th /></tr></thead><tbody>{data?.devices.map((d) => <tr key={d.ip}><td>{d.ip}</td><td>{d.mac}</td><td>{d.label}</td>
        <td><span className={`tag ${d.allowed ? "ok" : "attack"}`}>{d.allowed ? "yes" : "unknown"}</span></td><td>{data.blocked.includes(d.ip) ? "blocked" : ""}</td></tr>)}</tbody></table></Card>
      <Card title="Packet tap"><div className="log">{data?.packets.map((p, i) => <div key={i} className={p.flag ? "hot" : ""}>[{p.t.toFixed(0)}s] {p.text}</div>)}</div></Card></div>);
}

type Sess = { drone: string; alg: string; generation: number; handshake_bytes: number; handshake_ms: number };
type Cry = { capabilities: { kem: string; implementation: string }; signer: string; signature_bytes: number; sessions: Sess[] };
type Bench = { rows: { name: string; kind: string; quantum_safe: boolean; public_key: number; ciphertext: number; keygen_ms: number; op1: string; op1_ms: number; op2: string; op2_ms: number; mavlink_frames: number }[]; note: string };
export function Crypto({ canRekey, isAdmin }: { canRekey: boolean; isAdmin: boolean }) {
  const { data, err, reload } = useLoad<Cry>("/crypto/status");
  const [x, setX] = useState(10), [y, setY] = useState(5), [z, setZ] = useState(15);
  const [mo, setMo] = useState<{ sum: number; at_risk: boolean; margin_years: number } | null>(null);
  const [bench, setBench] = useState<Bench | null>(null), [msg, setMsg] = useState("");
  useEffect(() => { engine<typeof mo>(`/crypto/mosca?x=${x}&y=${y}&z=${z}`).then(setMo).catch(() => setMo(null)); }, [x, y, z]);
  async function rekey(d: string) { try { await engine("/crypto/rekey", { drone: d }); await reload(); } catch (e) { setMsg((e as Error).message); } }
  async function run() { setMsg("Running (pure-Python PQC is slow)…"); try { setBench(await engine<Bench>("/crypto/benchmark")); setMsg(""); } catch (e) { setMsg((e as Error).message); } }
  const num = (v: string) => Math.max(0, Math.min(100, Number(v) || 0));
  return (
    <div className="grid g2"><Card title="Link sessions"><Err e={err} />{data && <p className="muted">KEM {data.capabilities.kem} · signatures {data.signer} ({data.signature_bytes} B) · {data.capabilities.implementation}</p>}
      <table><thead><tr><th>Aircraft</th><th>Algorithm</th><th>Gen</th><th>Handshake</th><th /></tr></thead><tbody>{data?.sessions.map((s) => <tr key={s.drone}><td>{s.drone}</td><td>{s.alg}</td><td>{s.generation}</td><td>{s.handshake_bytes} B · {s.handshake_ms} ms</td>
        <td><button className="btn" disabled={!canRekey} onClick={() => rekey(s.drone)}>Rekey</button></td></tr>)}</tbody></table></Card>
      <Card title="Mosca's inequality"><div className="row"><label>Secrecy years X<input type="number" value={x} onChange={(e) => setX(num(e.target.value))} /></label><label>Migration Y<input type="number" value={y} onChange={(e) => setY(num(e.target.value))} /></label><label>Years to quantum computer Z (your assumption)<input type="number" value={z} onChange={(e) => setZ(num(e.target.value))} /></label></div>
        {mo && <p>X+Y = {mo.sum} vs Z = {z}: <span className={`tag ${mo.at_risk ? "attack" : "ok"}`}>{mo.at_risk ? "already at risk" : `margin ${mo.margin_years} years`}</span></p>}</Card>
      <div className="card" style={{ gridColumn: "1/-1" }}><h2>Benchmark (engine host)</h2><button className="btn" disabled={!isAdmin} onClick={run}>Run benchmark{isAdmin ? "" : " (admin)"}</button> <span className="muted">{msg}</span>
        {bench && <><table><thead><tr><th>Algorithm</th><th>Kind</th><th>Public key</th><th>Ciphertext/sig</th><th>keygen ms</th><th>op1 ms</th><th>op2 ms</th><th>MAVLink frames</th></tr></thead><tbody>{bench.rows.map((r) => <tr key={r.name}><td>{r.name}{r.quantum_safe ? " ✓" : ""}</td><td>{r.kind}</td><td>{r.public_key}</td><td>{r.ciphertext}</td><td>{r.keygen_ms}</td><td>{r.op1} {r.op1_ms}</td><td>{r.op2} {r.op2_ms}</td><td>{r.mavlink_frames}</td></tr>)}</tbody></table><p className="muted">{bench.note}</p></>}</div></div>);
}

type Comp = { id: string; name: string; role: string; threats: string[]; mitigations: string[]; lab_attack: string | null; mitre: string[] };
export function Anatomy() {
  const { data, err } = useLoad<Comp[]>("/catalog");
  const [sel, setSel] = useState(0);
  const c = data?.[sel];
  return (
    <div className="grid g2"><Card title="Drone anatomy"><Err e={err} />
      <div className="row">{data?.map((k, i) => <button key={k.id} className={`btn${i === sel ? " primary" : ""}`} aria-pressed={i === sel} onClick={() => setSel(i)}>{k.name}{k.lab_attack ? " ⚑" : ""}</button>)}</div>
      <p className="muted">⚑ = reproducible in the lab.</p></Card>
      <Card title={c?.name ?? "Component"}>{c && <><p>{c.role}</p><h3>Threats</h3><ul>{c.threats.map((t) => <li key={t}>{t}</li>)}</ul><h3>Mitigations</h3><ul>{c.mitigations.map((t) => <li key={t}>{t}</li>)}</ul>
        {c.mitre.length > 0 && <p className="muted">MITRE ATT&amp;CK for ICS (author-assigned, verify): {c.mitre.join(", ")}</p>}{c.lab_attack && <p>Lab attack: <code>{c.lab_attack}</code></p>}</>}</Card></div>);
}

type AuditRow = { id: number; actor: string; action: string; detail: unknown; hash: string };
export function Audit({ isAdmin }: { isAdmin: boolean }) {
  const { data, err } = useLoad<AuditRow[]>("/audit?limit=60", 8000);
  const [v, setV] = useState<{ ok: boolean; checked: number; broken_at: number | null } | null>(null), [demo, setDemo] = useState("");
  const verify = useCallback(async () => { try { setV(await engine("/audit/verify")); } catch { setV(null); } }, []);
  useEffect(() => { void verify(); }, [verify]);
  async function tamper() { try { const r = await engine<{ copy_edited_row: number; detected: boolean; broken_at?: number; real_log: { ok: boolean } }>("/audit/tamper-demo", {}); setDemo(`Edited row #${r.copy_edited_row} in a copy: ${r.detected ? `detected at #${r.broken_at}` : "not detected"}. Real log intact: ${r.real_log.ok}.`); } catch (e) { setDemo((e as Error).message); } }
  return (
    <div className="grid"><Card title="Audit log"><Err e={err} />
      <div className="row"><button className="btn" onClick={verify}>Verify chain</button>{isAdmin && <button className="btn" onClick={tamper}>Tamper demo (on a copy)</button>}
        {v && <span className={`tag ${v.ok ? "ok" : "attack"}`}>{v.ok ? `chain intact · ${v.checked} entries` : `BROKEN at #${v.broken_at}`}</span>}</div><p className="muted">{demo}</p>
      <table><thead><tr><th>#</th><th>Actor</th><th>Action</th><th>Detail</th><th>Hash</th></tr></thead><tbody>{data?.map((r) => <tr key={r.id}><td>{r.id}</td><td>{r.actor}</td><td>{r.action}</td><td style={{ fontFamily: "monospace", fontSize: 12, wordBreak: "break-all" }}>{JSON.stringify(r.detail).slice(0, 140)}</td><td style={{ fontFamily: "monospace" }}>{r.hash.slice(0, 12)}…</td></tr>)}</tbody></table></Card></div>);
}

export function Admin() {
  const [email, setEmail] = useState(""), [role, setRole] = useState("operator"), [msg, setMsg] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = await fetch("/api/admin/role", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, role }) });
    const j = await r.json(); setMsg(r.ok ? `Role set. ${j.note}` : j.error ?? "Failed");
  }
  return <div className="grid"><Card title="Set a user's role"><form onSubmit={submit} className="row"><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="user@example.com" style={{ minWidth: 260 }} />
    <select value={role} onChange={(e) => setRole(e.target.value)}><option>analyst</option><option>operator</option><option>admin</option></select><button className="btn primary">Apply</button></form><p className="muted">{msg}</p></Card></div>;
}
