"""Putting text we do not trust (an agent's output, a skill someone else wrote) into a prompt: only as a data block.

Used by the meeting brief (work) and the role draft (staff). Pure Python.
"""

from __future__ import annotations

import re
import unicodedata

_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]")
_NOT_NAME = re.compile(r"[^\w .·-]")
MAX_ATTR = 40


def data(text: str) -> str:
    """Text for inside a block: NFKC (fullwidth ＜ becomes <), no control or format characters (zero-width, soft
    hyphen, bidi), and no angle brackets at all: only our own tags have them."""
    text = unicodedata.normalize("NFKC", text)
    text = "".join(" " if unicodedata.category(c) == "Cf" else c for c in _CONTROL.sub(" ", text))
    return text.replace("<", "‹").replace(">", "›")


def _attr(value: str) -> str:
    """Attribute values are names from our database (owner-typed): letters, digits, a few marks, short."""
    return _NOT_NAME.sub("", unicodedata.normalize("NFKC", value))[:MAX_ATTR].strip() or "?"


def block(tag: str, text: str, limit: int, **attrs: str) -> str:
    """One data block. Attribute values come from our database (names), the text may come from an agent."""
    clean = data(text)
    clean = clean if len(clean) <= limit else clean[: limit - 1] + "…"
    head = " ".join(f'{k}="{_attr(v)}"' for k, v in attrs.items())
    return f"<{tag}{' ' + head if head else ''}>\n{clean}\n</{tag}>"


def visible_text(text: str) -> str:
    """Owner-reviewed text that becomes a prompt later (a role card's persona or routine): no control or format
    characters (bidi overrides, zero-width marks) that would make it read differently on screen than to claude, and no
    lone surrogates (they cannot be sent as UTF-8).
    Line breaks, tabs and the emoji joiner stay."""
    return "".join(c for c in text if c in "\n\t\u200d" or unicodedata.category(c) not in ("Cc", "Cf", "Cs"))
