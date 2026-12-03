"""Discovery from a name, and promises against what happened. Keenable and Claude are faked."""

import asyncio
import json
from datetime import date
from types import SimpleNamespace

import pytest

from naughty_or_nice.db import Database
from naughty_or_nice.discovery import Discoverer, registrable, score_candidates, website_field
from naughty_or_nice.pipeline import store_snapshot
from naughty_or_nice.promises import check, collect, decide, resolve_deadline
from naughty_or_nice.timemachine import PageRead

# ---- discovery --------------------------------------------------------------------------------------

LINKEDIN = {
    "https://www.linkedin.com/company/verda-ai/": "# Verda AI\nThe trust layer for AI media\nWebsite: https://verda.ai\n",
    "https://www.linkedin.com/company/verda-hospitalities-private-limited/": "# The Verda Hospitality\nWebsite: http://www.theverda.com\n",
    "https://www.linkedin.com/company/verda-cloud/": "# Verda\nThe full-stack AI cloud\nView all 299 employees\nWebsite: https://verda.fi\n",
}


class FakeKeenable:
    def __init__(self):
        self.searches = []

    async def search(self, query, max_results=10, site=None, **_):
        self.searches.append((query, site))
        if site == "linkedin.com" or "LinkedIn" in query:
            urls = ["https://linkedin.com/company/verda-ai", "https://linkedin.com/company/verda-hospitalities-private-limited",
                    "https://linkedin.com/company/verda-cloud"]
        elif site:
            urls = []
        else:
            urls = ["https://www.crunchbase.com/organization/verda", "https://verda.com", "https://verda.com/pricing",
                    "https://verdainteractive.com", "https://verda.ai"]
        return SimpleNamespace(results=[SimpleNamespace(url=u, title=u.split("/")[2], snippet="") for u in urls])

    async def fetch(self, url, **_):
        if url in LINKEDIN:
            return SimpleNamespace(results=[SimpleNamespace(content=LINKEDIN[url], error=None, url=url)])
        if url.startswith("https://verda.fi"):
            return SimpleNamespace(results=[SimpleNamespace(content="Verda", error=None, url="https://verda.com/")])
        if "theverda" in url:
            return SimpleNamespace(results=[SimpleNamespace(content="hotel", error=None, url="https://www.theverda.com/")])
        return SimpleNamespace(results=[SimpleNamespace(content="", error="not_found", url=url)])


class FakeTM:
    HISTORY = {"https://verda.com/": 11, "https://verda.com/pricing": 3, "https://verda.com/blog": 5}

    async def versions(self, url, **_):
        return ["2026-01-01T00:00:00Z"] * self.HISTORY.get(url, 0)


def test_registrable_and_website_field():
    assert registrable("www.verda.com") == "verda.com" and registrable("app.example.co.uk") == "example.co.uk"
    assert website_field("x\nWebsite: https://verda.fi\nIndustry") == "https://verda.fi"
    assert website_field("Website\nlovable.dev") == "https://lovable.dev"
    assert website_field("no website here") is None


def test_scoring_ignores_aggregators_and_prefers_the_name():
    cands = score_candidates("Verda", [("https://www.crunchbase.com/organization/verda", "Verda"), ("https://verda.com", "Verda"),
                                       ("https://verdainteractive.com", "Verda Interactive")])
    assert cands[0].domain == "verda.com" and "crunchbase.com" not in {c.domain for c in cands}


def test_discovery_picks_the_right_linkedin_through_a_redirect():
    d = asyncio.run(Discoverer(FakeKeenable(), FakeTM()).discover("Verda"))
    assert d.domain == "verda.com"
    assert d.pages["pricing"] == "https://verda.com/pricing" and d.pages["news"] == "https://verda.com/blog"
    assert d.pages["customers"] == "https://verda.com/"  # no customers page: the homepage's logo wall
    assert d.linkedin == "https://www.linkedin.com/company/verda-cloud/"  # verda.fi redirects to verda.com
    assert "redirects to verda.com" in d.linkedin_evidence
    assert any("verda-ai" in n and "verda.ai" in n for n in d.notes)  # the unrelated Verda AI is rejected
    assert not any("theverda" in (d.linkedin or "") for _ in [0])  # theverda.com contains 'verda.com' but is not it


# ---- promises ---------------------------------------------------------------------------------------

