"""
File management endpoints for Recall API.
"""

import base64
import logging
import os
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks
from sqlalchemy.orm import Session

from backend.app.database.connection import get_db
from backend.app.models.file import ExtractedContent, File
from backend.app.schemas.file import FileCreate, FileResponse, FileListResponse
from backend.app.services.file_service import (
    create_file,
    get_files,
    process_file_background,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/files", tags=["files"])


@router.get("", response_model=FileListResponse)
async def list_files(
    file_type: Optional[str] = None,
    skip: int = 0,
    limit: int = 50,
    db: Session = Depends(get_db),
) -> FileListResponse:
    """
    List indexed files with optional filtering by type.

    Query params:
        file_type – filter by 'image', 'pdf', 'note', or 'document'
        skip      – pagination offset (default 0)
        limit     – page size (default 50, max 200)
    """
    limit = min(limit, 200)
    files, total = get_files(db, file_type=file_type, skip=skip, limit=limit)
    return FileListResponse(files=files, total=total)


@router.post("", response_model=FileResponse, status_code=201)
async def create_file_record(
    file_data: FileCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
) -> FileResponse:
    """
    Create a new file record and enqueue content extraction.

    The actual OCR / PDF processing runs as a background task so
    this endpoint returns immediately.
    """
    try:
        db_file = create_file(db, file_data)
    except Exception as exc:
        logger.exception("Failed to create file record")
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    inline_content = getattr(db_file, "_inline_content", None) or file_data.content

    # Kick off extraction in the background with independent session
    background_tasks.add_task(
        process_file_background, db_file.id, inline_content
    )

    return FileResponse.model_validate(db_file)


@router.get("/{file_id}/preview")
async def get_file_preview(
    file_id: str,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Return bounded text/image preview metadata for split-pane inspection."""
    db_file = db.query(File).filter(File.id == file_id).first()
    if not db_file:
        raise HTTPException(status_code=404, detail="File not found")

    contents = (
        db.query(ExtractedContent)
        .filter(ExtractedContent.file_id == file_id)
        .order_by(ExtractedContent.page_number.asc(), ExtractedContent.extracted_at.desc())
        .limit(8)
        .all()
    )
    text_chunks = [c.content_text.strip() for c in contents if c.content_text and c.content_text.strip()]
    preview_text = "\n\n".join(text_chunks)[:12000]
    page_count = max([c.page_number for c in contents if c.page_number is not None], default=None)

    image_data_url: Optional[str] = None
    if db_file.file_type == "image" and db_file.local_path and os.path.isfile(db_file.local_path):
        try:
            if os.path.getsize(db_file.local_path) <= 4 * 1024 * 1024:
                mime = db_file.mime_type or "image/png"
                raw = open(db_file.local_path, "rb").read()
                b64 = base64.b64encode(raw).decode("ascii")
                image_data_url = f"data:{mime};base64,{b64}"
        except OSError:
            pass

    return {
        "file_id": db_file.id,
        "filename": db_file.filename,
        "file_type": db_file.file_type,
        "file_size": db_file.file_size,
        "local_path": db_file.local_path,
        "mime_type": db_file.mime_type,
        "updated_at": db_file.updated_at.isoformat() if db_file.updated_at else None,
        "page_count": page_count,
        "text": preview_text,
        "image_data_url": image_data_url,
    }
