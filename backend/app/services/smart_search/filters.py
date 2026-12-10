"""VectorDash-style structured search query filters (ext:, size:, modified:, name:, wildcards)."""

from __future__ import annotations

import fnmatch
import re
from dataclasses import dataclass
from datetime import datetime, time, timedelta, timezone
from typing import Optional


@dataclass
class SearchFilters:
    text: str = ""
    pattern: Optional[str] = None
    extension: Optional[str] = None
    min_size: Optional[int] = None
    max_size: Optional[int] = None
    after: Optional[datetime] = None
    before: Optional[datetime] = None

    def is_active(self) -> bool:
        return any(
            [
                self.pattern is not None,
                self.extension is not None,
                self.min_size is not None,
                self.max_size is not None,
                self.after is not None,
                self.before is not None,
            ]
        )


def _split_op(raw: str) -> tuple[str, str]:
    for op in (">=", "<=", ">", "<", "="):
        if raw.startswith(op):
            return op, raw[len(op) :]
    return "=", raw


def _parse_size(raw: str) -> Optional[int]:
    m = re.match(r"^(\d+(?:\.\d+)?)(b|kb|kib|mb|mib|gb|gib)?$", raw.strip().lower())
    if not m:
        return None
    num = float(m.group(1))
    unit = m.group(2) or "b"
    scale = {
        "b": 1,
        "kb": 1024,
        "kib": 1024,
        "mb": 1024 * 1024,
        "mib": 1024 * 1024,
        "gb": 1024 * 1024 * 1024,
        "gib": 1024 * 1024 * 1024,
    }[unit]
    return int(num * scale)


def parse_search_filters(query: str) -> SearchFilters:
    """
    Parse VectorDash-compatible filters from a search query:
      - ext:pdf or ext:jpg,png
      - size:>10MB, size:<500KB, size:>=1MB
      - modified:today, modified:yesterday, modified:>=2026-12-01, date:2026-12-05
      - name:*report* or wildcard tokens containing * / ?
    """
    f = SearchFilters()
    words: list[str] = []

    for word in (query or "").split():
        low = word.lower()
        if low.startswith("size:"):
            op, val = _split_op(low[5:])
            n = _parse_size(val)
            if n is not None:
                if op == ">":
                    f.min_size = n + 1
                elif op == ">=":
                    f.min_size = n
                elif op == "<":
                    f.max_size = max(0, n - 1)
                elif op == "<=":
                    f.max_size = n
                else:
                    f.min_size = n
                    f.max_size = n
                continue
        elif low.startswith("modified:") or low.startswith("date:"):
            raw_val = low.split(":", 1)[1]
            op, val = _split_op(raw_val)
            today_local = datetime.now().astimezone().date()
            target_d = None
            if val == "today":
                target_d = today_local
            elif val == "yesterday":
                target_d = today_local - timedelta(days=1)
            else:
                try:
                    target_d = datetime.strptime(val, "%Y-%m-%d").date()
                except ValueError:
                    target_d = None
            if target_d is not None:
                local_tz = datetime.now().astimezone().tzinfo
                start_dt = datetime.combine(target_d, time.min, tzinfo=local_tz).astimezone(timezone.utc).replace(tzinfo=None)
                end_dt = datetime.combine(target_d + timedelta(days=1), time.min, tzinfo=local_tz).astimezone(timezone.utc).replace(tzinfo=None)
                if op == ">":
                    f.after = end_dt
                elif op == ">=":
                    f.after = start_dt
                elif op == "<":
                    f.before = start_dt
                elif op == "<=":
                    f.before = end_dt
                else:
                    f.after = start_dt
                    f.before = end_dt
                continue
        elif low.startswith("ext:"):
            ext_val = low[4:].lstrip(".").strip()
            if ext_val:
                f.extension = ext_val
                continue
        elif low.startswith("name:"):
            pat = word[5:].strip().lower()
            if pat:
                f.pattern = pat
                continue
        elif ("*" in word or "?" in word) and "\\" not in word and "/" not in word:
            f.pattern = low
            continue

        words.append(word)

    f.text = " ".join(words).strip()
    return f


def matches_filters(
    filename: str,
    file_size: Optional[int],
    updated_at: Optional[datetime | str],
    filters: SearchFilters,
) -> bool:
    if not filters.is_active():
        return True

    name_l = (filename or "").lower()
    if filters.pattern:
        pat = filters.pattern if ("*" in filters.pattern or "?" in filters.pattern) else f"*{filters.pattern}*"
        if not fnmatch.fnmatch(name_l, pat):
            return False

    if filters.extension:
        exts = [e.strip().lstrip(".").lower() for e in filters.extension.split(",") if e.strip()]
        if exts and not any(name_l.endswith(f".{e}") for e in exts):
            return False

    sz = file_size or 0
    if filters.min_size is not None and sz < filters.min_size:
        return False
    if filters.max_size is not None and sz > filters.max_size:
        return False

    if (filters.after is not None or filters.before is not None) and updated_at is not None:
        dt: Optional[datetime] = None
        if isinstance(updated_at, datetime):
            dt = updated_at.replace(tzinfo=None)
        elif isinstance(updated_at, str):
            try:
                dt = datetime.fromisoformat(updated_at.replace("Z", "+00:00")).replace(tzinfo=None)
            except ValueError:
                dt = None
        if dt is not None:
            if filters.after is not None and dt < filters.after:
                return False
            if filters.before is not None and dt >= filters.before:
                return False

    return True
