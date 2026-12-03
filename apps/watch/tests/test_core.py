"""Quote checks, fact verification, signal rules and the verdict."""

from datetime import UTC, datetime

import pytest

from naughty_or_nice.facts import (
    Customer, CustomersExtraction, Headline, HomepageExtraction, Plan, PricingExtraction, verify,
)
from naughty_or_nice.signals import Obs, events_for_series
from naughty_or_nice.textmatch import amount_in_quote, markdown_to_text, name_key, quote_on_page
from naughty_or_nice.verdict import coverage, verdict

PAGE = """# Pricing

| Plan | Price |
|---|---|
| **Starter** | Free forever |
| [Pro](https://x.test/pro) | €49 / month |
| Business | €1.299,00 per year |

Trusted by **Acme Inc.**, Globex and “Initech”.
Enterprise — contact sales.
"""


# ---- textmatch ------------------------------------------------------------------------------------

def test_markdown_is_flattened():
    text = markdown_to_text(PAGE)
    assert "https://x.test/pro" not in text
    assert "Pro" in text and "**" not in text


@pytest.mark.parametrize("quote", ["Pro €49 / month", "Starter Free forever", "Trusted by Acme Inc., Globex",
                                   '"Initech"', "Enterprise - contact sales", "  pro   €49 / MONTH "])
def test_quotes_on_page(quote):
    assert quote_on_page(quote, PAGE)


@pytest.mark.parametrize("quote", ["Pro €59 / month", "Premium", "Trusted by Hooli", "a"])
def test_quotes_not_on_page(quote):
    assert not quote_on_page(quote, PAGE)


@pytest.mark.parametrize("amount,quote,ok", [
    (49, "€49 / month", True), (49.0, "€49.00/mo", True), (1299, "€1.299,00 per year", True),
    (1299, "$1,299 per year", True), (59, "€49 / month", False), (0, "Free forever", True),
    (0, "Starter", False), (None, "contact sales", True), (4.9, "€49", False),
])
def test_amount_in_quote(amount, quote, ok):
    assert amount_in_quote(amount, quote) is ok


def test_name_key_ignores_case_punctuation_and_suffixes():
    assert name_key("ACME, Inc.") == name_key("acme") == "acme"
    assert name_key("Globex Corporation") == "globex"


# ---- fact verification ----------------------------------------------------------------------------

def test_verify_pricing_keeps_true_facts_and_drops_invented_ones():
    ex = PricingExtraction(plans=[
        Plan(name="Starter", amount=0, currency=None, period="month", is_free=True, quote="Starter | Free forever"),
        Plan(name="Pro", amount=49, currency="eur", period="month", is_free=False, quote="Pro | €49 / month"),
        Plan(name="Pro", amount=49, currency="EUR", period="month", is_free=False, quote="Pro | €49 / month"),
        Plan(name="Ultra", amount=99, currency="EUR", period="month", is_free=False, quote="Ultra €99"),
        Plan(name="Business", amount=1399, currency="EUR", period="year", is_free=False, quote="Business | €1.299,00 per year"),
        Plan(name="Team", amount=49, currency="EUR", period="month", is_free=False, quote="Pro | €49 / month"),
    ])
    kept, dropped = verify("pricing", ex, PAGE)
    assert [f["key"] for f in kept] == ["pro", "starter"]
    assert next(f for f in kept if f["key"] == "pro")["currency"] == "EUR"
    reasons = {(d["name"], d["drop_reason"]) for d in dropped}
    assert ("Pro", "duplicate") in reasons
    assert ("Ultra", "quote_not_on_page") in reasons
    assert ("Business", "amount_not_in_quote") in reasons
    assert ("Team", "name_not_near_quote") in reasons


def test_verify_customers_and_headline():
    kept, dropped = verify("customers", CustomersExtraction(customers=[
        Customer(name="Acme", quote="Trusted by Acme Inc."), Customer(name="Hooli", quote="Trusted by Hooli"),
    ]), PAGE)
    assert [f["key"] for f in kept] == ["acme"] and dropped[0]["drop_reason"] == "quote_not_on_page"

    kept, _ = verify("homepage", HomepageExtraction(headline=Headline(text="Pricing", quote="# Pricing")), PAGE)
    assert kept and kept[0]["key"] == "headline"
    kept, dropped = verify("homepage", HomepageExtraction(headline=Headline(text="We sell rockets", quote="Pricing")), PAGE)
    assert not kept and dropped[0]["drop_reason"] == "headline_not_in_quote"


