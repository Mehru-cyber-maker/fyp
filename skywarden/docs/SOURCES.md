# Sources and what was reused

SkyWarden was built from the drone-related prototypes made earlier in Claude chats and Claude Code sessions. Those prototypes had simulated back ends; this repo replaces them with real ones.

| Prototype | Reused as |
|---|---|
| Kestrel-Q | Hybrid post-quantum link idea, Mosca calculator, benchmark table → `crypto.py`, Crypto view |
| TwinGuard | Inertial twin, CUSUM, commanded-state and configuration twins → `detect.py`, `sim.py` |
| SkyWarden Agent Desk | Multi-role incident pipeline and human approval queue → `pipeline.py`, `gateway.py`, Approvals view |
| Drone Anatomy | Twelve-component threat catalog → `catalog.py`, Anatomy view |
| SkyGuard C2 | Attack injector, signature/replay toggles, network tap → `sim.py`, Lab and Network views |

Not available here: the DroneNet Sentinel website. It lives only on the author's laptop, so nothing from it was copied. If you add it to the repo, its detectors can be mapped onto the `Finding` interface in `detect.py`.
