"""The three signals Elfred extracts, and the verification every extracted fact must pass.

Kinds:
  pricing   -> plans: name, amount, currency, period, is_free
  homepage  -> headline: the main positioning line
  customers -> customers: names listed as customers or partners
Every fact carries the exact text it came from (`quote`). Anything that fails verification is dropped,
with the reason recorded, so a receipt never contains a fact the page doesn't support.
"""

from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, Field

from .textmatch import (amount_in_quote, locate, name_key, name_near_quote, normalise, percent_in_quote, quote_on_page,
                        text_in_quote)

Kind = Literal["pricing", "homepage", "customers", "linkedin", "promises"]
KINDS: tuple[str, ...] = ("pricing", "homepage", "customers", "linkedin", "promises")
EXTRACTOR_VERSION = "elfred-4"


class Plan(BaseModel):
    name: str = Field(description="Plan or tier name exactly as the page writes it, e.g. 'Pro'.")
    amount: float | None = Field(description="Price number for the listed period; 0 for a free plan; null if no price is shown (e.g. 'Contact sales').")
    currency: str | None = Field(description="ISO code (EUR, USD, GBP) or null if unknown.")
    period: Literal["month", "year", "one_time", "usage", "unknown"] = Field(description="Billing period of `amount`.")
    is_free: bool = Field(description="True only if the page presents this plan as free.")
    percent_fee: float | None = Field(default=None, description="For pay-per-transaction pricing, the percentage fee, e.g. 3.9 for '3.9% + $0.40'. The fixed part goes in amount with period 'usage'. Null if there is no percentage.")
    quote: str = Field(description="Verbatim text copied from the page that contains this plan's price (and its name, if they are on the same line). Copy it exactly; do not paraphrase. The plan name must appear on the page close to this text.")


class Headline(BaseModel):
    text: str = Field(description="The main homepage headline (hero line) that says what the company does.")
    quote: str = Field(description="Verbatim text copied from the page containing the headline.")


class Customer(BaseModel):
    name: str = Field(description="Customer or partner organisation name as written on the page.")
    quote: str = Field(description="Verbatim text copied from the page that names this customer or partner.")


class PricingExtraction(BaseModel):
    plans: list[Plan]


class HomepageExtraction(BaseModel):
    headline: Headline | None


class CustomersExtraction(BaseModel):
    customers: list[Customer]


class LinkedinNumber(BaseModel):
    value: int = Field(description="The number as an integer, e.g. 1224 for '1,224'.")
    quote: str = Field(description="Verbatim text from the page containing the number, e.g. 'View all 1,224 employees'.")


class LinkedinExtraction(BaseModel):
    employees: LinkedinNumber | None = Field(description="Employees on LinkedIn ('View all N employees'); null if not shown. Not the company-size band.")
    followers: LinkedinNumber | None = Field(description="Followers count; null if not shown.")
    tagline: Headline | None = Field(description="The company's one-line description under its name, if any.")


class Promise(BaseModel):
    what: str = Field(description="What the company committed to, in a few words, e.g. 'Launch EU data centre'.")
    quote: str = Field(description="Verbatim text from the page that makes the commitment. Copy it exactly.")
    deadline_text: str | None = Field(description="The timing exactly as written, e.g. 'Q3 2025', 'next month', 'coming soon', 'this year'; null if none.")
    deadline: str | None = Field(description="That timing as a calendar date YYYY-MM-DD (end of the period), worked out from the capture date given; null if no timing is stated or it is only 'soon'.")
    category: Literal["launch", "feature", "expansion", "availability", "metric", "other", "price_pledge",
                      "employee_disclosure", "partner_disclosure"]


class PageDate(BaseModel):
    date: str = Field(description="YYYY-MM-DD")
    quote: str = Field(description="Verbatim text from the page that shows the date, e.g. 'January 9, 2024' in a press-release dateline.")


class PromisesExtraction(BaseModel):
    published: PageDate | None = Field(default=None, description="The date this page says it was published (dateline, 'Posted on'), if shown; else null.")
    promises: list[Promise]


EXTRACTION_MODELS: dict[str, type[BaseModel]] = {
    "linkedin": LinkedinExtraction,
    "promises": PromisesExtraction,
    "pricing": PricingExtraction,
    "homepage": HomepageExtraction,
    "customers": CustomersExtraction,
}