# ---- signals --------------------------------------------------------------------------------------

def plan(name, amount, free=False, period="month", cur="EUR"):
    return {"key": name_key(name), "name": name, "amount": amount, "currency": cur, "period": period,
            "is_free": free, "quote": f"{name} {amount}"}


def cust(name):
    return {"key": name_key(name), "name": name, "quote": name}


def series(*facts_by_month):
    return [Obs(ref=i, at=f"2025-{i + 1:02d}-15T00:00:00Z", facts=f) for i, f in enumerate(facts_by_month)]


def types(events):
    return [(e.event_type, e.label) for e in events]


def test_price_increase_and_decrease():
    ev = events_for_series("pricing", series([plan("Pro", 49)], [plan("Pro", 59)], [plan("Pro", 59)], [plan("Pro", 39)]))
    assert types(ev) == [("price_increase", "neutral"), ("price_decrease", "nice")]
    assert ev[0].before["amount"] == 49 and ev[0].after["amount"] == 59 and not ev[0].provisional
    assert ev[1].provisional  # newest transition: nothing after it yet


def test_one_month_blip_is_suppressed():
    ev = events_for_series("pricing", series([plan("Pro", 49)], [plan("Pro", 99)], [plan("Pro", 49)], [plan("Pro", 49)]))
    assert ev == []
    ev = events_for_series("customers", series([cust("Acme"), cust("Globex")], [cust("Globex")], [cust("Acme"), cust("Globex")]))
    assert ev == []


def test_gaps_are_not_removals():
    ev = events_for_series("pricing", series([plan("Pro", 49)], None, [], [plan("Pro", 49)]))
    assert ev == []


def test_rename_is_neutral_not_naughty():
    ev = events_for_series("pricing", series([plan("Pro", 49)], [plan("Professional", 49)], [plan("Professional", 49)]))
    assert types(ev) == [("plan_renamed", "neutral")]


def test_spelling_variant_is_the_same_plan():
    ev = events_for_series("pricing", series([plan("Pro Plan", 49)], [plan("Pro-Plan", 49)], [plan("Pro-Plan", 49)]))
    assert ev == []


def test_free_tier_removed_and_hidden_price():
    ev = events_for_series("pricing", series(
        [plan("Free", 0, free=True), plan("Pro", 49)],
        [plan("Pro", 49)],
        [plan("Pro", None)],
        [plan("Pro", None)],
    ))
    assert types(ev) == [("free_tier_removed", "neutral"), ("price_hidden", "neutral")]


def test_customer_delisting_is_neutral_and_adding_is_nice():
    base = [cust(n) for n in ("Acme", "Globex", "Initech", "Umbrella")]
    ev = events_for_series("customers", series(base, base[1:], base[1:], base[1:] + [cust("Hooli")]))
    assert types(ev) == [("customer_removed", "neutral"), ("customer_added", "nice")]
    assert ev[0].before["name"] == "Acme" and ev[0].after is None


def test_sharp_unconfirmed_drop_is_one_neutral_event():
    base = [cust(n) for n in ("A1", "B2", "C3", "D4", "E5", "F6")]
    ev = events_for_series("customers", series(base, base, base[:2]))
    assert types(ev) == [("customer_list_shrank", "neutral")]
    # even confirmed by the next snapshot, half the list at once stays one neutral event (redesign or partial read)
    ev = events_for_series("customers", series(base, base, base[:2], base[:2]))
    assert types(ev) == [("customer_list_shrank", "neutral")] and not ev[0].provisional


