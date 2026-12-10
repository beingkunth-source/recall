"""YouTube search URL builder for explicit `YT` / `youtube` commands."""

from __future__ import annotations

from urllib.parse import quote


def build_youtube_search(query: str) -> dict[str, str]:
    clean = (query or "").strip()
    url = (
        f"https://www.youtube.com/results?search_query={quote(clean)}"
        if clean
        else "https://www.youtube.com"
    )
    return {
        "query": clean,
        "url": url,
    }
