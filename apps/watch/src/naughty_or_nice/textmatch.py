"""Text normalisation and the checks that make a receipt trustworthy.

A fact only counts if its quote is really on the page and the fact's value is really in its quote.
Both sides go through the same normalisation: markdown is rendered to plain text (markdown-it-py),
Unicode is NFKC-normalised, typographic quotes/dashes/spaces are folded, whitespace collapsed, case folded.
"""

from __future__ import annotations

import re
import unicodedata
from decimal import Decimal, InvalidOperation
from functools import lru_cache

from markdown_it import MarkdownIt
from price_parser import Price
from rapidfuzz import fuzz

_md = MarkdownIt("commonmark").enable("table").enable("strikethrough")

_FOLD = str.maketrans(
    {
        "‘": "'", "’": "'", "‚": "'", "‛": "'", "′": "'",
        "“": '"', "”": '"', "„": '"', "″": '"',
        "‐": "-", "‑": "-", "‒": "-", "–": "-", "—": "-", "−": "-",
        " ": " ", " ": " ", " ": " ", "​": "", "﻿": "",
        "•": " ", "|": " ",
    }
)
_WS = re.compile(r"\s+")


def markdown_to_text(md: str) -> str:
    """Plain text of a markdown document: link text kept, URLs, emphasis markers and table pipes dropped."""
    out: list[str] = []
    for tok in _md.parse(md or ""):
        if tok.type == "inline" and tok.children:
            for child in tok.children:
                if child.type in ("text", "code_inline"):
                    out.append(child.content)
                elif child.type in ("softbreak", "hardbreak"):
                    out.append(" ")
                elif child.type == "image":
                    out.append(child.content or "")
            out.append("\n")
        elif tok.type in ("code_block", "fence", "html_block"):
            out.append(tok.content)
            out.append("\n")
    return "".join(out)


def normalise(text: str) -> str:
    text = unicodedata.normalize("NFKC", text or "").translate(_FOLD)
    return _WS.sub(" ", text).strip().casefold()


@lru_cache(maxsize=256)
def page_index(content: str) -> str:
    """Normalised plain text of a page, cached because every fact of a snapshot is checked against it."""
    return normalise(markdown_to_text(content)) + "\n" + normalise(content)


def quote_on_page(quote: str, content: str) -> bool:
    q = normalise(markdown_to_text(quote)) or normalise(quote)
    if len(q) < 2:
        return False
    return q in page_index(content)


NEAR_CHARS = 600


def name_near_quote(name: str, quote: str, content: str, window: int = NEAR_CHARS) -> bool:
    """True if `name` appears on the page within `window` characters of where the quote is.
    Pricing tables put a plan's name and its price in different cells, so no single quote holds both;
    nearness on the page is what ties a name to a price."""
    n = normalise(markdown_to_text(name)) or normalise(name)
    q = normalise(markdown_to_text(quote)) or normalise(quote)
    if not n or not q:
        return False
    squash = lambda x: "".join(ch for ch in x if ch.isalnum())
    n_sq = squash(n)
    for text in (normalise(markdown_to_text(content)), normalise(content)):
        start = text.find(q)
        while start != -1:
            lo, hi = max(0, start - window), start + len(q) + window
            near = text[lo:hi]
            # Spacing-tolerant: "One simpleprice" on the page still names "One simple price".
            if n in near or (len(n_sq) >= 4 and n_sq in squash(near)):
                return True
            start = text.find(q, start + 1)
    return False


def _display(text: str) -> str:
    text = unicodedata.normalize("NFKC", text or "").translate(_FOLD)
    return _WS.sub(" ", text).strip()