def test_headline_polish_vs_new_message_and_churn():
    h = lambda t: [{"key": "headline", "text": t, "quote": t}]
    ev = events_for_series("homepage", series(
        h("The fastest way to build websites"),
        h("The fastest way to build your websites"),  # polish
        h("AI agents for enterprise finance"),  # new message
        h("AI agents for enterprise finance"),
        h("Crypto payments for gamers"),  # another new message within 180 days -> churn
        h("Crypto payments for gamers"),
    ))
    assert types(ev) == [("repositioned", "neutral"), ("positioning_churn", "neutral")]


def test_events_are_chronological_even_if_input_is_not():
    s = series([plan("Pro", 49)], [plan("Pro", 59)], [plan("Pro", 59)])
    ev = events_for_series("pricing", list(reversed(s)))
    assert types(ev) == [("price_increase", "neutral")]


# ---- verdict --------------------------------------------------------------------------------------

NOW = datetime(2026, 12, 3, tzinfo=UTC)


def test_coverage_counts_months():
    assert coverage(["2026-10-02T00:00:00Z", "2026-10-30T00:00:00Z", "2026-12-01T00:00:00Z"], "2026-10-01T00:00:00Z", NOW) == (2, 3)


def test_verdict_states():
    full = [(24, 24)]
    assert verdict([], [(2, 24)], history_start="2025-01-01T00:00:00Z", now=NOW).status == "check_twice"
    v = verdict([], full, history_start="2025-01-01T00:00:00Z", now=NOW)
    assert v.status == "nice" and v.nice_streak_months == 23
    recent = {"label": "naughty", "occurred_at": "2026-11-20T00:00:00Z", "reason": "Price guarantee breached", "provisional": True}
    v = verdict([recent], full, history_start="2025-01-01T00:00:00Z", now=NOW)
    assert v.status == "nice"
    v = verdict([{**recent, "provisional": False}], full, history_start="2025-01-01T00:00:00Z", now=NOW)
    assert v.status == "naughty" and "verified" in v.reason
    old = {**recent, "occurred_at": "2026-03-01T00:00:00Z", "provisional": False}
    v = verdict([old], full, history_start="2025-01-01T00:00:00Z", now=NOW)
    assert v.status == "nice" and v.nice_streak_months == 9


# ---- transaction-fee pricing (e.g. CREEM: "3.9% + $0.40") -------------------------------------------

from naughty_or_nice.textmatch import percent_in_quote


@pytest.mark.parametrize("pct,quote,ok", [(3.9, "3.9% + $0.40 per transaction", True), (3.9, "3,9 % + 0,40 €", True),
                                          (4.5, "3.9% + $0.40", False), (3.9, "39% off", False)])
def test_percent_in_quote(pct, quote, ok):
    assert percent_in_quote(pct, quote) is ok


def test_verify_fee_plan_and_invented_percent():
    page = "Partner plan\n\nYou pay 3.9% + $0.40 per successful transaction."
    ok = Plan(name="Partner plan", amount=0.40, currency="USD", period="usage", is_free=False, percent_fee=3.9,
              quote="Partner plan")
    kept, dropped = verify("pricing", PricingExtraction(plans=[ok]), page)
    assert not kept and dropped[0]["drop_reason"] == "amount_not_in_quote"  # quote must hold the price
    ok.quote, ok.name = "You pay 3.9% + $0.40 per successful transaction", "pay"
    bad = ok.model_copy(update={"percent_fee": 2.9, "name": "transaction"})
    kept, dropped = verify("pricing", PricingExtraction(plans=[ok, bad]), page)
    assert [k["percent_fee"] for k in kept] == [3.9] and dropped[0]["drop_reason"] == "percent_not_in_quote"


def fee(pct, fixed=0.40, name="Partner"):
    return {"key": name_key(name), "name": name, "amount": fixed, "currency": "USD", "period": "usage",
            "is_free": False, "percent_fee": pct, "quote": f"{pct}% + ${fixed}"}


def test_fee_rise_and_cut():
    ev = events_for_series("pricing", series([fee(3.9)], [fee(4.5)], [fee(4.5)], [fee(2.9)], [fee(2.9)]))
    assert types(ev) == [("price_increase", "neutral"), ("price_decrease", "nice")]
    assert "3.9% + USD 0.4 usage-based" in ev[0].reason and "4.5%" in ev[0].reason


