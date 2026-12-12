"""
Local search orchestration for Recall.

Ranks filename matches and extracted content (OCR, PDF text, notes)
using SQLite LIKE queries — no cloud dependency.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from typing import Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.indexing.fts import fts_search, is_reading_document
from backend.app.models.file import ExtractedContent, File
from backend.app.services.smart_search.filters import matches_filters, parse_search_filters

logger = logging.getLogger(__name__)

SNIPPET_MAX_LEN = 220


@dataclass
class RankedHit:
    file_id: str
    filename: str
    file_type: str
    content_snippet: str
    content_type: str
    page_number: Optional[int]
    confidence: Optional[float]
    local_path: str
    score: float
    updated_at: Optional[str] = None


def _latest_content(db: Session, files: list[File]) -> dict[str, ExtractedContent]:
    """Load just the newest extracted row for each requested file."""
    if not files:
        return {}
    newest_id = (
        select(ExtractedContent.id)
        .where(ExtractedContent.file_id == File.id)
        .order_by(ExtractedContent.extracted_at.desc(), ExtractedContent.id)
        .limit(1)
        .correlate(File)
        .scalar_subquery()
    )
    ids = select(newest_id).select_from(File).where(File.id.in_([f.id for f in files]))
    rows = db.scalars(select(ExtractedContent).where(ExtractedContent.id.in_(ids)))
    return {row.file_id: row for row in rows}


def recent_file_hits(db: Session, files: list[File]) -> list[RankedHit]:
    previews = _latest_content(db, files)
    hits = []
    for f in files:
        ec = previews.get(f.id)
        hits.append(RankedHit(
            file_id=f.id,
            filename=f.filename,
            file_type=f.file_type,
            content_snippet=ec.content_text[:200].replace("\n", " ").strip()
            if ec and ec.content_text else f.filename,
            content_type=ec.content_type if ec else "filename",
            page_number=ec.page_number if ec else None,
            confidence=ec.confidence if ec else None,
            local_path=f.local_path,
            score=80.0,
            updated_at=f.updated_at.isoformat() if f.updated_at else None,
        ))
    return hits


def _make_snippet(text: str, query: str, max_len: int = SNIPPET_MAX_LEN) -> str:
    if not text:
        return ""

    lower_text = text.lower()
    lower_query = query.lower()
    idx = lower_text.find(lower_query)

    if idx == -1:
        # Try first token
        token = lower_query.split()[0] if lower_query.split() else lower_query
        idx = lower_text.find(token)

    if idx == -1:
        return text[:max_len] + ("…" if len(text) > max_len else "")

    start = max(0, idx - max_len // 4)
    end = min(len(text), idx + len(query) + max_len * 3 // 4)
    snippet = text[start:end].replace("\n", " ").strip()

    if start > 0:
        snippet = "…" + snippet
    if end < len(text):
        snippet = snippet + "…"

    return snippet


def _score_filename(filename: str, query: str) -> float:
    name = filename.lower()
    q = query.lower().strip()
    if not q:
        return 0.0
    if name == q:
        return 100.0
    stem = name.rsplit(".", 1)[0]
    if stem == q:
        return 95.0
    if name.startswith(q):
        return 80.0
    if q in name:
        return 60.0
    # token overlap
    tokens = [t for t in re.split(r"[\s_\-.]+", q) if t]
    if tokens and all(t in name for t in tokens):
        return 50.0
    return 0.0


def _score_content(text: str, query: str, confidence: Optional[float]) -> float:
    if not text:
        return 0.0
    lower = text.lower()
    q = query.lower().strip()
    if not q:
        return 0.0

    score = 0.0
    if q in lower:
        # denser / earlier matches rank higher
        idx = lower.find(q)
        density = lower.count(q)
        score = 40.0 + min(20.0, density * 2.0) + max(0.0, 10.0 - idx / 200.0)
    else:
        tokens = [t for t in re.split(r"\s+", q) if len(t) > 1]
        hits = sum(1 for t in tokens if t in lower)
        if hits:
            score = 15.0 * (hits / max(len(tokens), 1))

    if confidence is not None:
        score += max(0.0, min(5.0, confidence / 20.0))

    return score


def quick_search(
    db: Session,
    q: str,
    *,
    file_type: Optional[str] = None,
    limit: int = 10,
    match_any: bool = False,
) -> tuple[list[RankedHit], int]:
    """
    Search filenames + extracted content and return ranked hits.

    Prefers SQLite FTS5 when available, then falls back to LIKE ranking.
    Returns (hits, total_unique_files_considered).
    """
    raw_query = (q or "").strip()
    if not raw_query:
        return [], 0

    filters = parse_search_filters(raw_query)
    query = filters.text
    limit = max(1, min(limit, 25))

    # Filter-only query (e.g. "ext:pdf modified:today", "size:>1MB", "*.pptx")
    if not query and filters.is_active():
        q_files = db.query(File).order_by(File.updated_at.desc())
        if file_type:
            q_files = q_files.filter(File.file_type == file_type)
        candidates = q_files.limit(500).all()
        matches = []
        for f in candidates:
            if matches_filters(f.filename, f.file_size, f.updated_at, filters):
                matches.append(f)
                if len(matches) == limit:
                    break
        hits = recent_file_hits(db, matches)
        return hits, len(hits)

    if not query:
        return [], 0

    # Fast path: local FTS5 index (auto-indexed local storage + manuals)
    try:
        fts_limit = limit * 4 if filters.is_active() else limit
        fts_rows = fts_search(db, query, limit=fts_limit, file_type=file_type, match_any=match_any)
        if fts_rows:
            file_ids = [row["file_id"] for row in fts_rows]
            meta_map = (
                {
                    f.id: f
                    for f in db.query(File).filter(File.id.in_(file_ids)).all()
                }
                if filters.is_active()
                else {}
            )
            hits: list[RankedHit] = []
            for row in fts_rows:
                if filters.is_active():
                    f_obj = meta_map.get(row["file_id"])
                    if not matches_filters(
                        row.get("filename") or "",
                        f_obj.file_size if f_obj else None,
                        f_obj.updated_at if f_obj else None,
                        filters,
                    ):
                        continue
                snip = (row.get("snip") or "").replace("«", "").replace("»", "")
                # bm25: lower is better → invert for display score
                rank = float(row.get("rank") or 0)
                score = 80.0 + 19.0 * abs(rank) / (1.0 + abs(rank))
                score = max(score, _score_filename(row.get("filename") or "", query))
                if is_reading_document(row["filename"], row["file_type"]):
                    score += 21.0
                hits.append(
                    RankedHit(
                        file_id=row["file_id"],
                        filename=row.get("filename") or "",
                        file_type=row.get("file_type") or "document",
                        content_snippet=snip or (row.get("filename") or ""),
                        content_type="fts",
                        page_number=None,
                        confidence=None,
                        local_path=row.get("local_path") or "",
                        score=score,
                    )
                )
                if len(hits) >= limit:
                    break
            if hits or not filters.is_active():
                return hits, len(hits)
    except Exception:
        logger.debug("FTS unavailable; using LIKE search", exc_info=True)

    like = f"%{query}%"

    # Filename matches
    file_q = db.query(File).filter(File.filename.ilike(like))
    if file_type:
        file_q = file_q.filter(File.file_type == file_type)
    filename_rows = file_q.limit(50).all()

    # Content matches
    content_q = (
        db.query(ExtractedContent, File)
        .join(File, ExtractedContent.file_id == File.id)
        .filter(ExtractedContent.content_text.ilike(like))
    )
    if file_type:
        content_q = content_q.filter(File.file_type == file_type)

    content_rows = content_q.limit(80).all()

    best: dict[str, RankedHit] = {}

    previews = _latest_content(db, filename_rows)
    for f in filename_rows:
        if not matches_filters(f.filename, f.file_size, f.updated_at, filters):
            continue
        score = _score_filename(f.filename, query)
        if score <= 0:
            continue
        # Prefer a short content preview if available
        ec = previews.get(f.id)
        snippet = ""
        content_type = "filename"
        page_number = None
        confidence = None
        if ec and ec.content_text:
            snippet = _make_snippet(ec.content_text, query)
            content_type = ec.content_type
            page_number = ec.page_number
            confidence = ec.confidence
            score += _score_content(ec.content_text, query, confidence) * 0.25
        else:
            snippet = f.filename

        hit = RankedHit(
            file_id=f.id,
            filename=f.filename,
            file_type=f.file_type,
            content_snippet=snippet,
            content_type=content_type,
            page_number=page_number,
            confidence=confidence,
            local_path=f.local_path,
            score=score,
            updated_at=f.updated_at.isoformat() if f.updated_at else None,
        )
        prev = best.get(f.id)
        if prev is None or hit.score > prev.score:
            best[f.id] = hit

    for ec, f in content_rows:
        if not matches_filters(f.filename, f.file_size, f.updated_at, filters):
            continue
        score = _score_content(ec.content_text or "", query, ec.confidence)
        score += _score_filename(f.filename, query) * 0.35
        if score <= 0:
            continue
        hit = RankedHit(
            file_id=f.id,
            filename=f.filename,
            file_type=f.file_type,
            content_snippet=_make_snippet(ec.content_text or "", query),
            content_type=ec.content_type,
            page_number=ec.page_number,
            confidence=ec.confidence,
            local_path=f.local_path,
            score=score,
            updated_at=f.updated_at.isoformat() if f.updated_at else None,
        )
        prev = best.get(f.id)
        if prev is None or hit.score > prev.score:
            best[f.id] = hit

    for hit in best.values():
        if is_reading_document(hit.filename, hit.file_type):
            hit.score += 100.0
    ranked = sorted(best.values(), key=lambda h: h.score, reverse=True)
    total = len(ranked)
    return ranked[:limit], total
