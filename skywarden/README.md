# SkyWarden

A full-stack drone fleet defence console. It merges the earlier prototypes (Kestrel-Q, TwinGuard, SkyWarden Agent Desk, Drone Anatomy, SkyGuard C2) into one working app with a real back end.

**Everything that flies, gets attacked or is jammed here is a deterministic software simulation.** There is no radio, no real aircraft and no network attack code. The detection, approval, signing, audit and API layers are real code.

## What it does

| Area | What is real |
|---|---|
| Detection | Inertial-twin CUSUM against GPS spoofing, commanded-state twin, configuration twin, signature and replay checks, network sensor, robust z-score anomaly. Five detector families report separately. |
| Response | Incident pipeline with software roles (sentinel, analyst, responder, forensics, crypto, chief), confidence score, MITRE ATT&CK for ICS tag, SHA3-256 evidence seal. |
| Safety rule | Aircraft-bound commands (SET_MODE, PARAM_SET, NAV_INS, RESTORE_PARAMS) **cannot be sent without a named human approver**. This is enforced in the gateway code and covered by tests. |
| Crypto | Session key from X25519 + ML-KEM-768 through HKDF, frames in AES-256-GCM, commands signed with ML-DSA-65 (Ed25519 if the library is missing). |
| Platform | FastAPI, SQLite, WebSocket stream, scrypt passwords, HMAC tokens, optional TOTP MFA, roles (admin, operator, analyst), login throttle, hash-chained audit log. |
| Lab | Eight attack types, switches for signature enforcement and the replay guard so you can watch an attack succeed and then get blocked, per-detector latency table. |
| UI | Overview map with no-fly zone and twin marker, approvals, incidents and reports, lab, network, crypto (handshake table, benchmark, Mosca), anatomy, audit, copilot, admin. No CDN, no build step. |

## Two ways to run it

- **Standalone** (below): the engine serves its own UI in `frontend/`. No accounts or third-party services needed.
- **Production stack**: `web/` is a Next.js app (Supabase Auth + Postgres via Prisma, Stripe, Resend, PostHog, Sentry, Search Console) that talks to the engine on Railway. See `docs/DEPLOY.md` and `PROMPTS_STACK.md`.

## Run

```bash
pip install -r backend/requirements.txt
cd backend && python -m app          # http://127.0.0.1:8000
```

First start creates `data/initial_credentials.txt` with random passwords for `admin@`, `operator@` and `analyst@skywarden.local`. Set `SW_DEMO_PASSWORD` for a fixed one while experimenting. Docker: `docker compose up --build`.

Tests: `cd backend && python -m pytest -q`. Settings are in `.env.example`.

## Demo script (2 minutes)

1. Sign in as operator. Open **Red-team lab**, launch *GPS slow drift* on UAV-02.
2. Within about 15 simulated seconds an incident appears in **Approvals**. Read the evidence, press *Approve and sign*.
3. Back in the lab, turn **Enforce command signatures** off, launch *Forged command*: the aircraft changes mode. Turn it on and repeat: rejected. Same idea for *Replay* and the replay guard.
4. **Audit** → *Verify chain*, and (admin) *Tamper demo*, which edits a copy of the log and shows the break is found.

## Honest limits

- The PQC libraries (`kyber-py`, `dilithium-py`) are pure Python, not constant-time and not audited. Treat them as a demonstration.
- MITRE technique IDs are author-assigned. Check them against the current ATT&CK for ICS matrix before citing.
- The detector thresholds are tuned on this simulator; real sensors need re-tuning and false-positive testing on recorded flights.
- The copilot works from rules. The optional Claude path (set `ANTHROPIC_API_KEY`) is written but was not run without a key.
- The real DroneNet Sentinel site was not available in this repository, so it was not ported. See `docs/SOURCES.md`.

- The `web/` app type-checks and builds, and its public routes and webhook signature check were smoke-tested locally. Sign-in, Stripe, Resend, PostHog and Sentry were **not** exercised because they need live keys.
