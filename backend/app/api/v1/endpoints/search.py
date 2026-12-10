"""
Search endpoint for Recall API.

Uses the local search service to rank filename + extracted-content matches,
and routes Universal Smart Search intents (WEB, NEWS, DATE, YOUTUBE, WEATHER,
CALCULATOR, NOTES, FILES) cleanly.
"""

import logging
import time
from typing import Any, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from backend.app.database.connection import get_db
from backend.app.models.file import ClipboardItem, ExtractedContent, File
from backend.app.schemas.file import SearchResponse, SearchResult
from backend.app.services.local_ai_service import parse_user_intent, safe_calculate
from backend.app.services.search_service import quick_search
from backend.app.services.smart_search.apps_provider import search_apps
from backend.app.services.smart_search.date_provider import build_date_payload
from backend.app.services.smart_search.intent import detect_intent
from backend.app.services.smart_search.news_provider import search_news
from backend.app.services.smart_search.settings_provider import search_windows_settings
from backend.app.services.smart_search.weather_provider import search_weather
from backend.app.services.smart_search.web_provider import search_web
from backend.app.services.smart_search.youtube_provider import build_youtube_search

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/search", tags=["search"])


@router.get("", response_model=SearchResponse)
async def search(
    q: str = Query(..., min_length=1, description="Search query"),
    file_type: Optional[str] = None,
    skip: int = 0,
    limit: int = 20,
    db: Session = Depends(get_db),
) -> SearchResponse:
    """Search filenames and extracted content with relevance ranking."""
    started = time.perf_counter()
    limit = min(max(limit, 1), 100)
    results: list[SearchResult] = []
    app_hits: list[SearchResult] = []
    if file_type in (None, "app"):
        for a in search_apps(q, limit=10, min_score=75.0):
            app_hits.append(
                SearchResult(
                    file_id=a["file_id"],
                    filename=a["filename"],
                    file_type="app",
                    content_snippet=a["content_snippet"],
                    content_type="app",
                    page_number=None,
                    confidence=1.0,
                    local_path=a["local_path"],
                    score=a["score"],
                    updated_at=None,
                )
            )

    if file_type in (None, "settings"):
        for s_item in search_windows_settings(q, explicit=(file_type == "settings"), limit=8):
            app_hits.append(
                SearchResult(
                    file_id=s_item["file_id"],
                    filename=s_item["filename"],
                    file_type="settings",
                    content_snippet=s_item["content_snippet"],
                    content_type="settings",
                    page_number=None,
                    confidence=1.0,
                    local_path=s_item["local_path"],
                    score=s_item["score"],
                    updated_at=None,
                )
            )

    if file_type == "app":
        page = app_hits[skip : skip + limit]
        took_ms = (time.perf_counter() - started) * 1000
        return SearchResponse(results=page, total=len(app_hits), query=q, took_ms=round(took_ms, 2))

    hits, total = quick_search(db, q, file_type=file_type, limit=skip + limit)
    for h in hits:
        results.append(
            SearchResult(
                file_id=h.file_id,
                filename=h.filename,
                file_type=h.file_type,
                content_snippet=h.content_snippet,
                content_type=h.content_type,
                page_number=h.page_number,
                confidence=h.confidence,
                local_path=h.local_path,
                score=h.score,
                updated_at=h.updated_at,
            )
        )

    combined = sorted(app_hits + results, key=lambda r: r.score, reverse=True)
    page = combined[skip : skip + limit]

    took_ms = (time.perf_counter() - started) * 1000
    return SearchResponse(results=page, total=total + len(app_hits), query=q, took_ms=round(took_ms, 2))


def _list_recent_by_type(db: Session, file_type: str, limit: int) -> list[SearchResult]:
    rows = (
        db.query(File)
        .filter(File.file_type == file_type)
        .order_by(File.updated_at.desc())
        .limit(limit)
        .all()
    )
    out: list[SearchResult] = []
    for f in rows:
        ec = (
            db.query(ExtractedContent)
            .filter(ExtractedContent.file_id == f.id)
            .order_by(ExtractedContent.extracted_at.desc())
            .first()
        )
        snip = (ec.content_text[:200].replace("\n", " ").strip() if ec and ec.content_text else f.filename)
        out.append(
            SearchResult(
                file_id=f.id,
                filename=f.filename,
                file_type=f.file_type,
                content_snippet=snip,
                content_type=ec.content_type if ec else "filename",
                page_number=ec.page_number if ec else None,
                confidence=ec.confidence if ec else None,
                local_path=f.local_path,
                score=80.0,
                updated_at=f.updated_at.isoformat() if f.updated_at else None,
            )
        )
    return out


