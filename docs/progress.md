# Progress

## Environment check (cloud container, 2026-12-03)
| Item | Status |
|---|---|
| Python 3.11 | present (`python3.11`); default `python3` is 3.13 — pin 3.11 via `.python-version` / uv |
| Node | v22 installed; project pins 20 LTS via `.nvmrc` (22 is fine for dev) |
| make, git, uv, pnpm, npm | present |
| Docker CLI + compose v5 | present; daemon NOT running here (no /var/run/docker.sock) — compose files can be written but not started in this container |
| PX4 SITL | not available in this container (needs host/own container) |

## Phase checklist
- [ ] 0 Environment (partial: tools checked; SITL heartbeat needs the developer machine)
- [ ] 1 Workspace + contracts
- [ ] 2 Requirements
- [ ] 3a sensor  [ ] 3b attacks  [ ] 3c ML
- [ ] 4 backend  [ ] 5 agent  [ ] 6 guardrails  [ ] 7 e2e
- [ ] 8a web foundation  [ ] 8b live airspace  [ ] 8c graph/alerts/agent/replay  [ ] 8d anatomy
- [ ] 9 improve  [ ] 10 demo/report

## Notes
- Repo contained only an empty placeholder file `Damn-Vulnerable-Drone-master` (left untouched).
- `docs/drone-anatomy.md` (referenced by Phase 8d / ADR-0002) is not in the repo yet; Phase 8d is blocked until it is supplied.

## JobConnect (separate project in `jobconnect/`, added 2026-12-07)
Built from `JobConnect_Full_Stack_Project_Documentation.zip` (not part of DroneNet Sentinel; kept in its own folder).
Status: server 21/21 API tests pass on PostgreSQL 16; client builds, 2 unit tests pass; browser walkthrough (register, resume upload,
apply, employer status change, admin approval, 380px layout) passed. See `jobconnect/README.md` for deviations from the docs.
