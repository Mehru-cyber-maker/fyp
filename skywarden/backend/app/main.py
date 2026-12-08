"""FastAPI application: REST, WebSocket, auth, static frontend."""
from __future__ import annotations

import asyncio
import json
import secrets
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse, JSONResponse, PlainTextResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import copilot, crypto, reports, security
from .audit import _digest, GENESIS
from .catalog import CATALOG
from .config import Settings, load_settings
from .engine import Engine
from .sim import ATTACK_CATEGORY, DRONE_BOUND

FRONTEND = Path(__file__).resolve().parents[2] / "frontend"
GATEWAY_KINDS = {"ROTATE_KEY", "BLOCK_SOURCE", "RATE_LIMIT", "LINK_HOP"}


class LoginIn(BaseModel):
    email: str = Field(max_length=120)
    password: str = Field(max_length=200)
    code: str | None = Field(default=None, max_length=10)


class AttackIn(BaseModel):
    kind: str
    drone: str
    opts: dict = {}


class ClearIn(BaseModel):
    drone: str | None = None


class CommandIn(BaseModel):
    drone: str | None = None
    kind: str
    params: dict = {}


class QuestionIn(BaseModel):
    question: str = Field(max_length=500)


class UserIn(BaseModel):
    email: str = Field(max_length=120)
    password: str = Field(min_length=10, max_length=200)
    role: str


