"""Automatic search intent detection (explicit prefixes first, then natural language)."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal, Optional

from backend.app.services.local_ai_service import parse_user_intent, safe_calculate
from backend.app.services.smart_search.date_provider import ParsedDate, parse_date_query

IntentType = Literal[
    "WEB",
    "NEWS",
    "DATE",
    "YOUTUBE",
    "WEATHER",
    "CALCULATOR",
    "NOTES",
    "APPS",
    "SETTINGS",
    "CLIPBOARD",
    "AI",
    "FILES",
]


@dataclass
class DetectedIntent:
    intent: IntentType
    extracted_query: str
    raw_query: str
    file_type: Optional[str] = None
    parsed_date: Optional[ParsedDate] = None
    matched_rule: str = "default"


def detect_intent(raw_query: str) -> DetectedIntent:
    """
    Detect user search intent.

    Priority:
      1. Explicit prefixes: `web ...`, `news [topic]`, `yt ...`, `youtube ...`,
         `weather [location]`, `notes [query]`, `pdf [query]`, `images [query]`,
         `calc ...`, `=...`
      2. Natural language:
         - Date & event inputs (`today`, `tomorrow`, `yesterday`, `18 dec`, `next monday`, ...)
         - Math expressions (`2+2`, `15% of 850`, ...)
         - Natural-language weather (`weather in london`, `forecast tokyo`)
         - Natural-language news (`latest news`, `tech news`, `ai news`)
         - Natural-language local file queries (`find pdf about invoice`, `show notes ...`)
      3. Fallback: local `FILES` search across all indexed documents, OCR, PDFs, notes, folders.
    """
    q = (raw_query or "").strip()
    if not q:
        return DetectedIntent(intent="FILES", extracted_query="", raw_query=raw_query)

    # ------------------------------------------------------------------
    # 1. Explicit prefixes
    # ------------------------------------------------------------------

    # `web <query>` (also `google <query>`)
    m_web = re.match(r"^(?:web|google)(?:\s+(.*))?$", q, re.IGNORECASE)
    if m_web:
        return DetectedIntent(
            intent="WEB",
            extracted_query=(m_web.group(1) or "").strip(),
            raw_query=raw_query,
            matched_rule="prefix:web",
        )

    # `news` or `news [topic]`
    m_news = re.match(r"^news(?:\s+(?:about|on|for)?\s*(.*))?$", q, re.IGNORECASE)
    if m_news:
        return DetectedIntent(
            intent="NEWS",
            extracted_query=(m_news.group(1) or "").strip(),
            raw_query=raw_query,
            matched_rule="prefix:news",
        )

    # `YT <query>` or `youtube <query>`
    m_yt = re.match(r"^(?:yt|youtube)(?:\s+(.*))?$", q, re.IGNORECASE)
    if m_yt:
        return DetectedIntent(
            intent="YOUTUBE",
            extracted_query=(m_yt.group(1) or "").strip(),
            raw_query=raw_query,
            matched_rule="prefix:youtube",
        )

    # `weather` or `weather [location]`
    m_weather = re.match(r"^weather(?:\s+(?:in|at|for)?\s*(.*))?$", q, re.IGNORECASE)
    if m_weather:
        return DetectedIntent(
            intent="WEATHER",
            extracted_query=(m_weather.group(1) or "").strip(),
            raw_query=raw_query,
            matched_rule="prefix:weather",
        )

    # `settings:<query>`
    m_settings = re.match(r"^settings\s*:\s*(.*)$", q, re.IGNORECASE)
    if m_settings:
        return DetectedIntent(
            intent="SETTINGS",
            extracted_query=(m_settings.group(1) or "").strip(),
            raw_query=raw_query,
            file_type="settings",
            matched_rule="prefix:settings",
        )

    # `clip:<query>` / `clipboard:<query>`
    m_clip = re.match(r"^(?:clip|clipboard)\s*(?::|\s)\s*(.*)$", q, re.IGNORECASE)
    if m_clip or q.lower() in ("clip", "clipboard"):
        return DetectedIntent(
            intent="CLIPBOARD",
            extracted_query=(m_clip.group(1) if m_clip else "").strip(),
            raw_query=raw_query,
            file_type="clipboard",
            matched_rule="prefix:clipboard",
        )

    # `ai:<query>` / `ask:<query>`
    m_ai = re.match(r"^(?:ai|ask|chat)\s*:\s*(.+)$", q, re.IGNORECASE)
    if m_ai:
        return DetectedIntent(
            intent="AI",
            extracted_query=m_ai.group(1).strip(),
            raw_query=raw_query,
            matched_rule="prefix:ai",
        )

    # `apps [query]` / `app [query]` / `app:<query>` / `open <app>` / `launch <app>`
    m_apps = re.match(r"^(?:apps?|open|launch|start)(?:\s*:|\s+)?(.*)$", q, re.IGNORECASE)
    if m_apps and re.match(r"^(?:apps?|open|launch|start)(?:\b|:)", q, re.IGNORECASE):
        return DetectedIntent(
            intent="APPS",
            extracted_query=(m_apps.group(1) or "").strip(),
            raw_query=raw_query,
            file_type="app",
            matched_rule="prefix:apps",
        )

    # `notes [query]` / `note [query]`
    m_notes = re.match(r"^notes?(?:\s+(.*))?$", q, re.IGNORECASE)
    if m_notes:
        return DetectedIntent(
            intent="NOTES",
            extracted_query=(m_notes.group(1) or "").strip(),
            raw_query=raw_query,
            file_type="note",
            matched_rule="prefix:notes",
        )

    # `pdf [query]` / `pdfs [query]`
    m_pdf = re.match(r"^pdfs?(?:\s+(.*))?$", q, re.IGNORECASE)
    if m_pdf:
        return DetectedIntent(
            intent="FILES",
            extracted_query=(m_pdf.group(1) or "").strip(),
            raw_query=raw_query,
            file_type="pdf",
            matched_rule="prefix:pdf",
        )

    # `images [query]` / `image [query]`
    m_img = re.match(r"^images?(?:\s+(.*))?$", q, re.IGNORECASE)
    if m_img:
        return DetectedIntent(
            intent="FILES",
            extracted_query=(m_img.group(1) or "").strip(),
            raw_query=raw_query,
            file_type="image",
            matched_rule="prefix:image",
        )

    # `calc <expr>` / `=<expr>`
    m_calc = re.match(r"^(?:calc(?:ulate)?|eval(?:uate)?|=)\s*(.+)$", q, re.IGNORECASE)
    if m_calc:
        expr = m_calc.group(1).strip()
        if safe_calculate(expr) is not None:
            return DetectedIntent(
                intent="CALCULATOR",
                extracted_query=expr,
                raw_query=raw_query,
                matched_rule="prefix:calc",
            )

    # ------------------------------------------------------------------
    # 2. Natural-language intent detection
    # ------------------------------------------------------------------

    # 2a. Date & event recognition
    parsed_date = parse_date_query(q)
    if parsed_date is not None:
        return DetectedIntent(
            intent="DATE",
            extracted_query=q,
            raw_query=raw_query,
            parsed_date=parsed_date,
            matched_rule="nl:date",
        )

    # 2b. Direct math expression (e.g. "2+2", "15% of 850", "sqrt(144)")
    if safe_calculate(q) is not None:
        return DetectedIntent(
            intent="CALCULATOR",
            extracted_query=q,
            raw_query=raw_query,
            matched_rule="nl:calc",
        )

    # 2c. Natural-language weather ("what's the weather in tokyo", "forecast for delhi")
    m_nl_weather = re.match(
        r"^(?:what(?:'s|\s+is)\s+(?:the\s+)?)?(?:weather|temperature|forecast)(?:\s+(?:in|at|for)\s+(.+))?\??$",
        q,
        re.IGNORECASE,
    )
    if m_nl_weather:
        return DetectedIntent(
            intent="WEATHER",
            extracted_query=(m_nl_weather.group(1) or "").strip(),
            raw_query=raw_query,
            matched_rule="nl:weather",
        )

    # 2d. Natural-language news ("latest news", "today's news", "ai news", "tech news")
    m_nl_news = re.match(
        r"^(?:(?:latest|today'?s|breaking|top|current)\s+)?(?:(.+?)\s+)?news(?:\s+(?:headlines|today|updates?))?$",
        q,
        re.IGNORECASE,
    )
    if m_nl_news:
        topic = (m_nl_news.group(1) or "").strip()
        if topic.lower() in ("latest", "today", "today's", "breaking", "top", "current", "the", ""):
            topic = ""
        return DetectedIntent(
            intent="NEWS",
            extracted_query=topic,
            raw_query=raw_query,
            matched_rule="nl:news",
        )

    # 2e. Natural-language local file finder ("find pdf about invoice", "show notes meeting")
    local_intent = parse_user_intent(q)
    if local_intent and local_intent.intent_type == "find_file":
        ftype = local_intent.action_data.get("file_type")
        extracted = (local_intent.action_data.get("query") or "").strip()
        return DetectedIntent(
            intent="NOTES" if ftype == "note" else "FILES",
            extracted_query=extracted,
            raw_query=raw_query,
            file_type=ftype,
            matched_rule="nl:local_file",
        )

    # ------------------------------------------------------------------
    # 3. Default: Search all local indexed documents (preserve Recall!)
    # ------------------------------------------------------------------
    return DetectedIntent(
        intent="FILES",
        extracted_query=q,
        raw_query=raw_query,
        matched_rule="default:files",
    )