def verify(kind: str, extraction: BaseModel, content: str) -> tuple[list[dict], list[dict]]:
    """Returns (verified facts, dropped facts with reasons). Facts are plain dicts with a stable `key`."""
    kept: list[dict] = []
    dropped: list[dict] = []
    seen: set[str] = set()

    def drop(fact: dict, reason: str) -> None:
        dropped.append({**fact, "drop_reason": reason})

    if kind == "pricing":
        assert isinstance(extraction, PricingExtraction)
        for p in extraction.plans:
            fact = p.model_dump()
            fact["key"] = name_key(p.name)
            if not fact["key"]:
                drop(fact, "empty_name")
            elif not quote_on_page(p.quote, content):
                drop(fact, "quote_not_on_page")
            elif not (text_in_quote(p.name, p.quote) or name_near_quote(p.name, p.quote, content)):
                drop(fact, "name_not_near_quote")
            elif not amount_in_quote(p.amount, p.quote):
                drop(fact, "amount_not_in_quote")
            elif p.percent_fee is not None and not percent_in_quote(p.percent_fee, p.quote):
                drop(fact, "percent_not_in_quote")
            elif p.is_free and p.amount not in (None, 0):
                drop(fact, "free_with_price")
            elif fact["key"] in seen:
                drop(fact, "duplicate")
            else:
                if p.is_free:
                    fact["amount"] = 0.0
                fact["currency"] = (p.currency or "").upper() or None
                seen.add(fact["key"])
                kept.append(fact)

    elif kind == "homepage":
        assert isinstance(extraction, HomepageExtraction)
        h = extraction.headline
        if h is not None:
            fact = h.model_dump()
            fact["key"] = "headline"
            if not normalise(h.text):
                drop(fact, "empty_headline")
            elif quote_on_page(h.quote, content) and text_in_quote(h.text, h.quote):
                kept.append(fact)
            elif (span := locate(h.text, content)) is not None:
                # The headline wraps across lines or around an inline image: quote the page's own text for it.
                kept.append({**fact, "quote": span})
            elif not quote_on_page(h.quote, content):
                drop(fact, "quote_not_on_page")
            else:
                drop(fact, "headline_not_in_quote")

    elif kind == "customers":
        assert isinstance(extraction, CustomersExtraction)
        for c in extraction.customers:
            fact = c.model_dump()
            fact["key"] = name_key(c.name)
            if len(fact["key"]) < 2:
                drop(fact, "empty_name")
            elif not quote_on_page(c.quote, content):
                drop(fact, "quote_not_on_page")
            elif not text_in_quote(c.name, c.quote):
                drop(fact, "name_not_in_quote")
            elif fact["key"] in seen:
                drop(fact, "duplicate")
            else:
                seen.add(fact["key"])
                kept.append(fact)
    elif kind == "linkedin":
        assert isinstance(extraction, LinkedinExtraction)
        for key in ("employees", "followers"):
            num = getattr(extraction, key)
            if num is None:
                continue
            fact = {"key": key, "name": key, "value": int(num.value), "quote": num.quote}
            if num.value < 0:
                drop(fact, "negative")
            elif not quote_on_page(num.quote, content):
                drop(fact, "quote_not_on_page")
            elif not amount_in_quote(num.value, num.quote):
                drop(fact, "amount_not_in_quote")
            else:
                kept.append(fact)
        if extraction.tagline is not None:
            t = extraction.tagline
            fact = {"key": "tagline", "name": "tagline", "text": t.text, "quote": t.quote}
            if quote_on_page(t.quote, content) and text_in_quote(t.text, t.quote):
                kept.append(fact)
            elif (span := locate(t.text, content)) is not None:
                kept.append({**fact, "quote": span})
            else:
                drop(fact, "quote_not_on_page")

    elif kind == "promises":
        assert isinstance(extraction, PromisesExtraction)
        pub = extraction.published
        if pub is not None and re.fullmatch(r"\d{4}-\d{2}-\d{2}", pub.date or "") and quote_on_page(pub.quote, content) \
                and pub.date[:4] in normalise(pub.quote):
            kept.append({"key": "_published", "name": "published", "date": pub.date, "quote": pub.quote})
        for pr in extraction.promises:
            fact = pr.model_dump()
            fact["key"] = name_key(pr.what)[:80]
            fact["name"] = pr.what
            if not fact["key"]:
                drop(fact, "empty_name")
            elif not quote_on_page(pr.quote, content):
                drop(fact, "quote_not_on_page")
            elif pr.deadline_text and not text_in_quote(pr.deadline_text, pr.quote) and not name_near_quote(pr.deadline_text, pr.quote, content):
                drop(fact, "deadline_not_on_page")
            elif fact["key"] in seen:
                drop(fact, "duplicate")
            else:
                seen.add(fact["key"])
                kept.append(fact)
    else:
        raise ValueError(f"unknown kind {kind!r}")

    kept.sort(key=lambda f: f["key"])
    return kept, dropped
