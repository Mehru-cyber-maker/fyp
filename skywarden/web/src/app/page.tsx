import Link from "next/link";

export default function Landing() {
  return (
    <main className="wrap">
      <div className="hero">
        <p className="muted">Simulation-first drone security</p>
        <h1>Catch GPS spoofing and forged commands. Keep a human in charge.</h1>
        <p className="muted" style={{ maxWidth: 640 }}>
          SkyWarden compares each aircraft against an inertial twin, checks command signatures and replay, and queues every aircraft-bound
          command for a named operator to approve. Sessions use X25519 + ML-KEM-768 and commands are signed with ML-DSA-65.
        </p>
        <p><Link className="btn primary" href="/login">Open the console</Link></p>
      </div>
      <div className="cols">
        <section className="card"><h2>Twin-based detection</h2><p className="muted">A CUSUM detector on the gap between reported and dead-reckoned position catches slow drift that thresholds miss.</p></section>
        <section className="card"><h2>Approval gate</h2><p className="muted">The gateway refuses SET_MODE, PARAM_SET and NAV_INS without a human approver, and every decision lands in a hash-chained audit log.</p></section>
        <section className="card"><h2>Red-team lab</h2><p className="muted">Eight simulated attacks with per-detector latency, plus switches to watch an attack succeed and then get blocked.</p></section>
      </div>
      <p className="muted">All flight and attacks are simulated. No real aircraft or radio is involved.</p>
    </main>
  );
}
