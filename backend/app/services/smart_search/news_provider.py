"""Real news retrieval (Google News RSS) + grounded Gemini API summarization."""

from __future__ import annotations

import html
import json
import logging
import os
import re
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any, Optional
from urllib.parse import quote

import httpx

from backend.app.services.smart_search.cache import smart_cache

logger = logging.getLogger(__name__)

_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "en-US,en;q=0.9",
}


def _load_gemini_config() -> tuple[Optional[str], str]:
    """
    Resolve Gemini API key & model strictly inside backend from:
    1. Environment variables / .env (`GEMINI_API_KEY` or `GOOGLE_API_KEY`)
    2. Electron settings.json (`%APPDATA%/Recall/settings.json`)
    """
    try:
        from dotenv import load_dotenv
        load_dotenv()
    except Exception:
        pass

    env_key = (os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or "").strip()
    env_model = (os.environ.get("GEMINI_MODEL") or "").strip()

    settings_key = ""
    settings_model = ""
    try:
        appdata = os.environ.get("APPDATA", "")
        if appdata or os.getenv("RECALL_SETTINGS_PATH"):
            settings_file = Path(os.getenv("RECALL_SETTINGS_PATH") or Path(appdata) / "Recall" / "settings.json")
            if settings_file.exists():
                data = json.loads(settings_file.read_text(encoding="utf-8"))
                provider = str(data.get("aiProvider") or "").lower()
                raw_key = str(data.get("apiKey") or "").strip()
                raw_model = str(data.get("apiModel") or "").strip()
                if raw_key and (provider == "gemini" or raw_key.startswith("AIza")):
                    settings_key = raw_key
                if provider == "gemini" and raw_model:
                    settings_model = raw_model
    except Exception:
        pass

    key = env_key or settings_key or None
    model = env_model or settings_model or "gemini-2.0-flash"
    return key, model


