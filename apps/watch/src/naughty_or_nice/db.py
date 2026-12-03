"""SQLite storage. One connection per call; WAL mode so the web server and the poller can share the file."""

from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Iterator

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS web_users (
    uid TEXT PRIMARY KEY,
    credits INTEGER NOT NULL,                       -- receipt credits
    watchlist INTEGER NOT NULL DEFAULT 0,
    live_credits INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    report_credits INTEGER NOT NULL DEFAULT 3,      -- deck checks
    plan_customer_id TEXT                           -- CREEM customer whose subscription gave the watchlist
);
CREATE TABLE IF NOT EXISTS web_watch (
    uid TEXT NOT NULL,
    company_id TEXT NOT NULL,
    added_at TEXT NOT NULL,
    own INTEGER NOT NULL DEFAULT 0,                 -- 1 = the user added it (counts toward the watchlist limit)
    PRIMARY KEY (uid, company_id)
);
-- A website check bought together with the watchlist: the engine adds the company after payment.
CREATE TABLE IF NOT EXISTS pending_adds (
    order_id TEXT PRIMARY KEY,
    uid TEXT NOT NULL,
    query TEXT NOT NULL,
    customer_id TEXT,
    transaction_id TEXT,
    subscription_id TEXT,
    prev_watchlist INTEGER NOT NULL DEFAULT 0,      -- the browser's plan before this order, restored on refund
    prev_plan_customer_id TEXT,
    prev_until TEXT,                                -- the customer's entitlement before this order, restored on refund
    prev_subscription_id TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    company_id TEXT,
    message TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS pending_adds_uid ON pending_adds (uid, created_at);
CREATE TABLE IF NOT EXISTS web_receipts (
    id TEXT PRIMARY KEY,
    uid TEXT NOT NULL,
    event_id TEXT NOT NULL,
    body_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (uid, event_id)
);
CREATE TABLE IF NOT EXISTS scans (
    id TEXT PRIMARY KEY,
    uid TEXT NOT NULL,
    url TEXT NOT NULL,
    company_id TEXT,
    status TEXT NOT NULL DEFAULT 'running',
    events TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS scans_status ON scans (status, created_at);
CREATE TABLE IF NOT EXISTS live_rooms (
    room TEXT PRIMARY KEY,
    uid TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS live_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS live_room ON live_events (room, id);

CREATE TABLE IF NOT EXISTS companies (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    tag_uuid TEXT,
    domain TEXT,
    discovery_json TEXT,
    is_test INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('pricing', 'homepage', 'customers', 'linkedin', 'news')),
    url TEXT NOT NULL,
    watch_uuid TEXT UNIQUE,
    monitor_id TEXT,
    monitor_secret TEXT,
    last_run_seen TEXT,
    backfilled_at TEXT,
    UNIQUE (company_id, kind)
);

CREATE TABLE IF NOT EXISTS snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    url TEXT NOT NULL,
    acquired_at TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('time_machine', 'live')),
    status TEXT NOT NULL,
    title TEXT,
    content TEXT,
    sha256 TEXT,
    truncated INTEGER NOT NULL DEFAULT 0,
    error_code TEXT,
    fetched_at TEXT NOT NULL,
    UNIQUE (url, acquired_at, source)
);
CREATE INDEX IF NOT EXISTS snapshots_url ON snapshots (url, acquired_at);

CREATE TABLE IF NOT EXISTS extractions (
    sha256 TEXT NOT NULL,
    kind TEXT NOT NULL,
    version TEXT NOT NULL,
    facts_json TEXT NOT NULL,
    dropped_json TEXT NOT NULL,
    model TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (sha256, kind, version)
);

CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    event_type TEXT NOT NULL,
    label TEXT NOT NULL CHECK (label IN ('naughty', 'nice', 'neutral')),
    reason TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    before_snapshot_id INTEGER REFERENCES snapshots(id),
    after_snapshot_id INTEGER REFERENCES snapshots(id),
    before_json TEXT,
    after_json TEXT,
    provisional INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL,
    fingerprint TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_company ON events (company_id, occurred_at);

CREATE TABLE IF NOT EXISTS api_keys (
    key_hash TEXT PRIMARY KEY,
    key_hint TEXT NOT NULL,
    creem_customer_id TEXT,
    credits_account_id TEXT,
    grant_id TEXT UNIQUE,
    source TEXT NOT NULL,
    is_test INTEGER NOT NULL DEFAULT 0,
    disabled INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
    order_id TEXT PRIMARY KEY,
    checkout_id TEXT,
    customer_id TEXT,
    product_id TEXT,
    product_kind TEXT,
    units INTEGER NOT NULL DEFAULT 1,
    credits_txn_id TEXT,
    key_hash TEXT,
    pending_key TEXT,
    fulfilled_at TEXT
);

