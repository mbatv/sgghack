"""Property tests: random snapshot histories, invariants that must always hold."""

from hypothesis import given, settings, strategies as st

from naughty_or_nice.signals import Obs, events_for_series
from naughty_or_nice.textmatch import name_key

NAMES = ["Starter", "Pro", "Team", "Business", "Scale", "Enterprise"]
CUSTOMERS = ["Acme", "Globex", "Initech", "Umbrella", "Hooli", "Stark", "Wayne", "Tyrell"]
NAUGHTY_TYPES = {"plan_removed", "free_tier_removed", "free_plan_now_paid", "price_hidden", "price_increase",
                 "customer_removed", "positioning_churn"}

plan_st = st.builds(
    lambda name, amount, period, pct: {"key": name_key(name), "name": name, "amount": amount, "currency": "EUR",
                                       "period": period, "is_free": amount == 0 and pct is None, "percent_fee": pct,
                                       "quote": f"{name} {amount} {pct}"},
    st.sampled_from(NAMES), st.sampled_from([None, 0, 9, 19, 49, 99]), st.sampled_from(["month", "year", "usage"]),
    st.sampled_from([None, None, 2.9, 3.9, 4.5]),
)


def dedupe(facts):
    out = {}
    for f in facts:
        out.setdefault(f["key"], f)
    return list(out.values())


pricing_snapshot = st.one_of(st.none(), st.lists(plan_st, max_size=5).map(dedupe))
customer_snapshot = st.one_of(st.none(), st.lists(st.sampled_from(CUSTOMERS), max_size=8, unique=True).map(
    lambda ns: [{"key": name_key(n), "name": n, "quote": n} for n in ns]))


def to_series(snaps):
    return [Obs(ref=i, at=f"20{25 + i // 12}-{i % 12 + 1:02d}-10T00:00:00Z", facts=s) for i, s in enumerate(snaps)]


def check_invariants(kind, snaps, events):
    usable_refs = {i for i, s in enumerate(snaps) if s}
    last_usable = max(usable_refs) if usable_refs else None
    fps = [e.fingerprint for e in events]
    assert len(fps) == len(set(fps)), "duplicate events"
    for e in events:
        assert e.label in ("naughty", "nice", "neutral")
        if e.label == "naughty":
            assert e.event_type in NAUGHTY_TYPES, e.event_type
        assert e.after_ref in usable_refs, "event after a gap snapshot"
        assert e.before_ref in usable_refs or e.before_ref is None
        assert e.before_ref is None or e.before_ref < e.after_ref
        assert e.provisional == (e.after_ref == last_usable)
        assert e.occurred_at == to_series(snaps)[e.after_ref].at
        if e.event_type.endswith("_removed"):
            assert e.before is not None and e.before.get("quote"), "removal without a before receipt"
        if e.event_type.endswith("_added"):
            assert e.after is not None and e.after.get("quote"), "addition without an after receipt"
    times = [e.occurred_at for e in events]
    assert times == sorted(times)


@settings(max_examples=600, deadline=None)
@given(st.lists(pricing_snapshot, min_size=0, max_size=14))
def test_pricing_invariants(snaps):
    events = events_for_series("pricing", to_series(snaps))
    check_invariants("pricing", snaps, events)
    # Deterministic: the same history always gives the same events.
    again = events_for_series("pricing", to_series(snaps))
    assert [e.fingerprint for e in again] == [e.fingerprint for e in events]


@settings(max_examples=600, deadline=None)
@given(st.lists(customer_snapshot, min_size=0, max_size=14))
def test_customer_invariants(snaps):
    check_invariants("customers", snaps, events_for_series("customers", to_series(snaps)))


@settings(max_examples=300, deadline=None)
@given(st.lists(pricing_snapshot.filter(bool), min_size=1, max_size=1), st.integers(2, 10))
def test_unchanging_page_never_produces_events(one, n):
    assert events_for_series("pricing", to_series(one * n)) == []


@settings(max_examples=300, deadline=None)
@given(st.lists(plan_st, min_size=1, max_size=4).map(dedupe), st.lists(plan_st, min_size=1, max_size=4).map(dedupe),
       st.integers(1, 4), st.integers(1, 4))
def test_single_blip_between_stable_runs_is_invisible(stable, blip, left, right):
    """A..A X A..A gives the same events as A..A A A..A: one odd month never reaches the list."""
    with_blip = [stable] * left + [blip] + [stable] * right
    assert events_for_series("pricing", to_series(with_blip)) == []


@settings(max_examples=300, deadline=None)
@given(st.lists(customer_snapshot, min_size=2, max_size=10), st.lists(st.integers(0, 9), max_size=5))
def test_gaps_never_change_the_events(snaps, gap_positions):
    """Inserting snapshots with no facts anywhere never changes what is reported, apart from refs."""
    base = events_for_series("customers", to_series(snaps))
    with_gaps = list(snaps)
    for p in sorted(gap_positions, reverse=True):
        with_gaps.insert(min(p, len(with_gaps)), None)
    gapped = events_for_series("customers", to_series(with_gaps))
    assert [(e.event_type, e.item, e.label) for e in gapped] == [(e.event_type, e.item, e.label) for e in base]