@router.get("/quick", response_model=SearchResponse)
async def search_quick(
    q: str = Query(..., min_length=1, description="Quick search query"),
    limit: int = Query(10, ge=1, le=25),
    db: Session = Depends(get_db),
) -> SearchResponse:
    """Universal Spotlight-style quick search with automatic intent routing."""
    started = time.perf_counter()
    detected = detect_intent(q)
    results: list[SearchResult] = []
    smart_payload: dict[str, Any] = {}

    # 1. WEB Search (`web ...`)
    if detected.intent == "WEB":
        web_data = await search_web(detected.extracted_query, limit=min(limit, 8))
        smart_payload = {
            "query": detected.extracted_query,
            "provider": web_data.get("provider"),
            "browser_url": web_data.get("browser_url"),
            "error": web_data.get("error"),
        }
        for idx, item in enumerate(web_data.get("results") or []):
            results.append(
                SearchResult(
                    file_id=f"web-{idx}",
                    filename=item["title"],
                    file_type="web",
                    content_snippet=item.get("description") or item.get("domain") or item["url"],
                    content_type="web",
                    page_number=None,
                    confidence=None,
                    local_path=item["url"],
                    score=100.0 - idx,
                    updated_at=item.get("domain") or None,
                )
            )
        took_ms = (time.perf_counter() - started) * 1000
        return SearchResponse(
            results=results,
            total=len(results),
            query=q,
            took_ms=round(took_ms, 2),
            intent="WEB",
            intent_query=detected.extracted_query,
            smart_payload=smart_payload,
        )

    # 2. NEWS Search (`news`, `news [topic]`)
    if detected.intent == "NEWS":
        news_data = await search_news(detected.extracted_query, limit=min(limit, 8))
        smart_payload = {
            "topic": news_data.get("topic"),
            "summary": news_data.get("summary"),
            "summary_status": news_data.get("summary_status"),
            "summary_note": news_data.get("summary_note"),
            "error": news_data.get("error"),
        }
        for idx, art in enumerate(news_data.get("articles") or []):
            source = art.get("source") or "News"
            pub = art.get("published_at") or ""
            meta = f"{source} · {pub}".strip(" ·")
            results.append(
                SearchResult(
                    file_id=f"news-{idx}",
                    filename=art["title"],
                    file_type="news",
                    content_snippet=meta,
                    content_type="news",
                    page_number=None,
                    confidence=None,
                    local_path=art["url"],
                    score=100.0 - idx,
                    updated_at=pub or None,
                )
            )
        took_ms = (time.perf_counter() - started) * 1000
        return SearchResponse(
            results=results,
            total=len(results),
            query=q,
            took_ms=round(took_ms, 2),
            intent="NEWS",
            intent_query=detected.extracted_query,
            smart_payload=smart_payload,
        )

    # 3. DATE & Event Recognition (`18 dec`, `today`, `tomorrow`, `next monday`, ...)
    if detected.intent == "DATE" and detected.parsed_date is not None:
        date_payload = build_date_payload(detected.parsed_date, db)
        smart_payload = date_payload
        results.append(
            SearchResult(
                file_id=f"date-{date_payload['iso_date']}",
                filename=date_payload["full_date"],
                file_type="date",
                content_snippet=f"{date_payload['relative']} · Week {date_payload['week_number']} · {len(date_payload['events'])} event(s)",
                content_type="date",
                page_number=None,
                confidence=1.0,
                local_path=f"date://{date_payload['iso_date']}",
                score=100.0,
                updated_at=date_payload["iso_date"],
            )
        )
        took_ms = (time.perf_counter() - started) * 1000
        return SearchResponse(
            results=results,
            total=len(results),
            query=q,
            took_ms=round(took_ms, 2),
            intent="DATE",
            intent_query=detected.extracted_query,
            smart_payload=smart_payload,
        )

    # 4. YOUTUBE Search (`YT [query]`, `youtube [query]`)
    if detected.intent == "YOUTUBE":
        yt = build_youtube_search(detected.extracted_query)
        smart_payload = yt
        label = f'YouTube Search: "{yt["query"]}"' if yt["query"] else "Open YouTube"
        results.append(
            SearchResult(
                file_id="action-youtube",
                filename=label,
                file_type="youtube",
                content_snippet=yt["url"],
                content_type="youtube",
                page_number=None,
                confidence=1.0,
                local_path=yt["url"],
                score=100.0,
                updated_at=None,
            )
        )
        took_ms = (time.perf_counter() - started) * 1000
        return SearchResponse(
            results=results,
            total=1,
            query=q,
            took_ms=round(took_ms, 2),
            intent="YOUTUBE",
            intent_query=yt["query"],
            smart_payload=smart_payload,
        )

    # 5. WEATHER Search (`weather [location]`)
    if detected.intent == "WEATHER":
        w_data = await search_weather(detected.extracted_query)
        w = w_data.get("weather")
        smart_payload = {
            "weather": w,
            "error": w_data.get("error"),
        }
        if w:
            temp_c = w.get("temperature_c")
            temp_f = w.get("temperature_f")
            results.append(
                SearchResult(
                    file_id="smart-weather",
                    filename=f"{w['location']} — {temp_c}°C ({temp_f}°F) · {w['condition']}",
                    file_type="weather",
                    content_snippet=f"Feels like {w.get('feels_like_c')}°C · Humidity {w.get('humidity')}% · Wind {w.get('wind_kmh')} km/h",
                    content_type="weather",
                    page_number=None,
                    confidence=1.0,
                    local_path=w.get("forecast_url") or "https://open-meteo.com",
                    score=100.0,
                    updated_at=None,
                )
            )
        took_ms = (time.perf_counter() - started) * 1000
        return SearchResponse(
            results=results,
            total=len(results),
            query=q,
            took_ms=round(took_ms, 2),
            intent="WEATHER",
            intent_query=detected.extracted_query,
            smart_payload=smart_payload,
        )

    # 6. CALCULATOR (`2+2`, `calc ...`, `15% of 850`)
    if detected.intent == "CALCULATOR":
        calc_res = safe_calculate(detected.extracted_query)
        if calc_res is not None:
            num_val, text_val = calc_res
            smart_payload = {
                "expression": detected.extracted_query,
                "result": num_val,
                "display": text_val,
            }
            results.append(
                SearchResult(
                    file_id="local-ai-calc",
                    filename=f"= {text_val}",
                    file_type="calc",
                    content_snippet=f"{detected.extracted_query} = {text_val}",
                    content_type="ai",
                    page_number=None,
                    confidence=0.98,
                    local_path=f"calc://{text_val}",
                    score=100.0,
                    updated_at=None,
                )
            )
        took_ms = (time.perf_counter() - started) * 1000
        return SearchResponse(
            results=results,
            total=len(results),
            query=q,
            took_ms=round(took_ms, 2),
            intent="CALCULATOR",
            intent_query=detected.extracted_query,
            smart_payload=smart_payload,
        )

    # 6b. APPS Search (`app ...`, `open ...`, `launch ...`)
    if detected.intent == "APPS":
        app_rows = search_apps(detected.extracted_query, limit=limit, min_score=55.0)
        for a in app_rows:
            results.append(
                SearchResult(
                    file_id=a["file_id"],
                    filename=a["filename"],
                    file_type="app",
                    content_snippet=a["content_snippet"],
                    content_type="app",
                    page_number=None,
                    confidence=1.0,
                    local_path=a["local_path"],
                    score=a["score"],
                    updated_at=None,
                )
            )
        took_ms = (time.perf_counter() - started) * 1000
        return SearchResponse(
            results=results,
            total=len(results),
            query=q,
            took_ms=round(took_ms, 2),
            intent="APPS",
            intent_query=detected.extracted_query,
            smart_payload={"file_type": "app"},
        )

    # 6c. SETTINGS Search (`settings:...`)
    if detected.intent == "SETTINGS":
        settings_rows = search_windows_settings(detected.extracted_query, explicit=True, limit=limit)
        for s_item in settings_rows:
            results.append(
                SearchResult(
                    file_id=s_item["file_id"],
                    filename=s_item["filename"],
                    file_type="settings",
                    content_snippet=s_item["content_snippet"],
                    content_type="settings",
                    page_number=None,
                    confidence=1.0,
                    local_path=s_item["local_path"],
                    score=s_item["score"],
                    updated_at=None,
                )
            )
        took_ms = (time.perf_counter() - started) * 1000
        return SearchResponse(
            results=results,
            total=len(results),
            query=q,
            took_ms=round(took_ms, 2),
            intent="SETTINGS",
            intent_query=detected.extracted_query,
            smart_payload={"file_type": "settings"},
        )

    # 6d. CLIPBOARD Search (`clip:...`, `clipboard:...`)
    if detected.intent == "CLIPBOARD":
        cq = detected.extracted_query.strip()
        qry = db.query(ClipboardItem)
        if cq:
            like = f"%{cq}%"
            from sqlalchemy import or_
            qry = qry.filter(
                or_(
                    ClipboardItem.content_text.ilike(like),
                    ClipboardItem.title.ilike(like),
                    ClipboardItem.tags.ilike(like),
                )
            )
        clip_rows = qry.order_by(ClipboardItem.pinned.desc(), ClipboardItem.updated_at.desc()).limit(limit).all()
        for ci in clip_rows:
            display = ci.title or (
                f"Image ({ci.image_width}×{ci.image_height})"
                if ci.kind == "image"
                else (ci.content_text or "").replace("\n", " ")[:120]
            )
            results.append(
                SearchResult(
                    file_id=ci.id,
                    filename=display,
                    file_type="clipboard",
                    content_snippet=(ci.content_text or "")[:200] if ci.kind != "image" else "Copied image",
                    content_type=ci.kind,
                    page_number=None,
                    confidence=1.0,
                    local_path=f"clip://{ci.id}",
                    score=100.0 if ci.pinned else 90.0,
                    updated_at=ci.updated_at.isoformat() if ci.updated_at else None,
                )
            )
        took_ms = (time.perf_counter() - started) * 1000
        return SearchResponse(
            results=results,
            total=len(results),
            query=q,
            took_ms=round(took_ms, 2),
            intent="CLIPBOARD",
            intent_query=cq,
            smart_payload={"file_type": "clipboard"},
        )

    # 7. LOCAL FILES / NOTES / PDFs + Windows Applications (never sends private content externally)
    # Preserve optional Ollama `ai:` / `ask:` local intent if present
    ai_intent = parse_user_intent(q)
    if ai_intent and ai_intent.intent_type == "ai_response":
        results.append(
            SearchResult(
                file_id="local-ai-llm",
                filename=ai_intent.title,
                file_type="ai",
                content_snippet=ai_intent.description,
                content_type="ai",
                page_number=None,
                confidence=ai_intent.confidence,
                local_path=f"calc://{ai_intent.action_data['display']}",
                score=100.0,
                updated_at=None,
            )
        )

    actual_q = detected.extracted_query
    filter_type = detected.file_type

    if filter_type and not actual_q.strip():
        typed_hits = _list_recent_by_type(db, filter_type, limit=limit)
        results.extend(typed_hits)
        total = len(typed_hits)
    else:
        app_hits: list[SearchResult] = []
        if filter_type in (None, "app"):
            for a in search_apps(actual_q if actual_q.strip() else q, limit=5, min_score=75.0):
                app_hits.append(
                    SearchResult(
                        file_id=a["file_id"],
                        filename=a["filename"],
                        file_type="app",
                        content_snippet=a["content_snippet"],
                        content_type="app",
                        page_number=None,
                        confidence=1.0,
                        local_path=a["local_path"],
                        score=a["score"],
                        updated_at=None,
                    )
                )
        if filter_type in (None, "settings"):
            for s_item in search_windows_settings(actual_q if actual_q.strip() else q, explicit=False, limit=4):
                app_hits.append(
                    SearchResult(
                        file_id=s_item["file_id"],
                        filename=s_item["filename"],
                        file_type="settings",
                        content_snippet=s_item["content_snippet"],
                        content_type="settings",
                        page_number=None,
                        confidence=1.0,
                        local_path=s_item["local_path"],
                        score=s_item["score"],
                        updated_at=None,
                    )
                )

        hits, total = quick_search(
            db,
            actual_q if actual_q.strip() else q,
            file_type=filter_type,
            limit=limit,
        )
        file_results = [
            SearchResult(
                file_id=h.file_id,
                filename=h.filename,
                file_type=h.file_type,
                content_snippet=h.content_snippet,
                content_type=h.content_type,
                page_number=h.page_number,
                confidence=h.confidence,
                local_path=h.local_path,
                score=h.score,
                updated_at=h.updated_at,
            )
            for h in hits
        ]
        # Merge Windows apps + local files sorted by relevance score, deduplicating identical app .lnk names
        app_names_lower = {a.filename.lower() for a in app_hits}
        filtered_file_results = [
            fr
            for fr in file_results
            if not (
                fr.filename.lower().endswith(".lnk")
                and fr.filename[:-4].lower() in app_names_lower
            )
        ]
        merged = sorted(app_hits + filtered_file_results, key=lambda r: r.score, reverse=True)[:limit]
        results.extend(merged)
        total = max(total, len(results))

    took_ms = (time.perf_counter() - started) * 1000
    return SearchResponse(
        results=results,
        total=max(total, len(results)),
        query=q,
        took_ms=round(took_ms, 2),
        intent=detected.intent,
        intent_query=actual_q,
        smart_payload={"file_type": filter_type} if filter_type else None,
    )
