from types import SimpleNamespace

import pytest

from naughty_or_nice import website_scan


@pytest.mark.parametrize(("history_error", "expected"), [(False, "empty"), (True, "failed")])
async def test_website_report_preserves_url_and_publishes_live_before_archive(monkeypatch, history_error, expected):
    submitted = "http://www.example.com/pricing?region=eu"
    redirected = "https://www.example.com/plans?region=eu"
    archive_started = False
    events = []
    fetched = []

    async def fetch(url, *, max_age_hours):
        assert max_age_hours == 0
        fetched.append(url)
        return SimpleNamespace(results=[SimpleNamespace(
            error=None, content="Pro costs €20", url=redirected if url == submitted else url,
        )])

    async def search(query, **kwargs):
        assert fetched[0] == submitted
        return SimpleNamespace(results=[])

    async def versions(url, **kwargs):
        nonlocal archive_started
        archive_started = True
        assert any(event["type"] == "website_live" and event["url"] == submitted for event in events)
        if history_error:
            raise RuntimeError("Archive unreachable")
        return []

    async def extract(db, extractor, kind, content, captured):
        assert not archive_started
        return SimpleNamespace(facts=[{"quote": content}])

    monkeypatch.setattr(website_scan, "rt", lambda: SimpleNamespace(
        s=SimpleNamespace(backfill_from="2025-01-01"),
        keenable=SimpleNamespace(fetch=fetch, search=search),
        tm=SimpleNamespace(versions=versions),
        db=SimpleNamespace(all=lambda *args: []),
        extractor=object(),
    ))
    monkeypatch.setattr(website_scan, "extract_cached", extract)

    await website_scan.check_website(submitted, "example.com", events.append)

    assert fetched == [submitted, "http://www.example.com/"]
    assert events[0] == {"type": "website_meta", "url": submitted}
    live = next(event for event in events if event["type"] == "website_live" and event["url"] == submitted)
    assert live["quotes"] == ["Pro costs €20"]
    assert live["sourceUrl"] == redirected
    assert {event["status"] for event in events if event["type"] == "website_history"} == {expected}
