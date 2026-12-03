"""From a page's snapshot series to dated, labelled events. Pure functions: no I/O, fully testable.

Rules that keep the list trustworthy:
  * Gaps are not events. A snapshot with no verified facts of its kind is skipped, never read as "everything removed".
  * One-snapshot blips are noise. If an item's state at snapshot i differs from i-1 and i+1, which agree,
    the blip is suppressed (an extraction miss or a page A/B test, not a business decision).
  * Renames are not removals. A plan that disappears while a plan with the same price appears, or whose name
    is a near match, is a rename (neutral).
  * The newest transition is provisional: nothing after it confirms it yet. A sharp, unconfirmed drop in the
    customer list is reported once as "needs a re-check", never as a burst of naughty events.
  * Every event points at the observations it came from, so its before/after receipts can be shown.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Callable, Hashable

from .textmatch import headline_similarity, similar_names

ABSENT = None  # state of an item that is not on the page
POLISH_THRESHOLD = 80.0  # headline similarity at or above this is wording polish, not a new message
CHURN_WINDOW_DAYS = 180
SHARP_DROP_MIN = 3
SHARP_DROP_SHARE = 0.5


@dataclass(frozen=True)
class Obs:
    """One snapshot of one page. `facts` is None (or empty) when the snapshot has no verified facts."""

    ref: Any  # e.g. snapshot id / history key; carried into events untouched
    at: str  # ISO 8601 UTC
    facts: list[dict] | None


@dataclass
class Event:
    kind: str
    event_type: str
    label: str  # naughty | nice | neutral
    reason: str
    occurred_at: str
    item: str
    before: dict | None
    after: dict | None
    before_ref: Any
    after_ref: Any
    provisional: bool = False
    extra: dict = field(default_factory=dict)

    @property
    def fingerprint(self) -> str:
        raw = f"{self.kind}|{self.event_type}|{self.item}|{self.before_ref}|{self.after_ref}"
        return hashlib.sha256(raw.encode()).hexdigest()[:32]


def _parse(ts: str) -> datetime:
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def _plan_state(f: dict) -> tuple:
    amount = None if f.get("amount") is None else round(float(f["amount"]), 2)
    pct = None if f.get("percent_fee") is None else round(float(f["percent_fee"]), 3)
    return (amount, f.get("currency"), f.get("period"), bool(f.get("is_free")), pct)


def _is_free(state: tuple) -> bool:
    amount, _cur, _per, free, pct = state
    return bool(free) or (amount == 0 and pct is None)


def _money(f: dict | None) -> str:
    if not f:
        return "-"
    if f.get("is_free") or (f.get("amount") == 0 and f.get("percent_fee") is None):
        return "free"
    if f.get("amount") is None:
        return "no public price"
    period = {"month": "/month", "year": "/year", "one_time": " one-time", "usage": " per transaction"}.get(f.get("period") or "", "")
    cur = f.get("currency") or ""
    fixed = f"{cur} {f['amount']:g}".strip()
    if f.get("percent_fee") is not None:
        return f"{f['percent_fee']:g}% + {fixed}{period}" if f["amount"] else f"{f['percent_fee']:g}%{period}"
    return f"{fixed}{period}"


def _smooth(columns: dict[str, list[Hashable]]) -> tuple[dict[str, list[Hashable]], list[tuple[str, int]]]:
    """Removes one-snapshot blips per item. Returns smoothed columns and the (item, index) pairs suppressed."""
    suppressed: list[tuple[str, int]] = []
    out: dict[str, list[Hashable]] = {}
    for item, col in columns.items():
        s = list(col)
        for i in range(1, len(s) - 1):
            if s[i] != s[i - 1] and col[i + 1] == s[i - 1]:
                suppressed.append((item, i))
                s[i] = s[i - 1]
        out[item] = s
    return out, suppressed


def _usable(series: list[Obs]) -> list[Obs]:
    ordered = sorted(series, key=lambda o: _parse(o.at))
    return [o for o in ordered if o.facts]


def events_for_series(kind: str, series: list[Obs]) -> list[Event]:
    obs = _usable(series)
    if len(obs) < 2:
        return []
    if kind == "pricing":
        return _pricing_events(obs)
    if kind == "customers":
        return _customer_events(obs)
    if kind == "homepage":
        return _headline_events(obs)
    raise ValueError(f"unknown kind {kind!r}")


# ---- shared machinery -----------------------------------------------------------------------------


def _columns(obs: list[Obs], state_of: Callable[[dict], Hashable]) -> tuple[dict[str, list[Hashable]], list[dict[str, dict]]]:
    by_obs: list[dict[str, dict]] = [{f["key"]: f for f in o.facts or []} for o in obs]
    items = sorted({k for d in by_obs for k in d})
    cols = {it: [state_of(d[it]) if it in d else ABSENT for d in by_obs] for it in items}
    return cols, by_obs


def _last_real(item: str, idx: int, raw: list[Hashable], smooth: list[Hashable], by_obs: list[dict[str, dict]], obs: list[Obs]):
    """The newest observation at or before idx where the item really had its smoothed state: the receipt to show."""
    for j in range(idx, -1, -1):
        if raw[j] == smooth[idx]:
            return by_obs[j].get(item), obs[j].ref
    return by_obs[idx].get(item), obs[idx].ref


def _merge_near_duplicates(cols: dict[str, list[Hashable]], by_obs: list[dict[str, dict]]) -> dict[str, list[Hashable]]:
    """Two keys that never co-occur and whose names are near-identical are the same item spelt two ways."""
    keys = sorted(cols)
    alias: dict[str, str] = {}
    for i, a in enumerate(keys):
        if a in alias:
            continue
        for b in keys[i + 1 :]:
            if b in alias:
                continue
            co_occur = any(cols[a][t] is not ABSENT and cols[b][t] is not ABSENT for t in range(len(by_obs)))
            if not co_occur and similar_names(a, b, 92.0):
                alias[b] = a
    if not alias:
        return cols
    merged: dict[str, list[Hashable]] = {k: list(v) for k, v in cols.items() if k not in alias}
    for b, a in alias.items():
        for t, v in enumerate(cols[b]):
            if v is not ABSENT:
                merged[a][t] = v
                f = by_obs[t].pop(b)
                by_obs[t][a] = {**f, "key": a}
    return merged


# ---- pricing --------------------------------------------------------------------------------------


def _pricing_events(obs: list[Obs]) -> list[Event]:
    raw, by_obs = _columns(obs, _plan_state)
    raw = _merge_near_duplicates(raw, by_obs)
    smooth, _ = _smooth(raw)
    events: list[Event] = []
    last = len(obs) - 1

    for t in range(1, len(obs)):
        removed = [k for k in smooth if smooth[k][t - 1] is not ABSENT and smooth[k][t] is ABSENT]
        added = [k for k in smooth if smooth[k][t - 1] is ABSENT and smooth[k][t] is not ABSENT]
        provisional = t == last

        # Renames: same price/period, one gone and one new in the same step.
        renamed: set[str] = set()
        for r in removed:
            for a in added:
                if a in renamed:
                    continue
                if smooth[r][t - 1] == smooth[a][t]:
                    before, bref = _last_real(r, t - 1, raw[r], smooth[r], by_obs, obs)
                    after = by_obs[t].get(a)
                    events.append(Event("pricing", "plan_renamed", "neutral",
                                        f"Plan '{before['name'] if before else r}' renamed to '{after['name'] if after else a}' at the same price",
                                        obs[t].at, f"{r}->{a}", before, after, bref, obs[t].ref, provisional))
                    renamed.update({r, a})
                    break

        for r in removed:
            if r in renamed:
                continue
            before, bref = _last_real(r, t - 1, raw[r], smooth[r], by_obs, obs)
            was_free = _is_free(smooth[r][t - 1])
            etype, reason = (
                ("free_tier_removed", f"Free plan '{before['name'] if before else r}' removed")
                if was_free
                else ("plan_removed", f"Plan '{before['name'] if before else r}' ({_money(before)}) removed")
            )
            events.append(Event("pricing", etype, "naughty", reason, obs[t].at, r, before, None, bref, obs[t].ref, provisional))

        for a in added:
            if a in renamed:
                continue
            after = by_obs[t].get(a)
            is_free = _is_free(smooth[a][t])
            if is_free:
                events.append(Event("pricing", "free_tier_added", "nice", f"Free plan '{after['name'] if after else a}' added",
                                    obs[t].at, a, None, after, obs[t - 1].ref, obs[t].ref, provisional))
            else:
                events.append(Event("pricing", "plan_added", "neutral", f"Plan '{after['name'] if after else a}' ({_money(after)}) added",
                                    obs[t].at, a, None, after, obs[t - 1].ref, obs[t].ref, provisional))

        for k in smooth:
            prev, cur = smooth[k][t - 1], smooth[k][t]
            if prev is ABSENT or cur is ABSENT or prev == cur:
                continue
            before, bref = _last_real(k, t - 1, raw[k], smooth[k], by_obs, obs)
            after = by_obs[t].get(k)
            name = (after or before or {}).get("name", k)
            p_amt, p_cur, p_per, p_free, p_pct = prev
            c_amt, c_cur, c_per, c_free, c_pct = cur
            if p_free and not c_free and (c_amt or 0) > 0:
                ev = ("free_plan_now_paid", "naughty", f"'{name}' was free, now {_money(after)}")
            elif not p_free and c_free:
                ev = ("plan_now_free", "nice", f"'{name}' was {_money(before)}, now free")
            elif p_amt is not None and c_amt is None:
                ev = ("price_hidden", "naughty", f"'{name}' price ({_money(before)}) no longer shown")
            elif p_amt is None and c_amt is not None:
                ev = ("price_published", "nice", f"'{name}' now shows its price: {_money(after)}")
            elif p_cur != c_cur or p_per != c_per or (p_pct is None) != (c_pct is None):
                ev = ("billing_changed", "neutral", f"'{name}' billing changed: {_money(before)} -> {_money(after)}")
            elif p_pct != c_pct:
                # Fee pricing: the percentage decides. If the fixed part moved the other way, call it neutral.
                up = c_pct > p_pct
                fixed_other_way = p_amt is not None and c_amt is not None and c_amt != p_amt and (c_amt > p_amt) != up
                if fixed_other_way:
                    ev = ("billing_changed", "neutral", f"'{name}' fees changed both ways: {_money(before)} -> {_money(after)}")
                else:
                    ev = ("price_increase" if up else "price_decrease", "naughty" if up else "nice",
                          f"'{name}' fee {'up' if up else 'down'}: {_money(before)} -> {_money(after)}")
            elif c_amt > p_amt:
                pct = (c_amt - p_amt) / p_amt * 100 if p_amt else 0
                ev = ("price_increase", "naughty", f"'{name}' price up {pct:.0f}%: {_money(before)} -> {_money(after)}")
            elif c_amt < p_amt:
                pct = (p_amt - c_amt) / p_amt * 100 if p_amt else 0
                ev = ("price_decrease", "nice", f"'{name}' price down {pct:.0f}%: {_money(before)} -> {_money(after)}")
            else:
                continue
            events.append(Event("pricing", ev[0], ev[1], ev[2], obs[t].at, k, before, after, bref, obs[t].ref, provisional))
    return events


# ---- customers ------------------------------------------------------------------------------------


def _customer_events(obs: list[Obs]) -> list[Event]:
    raw, by_obs = _columns(obs, lambda f: True)
    raw = _merge_near_duplicates(raw, by_obs)
    smooth, _ = _smooth(raw)
    events: list[Event] = []
    last = len(obs) - 1

    for t in range(1, len(obs)):
        before_n = sum(1 for k in smooth if smooth[k][t - 1] is not ABSENT)
        removed = sorted(k for k in smooth if smooth[k][t - 1] is not ABSENT and smooth[k][t] is ABSENT)
        added = sorted(k for k in smooth if smooth[k][t - 1] is ABSENT and smooth[k][t] is not ABSENT)
        provisional = t == last
        sharp = len(removed) >= SHARP_DROP_MIN and len(removed) >= SHARP_DROP_SHARE * max(before_n, 1)

        if sharp and provisional:
            events.append(Event("customers", "customer_list_shrank", "neutral",
                                f"{len(removed)} of {before_n} customer names gone at once: needs a re-check before it counts",
                                obs[t].at, "list", None, None, obs[t - 1].ref, obs[t].ref, True,
                                {"removed": removed}))
        else:
            for r in removed:
                before, bref = _last_real(r, t - 1, raw[r], smooth[r], by_obs, obs)
                name = before["name"] if before else r
                events.append(Event("customers", "customer_removed", "naughty", f"Customer '{name}' removed from the page",
                                    obs[t].at, r, before, None, bref, obs[t].ref, provisional))
        for a in added:
            after = by_obs[t].get(a)
            name = after["name"] if after else a
            events.append(Event("customers", "customer_added", "nice", f"Customer '{name}' added",
                                obs[t].at, a, None, after, obs[t - 1].ref, obs[t].ref, provisional))
    return events


# ---- homepage headline ----------------------------------------------------------------------------


def _headline_events(obs: list[Obs]) -> list[Event]:
    """Each headline is mapped to a 'message': polish keeps the message, a dissimilar line starts a new one."""
    texts = [(o.facts or [{}])[0] for o in obs]
    message_ids: list[int] = []
    anchors: list[str] = []
    for f in texts:
        text = f.get("text", "")
        match = next((i for i, a in enumerate(anchors) if headline_similarity(a, text) >= POLISH_THRESHOLD), None)
        if match is None:
            anchors.append(text)
            match = len(anchors) - 1
        message_ids.append(match)

    raw = {"headline": list(message_ids)}
    smooth, _ = _smooth(raw)
    by_obs = [{"headline": f} for f in texts]
    events: list[Event] = []
    last_change_at: str | None = None
    for t in range(1, len(obs)):
        if smooth["headline"][t] == smooth["headline"][t - 1]:
            continue
        before, bref = _last_real("headline", t - 1, raw["headline"], smooth["headline"], by_obs, obs)
        after = texts[t]
        churn = last_change_at is not None and (_parse(obs[t].at) - _parse(last_change_at)).days <= CHURN_WINDOW_DAYS
        if churn:
            days = (_parse(obs[t].at) - _parse(last_change_at)).days
            ev = Event("homepage", "positioning_churn", "naughty",
                       f"Second change of message in {days} days: now '{after.get('text')}'",
                       obs[t].at, "headline", before, after, bref, obs[t].ref, t == len(obs) - 1)
        else:
            ev = Event("homepage", "repositioned", "neutral", f"New message: '{after.get('text')}'",
                       obs[t].at, "headline", before, after, bref, obs[t].ref, t == len(obs) - 1)
        events.append(ev)
        last_change_at = obs[t].at
    return events
