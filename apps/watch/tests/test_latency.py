"""The ordering that keeps a deck check fast: what runs side by side, and what still has to wait."""

from __future__ import annotations

import asyncio
from concurrent.futures import Future
from types import SimpleNamespace

import pytest

from naughty_or_nice import companies, elfred, promises, runtime, scans
from naughty_or_nice.config import Settings
from naughty_or_nice.db import Database
from naughty_or_nice.pipeline import store_snapshot
from naughty_or_nice.timemachine import PageRead


@pytest.fixture
def r(tmp_path, monkeypatch):
    r = runtime.Runtime(Settings(db_path=tmp_path / "l.db"))
    r.__dict__.update(tm=None, extractor=None)
    r._keenable_override = SimpleNamespace()
    monkeypatch.setattr(runtime, "_runtime", r)
    r.db.run("INSERT INTO companies (id, name, created_at, domain) VALUES ('x', 'X', '2025-01-01T00:00:00Z', 'x.test')")
    r.db.run("INSERT INTO pages (company_id, kind, url) VALUES ('x', 'homepage', 'https://x.test/')")
    return r


async def until(pred):
    async with asyncio.timeout(5):
        while not pred():
            await asyncio.sleep(0.01)


class DeckReader:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return None

    @property
    def beta(self):
        return SimpleNamespace(messages=self)

    async def parse(self, **_):
        claims = [scans.DeckClaim(text=f"claim {i}", type="product", page=1, query="q") for i in range(15)]
        return SimpleNamespace(stop_reason="end_turn", parsed_output=scans.DeckExtraction(company="X", claims=claims))


@pytest.mark.parametrize("backfill", ["ok", "one_page_failed", "no_archive"])
async def test_deck_claims_wait_for_captures_not_for_history(r, monkeypatch, backfill):
    events, running, peak = [], 0, 0
    onboarding = r.onboarding["x"] = Future()
    r.onboarding_stage["x"] = "archive"
    r.db.run("INSERT INTO pages (company_id, kind, url) VALUES ('x', 'pricing', 'https://x.test/pricing')")

    async def verify(claim, company, sources):
        nonlocal running, peak
        running += 1
        peak = max(peak, running)
        await asyncio.sleep(0.01)
        running -= 1
        return {**claim, "status": "supported"}

    def checked():
        return sum(e["type"] == "claim" and e["claim"]["status"] == "supported" for e in events)

    def ensure_company(*_):
        assert [e["type"] for e in events].count("claim") == 15  # on screen before discovery
        return "x"

    monkeypatch.setattr(elfred, "make_client", lambda **_: DeckReader())
    monkeypatch.setattr(scans, "ensure_company", ensure_company)
    monkeypatch.setattr(scans, "verify", verify)
    monkeypatch.setattr(scans, "emit", lambda _, e: events.append(e))
    monkeypatch.setattr(scans, "history_diffs", lambda _: ([{"finding": "late"}], 1))

    check = asyncio.create_task(scans.check_deck("s_1", b"%PDF-", "x.test"))
    await until(lambda: any(e.get("stage") == "archive" for e in events))
    source = "live" if backfill == "no_archive" else "time_machine"
    store_snapshot(r.db, PageRead("https://x.test/", "ok", "2025-01-01T00:00:00Z", "t", "# X", False, None), source)
    await asyncio.sleep(0.7)
    assert checked() == 0  # backfill still running
    if backfill == "one_page_failed":
        r.onboarding_stage["x"] = "analyse"  # the pricing page raised, so its backfilled_at stays empty
    else:
        r.db.run("UPDATE pages SET backfilled_at = '2025-01-01T00:00:00Z'")
    if backfill == "no_archive":
        r.onboarding_stage["x"] = "analyse"
        await asyncio.sleep(0.7)
        assert checked() == 0  # only a live read so far: wait for the whole job, as before
    else:
        await until(lambda: checked() == 15)
        assert peak == scans.VERIFY_CONCURRENCY == 8
        assert not check.done() and not any(e["type"] == "history" for e in events)
    onboarding.set_result(None)
    verdict = await asyncio.wait_for(check, 5)
    assert checked() == 15
    assert [e["diff"] for e in events if e["type"] == "history"] == [{"finding": "late"}]
    assert "1 red flag" in verdict["summary"]


async def test_onboarding_runs_promises_beside_analysis_and_judges_after_both(r, monkeypatch):
    order = []
    collected, judged = asyncio.Event(), asyncio.Event()

    async def nothing(*_, **__):
        return None

    async def analyse_page(*_):
        order.append("analysis started")
        await asyncio.wait_for(collected.wait(), 5)  # would time out if promise extraction waited for analysis
        await asyncio.sleep(0.05)
        order.append("analysis done")

    async def find(*_, **__):
        await asyncio.sleep(0.01)  # the real one waits on the network before it stores anything
        order.append("past articles")

    async def collect(*_):
        order.append("collect")
        collected.set()

    async def check(*_):
        order.append("judge")
        judged.set()

    async def ensure_monitor(_):
        await asyncio.wait_for(judged.wait(), 5)  # would time out if judging waited for monitors
        await asyncio.sleep(0.05)
        order.append("monitor")

    r.datastore = SimpleNamespace(data={"watching": {}})
    monkeypatch.setattr(companies, "backfill_page", nothing)
    monkeypatch.setattr(companies, "seed_watch_history", lambda *_: 0)
    monkeypatch.setattr(companies, "ensure_monitor", ensure_monitor)
    monkeypatch.setattr(companies, "analyse_page", analyse_page)
    monkeypatch.setattr(companies, "refresh_status", lambda _: order.append("status"))
    monkeypatch.setattr(promises, "find_past_statements", find)
    monkeypatch.setattr(promises, "collect", collect)
    monkeypatch.setattr(promises, "check", check)
    monkeypatch.setattr(elfred, "make_client", lambda **_: None)

    await companies.onboard("x", 0.0)
    assert order == ["analysis started", "past articles", "collect", "analysis done", "judge",
                     "status", "monitor", "status"]  # the last status refresh waits for the monitors


async def test_promise_extraction_reads_a_shared_url_once_twelve_at_a_time(tmp_path):
    db = Database(tmp_path / "p.db")
    db.run("INSERT INTO companies (id, name, created_at, domain) VALUES ('x', 'X', '2025-01-01T00:00:00Z', 'x.test')")
    for kind in ("homepage", "customers"):
        db.run("INSERT INTO pages (company_id, kind, url) VALUES ('x', ?, 'https://x.test/')", (kind,))
    for i in range(30):
        read = PageRead("https://x.test/", "ok", f"2025-01-{i + 1:02d}T00:00:00Z", "t", f"version {i}", False, None)
        store_snapshot(db, read, "time_machine")

    class Extractor:
        calls = running = peak = 0

        async def extract(self, *_):
            self.calls += 1
            self.running += 1
            self.peak = max(self.peak, self.running)
            await asyncio.sleep(0.01)
            self.running -= 1
            return [], [], "fake"

    extractor = Extractor()
    await promises.collect(db, extractor, "x")
    assert (extractor.calls, extractor.peak) == (30, 12)
