"""Date and natural-language calendar parser using system local timezone."""

from __future__ import annotations

import calendar
import re
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any, Optional

from sqlalchemy.orm import Session

from backend.app.models.file import CalendarEvent

_MONTHS: dict[str, int] = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}

_WEEKDAYS: dict[str, int] = {
    "mon": 0, "monday": 0,
    "tue": 1, "tues": 1, "tuesday": 1,
    "wed": 2, "wednesday": 2,
    "thu": 3, "thur": 3, "thurs": 3, "thursday": 3,
    "fri": 4, "friday": 4,
    "sat": 5, "saturday": 5,
    "sun": 6, "sunday": 6,
}

_MONTH_PAT = "|".join(_MONTHS.keys())
_WEEKDAY_PAT = "|".join(_WEEKDAYS.keys())


@dataclass
class ParsedDate:
    target_date: date
    label: str


def _local_today() -> date:
    return datetime.now().astimezone().date()


def _safe_date(year: int, month: int, day: int) -> Optional[date]:
    try:
        return date(year, month, day)
    except ValueError:
        return None


def parse_date_query(query: str, today: Optional[date] = None) -> Optional[ParsedDate]:
    """
    Parse natural-language or explicit date inputs using the system's local timezone.

    Supports:
    - today, tomorrow, yesterday
    - 18 dec, 18 december, 18 dec 2027, dec 18, december 18, 2026
    - next monday, this friday, last tuesday
    - YYYY-MM-DD, DD/MM/YYYY
    """
    raw = (query or "").strip()
    if not raw:
        return None

    # Strip optional polite wrappers like "date " or "what day is "
    cleaned = re.sub(
        r"^(?:date\s+|what(?:'s|\s+is)\s+(?:the\s+)?(?:date|day)(?:\s+(?:of|on|for))?\s+|events?\s+(?:for|on)\s+)",
        "",
        raw,
        flags=re.IGNORECASE,
    ).strip().rstrip("?")
    low = cleaned.lower()
    ref = today or _local_today()

    if low in ("today", "today's date", "todays date", "current date"):
        return ParsedDate(ref, "Today")
    if low in ("tomorrow", "tmrw", "tommorow"):
        return ParsedDate(ref + timedelta(days=1), "Tomorrow")
    if low == "yesterday":
        return ParsedDate(ref - timedelta(days=1), "Yesterday")

    # Relative weekday: "next monday", "this friday", "last tuesday", or standalone "monday"
    wd_match = re.match(
        rf"^(?:(next|this|last|coming)\s+)?({_WEEKDAY_PAT})$",
        low,
    )
    if wd_match:
        mod = (wd_match.group(1) or "next").lower()
        target_wd = _WEEKDAYS[wd_match.group(2)]
        cur_wd = ref.weekday()
        if mod == "last":
            delta = (cur_wd - target_wd) % 7
            if delta == 0:
                delta = 7
            return ParsedDate(ref - timedelta(days=delta), f"Last {calendar.day_name[target_wd]}")
        if mod == "this":
            delta = (target_wd - cur_wd) % 7
            return ParsedDate(ref + timedelta(days=delta), f"This {calendar.day_name[target_wd]}")
        # "next" or "coming" or bare weekday
        delta = (target_wd - cur_wd) % 7
        if delta == 0:
            delta = 7
        return ParsedDate(ref + timedelta(days=delta), f"Next {calendar.day_name[target_wd]}")

    # Day Month [Year]: "18 dec", "18th december 2027", "18 dec, 2027"
    dm_match = re.match(
        rf"^(\d{{1,2}})(?:st|nd|rd|th)?\s+(?:of\s+)?({_MONTH_PAT})(?:,?\s+(\d{{4}}))?$",
        low,
    )
    if dm_match:
        day = int(dm_match.group(1))
        month = _MONTHS[dm_match.group(2)]
        year = int(dm_match.group(3)) if dm_match.group(3) else ref.year
        dt = _safe_date(year, month, day)
        if dt:
            return ParsedDate(dt, dt.strftime("%d %b %Y"))

    # Month Day [Year]: "dec 18", "december 18, 2027"
    md_match = re.match(
        rf"^({_MONTH_PAT})\s+(\d{{1,2}})(?:st|nd|rd|th)?(?:,?\s+(\d{{4}}))?$",
        low,
    )
    if md_match:
        month = _MONTHS[md_match.group(1)]
        day = int(md_match.group(2))
        year = int(md_match.group(3)) if md_match.group(3) else ref.year
        dt = _safe_date(year, month, day)
        if dt:
            return ParsedDate(dt, dt.strftime("%b %d, %Y"))

    # ISO YYYY-MM-DD
    iso_match = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})$", low)
    if iso_match:
        dt = _safe_date(int(iso_match.group(1)), int(iso_match.group(2)), int(iso_match.group(3)))
        if dt:
            return ParsedDate(dt, dt.isoformat())

    # Slash DD/MM/YYYY
    slash_match = re.match(r"^(\d{1,2})/(\d{1,2})/(\d{4})$", low)
    if slash_match:
        d1, d2, yr = int(slash_match.group(1)), int(slash_match.group(2)), int(slash_match.group(3))
        dt = _safe_date(yr, d2, d1) or _safe_date(yr, d1, d2)
        if dt:
            return ParsedDate(dt, dt.isoformat())

    return None


def _relative_description(target: date, today: date) -> str:
    diff = (target - today).days
    if diff == 0:
        return "Today"
    if diff == 1:
        return "Tomorrow"
    if diff == -1:
        return "Yesterday"
    if diff > 1:
        return f"In {diff} days"
    return f"{abs(diff)} days ago"


def build_date_payload(parsed: ParsedDate, db: Session) -> dict[str, Any]:
    """Build exact calendar metadata + real stored SQLite events for a date."""
    today = _local_today()
    dt = parsed.target_date
    iso = dt.isoformat()

    events = (
        db.query(CalendarEvent)
        .filter(CalendarEvent.event_date == iso)
        .order_by(CalendarEvent.event_time.asc(), CalendarEvent.created_at.asc())
        .all()
    )

    event_list = [
        {
            "id": ev.id,
            "title": ev.title,
            "event_date": ev.event_date,
            "event_time": ev.event_time,
            "notes": ev.notes,
        }
        for ev in events
    ]

    local_now = datetime.now().astimezone()
    tz_name = local_now.tzname() or "Local"

    return {
        "iso_date": iso,
        "full_date": f"{dt.strftime('%A')}, {dt.strftime('%B')} {dt.day}, {dt.year}",
        "short_date": f"{dt.strftime('%b')} {dt.day}, {dt.year}",
        "weekday": dt.strftime("%A"),
        "month": dt.strftime("%B"),
        "day": dt.day,
        "year": dt.year,
        "week_number": dt.isocalendar().week,
        "relative": _relative_description(dt, today),
        "timezone": tz_name,
        "events": event_list,
        "calendar_source": "Recall Local Calendar",
    }