def seed_users(engine: Engine) -> None:
    if engine.db.one("SELECT 1 AS x FROM users LIMIT 1"):
        return
    lines = []
    for email, role in (("admin@skywarden.local", "admin"), ("operator@skywarden.local", "operator"), ("analyst@skywarden.local", "analyst")):
        pw = engine.settings.demo_password or secrets.token_urlsafe(12)
        engine.db.execute("INSERT INTO users(email,pw_hash,role,created_at) VALUES(?,?,?,?)", (email, security.hash_password(pw), role, time.time()))
        lines.append(f"{role:9} {email:28} {pw}")
    path = engine.settings.data_dir / "initial_credentials.txt"
    path.write_text("SkyWarden seeded accounts (change them in Admin):\n" + "\n".join(lines) + "\n")
    try:
        path.chmod(0o600)
    except OSError:
        pass


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or load_settings()
    engine = Engine(settings)
    throttle = security.LoginThrottle()
    pending_mfa: dict[int, str] = {}

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        seed_users(engine)
        engine.prepare()
        if settings.autostart:
            engine.start()
        yield
        await engine.stop()

    app = FastAPI(title="SkyWarden", version="1.0.0", lifespan=lifespan)
    app.state.engine = engine

    @app.middleware("http")
    async def headers(request: Request, call_next):
        resp = await call_next(request)
        resp.headers["X-Content-Type-Options"] = "nosniff"
        resp.headers["X-Frame-Options"] = "DENY"
        resp.headers["Referrer-Policy"] = "no-referrer"
        resp.headers["Content-Security-Policy"] = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:"
        if request.url.path.startswith("/api/"):
            resp.headers["Cache-Control"] = "no-store"
        return resp

    if settings.cors_origins:
        app.add_middleware(CORSMiddleware, allow_origins=list(settings.cors_origins), allow_methods=["*"], allow_headers=["Authorization", "Content-Type"])

    def identify(token: str) -> dict | None:
        data = security.verify_token(settings.secret_key, token)
        if not data and settings.supabase_jwt_secret:
            data = security.verify_supabase_jwt(settings.supabase_jwt_secret, token)
        return data

    # ------------------------------------------------------------ auth helpers
    def current(request: Request) -> dict:
        h = request.headers.get("authorization", "")
        data = identify(h[7:]) if h.startswith("Bearer ") else None
        if not data:
            raise HTTPException(401, "not signed in")
        if data.get("external"):
            return data
        row = engine.db.one("SELECT disabled FROM users WHERE id=?", (data["uid"],))
        if not row or row["disabled"]:
            raise HTTPException(401, "account unavailable")
        return data

    def need(perm: str):
        def dep(user: dict = Depends(current)) -> dict:
            if not security.can(user["role"], perm):
                raise HTTPException(403, f"role {user['role']} may not {perm}")
            return user
        return dep

    def lab_enabled() -> None:
        if not settings.demo:
            raise HTTPException(403, "lab features are disabled (SW_DEMO=0)")

    # ------------------------------------------------------------ auth
    @app.post("/api/auth/login")
    async def login(body: LoginIn, request: Request):
        email = body.email.strip().lower()
        key = f"{email}|{request.client.host if request.client else '-'}"
        if throttle.blocked(key):
            raise HTTPException(429, "too many attempts, wait a few minutes")
        row = engine.db.one("SELECT * FROM users WHERE email=?", (email,))
        ok = bool(row) and not row["disabled"] and await asyncio.to_thread(security.verify_password, body.password, row["pw_hash"])
        if not ok:
            throttle.fail(key)
            engine.audit.append(email, "unknown", "auth.fail", {"reason": "bad credentials"})
            raise HTTPException(401, "invalid email or password")
        if row["totp_secret"]:
            if not body.code:
                return JSONResponse({"mfa_required": True}, status_code=401)
            if not security.verify_totp(row["totp_secret"], body.code):
                throttle.fail(key)
                engine.audit.append(email, row["role"], "auth.fail", {"reason": "bad mfa code"})
                raise HTTPException(401, "invalid code")
        throttle.clear(key)
        engine.audit.append(email, row["role"], "auth.login", {})
        token = security.issue_token(settings.secret_key, row["id"], email, row["role"], settings.token_ttl)
        return {"token": token, "user": {"email": email, "role": row["role"], "mfa": bool(row["totp_secret"])}}

    @app.get("/api/auth/me")
    async def me(user: dict = Depends(current)):
        if user.get("external"):
            return {"email": user["email"], "role": user["role"], "mfa": False, "external": True}
        row = engine.db.one("SELECT totp_secret FROM users WHERE id=?", (user["uid"],))
        return {"email": user["email"], "role": user["role"], "mfa": bool(row and row["totp_secret"])}

    @app.post("/api/auth/mfa/setup")
    async def mfa_setup(user: dict = Depends(current)):
        if user.get("external"):
            raise HTTPException(400, "MFA for this account is managed in Supabase")
        secret = security.new_totp_secret()
        pending_mfa[user["uid"]] = secret
        return {"secret": secret, "uri": security.totp_uri(secret, user["email"])}

    @app.post("/api/auth/mfa/enable")
    async def mfa_enable(body: dict, user: dict = Depends(current)):
        secret = pending_mfa.get(user["uid"])
        if not secret or not security.verify_totp(secret, str(body.get("code", ""))):
            raise HTTPException(400, "code does not match; run setup again")
        engine.db.execute("UPDATE users SET totp_secret=? WHERE id=?", (secret, user["uid"]))
        pending_mfa.pop(user["uid"], None)
        engine.audit.append(user["email"], user["role"], "auth.mfa_enabled", {})
        return {"ok": True}

    # ------------------------------------------------------------ read
    @app.get("/api/health")
    async def health():
        return {"ok": True, "sim_time": round(engine.sim.t, 1), "running": engine.running, "demo": settings.demo}

    @app.get("/api/state")
    async def state(user: dict = Depends(need("read"))):
        return engine.state()

    @app.get("/api/alerts")
    async def alerts(limit: int = Query(100, ge=1, le=500), user: dict = Depends(need("read"))):
        rows = engine.db.query("SELECT * FROM alerts ORDER BY id DESC LIMIT ?", (limit,))
        for r in rows:
            r["evidence"] = json.loads(r["evidence"]) if r["evidence"] else None
        return rows

    @app.get("/api/incidents")
    async def incidents(user: dict = Depends(need("read"))):
        rows = engine.db.query("SELECT * FROM incidents ORDER BY created_wall DESC LIMIT 200")
        for r in rows:
            r["proposal"] = json.loads(r["proposal"]) if r["proposal"] else None
        return rows

    def _incident(incident_id: str) -> dict:
        inc = engine.pipeline.find(incident_id)
        if inc is None:
            row = engine.db.one("SELECT * FROM incidents WHERE id=?", (incident_id,))
            if row is None:
                raise HTTPException(404, "no such incident")
            row["proposal"] = json.loads(row["proposal"]) if row["proposal"] else None
            row["evidence"] = [{"rule": a["rule"], "family": a["family"], "message": a["message"]} for a in
                               engine.db.query("SELECT rule,family,message FROM alerts WHERE incident_id=? ORDER BY id", (incident_id,))]
            row["families"] = set()
            inc = row
        return inc

    @app.get("/api/incidents/{incident_id}")
    async def incident(incident_id: str, user: dict = Depends(need("read"))):
        return engine.pipeline.public(_incident(incident_id))

    @app.get("/api/incidents/{incident_id}/report")
    async def report(incident_id: str, format: str = "md", user: dict = Depends(need("report"))):
        inc = _incident(incident_id)
        if format == "html":
            return HTMLResponse(reports.page(engine, inc))
        return PlainTextResponse(reports.markdown(engine, inc), media_type="text/markdown")

    @app.get("/api/queue")
    async def queue(user: dict = Depends(need("read"))):
        return engine.pipeline.queue()

    # ------------------------------------------------------------ act
    @app.post("/api/incidents/{incident_id}/approve")
    async def approve(incident_id: str, user: dict = Depends(need("approve"))):
        try:
            return await engine.decide(incident_id, True, user)
        except LookupError as exc:
            raise HTTPException(409, str(exc))

    @app.post("/api/incidents/{incident_id}/deny")
    async def deny(incident_id: str, user: dict = Depends(need("approve"))):
        try:
            return await engine.decide(incident_id, False, user)
        except LookupError as exc:
            raise HTTPException(409, str(exc))

    @app.get("/api/commands")
    async def commands(user: dict = Depends(need("read"))):
        rows = engine.db.query("SELECT * FROM commands ORDER BY created_wall DESC LIMIT 100")
        return rows

    @app.post("/api/commands")
    async def send_command(body: CommandIn, user: dict = Depends(need("approve"))):
        """An operator sending a command is the human approval; the gateway still refuses anyone without that permission."""
        if body.kind not in DRONE_BOUND and body.kind not in GATEWAY_KINDS:
            raise HTTPException(400, "unknown command kind")
        try:
            return await engine.gateway.dispatch_async(body.drone, body.kind, body.params, requested_by=user["email"], approved_by=user["email"])
        except (ValueError, PermissionError) as exc:
            raise HTTPException(400, str(exc))

    # ------------------------------------------------------------ lab
    @app.post("/api/lab/attack")
    async def lab_attack(body: AttackIn, user: dict = Depends(need("lab"))):
        lab_enabled()
        if body.kind not in ATTACK_CATEGORY:
            raise HTTPException(400, f"kind must be one of {sorted(ATTACK_CATEGORY)}")
        at = engine.launch_attack(body.kind, body.drone, body.opts, user["email"])
        if at is None:
            raise HTTPException(409, "attack not started (unknown drone or same attack already active)")
        return {"attack": at["id"], "label": at["label"]}

    @app.post("/api/lab/clear")
    async def lab_clear(body: ClearIn, user: dict = Depends(need("lab"))):
        lab_enabled()
        return engine.clear_attacks(body.drone, user["email"])

    @app.post("/api/lab/reset")
    async def lab_reset(body: ClearIn, user: dict = Depends(need("lab"))):
        lab_enabled()
        if not body.drone:
            raise HTTPException(400, "drone required")
        engine.reset_drone(body.drone, user["email"])
        return {"ok": True}

    @app.get("/api/lab/settings")
    async def lab_settings(user: dict = Depends(need("read"))):
        return engine.settings_view()

    @app.post("/api/lab/settings")
    async def lab_settings_set(body: dict, user: dict = Depends(need("lab"))):
        lab_enabled()
        return engine.update_settings({k: v for k, v in body.items() if k in {"signing_enforced", "replay_guard", "speed", "auto_redteam", "show_truth"}}, user["email"])

    @app.get("/api/lab/results")
    async def lab_results(user: dict = Depends(need("read"))):
        return {"results": engine.results(), "kpis": engine.kpis()}

    # ------------------------------------------------------------ network / crypto / catalog
    @app.get("/api/network")
    async def network(user: dict = Depends(need("read"))):
        return {"devices": list(engine.sim.devices.values()), "packets": list(engine.sim.packets)[-40:],
                "blocked": sorted(engine.sim.blocked_ips), "rogue": engine.sim.rogue}

    @app.get("/api/crypto/status")
    async def crypto_status(user: dict = Depends(need("read"))):
        return {"capabilities": crypto.capabilities(settings.pqc), "signer": engine.signer.alg, "signature_bytes": engine.signer.signature_len,
                "sessions": engine.gateway.session_table()}

    @app.post("/api/crypto/rekey")
    async def rekey(body: ClearIn, user: dict = Depends(need("rekey"))):
        if body.drone not in engine.gateway.sessions:
            raise HTTPException(404, "unknown drone")
        res = await asyncio.to_thread(engine.gateway.rotate_key, body.drone)
        engine.audit.append(user["email"], user["role"], "crypto.rekey", {"drone": body.drone, "generation": res["generation"]})
        return res

    @app.get("/api/crypto/benchmark")
    async def bench(user: dict = Depends(need("benchmark"))):
        return await asyncio.to_thread(crypto.benchmark, settings.pqc)

    @app.get("/api/crypto/mosca")
    async def mosca(x: float = Query(10, ge=0, le=100), y: float = Query(5, ge=0, le=100), z: float = Query(15, ge=0, le=100), user: dict = Depends(need("read"))):
        return crypto.mosca(x, y, z)

    @app.get("/api/catalog")
    async def catalog(user: dict = Depends(need("read"))):
        return CATALOG

    # ------------------------------------------------------------ audit
    @app.get("/api/audit")
    async def audit_list(limit: int = Query(100, ge=1, le=500), user: dict = Depends(need("read"))):
        return engine.audit.recent(limit)

    @app.get("/api/audit/verify")
    async def audit_verify(user: dict = Depends(need("read"))):
        return engine.audit.verify()

    @app.post("/api/audit/tamper-demo")
    async def tamper_demo(user: dict = Depends(need("audit_admin"))):
        """Edit one row of an in-memory COPY of the log and verify it, to show tampering is detected. The real log is untouched."""
        lab_enabled()
        rows = engine.db.query("SELECT * FROM audit ORDER BY id ASC")
        if len(rows) < 3:
            raise HTTPException(409, "not enough entries yet")
        victim = len(rows) // 2
        rows[victim]["detail"] = rows[victim]["detail"] + " "
        prev = GENESIS
        for i, r in enumerate(rows):
            if r["prev_hash"] != prev or _digest(prev, r["ts"], r["actor"], r["role"], r["action"], r["detail"]) != r["hash"]:
                return {"copy_edited_row": rows[victim]["id"], "detected": True, "broken_at": r["id"], "real_log": engine.audit.verify()}
            prev = r["hash"]
        return {"copy_edited_row": rows[victim]["id"], "detected": False, "real_log": engine.audit.verify()}

    # ------------------------------------------------------------ copilot, users
    @app.post("/api/copilot")
    async def ask(body: QuestionIn, user: dict = Depends(need("copilot"))):
        return await copilot.answer(engine, body.question)

    @app.get("/api/users")
    async def users(user: dict = Depends(need("users"))):
        return engine.db.query("SELECT id,email,role,disabled,(totp_secret IS NOT NULL) AS mfa,created_at FROM users ORDER BY id")

    @app.post("/api/users")
    async def add_user(body: UserIn, user: dict = Depends(need("users"))):
        if body.role not in security.ROLES:
            raise HTTPException(400, "bad role")
        email = body.email.strip().lower()
        if engine.db.one("SELECT 1 AS x FROM users WHERE email=?", (email,)):
            raise HTTPException(409, "email already exists")
        pw = await asyncio.to_thread(security.hash_password, body.password)
        engine.db.execute("INSERT INTO users(email,pw_hash,role,created_at) VALUES(?,?,?,?)", (email, pw, body.role, time.time()))
        engine.audit.append(user["email"], user["role"], "user.create", {"email": email, "role": body.role})
        return {"ok": True}

    @app.post("/api/users/{uid}/disable")
    async def disable_user(uid: int, user: dict = Depends(need("users"))):
        if uid == user["uid"]:
            raise HTTPException(400, "you cannot disable yourself")
        engine.db.execute("UPDATE users SET disabled=1 WHERE id=?", (uid,))
        engine.audit.append(user["email"], user["role"], "user.disable", {"uid": uid})
        return {"ok": True}

    # ------------------------------------------------------------ websocket
    @app.websocket("/ws")
    async def ws(sock: WebSocket, token: str = ""):
        data = identify(token)
        if not data or not security.can(data["role"], "read"):
            await sock.close(code=4401)
            return
        await sock.accept()
        q: asyncio.Queue = asyncio.Queue(maxsize=4)
        engine.subscribers.add(q)
        try:
            await sock.send_text(json.dumps({"type": "hello", "role": data["role"], "t": round(engine.sim.t, 1)}))
            while True:
                await sock.send_text(await q.get())
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            engine.subscribers.discard(q)

    if FRONTEND.exists():
        app.mount("/", StaticFiles(directory=str(FRONTEND), html=True), name="ui")
    return app


app = None


def get_app() -> FastAPI:
    global app
    if app is None:
        app = create_app()
    return app
