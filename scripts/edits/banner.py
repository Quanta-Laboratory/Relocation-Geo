"""
Homepage banner ("Important — legal changes") maintained from the matsne monitor.

draft.py calls decide() for every drafted edit. If Claude judges the legal
change important for a broad group of foreigners, the proposed banner item
(12 languages) is stored in .edits/proposal.json and shown in the Telegram
review message. Nothing changes on the site until the edit is published:
apply.py then calls insert() on main, right after the squash merge, so two
edits never conflict on the banner file.

Data: src/data/home-notices.json — {"max": N, "items": [...]}, newest first.
A new item goes to the top; items beyond `max` drop off the bottom. An item
for the same guide slug is replaced rather than duplicated.
"""

from __future__ import annotations

import datetime as dt
import json
from pathlib import Path

from lib import CHEAP_MODEL, MODEL, claude, extract_json  # noqa: F401

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "src/data/home-notices.json"
REL = str(DATA.relative_to(ROOT))
LANGS = ["en", "ka", "ru", "uk", "de", "fr", "he", "zh", "ja", "ko", "tr", "ar"]

SYSTEM = """You curate the homepage banner "Important — legal changes" on relocation.ge, a guide for foreigners relocating to Georgia (the country). The banner holds only a few items, so it must show only changes that matter to MANY foreigners.

Put a change on the banner only if ALL hold:
- It changes a rule that a broad group of foreigners living in or moving to Georgia deals with: entry/visas, residence permits, right to work, citizenship, personal or small-business taxes and statuses, banking/deposits, property purchase, driving, health insurance, or similar everyday obligations.
- It changes something concrete: an amount, threshold, deadline, requirement or new/abolished procedure — not a technical, procedural or internal-administration change.
- It is new: not just a re-publication or a minor clarification.
Niche changes (one industry, one profession, public servants only, trademarks, customs codes, etc.) do NOT go on the banner.

The current banner items are given for context; the newest item goes on top and the oldest drops off, so include a change only when it clearly meets the bar above.

If include=true, write ONE short statement (max ~140 characters) with the effective date, factual, no hype, e.g. "Bank deposits are insured up to GEL 100,000 per depositor from 1 January 2027." and a 2–4 word link text naming the guide page (e.g. "Banks in Georgia"). Provide both in all 12 languages: en, ka (Georgian), ru, uk, de, fr, he, zh (Simplified), ja, ko, tr, ar. Keep numbers, dates and currencies exactly consistent across languages.

Return ONLY JSON:
{"include": true|false, "reason_en": "one sentence", "text": {"en": "...", ...12 langs}, "link": {"en": "...", ...12 langs}}"""


def load() -> dict:
    return json.loads(DATA.read_text(encoding="utf-8"))


def decide(meta: dict, act_block: str, summary_en: str, reason_en: str, slug: str) -> dict | None:
    """Ask Claude whether this change belongs on the homepage banner.
    Returns a banner item (not yet written) or None. Never raises."""
    try:
        current = load()["items"]
        cur = "\n".join(f"- {i['text'].get('en', '')}" for i in current)
        user = (f"{act_block[:9000]}\n\nWHAT CHANGES ON THE SITE:\n{summary_en}\n{reason_en}\n\n"
                f"GUIDE PAGE THE ITEM WILL LINK TO: {slug}\n\nCURRENT BANNER ITEMS:\n{cur}")
        out = extract_json(claude(SYSTEM, user, 3000, model=MODEL))
        if not out.get("include"):
            print(f"Banner: not included — {out.get('reason_en', '')}")
            return None
        text, link = out.get("text") or {}, out.get("link") or {}
        if not all(isinstance(text.get(l), str) and text[l].strip() and isinstance(link.get(l), str) and link[l].strip()
                   for l in LANGS):
            print("Banner: model output missing languages — skipped")
            return None
        return {"slug": slug, "added": dt.date.today().isoformat(), "source": meta.get("link", ""),
                "doc": meta.get("id", ""), "reason_en": out.get("reason_en", ""),
                "text": {l: text[l].strip() for l in LANGS}, "link": {l: link[l].strip() for l in LANGS}}
    except Exception as exc:  # noqa: BLE001 — the banner must never block an edit
        print(f"WARN: banner decision failed: {exc}")
        return None


def insert(item: dict) -> bool:
    """Put `item` at the top of the banner (on the current checkout). Returns True if the file changed."""
    data = load()
    clean = {k: item[k] for k in ("slug", "added", "source", "text", "link") if k in item}
    items = [i for i in data["items"] if i.get("slug") != clean["slug"]]
    items.insert(0, clean)
    data["items"] = items[: int(data.get("max", 4))]
    new = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    if new == DATA.read_text(encoding="utf-8"):
        return False
    DATA.write_text(new, encoding="utf-8")
    return True