def test_fee_parts_moving_opposite_ways_is_neutral():
    ev = events_for_series("pricing", series([fee(3.9, 0.40)], [fee(3.5, 0.60)], [fee(3.5, 0.60)]))
    assert types(ev) == [("billing_changed", "neutral")]


def test_fixed_part_change_with_same_percent():
    ev = events_for_series("pricing", series([fee(3.9, 0.40)], [fee(3.9, 0.50)], [fee(3.9, 0.50)]))
    assert types(ev) == [("price_increase", "neutral")]


def test_percent_only_plan_is_not_free():
    ev = events_for_series("pricing", series([fee(3.9, 0)], [], [fee(3.9, 0)], [fee(3.9, 0)]))
    assert ev == []
    ev = events_for_series("pricing", series([fee(3.9, 0), plan("Pro", 49)], [plan("Pro", 49)], [plan("Pro", 49)]))
    assert types(ev) == [("plan_removed", "neutral")]  # not "free tier removed"


def test_unread_snapshots_never_make_a_company_nice(tmp_path):
    """Snapshots that Elfred could not read (no verified facts) do not count as coverage."""
    from naughty_or_nice.db import Database
    from naughty_or_nice.pipeline import company_view, store_snapshot
    from naughty_or_nice.timemachine import PageRead

    db = Database(tmp_path / "v.db")
    db.run("INSERT INTO companies (id, name, created_at) VALUES ('x', 'X', '2026-01-01T00:00:00Z')")
    db.run("INSERT INTO pages (company_id, kind, url) VALUES ('x', 'pricing', 'https://x.test/pricing')")
    for m in range(1, 13):
        store_snapshot(db, PageRead("https://x.test/pricing", "ok", f"2026-{m:02d}-01T00:00:00Z", "t", f"page {m}", False, None), "time_machine")
    v = company_view(db, "x", history_start="2026-01-01T00:00:00Z", now=NOW)
    assert v["verdict"]["status"] == "check_twice" and v["pages"][0]["snapshots"] == 12 and v["pages"][0]["read"] == 0


def test_plan_name_may_sit_in_another_cell_near_the_price():
    page = "## Basic\n\nFor personal sites\n\n$10\n\n/month\n\n" + ("filler text. " * 30) + "\n\n## Pro\n\n$30 /month\n\n" + ("x " * 600) + "## Ghost"
    plans = [Plan(name="Basic", amount=10, currency="USD", period="month", is_free=False, quote="$10"),
             Plan(name="Pro", amount=30, currency="USD", period="month", is_free=False, quote="$30 /month"),
             Plan(name="Ghost", amount=10, currency="USD", period="month", is_free=False, quote="$10")]
    kept, dropped = verify("pricing", PricingExtraction(plans=plans), page)
    assert sorted(k["name"] for k in kept) == ["Basic", "Pro"]
    assert dropped[0]["name"] == "Ghost" and dropped[0]["drop_reason"] == "name_not_near_quote"  # 1,200+ chars away


@pytest.mark.parametrize("amount,pct,quote", [(0.40, 3.9, "3.9 percent plus 40 US cents"), (0.25, 2.5, "2,5 per cent + 25 cents"),
                                              (0.40, 3.9, "3.9% + $0.40")])
def test_fees_written_in_words(amount, pct, quote):
    assert amount_in_quote(amount, quote) and percent_in_quote(pct, quote)


def test_locate_handles_wrapped_headlines_and_inline_images():
    from naughty_or_nice.textmatch import locate

    page = "# The #1 Web Search API\n\n   for AI Labs and Agents\n\nmore"
    assert locate("The #1 Web Search API for AI Labs and Agents", page) == "The #1 Web Search API for AI Labs and Agents"
    creem = "# Build with AISell with![](https://x.test/scribble.svg)Creem\n\nCreem is the money platform."
    assert locate("Build with AI. Sell with Creem.", creem) == "Build with AISell withCreem"
    assert locate("Build with AI. Sell with Stripe.", creem) is None  # letters must all be there, in order
    assert locate("Creem", creem) is None  # too short to locate safely


