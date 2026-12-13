"""Real internet web search provider (async, cached, zero mock results)."""

from __future__ import annotations

import asyncio
import html
import logging
import re
import xml.etree.ElementTree as ET
from typing import Any
from urllib.parse import quote, urlparse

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


def _strip_tags(text: str) -> str:
    no_tags = re.sub(r"<[^>]+>", " ", text or "")
    return re.sub(r"\s+", " ", html.unescape(no_tags)).strip()


def _extract_domain(url: str) -> str:
    try:
        host = urlparse(url).netloc.lower()
        return host[4:] if host.startswith("www.") else host
    except Exception:
        return ""


_HAN = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\U00020000-\U0002fa1f]")
_KANA = re.compile(r"[\u3040-\u30ff]")


def _has_chinese_text(text: str) -> bool:
    # Kana distinguishes most Japanese passages from Chinese search snippets.
    return bool(_HAN.search(text) and not _KANA.search(text))


async def _fetch_bing_rss(query: str, limit: int = 8) -> dict[str, Any]:
    try:
        async with asyncio.timeout(4), httpx.AsyncClient(headers=_HEADERS, timeout=3.0, follow_redirects=True) as client:
            resp = await client.get(
                "https://www.bing.com/search",
                params={"q": query, "format": "rss", "mkt": "en-IN", "setlang": "en"},
            )
            resp.raise_for_status()
            root = ET.fromstring(resp.content)
            items = root.findall(".//item")
            results: list[dict[str, str]] = []
            for item in items:
                if len(results) >= limit:
                    break
                title = _strip_tags(item.findtext("title") or "")
                link = (item.findtext("link") or "").strip()
                desc = _strip_tags(item.findtext("description") or "")
                if not title or not link or _has_chinese_text(title) or _has_chinese_text(desc):
                    continue
                results.append(
                    {
                        "title": title,
                        "url": link,
                        "description": desc,
                        "domain": _extract_domain(link),
                    }
                )
            return {
                "results": results,
                "provider": "Bing Web Search",
                "browser_url": f"https://www.bing.com/search?q={quote(query)}",
                "error": None,
            }
    except Exception as exc:
        logger.warning("Web search failed: %s", type(exc).__name__)
        return {
            "results": [],
            "provider": "Bing Web Search",
            "browser_url": f"https://www.google.com/search?q={quote(query)}",
            "error": f"Unable to reach web search provider ({type(exc).__name__}).",
        }


async def search_web(query: str, limit: int = 8) -> dict[str, Any]:
    clean = (query or "").strip()
    if not clean:
        return {
            "results": [],
            "provider": "Web Search",
            "browser_url": "https://www.google.com",
            "error": None,
        }
    key = f"web:{clean.lower()}:{limit}"
    return await smart_cache.get_or_fetch(
        key,
        ttl_seconds=180.0,
        fetcher=lambda: _fetch_bing_rss(clean, limit=limit),
    )
