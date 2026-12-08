"""Incident report as Markdown or a standalone HTML page."""
from __future__ import annotations

import html
import time


def _evidence_lines(inc: dict) -> list[str]:
    return [f"- [{e.get('family', '?')}] {e.get('rule', '')}: {e.get('message', '')}" if isinstance(e, dict) else f"- {e}" for e in inc.get("evidence", [])]


def markdown(engine, inc: dict) -> str:
    p = engine.pipeline.public(inc)
    cmds = engine.db.query("SELECT kind,params,status,approved_by,alg FROM commands WHERE incident_id=? ORDER BY created_wall", (inc["id"],))
    out = [f"# Incident {p['id']} — {p['category_name']}", "",
           f"- Aircraft: {p['drone']}", f"- Status: {p['status']}", f"- Severity: {p['severity']}", f"- Confidence: {p['confidence']}",
           f"- MITRE ATT&CK for ICS (author-assigned, verify): {p.get('technique') or 'n/a'}",
           f"- Evidence seal (SHA3-256): {p.get('evidence_hash') or 'not sealed yet'}",
           f"- Generated: {time.strftime('%Y-%m-%d %H:%M:%S UTC', time.gmtime())}", "", "## Summary", p["summary"], "", "## Evidence", *(_evidence_lines(p) or ["- none recorded"]), "",
           "## Commands"]
    out += [f"- {c['kind']} {c['params']} → {c['status']} (approved by {c['approved_by']}, {c['alg'] or 'gateway'})" for c in cmds] or ["- none"]
    return "\n".join(out) + "\n"


def page(engine, inc: dict) -> str:
    body = html.escape(markdown(engine, inc))
    return ("<!doctype html><meta charset=utf-8><title>Incident report</title>"
            "<style>body{font:15px/1.5 system-ui;max-width:760px;margin:2rem auto;padding:0 1rem}pre{white-space:pre-wrap}</style>"
            f"<pre>{body}</pre>")
