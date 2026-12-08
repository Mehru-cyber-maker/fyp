"""Runtime settings, read once from environment variables."""
from __future__ import annotations

import os
import secrets
from dataclasses import dataclass
from pathlib import Path


def _flag(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    secret_key: str
    fleet_size: int = 8
    seed: int = 7
    speed: int = 1               # simulated seconds per wall second at start (1, 4 or 10)
    demo: bool = True            # lab features: attack injector, ground-truth view, audit tamper demo
    autostart: bool = True       # run the background simulation loop
    auto_redteam: bool = False
    token_ttl: int = 8 * 3600
    llm_key: str | None = None
    llm_model: str = "claude-sonnet-5-5"
    pqc: bool = True             # use ML-KEM / ML-DSA when the libraries import
    demo_password: str | None = None  # fixed password for seeded users (demo only)
    supabase_jwt_secret: str | None = None  # accept Supabase Auth access tokens (HS256) when set
    webhook_url: str | None = None          # POSTed when an incident needs approval (Next.js app sends the e-mail)
    webhook_secret: str | None = None
    openai_key: str | None = None
    openai_model: str = "gpt-4o-mini"  # set SW_OPENAI_MODEL to the model you have access to
    cors_origins: tuple = ()

    @property
    def db_path(self) -> Path:
        return self.data_dir / "skywarden.sqlite3"


def _load_secret(data_dir: Path) -> str:
    env = os.environ.get("SW_SECRET_KEY")
    if env:
        return env
    path = data_dir / "secret.key"
    if path.exists():
        return path.read_text().strip()
    key = secrets.token_hex(32)
    path.write_text(key)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return key


def load_settings(**overrides) -> Settings:
    data_dir = Path(overrides.pop("data_dir", None) or os.environ.get("SW_DATA_DIR", "data")).resolve()
    data_dir.mkdir(parents=True, exist_ok=True)
    base = dict(
        data_dir=data_dir,
        secret_key=_load_secret(data_dir),
        fleet_size=max(1, min(12, int(os.environ.get("SW_FLEET_SIZE", "8")))),
        seed=int(os.environ.get("SW_SEED", "7")),
        speed=int(os.environ.get("SW_SPEED", "1")),
        demo=_flag("SW_DEMO", True),
        autostart=_flag("SW_AUTOSTART", True),
        auto_redteam=_flag("SW_AUTO_REDTEAM", False),
        token_ttl=int(os.environ.get("SW_TOKEN_TTL", str(8 * 3600))),
        llm_key=os.environ.get("ANTHROPIC_API_KEY") or None,
        llm_model=os.environ.get("SW_LLM_MODEL", "claude-sonnet-5-5"),
        pqc=_flag("SW_PQC", True),
        demo_password=os.environ.get("SW_DEMO_PASSWORD") or None,
        supabase_jwt_secret=os.environ.get("SUPABASE_JWT_SECRET") or None,
        webhook_url=os.environ.get("SW_WEBHOOK_URL") or None,
        webhook_secret=os.environ.get("SW_WEBHOOK_SECRET") or None,
        openai_key=os.environ.get("OPENAI_API_KEY") or None,
        openai_model=os.environ.get("SW_OPENAI_MODEL", "gpt-4o-mini"),
        cors_origins=tuple(o.strip() for o in os.environ.get("SW_CORS_ORIGINS", "").split(",") if o.strip()),
    )
    base.update(overrides)
    return Settings(**base)
