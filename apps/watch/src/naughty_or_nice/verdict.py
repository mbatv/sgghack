"""A company's place on the list: naughty, nice, or not enough history to say.

  coverage    = months with at least one usable snapshot / months asked for, averaged over the company's pages
  check_twice if coverage is below the minimum ("Check it Twice"): we never guess
  naughty     if a confirmed naughty event happened in the last `window_days`, or an unconfirmed one is the
              newest thing we know (the live flip)
  nice        otherwise
  nice streak = whole months since the last naughty event (or since history starts)
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta


def _parse(ts: str) -> datetime:
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def month_keys(start: datetime, end: datetime) -> list[str]:
    keys: list[str] = []
    y, m = start.year, start.month
    while (y, m) <= (end.year, end.month):
        keys.append(f"{y:04d}-{m:02d}")
        m += 1
        if m == 13:
            y, m = y + 1, 1
    return keys


def coverage(snapshot_times: list[str], start: str, end: datetime | None = None) -> tuple[int, int]:
    """(months covered, months asked for) for one page."""
    end = end or datetime.now(UTC)
    wanted = month_keys(_parse(start), end)
    have = {_parse(t).strftime("%Y-%m") for t in snapshot_times}
    return sum(1 for k in wanted if k in have), len(wanted)


def months_between(a: datetime, b: datetime) -> int:
    months = (b.year - a.year) * 12 + (b.month - a.month)
    if b.day < a.day:
        months -= 1
    return max(0, months)


@dataclass
class Verdict:
    status: str  # naughty | nice | check_twice
    coverage: float
    nice_streak_months: int
    reason: str
    last_naughty_at: str | None


def verdict(events: list[dict], page_coverages: list[tuple[int, int]], *, history_start: str | None,
            window_days: int = 90, min_coverage: float = 0.3, now: datetime | None = None) -> Verdict:
    now = now or datetime.now(UTC)
    ratios = [c / w for c, w in page_coverages if w]
    cov = sum(ratios) / len(ratios) if ratios else 0.0

    naughty = sorted((e for e in events if e["label"] == "naughty"), key=lambda e: e["occurred_at"])
    last_naughty = naughty[-1] if naughty else None
    streak_from = _parse(last_naughty["occurred_at"]) if last_naughty else (_parse(history_start) if history_start else now)
    streak = months_between(streak_from, now)

    if cov < min_coverage:
        return Verdict("check_twice", cov, streak, f"Check it Twice: only {cov:.0%} of months have verified facts", last_naughty and last_naughty["occurred_at"])

    if last_naughty and _parse(last_naughty["occurred_at"]) >= now - timedelta(days=window_days):
        state = "unconfirmed" if last_naughty.get("provisional") else "confirmed"
        return Verdict("naughty", cov, 0, f"{last_naughty['reason']} ({state}, {last_naughty['occurred_at'][:10]})", last_naughty["occurred_at"])

    if last_naughty:
        reason = f"Nice for {streak} month{'s' if streak != 1 else ''} since: {last_naughty['reason']}"
    else:
        reason = f"No naughty events in {streak} month{'s' if streak != 1 else ''} of history"
    return Verdict("nice", cov, streak, reason, last_naughty and last_naughty["occurred_at"])
