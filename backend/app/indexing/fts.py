"""SQLite FTS5 helpers for local full-text search."""

from __future__ import annotations

import logging
import re
from typing import Optional

from sqlalchemy import text
from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)

FTS_CREATE = """
CREATE VIRTUAL TABLE IF NOT EXISTS file_fts USING fts5(
    file_id UNINDEXED,
    filename,
    local_path,
    file_type UNINDEXED,
    content,
    tokenize = 'porter unicode61'
);
"""


def ensure_fts(db: Session) -> None:
    db.execute(text(FTS_CREATE))
    db.commit()


def fts_upsert(
    db: Session,
    *,
    file_id: str,
    filename: str,
    local_path: str,
    file_type: str,
    content: str,
) -> None:
    db.execute(text("DELETE FROM file_fts WHERE file_id = :id"), {"id": file_id})
    db.execute(
        text(
            """
            INSERT INTO file_fts(file_id, filename, local_path, file_type, content)
            VALUES (:file_id, :filename, :local_path, :file_type, :content)
            """
        ),
        {
            "file_id": file_id,
            "filename": filename or "",
            "local_path": local_path or "",
            "file_type": file_type or "",
            "content": content or "",
        },
    )


def fts_delete(db: Session, file_id: str) -> None:
    db.execute(text("DELETE FROM file_fts WHERE file_id = :id"), {"id": file_id})


def _fts_query(raw: str, *, match_any: bool = False) -> str:
    """Build a safe FTS5 MATCH query from user input."""
    tokens = re.findall(r'[\w\-]+', raw, flags=re.UNICODE)
    if not tokens:
        return '""'
    # Prefer AND of prefix matches for interactive search
    parts = [f'"{t}"*' if len(t) > 2 else f'"{t}"' for t in tokens[:12]]
    return (" OR " if match_any else " AND ").join(parts)


# Many code files are indexed under the generic "document" type as well.
DOCUMENT_SUFFIXES = (
    ".pdf", ".doc", ".docx", ".odt", ".rtf", ".txt", ".md", ".markdown",
    ".xls", ".xlsx", ".ods", ".csv", ".ppt", ".pptx", ".odp", ".epub",
)


def is_reading_document(filename: str, file_type: str) -> bool:
    return file_type in {"pdf", "note"} or filename.lower().endswith(DOCUMENT_SUFFIXES)


def fts_search(
    db: Session,
    query: str,
    *,
    limit: int = 10,
    file_type: Optional[str] = None,
    match_any: bool = False,
) -> list[dict]:
    match = _fts_query(query, match_any=match_any)
    sql = """
        SELECT file_id, filename, local_path, file_type,
               rank,
               COALESCE(NULLIF(snippet(file_fts, 4, '«', '»', '…', 24), ''),
                        substr(content, 1, 200)) AS snip
        FROM file_fts
        WHERE file_fts MATCH :q
    """
    params: dict = {"q": match, "limit": limit}
    if match_any:
        sql += " AND rank MATCH 'bm25(0, 5, 0.25, 0, 1)'"
    if file_type:
        sql += " AND file_type = :ft"
        params["ft"] = file_type
    sql += " ORDER BY rank LIMIT :limit"
    try:
        # Select document candidates before LIMIT, even when hundreds of generated
        # source files have strong matches. Retain FTS rank within each group.
        documents = []
        if file_type in (None, "document", "note", "pdf"):
            suffixes = " OR ".join(
                f"lower(filename) GLOB '*{suffix}'" for suffix in DOCUMENT_SUFFIXES
            )
            doc_sql = sql.replace(
                " ORDER BY rank", f" AND (file_type IN ('pdf','note') OR {suffixes}) ORDER BY rank"
            )
            documents = db.execute(text(doc_sql), params).mappings().all()
        if len(documents) == limit:
            return [dict(row) for row in documents]
        selected = {row["file_id"] for row in documents}
        rows = db.execute(text(sql), params).mappings().all()
        combined = [*documents, *(row for row in rows if row["file_id"] not in selected)]
        return [dict(row) for row in combined[:limit]]
    except Exception as exc:
        logger.warning("FTS search failed (%s); falling back", exc)
        return []
