"""Operator copilot. Answers come from live engine state by rules. If ANTHROPIC_API_KEY is set, the same facts are
sent to Claude for a fuller answer (that path is untested without a key). The copilot can only read; it cannot send commands."""
from __future__ import annotations

import json

from .mitre import CATEGORY_NAMES


def facts(engine) -> dict:
    return {"sim_time": round(engine.sim.t, 1), "kpis": engine.kpis(),
            "fleet": [{"id": d["id"], "mode": d["mode"], "status": d["status"], "anomaly": d["anomaly"], "battery": d.get("battery")} for d in engine.drone_views()],
            "queue": [{"id": i["id"], "drone": i["drone"], "category": i["category"], "confidence": i["confidence"], "summary": i["summary"],
                       "proposal": [c["kind"] for c in i["proposal"]["commands"]]} for i in engine.pipeline.queue()],
            "open_incidents": [{"id": i["id"], "drone": i["drone"], "category": i["category"], "status": i["status"]} for i in engine.pipeline.open.values()]}


def rule_answer(engine, question: str) -> str:
    q = question.lower()
    f = facts(engine)
    k = f["kpis"]
    if any(w in q for w in ("queue", "approve", "waiting", "pending")):
        if not f["queue"]:
            return "Nothing is waiting for approval."
        return "Waiting for your approval: " + "; ".join(f"{i['id']} on {i['drone']} ({CATEGORY_NAMES.get(i['category'], i['category'])}, confidence {i['confidence']:.2f}) proposes {', '.join(i['proposal']) or 'monitoring only'}" for i in f["queue"]) + "."
    if any(w in q for w in ("status", "summary", "overview", "how")):
        bad = [d["id"] for d in f["fleet"] if d["status"] != "ok"]
        return (f"Sim time {f['sim_time']} s. {len(f['fleet'])} aircraft, {len(bad)} flagged{(': ' + ', '.join(bad)) if bad else ''}. "
                f"{k['incidents_total']} incidents so far, {k['awaiting_approval']} awaiting approval, {k['commands_without_approval']} commands sent without approval, "
                f"{k['false_positives']} false positives recorded.")
    for d in f["fleet"]:
        if d["id"].lower() in q:
            inc = [i for i in f["open_incidents"] if i["drone"] == d["id"]]
            return (f"{d['id']}: mode {d['mode']}, status {d['status']}, anomaly score {d['anomaly']:.2f}."
                    + (f" Open incident {inc[0]['id']} ({CATEGORY_NAMES.get(inc[0]['category'], inc[0]['category'])}, {inc[0]['status']})." if inc else " No open incident."))
    if "gps" in q or "spoof" in q:
        return ("GPS spoofing is caught by comparing the reported position with an inertial dead-reckoning twin. A CUSUM detector accumulates the "
                "residual beyond a slack of 1.5 m and alarms at 30, so slow drift is caught even though each step looks normal.")
    if "replay" in q:
        return "A replay is a genuine, correctly signed command sent again. The gateway rejects it by checking command age and a per-sender counter; turn the replay guard off in the Lab to see it succeed."
    if "quantum" in q or "pqc" in q or "kyber" in q:
        return "Sessions use X25519 plus ML-KEM-768 together, and commands are signed with ML-DSA-65 when available. The PQC libraries here are pure Python and unaudited, so this is a demonstration."
    return "I can report fleet status, the approval queue, a specific aircraft (for example UAV-03), or explain GPS spoofing, replay and the crypto in use."


async def answer(engine, question: str) -> dict:
    base = rule_answer(engine, question)
    key = engine.settings.llm_key
    if not key and engine.settings.openai_key:
        try:
            import httpx
            async with httpx.AsyncClient(timeout=30) as c:
                r = await c.post("https://api.openai.com/v1/chat/completions", headers={"authorization": "Bearer " + engine.settings.openai_key},
                                 json={"model": engine.settings.openai_model, "max_tokens": 500, "messages": [
                                     {"role": "system", "content": "You are the SkyWarden operator copilot. Answer only from the JSON facts given. You cannot send commands. Be concise."},
                                     {"role": "user", "content": f"Facts: {json.dumps(facts(engine))}\n\nQuestion: {question}"}]})
            r.raise_for_status()
            return {"answer": r.json()["choices"][0]["message"]["content"], "source": "openai"}
        except Exception as exc:
            return {"answer": base, "source": f"rules (openai failed: {type(exc).__name__})"}
    if not key:
        return {"answer": base, "source": "rules"}
    try:
        import httpx
        async with httpx.AsyncClient(timeout=30) as c:
            r = await c.post("https://api.anthropic.com/v1/messages",
                             headers={"x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"},
                             json={"model": engine.settings.llm_model, "max_tokens": 500,
                                   "system": "You are the SkyWarden operator copilot. Answer only from the JSON facts given. You cannot send commands. Be concise.",
                                   "messages": [{"role": "user", "content": f"Facts: {json.dumps(facts(engine))}\n\nQuestion: {question}"}]})
        r.raise_for_status()
        return {"answer": r.json()["content"][0]["text"], "source": "claude"}
    except Exception as exc:  # fall back to rules on any failure
        return {"answer": base, "source": f"rules (llm failed: {type(exc).__name__})"}
