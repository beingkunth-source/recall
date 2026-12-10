"""VectorDash-style Clipboard Manager API (history, pin/save, tags, search, export/import)."""

from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timezone
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from backend.app.database.connection import get_db
from backend.app.models.file import ClipboardItem

router = APIRouter(prefix="/clipboard", tags=["clipboard"])

_URL_RE = re.compile(r"^https?://[^\s]+$", re.IGNORECASE)


class ClipboardCaptureIn(BaseModel):
    kind: Optional[str] = Field(None, pattern=r"^(text|link|image)$")
    content_text: Optional[str] = None
    image_b64: Optional[str] = None
    image_width: Optional[int] = None
    image_height: Optional[int] = None
    title: Optional[str] = Field(None, max_length=256)
    tags: Optional[str] = Field(None, max_length=512)
    source_app: Optional[str] = Field(None, max_length=256)
    saved: bool = False
    pinned: bool = False


class ClipboardPatchIn(BaseModel):
    title: Optional[str] = Field(None, max_length=256)
    tags: Optional[str] = Field(None, max_length=512)
    content_text: Optional[str] = None
    pinned: Optional[bool] = None
    saved: Optional[bool] = None


class ClipboardImportIn(BaseModel):
    jsonl: str


def _serialize(item: ClipboardItem) -> dict[str, Any]:
    return {
        "id": item.id,
        "kind": item.kind,
        "title": item.title,
        "tags": item.tags,
        "content_text": item.content_text,
        "image_b64": item.image_b64,
        "char_count": item.char_count or 0,
        "image_width": item.image_width,
        "image_height": item.image_height,
        "source_app": item.source_app,
        "pinned": bool(item.pinned),
        "saved": bool(item.saved),
        "created_at": item.created_at.isoformat() if item.created_at else None,
        "updated_at": item.updated_at.isoformat() if item.updated_at else None,
    }


def _detect_kind_and_hash(payload: ClipboardCaptureIn) -> tuple[str, str, int]:
    if payload.image_b64:
        raw = payload.image_b64.strip()
        h = hashlib.sha256(("img:" + raw).encode("utf-8", errors="ignore")).hexdigest()
        return "image", h, 0

    text = payload.content_text or ""
    stripped = text.strip()
    kind = payload.kind or ("link" if _URL_RE.match(stripped) else "text")
    h = hashlib.sha256((kind + ":" + text).encode("utf-8", errors="ignore")).hexdigest()
    return kind, h, len(text)


