"""Settings, read once from the environment (and a local .env file)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / ".env")


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


@dataclass(frozen=True)
class Settings:
    keenable_api_key: str = field(default_factory=lambda: _env("KEENABLE_API_KEY"))
    keenable_base_url: str = field(default_factory=lambda: _env("KEENABLE_BASE_URL", "https://api.keenable.ai"))
    creem_api_key: str = field(default_factory=lambda: _env("CREEM_API_KEY"))
    creem_webhook_secret: str = field(default_factory=lambda: _env("CREEM_WEBHOOK_SECRET"))
    # Optional: a CREEM webhook endpoint created with delivery_mode "cli"; the poller drains it.
    creem_cli_webhook_id: str = field(default_factory=lambda: _env("CREEM_CLI_WEBHOOK_ID"))
    # A user-level Anthropic key (not scoped to a workspace) needs the workspace named on every request.
    anthropic_workspace_id: str = field(default_factory=lambda: _env("ANTHROPIC_WORKSPACE_ID"))
    anthropic_model: str = field(default_factory=lambda: _env("ELFRED_MODEL", "claude-opus-5-5"))
    anthropic_fast_model: str = field(default_factory=lambda: _env("ELFRED_FAST_MODEL", "claude-haiku-5-5"))
    anthropic_effort: str = field(default_factory=lambda: _env("ELFRED_EFFORT", "low"))
    db_path: Path = field(default_factory=lambda: Path(_env("DB_PATH", str(ROOT / "data" / "nice.db"))))
    signing_key_path: Path = field(
        default_factory=lambda: Path(_env("SIGNING_KEY_PATH", str(ROOT / "data" / "receipt_signing_key.pem")))
    )
    # Origins allowed to call the watch contract (the web app on Vercel); "*" allows any.
    web_origins: str = field(default_factory=lambda: _env("WEB_ORIGINS", "*"))
    web_base_url: str = field(default_factory=lambda: _env("WEB_BASE_URL", "https://elfred-omega.vercel.app").rstrip("/"))
    public_base_url: str = field(default_factory=lambda: _env("PUBLIC_BASE_URL", "http://localhost:5055").rstrip("/"))
    backfill_from: str = field(default_factory=lambda: _env("BACKFILL_FROM", "2025-01-01T00:00:00Z"))
    receipts_per_pack: int = field(default_factory=lambda: int(_env("RECEIPTS_PER_PACK", "10")))
    watchlist_limit: int = field(default_factory=lambda: int(_env("WATCHLIST_LIMIT", "25")))
    # New companies cost Keenable and Anthropic calls; anonymous browsers can't be trusted to ration them.
    max_new_companies_per_day: int = field(default_factory=lambda: int(_env("MAX_NEW_COMPANIES_PER_DAY", "20")))
    naughty_window_days: int = field(default_factory=lambda: int(_env("NAUGHTY_WINDOW_DAYS", "90")))
    min_coverage: float = field(default_factory=lambda: float(_env("MIN_COVERAGE", "0.3")))

    @property
    def creem_base_url(self) -> str:
        override = _env("CREEM_BASE_URL")
        if override:
            return override.rstrip("/")
        return "https://test-api.creem.io" if self.creem_api_key.startswith("creem_test_") else "https://api.creem.io"


class NotConfigured(Exception):
    """A required API key or setting is missing."""


def get_settings() -> Settings:
    return Settings()