def locate(text: str, content: str, min_chars: int = 8) -> str | None:
    """Finds `text` on the page ignoring spacing, line breaks, punctuation and inline images, and returns the page's
    own wording for that span (what a receipt quotes). Letters and digits must appear in the same order: nothing is
    inferred. Used for headlines and names that wrap across lines or sit around an inline image."""
    target = "".join(ch for ch in normalise(markdown_to_text(text) or text) if ch.isalnum())
    if len(target) < min_chars:
        return None
    for page in (_display(markdown_to_text(content)), _display(content)):
        squashed: list[str] = []
        index: list[int] = []
        for i, ch in enumerate(page):
            low = ch.lower()
            if ch.isalnum() and len(low) == 1:
                squashed.append(low)
                index.append(i)
        pos = "".join(squashed).find(target)
        if pos != -1:
            return page[index[pos]: index[pos + len(target) - 1] + 1]
    return None


def text_in_quote(value: str, quote: str) -> bool:
    v = normalise(value)
    return bool(v) and v in normalise(markdown_to_text(quote) + " " + quote)


_NUM = re.compile(r"\d[\d.,' ]*\d|\d")


def _decimal_candidates(quote: str) -> set[Decimal]:
    """Every number in the quote, read both as 1,299.00 and as 1.299,00 so European formats match too."""
    found: set[Decimal] = set()
    p = Price.fromstring(quote)
    if p.amount is not None:
        found.add(p.amount.normalize())
    for raw in _CENTS.findall(normalise(quote)):  # "40 US cents" is 0.40
        try:
            found.add((Decimal(raw.replace(",", ".")) / 100).normalize())
        except InvalidOperation:
            pass
    for raw in _NUM.findall(quote):
        raw = raw.replace(" ", "").replace("'", "")
        for cand in (raw.replace(",", ""), raw.replace(".", "").replace(",", ".")):
            try:
                found.add(Decimal(cand).normalize())
            except InvalidOperation:
                pass
    return found


def amount_in_quote(amount: float | Decimal | None, quote: str) -> bool:
    """True if the price amount appears in the quote. A free plan (0) must say so in the quote."""
    if amount is None:
        return True
    try:
        target = Decimal(str(amount)).normalize()
    except InvalidOperation:
        return False
    if target == 0:
        nq = normalise(quote)
        return bool(re.search(r"\bfree\b|\bno (?:cost|charge)\b|\bfree of charge\b|\bgratis\b|\b0([.,]0+)?\b|\$0|€0|£0", nq))
    return target in _decimal_candidates(quote)


_PCT = re.compile(r"(\d+(?:[.,]\d+)?)\s*(?:%|percent\b|per cent\b)")
_CENTS = re.compile(r"(\d+(?:[.,]\d+)?)\s*(?:(?:us|eur|euro)\s*)?(?:cents?|¢|c\b)")


def percent_in_quote(percent: float, quote: str) -> bool:
    """True if the quote states this percentage, e.g. 3.9 in '3.9% + $0.40' (or '3,9 %')."""
    try:
        target = Decimal(str(percent)).normalize()
    except InvalidOperation:
        return False
    for raw in _PCT.findall(normalise(quote)):
        try:
            if Decimal(raw.replace(",", ".")).normalize() == target:
                return True
        except InvalidOperation:
            pass
    return False


_SUFFIXES = re.compile(r"\b(inc|llc|ltd|limited|gmbh|oy|ab|sa|plc|corp|corporation|co|company|bv|ag)\b\.?", re.I)


def name_key(name: str) -> str:
    """A stable key for a plan or customer name across snapshots: case, punctuation and legal suffixes ignored."""
    n = normalise(name)
    n = _SUFFIXES.sub(" ", n)
    n = re.sub(r"[^\w\s]", " ", n)
    return _WS.sub(" ", n).strip()


def similar_names(a: str, b: str, threshold: float = 90.0) -> bool:
    return fuzz.token_sort_ratio(name_key(a), name_key(b)) >= threshold


def headline_similarity(a: str, b: str) -> float:
    """0..100. Small wording polish scores high; a new message scores low."""
    return fuzz.token_set_ratio(normalise(a), normalise(b))