def _clean_text(text: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", text or ""))).strip()


def _format_pub_date(raw_date: str) -> str:
    if not raw_date:
        return ""
    try:
        dt = parsedate_to_datetime(raw_date)
        local_dt = dt.astimezone()
        return local_dt.strftime("%b %d, %Y · %I:%M %p")
    except Exception:
        return raw_date.strip()


def _parse_title_and_source(raw_title: str, explicit_source: str) -> tuple[str, str]:
    title = _clean_text(raw_title)
    source = _clean_text(explicit_source)
    if source and title.endswith(f" - {source}"):
        title = title[: -len(f" - {source}")].strip()
    elif not source and " - " in title:
        parts = title.rsplit(" - ", 1)
        if len(parts[1]) <= 45:
            title, source = parts[0].strip(), parts[1].strip()
    return title, source or "News"


async def _fetch_rss_articles(topic: str, limit: int = 8) -> tuple[list[dict[str, str]], Optional[str]]:
    clean_topic = (topic or "").strip()
    url = "https://news.google.com/rss/search" if clean_topic else "https://news.google.com/rss"
    params = {"hl": "en-US", "gl": "US", "ceid": "US:en"}
    if clean_topic:
        params["q"] = clean_topic

    try:
        async with httpx.AsyncClient(headers=_HEADERS, timeout=7.0, follow_redirects=True) as client:
            resp = await client.get(url, params=params)
            resp.raise_for_status()
            root = ET.fromstring(resp.content)
            articles: list[dict[str, str]] = []
            for item in root.findall(".//item")[:limit]:
                raw_title = item.findtext("title") or ""
                source_el = item.find("source")
                explicit_source = source_el.text if source_el is not None and source_el.text else ""
                title, source = _parse_title_and_source(raw_title, explicit_source)
                link = (item.findtext("link") or "").strip()
                pub_raw = (item.findtext("pubDate") or "").strip()
                pub_formatted = _format_pub_date(pub_raw)
                if not title or not link:
                    continue
                articles.append(
                    {
                        "title": title,
                        "source": source,
                        "published_at": pub_formatted or pub_raw,
                        "url": link,
                    }
                )
            return articles, None
    except Exception as exc:
        logger.warning("News RSS retrieval failed for topic=%r: %s", topic, exc)
        return [], f"Unable to fetch live news ({type(exc).__name__})."


async def _summarize_with_gemini(
    topic: str,
    articles: list[dict[str, str]],
    api_key: str,
    model: str,
) -> tuple[Optional[dict[str, Any]], Optional[str]]:
    if not articles:
        return None, None

    numbered = "\n".join(
        f"[{i+1}] {a['title']} (Source: {a['source']}, Published: {a['published_at']})"
        for i, a in enumerate(articles[:8])
    )
    topic_label = topic.strip() or "top global headlines"
    prompt = (
        f"You are summarizing live retrieved news headlines for: {topic_label}.\n"
        "STRICT RULES:\n"
        "- Summarize and organize ONLY the articles listed below.\n"
        "- Do NOT invent, extrapolate, or add any news, facts, numbers, or headlines not present below.\n"
        "- Return valid JSON with keys:\n"
        '  "overview": concise 2-sentence overview of the retrieved articles,\n'
        '  "highlights": array of 3 to 5 short bullet strings referencing article themes.\n\n'
        f"Articles:\n{numbered}"
    )

    candidate_models = [model]
    for fallback in ("gemini-2.5-flash", "gemini-flash-latest", "gemini-2.5-flash-lite", "gemini-2.0-flash", "gemini-1.5-flash"):
        if fallback not in candidate_models:
            candidate_models.append(fallback)

    last_err: Optional[str] = None
    async with httpx.AsyncClient(timeout=8.0) as client:
        for mdl in candidate_models:
            endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{quote(mdl, safe='')}:generateContent"
            try:
                resp = await client.post(
                    endpoint,
                    headers={"x-goog-api-key": api_key},
                    json={
                        "contents": [{"parts": [{"text": prompt}]}],
                        "generationConfig": {
                            "temperature": 0.1,
                            "maxOutputTokens": 350,
                            "responseMimeType": "application/json",
                        },
                    },
                )
                if resp.status_code in (404, 429, 503):
                    last_err = f"Model {mdl} unavailable (HTTP {resp.status_code})"
                    continue
                if resp.status_code in (401, 403):
                    return None, "Gemini API key was rejected — check your key in Settings or .env."
                resp.raise_for_status()
                payload = resp.json()
                text = (
                    payload.get("candidates", [{}])[0]
                    .get("content", {})
                    .get("parts", [{}])[0]
                    .get("text", "")
                    .strip()
                )
                if not text:
                    last_err = "Empty Gemini response"
                    continue
                parsed = json.loads(text)
                overview = str(parsed.get("overview") or "").strip()
                highlights = [str(x).strip() for x in (parsed.get("highlights") or []) if str(x).strip()]
                if overview or highlights:
                    return {
                        "overview": overview,
                        "highlights": highlights[:5],
                        "model": mdl,
                    }, None
            except Exception as exc:
                last_err = f"Gemini summarization unavailable ({type(exc).__name__})"
                logger.debug("Gemini summarization error on model %s: %s", mdl, exc)

    return None, last_err or "Gemini summarization unavailable."


async def search_news(topic: str = "", limit: int = 8) -> dict[str, Any]:
    clean_topic = (topic or "").strip()
    api_key, model = _load_gemini_config()
    has_key = "1" if api_key else "0"
    cache_key = f"news:{clean_topic.lower()}:{limit}:{has_key}"

    async def _run() -> dict[str, Any]:
        articles, fetch_err = await _fetch_rss_articles(clean_topic, limit=limit)
        if fetch_err and not articles:
            return {
                "topic": clean_topic or "Top Headlines",
                "articles": [],
                "summary": None,
                "summary_status": "error",
                "summary_note": None,
                "error": fetch_err,
            }

        summary = None
        summary_status = "no_api_key"
        summary_note = (
            "Add GEMINI_API_KEY in .env or select Google Gemini in Settings for AI news summaries."
        )

        if api_key and articles:
            summary, gem_err = await _summarize_with_gemini(clean_topic, articles, api_key, model)
            if summary:
                summary_status = "ready"
                summary_note = None
            else:
                summary_status = "error"
                summary_note = gem_err

        return {
            "topic": clean_topic or "Top Headlines",
            "articles": articles,
            "summary": summary,
            "summary_status": summary_status,
            "summary_note": summary_note,
            "error": None,
        }

    return await smart_cache.get_or_fetch(cache_key, ttl_seconds=300.0, fetcher=_run)
