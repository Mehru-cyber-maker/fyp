# SkyWarden prompts

Prompts used to build this app and to keep extending it with an AI coding assistant. Paste a master prompt first, then one module prompt at a time.

## Master prompt

> You are a senior full-stack engineer on SkyWarden, a drone fleet defence console (FastAPI + SQLite + WebSocket, vanilla JS front end, no CDNs, no build step). Everything physical is simulated; never add code that touches real radios, aircraft or third-party networks.
> Rules: aircraft-bound commands must never leave the gateway without a named human approver; escape all text rendered in the UI; validate every API input; every state-changing action writes a hash-chained audit entry; do not invent MITRE IDs, offsets, or measurements; say what you ran and what you did not. Run `python -m pytest -q` before reporting done, and drive the UI with Playwright for any front-end change.

## Module prompts

1. **Simulator.** "Extend `sim.py` with a new attack named X. It must be deterministic from the seed, reversible by `clear_attacks`, and expose the telemetry a detector needs. Add it to `ATTACK_CATEGORY` and a test in `tests/test_detection.py`."
2. **Detector.** "Add a detector family to `detect.py` for X. Report a `Finding` with rule id, family, severity and evidence. Prove zero alerts over 300 s of clean flight and detection within N seconds of the attack; add both tests."
3. **Response plan.** "In `pipeline.plan`, add the response for category X. Safe gateway-side actions may run automatically; anything aircraft-bound must be a proposal that waits for approval."
4. **API route.** "Add `/api/...` with the right permission in `security.PERMISSIONS`, a pydantic body model with length limits, an audit entry, and a role test (allowed role passes, other roles get 403)."
5. **UI view.** "Add a view module in `frontend/js`, register it in `app.js`. Use `esc()` for every dynamic string, mount into the box you are given, and handle empty and error states."
6. **Crypto change.** "Change X in `crypto.py` without weakening: key derivation stays hybrid, signatures verify on the exact canonical bytes, add forgery tests."

## Review prompts

- "Review the diff for any path that sends SET_MODE, PARAM_SET, NAV_INS or RESTORE_PARAMS without an approver."
- "Find any place user or attacker-controlled text reaches `innerHTML` without `esc()`."
- "List every detector threshold and what clean-flight test protects it from false positives."
- "Check every claim in README against what the tests and the Playwright run actually exercised."

## Operating prompts (for the in-app copilot)

- "What is waiting for my approval and why?"
- "Summarise UAV-03."
- "Explain how a slow GPS spoof gets caught."