def test_wrapped_headline_is_kept_with_the_page_text_as_quote():
    page = "# The full-stack AI\nCloud of tomorrow\n\nOne platform"
    kept, dropped = verify("homepage", HomepageExtraction(headline=Headline(text="The full-stack AI Cloud of tomorrow",
                                                                            quote="The full-stack AI")), page)
    assert kept and kept[0]["quote"] == "The full-stack AI Cloud of tomorrow" and not dropped


def test_name_nearness_tolerates_missing_spaces_but_not_other_names():
    from naughty_or_nice.textmatch import name_near_quote

    page = "Pricing One simpleprice Competitors charge up to 15%. 3.9 %  40 ¢ per successful transaction"
    assert name_near_quote("One simple price", "3.9 %  40 ¢ per successful transaction", page)
    assert not name_near_quote("Two simple prices", "3.9 %  40 ¢ per successful transaction", page)


@pytest.mark.parametrize("quote,ok", [("Every organization gets 100K requests per month at no cost.", True),
                                      ("Free of charge for students", True), ("No setup fees", False), ("Costs extra", False)])
def test_free_wordings(quote, ok):
    assert amount_in_quote(0, quote) is ok


def test_all_prices_vanishing_is_one_neutral_event():
    ev = events_for_series("pricing", series([plan("Pro", 25), plan("Business", 50)], [plan("Pro", 25), plan("Business", 50)],
                                             [plan("Pro", None), plan("Business", None)]))
    assert types(ev) == [("prices_not_shown", "neutral")]
    # One plan can stop listing its price while others stay priced.
    ev = events_for_series("pricing", series([plan("Pro", 25), plan("Business", 50)], [plan("Pro", 25), plan("Business", None)],
                                             [plan("Pro", 25), plan("Business", None)]))
    assert types(ev) == [("price_hidden", "neutral")]



def test_flaky_reads_within_a_day_and_name_variants():
    full = [cust(n) for n in ("Acme", "Globex", "Initech", "Umbrella", "Hooli", "Stark")]
    obs = [Obs(0, "2026-11-01T10:00:00Z", full), Obs(1, "2026-11-02T10:00:00Z", full[:1]), Obs(2, "2026-11-02T10:00:05Z", full),
           Obs(3, "2026-11-03T10:00:00Z", full)]
    assert events_for_series("customers", obs) == []  # the sparse render on Nov 2 is ignored: a fuller read exists that day
    ev = events_for_series("pricing", series([plan("Free", 0, free=True)], [plan("Free tier", 0, free=True, period="year")],
                                             [plan("Free plan", 0, free=True)]))
    assert ev == []  # "Free", "Free tier", "Free plan" are one plan; a free plan's period is irrelevant


def test_unpriced_plan_disappearing_is_neutral():
    ev = events_for_series("pricing", series([plan("Basic", None), plan("Mini", None)], [plan("Basic", None)], [plan("Basic", None)]))
    assert types(ev) == [("plan_no_longer_listed", "neutral")]



def test_quantity_prefix_does_not_split_a_plan():
    ev = events_for_series("pricing", series([plan("1x H100 SXM5 80GB", 3.25, period="usage")], [plan("H100 SXM5 80GB", 5.293, period="usage")],
                                             [plan("1x H100 SXM5 80GB", 5.293, period="usage")]))
    assert types(ev) == [("price_increase", "neutral")] and "63%" in ev[0].reason



def test_unknown_period_does_not_hide_a_price_rise():
    a = plan("1x H100 SXM5 80GB", 3.25, period="unknown"); b = plan("1x H100 SXM5 80GB", 4.253, period="usage")
    c = plan("1x H100 SXM5 80GB", 5.293, period="unknown")
    ev = events_for_series("pricing", series([a], [b], [c], [c]))
    assert types(ev) == [("price_increase", "neutral"), ("price_increase", "neutral")]
    ev = events_for_series("pricing", series([plan("Pro", 10, period="month")], [plan("Pro", 100, period="year")], [plan("Pro", 100, period="year")]))
    assert types(ev) == [("billing_changed", "neutral")]  # two known, different periods: not comparable