def test_deadlines():
    assert resolve_deadline({"deadline": "2025-09-30", "deadline_text": "Q3 2025"}, "2025-03-01T00:00:00Z") == ("2025-09-30", False)
    assert resolve_deadline({"deadline": "2031-01-01"}, "2025-03-01T00:00:00Z") == (None, False)  # implausible
    assert resolve_deadline({"deadline": None, "deadline_text": "coming soon"}, "2025-03-01T00:00:00Z") == ("2025-08-28", True)
    assert resolve_deadline({"deadline": None, "deadline_text": None}, "2025-03-01T00:00:00Z") == (None, False)
    # page captured in November about a deadline that names its year: kept
    assert resolve_deadline({"deadline": "2024-03-31", "deadline_text": "late March 2024"}, "2024-11-09T00:00:00Z") == ("2024-03-31", False)
    assert resolve_deadline({"deadline": "2024-03-31", "deadline_text": "late March"}, "2024-11-09T00:00:00Z") == (None, False)


def test_decide_needs_real_quotes():
    sources = [{"url": "https://x.test/changelog", "date": "2025-10-02", "text": "Introducing EU regions: now live in Frankfurt.", "kind": "news page"}]
    p = {"still_on_page": 1}
    status, ev = decide(p, {"status": "kept", "evidence": [{"source": 0, "quote": "now live in Frankfurt"}]}, sources)
    assert status == "kept" and ev[0]["url"].endswith("changelog")
    status, _ = decide(p, {"status": "kept", "evidence": [{"source": 0, "quote": "now live in Paris"}]}, sources)
    assert status == "overdue"  # invented quote: not evidence
    status, _ = decide(p, {"status": "missed", "evidence": [{"source": 5, "quote": "x"}]}, sources)
    assert status == "overdue"  # cites a source that does not exist
    status, _ = decide({"still_on_page": 0}, {"status": "unclear", "evidence": []}, sources)
    assert status == "dropped"


class PromiseExtractor:
    async def extract(self, kind, content, captured_at=None):
        if "EU regions" in content:
            return [{"key": "launch eu regions", "name": "Launch EU regions", "what": "Launch EU regions", "category": "expansion",
                     "quote": "EU regions coming in Q3 2025", "deadline_text": "Q3 2025", "deadline": "2025-09-30"}], [], "fake"
        return [], [], "fake"


class Judge:
    def __init__(self, verdict):
        self.verdict = verdict
        self.messages = self

    async def create(self, **_):
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=json.dumps(self.verdict))])


class SearchNothing:
    async def search(self, *a, **k):
        return SimpleNamespace(results=[])


@pytest.mark.parametrize("still_there,verdict,expected", [
    (True, {"status": "kept", "reason": "shipped", "evidence": [{"source": 0, "quote": "EU regions are live"}]}, ("promise_kept", "nice")),
    (True, {"status": "unclear", "reason": "-", "evidence": []}, ("promise_overdue", "neutral")),
    (False, {"status": "unclear", "reason": "-", "evidence": []}, ("promise_dropped", "naughty")),
])
def test_collect_and_check(tmp_path, still_there, verdict, expected):
    db = Database(tmp_path / "p.db")
    db.run("INSERT INTO companies (id, name, created_at, domain) VALUES ('x', 'X', '2025-01-01T00:00:00Z', 'x.test')")
    db.run("INSERT INTO pages (company_id, kind, url) VALUES ('x', 'homepage', 'https://x.test/')")
    store_snapshot(db, PageRead("https://x.test/", "ok", "2025-03-01T00:00:00Z", "t", "# X\n\nEU regions coming in Q3 2025", False, None), "time_machine")
    later = "# X\n\nEU regions coming in Q3 2025\n\nEU regions are live" if still_there else "# X\n\nEU regions are live"
    store_snapshot(db, PageRead("https://x.test/", "ok", "2025-11-01T00:00:00Z", "t", later, False, None), "time_machine")
    assert asyncio.run(collect(db, PromiseExtractor(), "x")) == 1
    p = db.one("SELECT * FROM promises")
    assert p["deadline"] == "2025-09-30" and p["first_seen"].startswith("2025-03-01") and p["still_on_page"] == int(still_there)
    n = asyncio.run(check(db, Judge(verdict), "m", SearchNothing(), "x", today=date(2026, 1, 1)))
    assert n == 1
    ev = db.one("SELECT * FROM events WHERE kind = 'promises'")
    assert (ev["event_type"], ev["label"]) == expected
    assert json.loads(ev["before_json"])["quote"] == "EU regions coming in Q3 2025"
    # checked again within a week: nothing new; never duplicated
    assert asyncio.run(check(db, Judge(verdict), "m", SearchNothing(), "x", today=date(2026, 1, 1))) == 0
    assert db.one("SELECT COUNT(*) n FROM events WHERE kind = 'promises'")["n"] == 1