@router.get("")
def list_clipboard(
    filter: str = Query("all", pattern=r"^(all|pinned|saved|text|image|link|images|links)$"),
    q: Optional[str] = None,
    limit: int = Query(100, ge=1, le=200),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    qry = db.query(ClipboardItem)
    norm_filter = {"images": "image", "links": "link"}.get(filter, filter)

    if norm_filter == "pinned":
        qry = qry.filter(ClipboardItem.pinned.is_(True))
    elif norm_filter == "saved":
        qry = qry.filter(ClipboardItem.saved.is_(True))
    elif norm_filter in ("text", "image", "link"):
        qry = qry.filter(ClipboardItem.kind == norm_filter)

    if q and q.strip():
        like = f"%{q.strip()}%"
        qry = qry.filter(
            or_(
                ClipboardItem.content_text.ilike(like),
                ClipboardItem.title.ilike(like),
                ClipboardItem.tags.ilike(like),
            )
        )

    rows = (
        qry.order_by(ClipboardItem.pinned.desc(), ClipboardItem.updated_at.desc())
        .limit(limit)
        .all()
    )
    total_all = db.query(ClipboardItem).count()
    return {
        "items": [_serialize(r) for r in rows],
        "total": len(rows),
        "total_stored": total_all,
    }


@router.post("", status_code=status.HTTP_201_CREATED)
def capture_clipboard(payload: ClipboardCaptureIn, db: Session = Depends(get_db)) -> dict[str, Any]:
    if not payload.image_b64 and not (payload.content_text and payload.content_text.strip()):
        raise HTTPException(status_code=400, detail="Clipboard item cannot be empty")

    # Enforce bounded item size (text up to 1 MiB, image base64 up to ~5.5 MiB)
    if payload.content_text and len(payload.content_text.encode("utf-8", errors="ignore")) > 1024 * 1024:
        raise HTTPException(status_code=413, detail="Text clipboard entry exceeds 1 MiB limit")
    if payload.image_b64 and len(payload.image_b64) > 6 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Image clipboard entry exceeds size limit")

    kind, chash, char_count = _detect_kind_and_hash(payload)
    existing = db.query(ClipboardItem).filter(ClipboardItem.content_hash == chash).first()
    now = datetime.now(timezone.utc)
    if existing:
        existing.updated_at = now
        if payload.pinned:
            existing.pinned = True
            existing.saved = True
        if payload.saved:
            existing.saved = True
        db.commit()
        db.refresh(existing)
        return _serialize(existing)

    item = ClipboardItem(
        kind=kind,
        title=payload.title.strip() if payload.title and payload.title.strip() else None,
        tags=payload.tags.strip() if payload.tags and payload.tags.strip() else None,
        content_text=payload.content_text if not payload.image_b64 else None,
        image_b64=payload.image_b64.strip() if payload.image_b64 else None,
        content_hash=chash,
        char_count=char_count,
        image_width=payload.image_width,
        image_height=payload.image_height,
        source_app=payload.source_app,
        pinned=bool(payload.pinned),
        saved=bool(payload.saved or payload.pinned),
        created_at=now,
        updated_at=now,
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return _serialize(item)


@router.patch("/{item_id}")
def update_clipboard_item(
    item_id: str,
    payload: ClipboardPatchIn,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    item = db.query(ClipboardItem).filter(ClipboardItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Clipboard item not found")

    if payload.title is not None:
        item.title = payload.title.strip() or None
    if payload.tags is not None:
        item.tags = payload.tags.strip() or None
    if payload.content_text is not None and item.kind != "image":
        item.content_text = payload.content_text
        item.char_count = len(payload.content_text)
        item.kind = "link" if _URL_RE.match(payload.content_text.strip()) else "text"
        item.content_hash = hashlib.sha256(
            (item.kind + ":" + payload.content_text).encode("utf-8", errors="ignore")
        ).hexdigest()
    if payload.pinned is not None:
        item.pinned = payload.pinned
        if payload.pinned:
            # Pinning also saves per VectorDash spec; unpinning keeps saved
            item.saved = True
    if payload.saved is not None:
        item.saved = payload.saved
        if not payload.saved:
            item.pinned = False

    db.commit()
    db.refresh(item)
    return _serialize(item)


@router.delete("/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_clipboard_item(item_id: str, db: Session = Depends(get_db)) -> None:
    item = db.query(ClipboardItem).filter(ClipboardItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Clipboard item not found")
    db.delete(item)
    db.commit()


@router.post("/clear")
def clear_clipboard(
    keep_saved: bool = Query(True),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    q = db.query(ClipboardItem)
    if keep_saved:
        q = q.filter(ClipboardItem.saved.is_(False), ClipboardItem.pinned.is_(False))
    deleted = q.delete(synchronize_session=False)
    db.commit()
    return {"deleted": int(deleted or 0)}


@router.get("/export", response_class=PlainTextResponse)
def export_saved_clipboard(db: Session = Depends(get_db)) -> str:
    rows = (
        db.query(ClipboardItem)
        .filter(or_(ClipboardItem.saved.is_(True), ClipboardItem.pinned.is_(True)))
        .order_by(ClipboardItem.created_at.asc())
        .all()
    )
    return "\n".join(json.dumps(_serialize(r), ensure_ascii=False) for r in rows)


@router.post("/import")
def import_saved_clipboard(payload: ClipboardImportIn, db: Session = Depends(get_db)) -> dict[str, int]:
    imported = 0
    for line in (payload.jsonl or "").splitlines():
        raw = line.strip()
        if not raw:
            continue
        try:
            obj = json.loads(raw)
            cap = ClipboardCaptureIn(
                kind=obj.get("kind") if obj.get("kind") in ("text", "link", "image") else None,
                content_text=obj.get("content_text"),
                image_b64=obj.get("image_b64"),
                image_width=obj.get("image_width"),
                image_height=obj.get("image_height"),
                title=obj.get("title"),
                tags=obj.get("tags"),
                pinned=bool(obj.get("pinned")),
                saved=True,
            )
            capture_clipboard(cap, db)
            imported += 1
        except Exception:
            continue
    return {"imported": imported}