def test_headcount_drops_and_slow_slides():
    emp = lambda n: [{"key": "employees", "name": "employees", "value": n, "quote": f"View all {n} employees"}]
    ev = events_for_series("linkedin", series(emp(100), emp(98), emp(80), emp(80)))
    assert types(ev) == [("headcount_down", "neutral")] and "20%" in ev[0].reason
    ev = events_for_series("linkedin", series(emp(100), emp(93), emp(87), emp(84), emp(84)))  # slow slide: 16% over three steps
    assert types(ev) == [("headcount_down", "neutral")]
    ev = events_for_series("linkedin", series(emp(20), emp(23), emp(23)))  # 15% but only 3 people
    assert ev == []
    ev = events_for_series("linkedin", series(emp(100), emp(60), emp(100), emp(100)))  # one odd read
    assert ev == []



def test_migration_from_old_schema_keeps_rows_and_working_foreign_keys(tmp_path):
    import sqlite3

    from naughty_or_nice import db as dbmod

    path = tmp_path / "old.db"
    old = dbmod.SCHEMA.replace("'pricing', 'homepage', 'customers', 'linkedin', 'news'", "'pricing', 'homepage', 'customers'") \
        .replace("    domain TEXT,\n    discovery_json TEXT,\n", "")
    con = sqlite3.connect(path)
    con.executescript(old)
    con.execute("INSERT INTO companies (id, name, created_at) VALUES ('x', 'X', 'now')")
    con.execute("INSERT INTO pages (company_id, kind, url) VALUES ('x', 'pricing', 'https://x.test/p')")
    con.execute("INSERT INTO events (company_id, page_id, kind, event_type, label, reason, occurred_at, source, fingerprint, created_at) "
                "VALUES ('x', 1, 'pricing', 'plan_added', 'neutral', 'r', 'now', 's', 'f1', 'now')")
    con.commit(); con.close()
    d = dbmod.Database(path)
    assert d.one("SELECT COUNT(*) n FROM events")["n"] == 1
    assert "pages_old" not in d.one("SELECT sql FROM sqlite_master WHERE name = 'events'")["sql"]
    d.run("INSERT INTO pages (company_id, kind, url) VALUES ('x', 'linkedin', 'https://linkedin.com/company/x/')")
    d.run("INSERT INTO events (company_id, page_id, kind, event_type, label, reason, occurred_at, source, fingerprint, created_at) "
          "VALUES ('x', 2, 'linkedin', 'headcount_up', 'nice', 'r', 'now', 's', 'f2', 'now')")  # failed before the fix
    assert d.one("SELECT COUNT(*) n FROM events")["n"] == 2


def test_migration_relabels_legacy_events_and_preserves_new_findings(tmp_path):
    from naughty_or_nice.db import Database, _migrate_event_labels

    db = Database(tmp_path / "event-labels.db")
    db.run("DELETE FROM settings WHERE key = 'evidence_criteria_v1'")
    db.run("INSERT INTO companies (id, name, created_at) VALUES ('x', 'X', '2025-01-01')")
    page = db.run("INSERT INTO pages (company_id, kind, url) VALUES ('x', 'pricing', 'https://x.test/pricing')")
    for kind, event_type in [("pricing", "price_increase"), ("promises", "promise_dropped")]:
        db.run(
            "INSERT INTO events (company_id, page_id, kind, event_type, label, reason, occurred_at, source, fingerprint, created_at) "
            "VALUES ('x', ?, ?, ?, 'naughty', 'Old reason', '2025-02-01', 'backfill', ?, '2025-02-01')",
            (page, kind, event_type, event_type),
        )
    with db.connect() as conn:
        _migrate_event_labels(conn)
    rows = db.all("SELECT event_type, label FROM events ORDER BY id")
    assert [tuple(row) for row in rows] == [("price_increase", "neutral"), ("promise_overdue", "neutral")]

    db.run("UPDATE events SET event_type = 'promise_missed', label = 'naughty' WHERE kind = 'promises'")
    with db.connect() as conn:
        _migrate_event_labels(conn)
    assert db.one("SELECT label FROM events WHERE event_type = 'promise_missed'")["label"] == "naughty"