CREATE TABLE IF NOT EXISTS entitlements (
    customer_id TEXT PRIMARY KEY,
    watchlist_until TEXT,
    subscription_id TEXT
);

CREATE TABLE IF NOT EXISTS watchlist (
    customer_id TEXT NOT NULL,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    added_at TEXT NOT NULL,
    PRIMARY KEY (customer_id, company_id)
);

CREATE TABLE IF NOT EXISTS receipt_requests (
    id TEXT PRIMARY KEY,
    key_hash TEXT NOT NULL,
    idempotency_key TEXT NOT NULL UNIQUE,
    url TEXT NOT NULL,
    kind TEXT NOT NULL,
    as_of TEXT,
    state TEXT NOT NULL,
    debit_txn_id TEXT,
    reverse_txn_id TEXT,
    receipt_id TEXT,
    error_code TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS promises (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL UNIQUE,
    what TEXT NOT NULL,
    category TEXT NOT NULL,
    quote TEXT NOT NULL,
    deadline_text TEXT,
    deadline TEXT,
    soft_deadline INTEGER NOT NULL DEFAULT 0,
    first_seen TEXT NOT NULL,
    first_snapshot_id INTEGER REFERENCES snapshots(id),
    last_seen TEXT NOT NULL,
    last_snapshot_id INTEGER REFERENCES snapshots(id),
    still_on_page INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'pending',
    reason TEXT,
    evidence_json TEXT,
    checked_at TEXT
);

CREATE TABLE IF NOT EXISTS receipts (
    id TEXT PRIMARY KEY,
    body_json TEXT NOT NULL,
    signature TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS marketplace_ops (
    operation_id TEXT PRIMARY KEY,
    grant_id TEXT NOT NULL,
    action TEXT NOT NULL,
    answer_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS webhook_events (
    source TEXT NOT NULL,
    event_id TEXT NOT NULL,
    event_type TEXT,
    received_at TEXT NOT NULL,
    PRIMARY KEY (source, event_id)
);
"""

_init_lock = threading.Lock()
_initialised: set[str] = set()


def _migrate(conn: sqlite3.Connection) -> None:
    """Brings an older database up to the current schema, keeping every row."""
    row = conn.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='pages'").fetchone()
    if row and "'linkedin'" not in row[0]:
        conn.executescript("""
            PRAGMA foreign_keys = OFF;
            PRAGMA legacy_alter_table = ON;
            BEGIN;
            ALTER TABLE pages RENAME TO pages_old;
            CREATE TABLE pages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
                kind TEXT NOT NULL CHECK (kind IN ('pricing', 'homepage', 'customers', 'linkedin', 'news')),
                url TEXT NOT NULL,
                watch_uuid TEXT UNIQUE,
                monitor_id TEXT,
                monitor_secret TEXT,
                last_run_seen TEXT,
                backfilled_at TEXT,
                UNIQUE (company_id, kind)
            );
            INSERT INTO pages (id, company_id, kind, url, watch_uuid, monitor_id, monitor_secret, last_run_seen, backfilled_at)
                SELECT id, company_id, kind, url, watch_uuid, monitor_id, monitor_secret, last_run_seen, backfilled_at FROM pages_old;
            DROP TABLE pages_old;
            COMMIT;
            PRAGMA legacy_alter_table = OFF;
            PRAGMA foreign_keys = ON;
        """)
    # Repair databases migrated before legacy_alter_table was set: SQLite had pointed other tables' foreign keys
    # at pages_old, which no longer exists, so every write to them failed.
    for table in ("events", "promises"):
        row = conn.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone()
        if row and "pages_old" in row[0]:
            fixed = row[0].replace('"pages_old"', "pages").replace("pages_old", "pages")
            cols = ", ".join(r[1] for r in conn.execute(f"PRAGMA table_info({table})").fetchall())
            conn.executescript(f"""
                PRAGMA foreign_keys = OFF;
                PRAGMA legacy_alter_table = ON;
                BEGIN;
                ALTER TABLE {table} RENAME TO {table}_broken;
                {fixed};
                INSERT INTO {table} ({cols}) SELECT {cols} FROM {table}_broken;
                DROP TABLE {table}_broken;
                COMMIT;
                PRAGMA legacy_alter_table = OFF;
                PRAGMA foreign_keys = ON;
            """)
    cols = {r[1] for r in conn.execute("PRAGMA table_info(companies)").fetchall()}
    if cols and "domain" not in cols:
        conn.execute("ALTER TABLE companies ADD COLUMN domain TEXT")
    if cols and "discovery_json" not in cols:
        conn.execute("ALTER TABLE companies ADD COLUMN discovery_json TEXT")

    user_cols = {r[1] for r in conn.execute("PRAGMA table_info(web_users)")}
    if user_cols and "live_credits" not in user_cols:
        conn.execute("ALTER TABLE web_users ADD COLUMN live_credits INTEGER NOT NULL DEFAULT 1")
    # Report credits split from receipt credits: existing users keep their balance as receipt credits and get the
    # free report allotment, so receipt credits never turn into deck checks.
    if user_cols and "report_credits" not in user_cols:
        conn.execute("ALTER TABLE web_users ADD COLUMN report_credits INTEGER NOT NULL DEFAULT 3")
    if user_cols and "plan_customer_id" not in user_cols:
        conn.execute("ALTER TABLE web_users ADD COLUMN plan_customer_id TEXT")
    watch_cols = {r[1] for r in conn.execute("PRAGMA table_info(web_watch)")}
    if watch_cols and "own" not in watch_cols:
        conn.execute("ALTER TABLE web_watch ADD COLUMN own INTEGER NOT NULL DEFAULT 0")
    scan_cols = {r[1] for r in conn.execute("PRAGMA table_info(scans)")}
    if scan_cols and "status" not in scan_cols:
        conn.execute("ALTER TABLE scans ADD COLUMN status TEXT NOT NULL DEFAULT 'running'")
        conn.execute("""UPDATE scans SET status = CASE json_extract(events, '$[#-1].type')
                     WHEN 'done' THEN 'done' WHEN 'error' THEN 'failed' ELSE 'running' END""")


def _migrate_event_labels(conn: sqlite3.Connection) -> None:
    # Reclassify historical observations in place so existing event links still work.
    conn.executescript("""
        BEGIN IMMEDIATE;
        UPDATE events SET label = 'neutral'
        WHERE kind != 'promises' AND label = 'naughty'
          AND NOT EXISTS (SELECT 1 FROM settings WHERE key = 'evidence_criteria_v1');
        UPDATE events
        SET label = 'neutral', event_type = 'promise_overdue',
            reason = 'Promise outcome needs review under the current criteria',
            after_json = NULL, after_snapshot_id = NULL
        WHERE kind = 'promises' AND event_type IN ('promise_missed', 'promise_dropped')
          AND NOT EXISTS (SELECT 1 FROM settings WHERE key = 'evidence_criteria_v1');
        UPDATE promises
        SET status = CASE WHEN deadline IS NULL THEN 'unclear' ELSE 'overdue' END,
            reason = NULL, evidence_json = NULL, checked_at = NULL
        WHERE status IN ('missed', 'dropped')
          AND NOT EXISTS (SELECT 1 FROM settings WHERE key = 'evidence_criteria_v1');
        INSERT OR IGNORE INTO settings (key, value) VALUES ('evidence_criteria_v1', 'applied');
        COMMIT;
    """)


def now_iso() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


class Database:
    def __init__(self, path: Path | str):
        self.path = str(path)
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        with _init_lock:
            if self.path not in _initialised:
                with self.connect() as conn:
                    _migrate(conn)
                    conn.executescript(SCHEMA)
                    _migrate_event_labels(conn)
                _initialised.add(self.path)

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.path, timeout=30, isolation_level=None)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute("PRAGMA busy_timeout = 30000")
        try:
            yield conn
        finally:
            conn.close()

    @contextmanager
    def tx(self) -> Iterator[sqlite3.Connection]:
        """An IMMEDIATE transaction: takes the write lock up front, so check-then-write is atomic."""
        with self.connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            try:
                yield conn
                conn.execute("COMMIT")
            except BaseException:
                conn.execute("ROLLBACK")
                raise

    def one(self, sql: str, params: tuple | dict = ()) -> sqlite3.Row | None:
        with self.connect() as conn:
            return conn.execute(sql, params).fetchone()

    def all(self, sql: str, params: tuple | dict = ()) -> list[sqlite3.Row]:
        with self.connect() as conn:
            return conn.execute(sql, params).fetchall()

    def run(self, sql: str, params: tuple | dict = ()) -> int:
        with self.connect() as conn:
            cur = conn.execute(sql, params)
            return cur.lastrowid or 0

    def get_setting(self, key: str) -> str | None:
        row = self.one("SELECT value FROM settings WHERE key = ?", (key,))
        return row["value"] if row else None

    def set_setting(self, key: str, value: str) -> None:
        self.run(
            "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, value),
        )

    def seen_webhook(self, source: str, event_id: str, event_type: str | None) -> bool:
        """Records an event id. Returns True if it had already been recorded (a repeat delivery)."""
        with self.connect() as conn:
            cur = conn.execute(
                "INSERT OR IGNORE INTO webhook_events (source, event_id, event_type, received_at) VALUES (?, ?, ?, ?)",
                (source, event_id, event_type, now_iso()),
            )
            return cur.rowcount == 0

    def forget_webhook(self, source: str, event_id: str) -> None:
        """Lets a delivery be retried after processing failed."""
        self.run("DELETE FROM webhook_events WHERE source = ? AND event_id = ?", (source, event_id))


def dumps(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
