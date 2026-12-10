"""Local calendar events API endpoints for Recall."""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.app.database.connection import get_db
from backend.app.models.file import CalendarEvent

router = APIRouter(prefix="/events", tags=["events"])


class CalendarEventCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=512)
    event_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    event_time: Optional[str] = Field(None, max_length=16)
    notes: Optional[str] = Field(None, max_length=2000)


class CalendarEventOut(BaseModel):
    id: str
    title: str
    event_date: str
    event_time: Optional[str] = None
    notes: Optional[str] = None
    created_at: datetime

    class Config:
        from_attributes = True


@router.get("", response_model=list[CalendarEventOut])
def list_events(
    date: Optional[str] = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    db: Session = Depends(get_db),
) -> list[CalendarEvent]:
    q = db.query(CalendarEvent)
    if date:
        q = q.filter(CalendarEvent.event_date == date)
    return q.order_by(CalendarEvent.event_date.asc(), CalendarEvent.event_time.asc(), CalendarEvent.created_at.asc()).all()


@router.post("", response_model=CalendarEventOut, status_code=status.HTTP_201_CREATED)
def create_event(payload: CalendarEventCreate, db: Session = Depends(get_db)) -> CalendarEvent:
    ev = CalendarEvent(
        title=payload.title.strip(),
        event_date=payload.event_date,
        event_time=payload.event_time.strip() if payload.event_time and payload.event_time.strip() else None,
        notes=payload.notes.strip() if payload.notes and payload.notes.strip() else None,
    )
    db.add(ev)
    db.commit()
    db.refresh(ev)
    return ev


@router.delete("/{event_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_event(event_id: str, db: Session = Depends(get_db)) -> None:
    ev = db.query(CalendarEvent).filter(CalendarEvent.id == event_id).first()
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    db.delete(ev)
    db.commit()
