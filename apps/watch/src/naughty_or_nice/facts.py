"""The three signals Elfred extracts, and the verification every extracted fact must pass.

Kinds:
  pricing   -> plans: name, amount, currency, period, is_free
  homepage  -> headline: the main positioning line
  customers -> customers: names listed as customers or partners
Every fact carries the exact text it came from (`quote`). Anything that fails verification is dropped,
with the reason recorded, so a receipt never contains a fact the page doesn't support.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from .textmatch import (amount_in_quote, locate, name_key, name_near_quote, normalise, percent_in_quote, quote_on_page,
                        text_in_quote)

Kind = Literal["pricing", "homepage", "customers"]
KINDS: tuple[str, ...] = ("pricing", "homepage", "customers")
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


EXTRACTION_MODELS: dict[str, type[BaseModel]] = {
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
    else:
        raise ValueError(f"unknown kind {kind!r}")

    kept.sort(key=lambda f: f["key"])
    return kept, dropped
