"""Evidence-based Quick Search cards built from the existing local library."""
import calendar
import difflib
import re
from datetime import date, datetime, time, timedelta
from pathlib import Path

from sqlalchemy import func, or_

from backend.app.models.file import CalendarEvent, ExtractedContent, File
from backend.app.schemas.file import SearchResult
from backend.app.services.search_service import quick_search
from backend.app.services.smart_search.date_provider import parse_date_query


def hit(f, snippet):
    return SearchResult(file_id=f.id, filename=f.filename, file_type=f.file_type,
                        local_path=f.local_path, content_type="card", content_snippet=snippet)


def body(db, f):
    rows = db.query(func.substr(ExtractedContent.content_text, 1, 32000)).filter(
        ExtractedContent.file_id == f.id).order_by(ExtractedContent.page_number,
        ExtractedContent.extracted_at.desc()).limit(4)
    return "\n".join(text for text, in rows if text)


def day_files(db, day, limit):
    start = datetime.combine(day, time.min)
    rows = db.query(File).filter(File.mtime >= start.timestamp(),
        File.mtime < (start + timedelta(days=1)).timestamp()).order_by(File.mtime.desc()).limit(limit)
    return [hit(f, "Modified " + datetime.fromtimestamp(f.mtime).strftime("%H:%M")) for f in rows]


def card(kind, title, hits, lines=(), reminder=None):
    return hits, {"kind": kind, "title": title, "lines": list(lines), "reminder": reminder}


def files_for(db, term, limit=10, file_type=None):
    hits, _ = quick_search(db, term, file_type=file_type, limit=limit)
    ids = [h.file_id for h in hits]
    rows = {f.id: f for f in db.query(File).filter(File.id.in_(ids))}
    return [rows[i] for i in ids if i in rows]


def versions(db, term, compare, limit):
    rows = db.query(File).filter(File.filename.contains(term, autoescape=True),
        File.file_type.in_(["document", "pdf", "note"]), File.mtime.isnot(None)
        ).order_by(File.mtime.desc()).limit(limit).all()
    hits = [hit(f, datetime.fromtimestamp(f.mtime).strftime("Modified %d %b %Y, %H:%M")) for f in rows]
    lines = []
    if compare and len(rows) >= 2:
        latest, previous = rows[:2]
        lines.append(f"{previous.filename} → {latest.filename}")
        old, new = body(db, previous), body(db, latest)
        if old and new:
            changes = difflib.unified_diff(old.splitlines(), new.splitlines(), n=0, lineterm="")
            for line in changes:
                if line.startswith(("+", "-")) and not line.startswith(("---", "+++")):
                    lines.append(line[:420])
                    if len(lines) >= 13:
                        break
            if len(lines) > 1:
                lines.insert(1, f"{sum(v.startswith('+') for v in lines[1:])} additions and {sum(v.startswith('-') for v in lines[1:])} removals shown")
            if len(lines) == 1:
                lines.append("No changes found in the indexed passages.")
        else:
            lines.append("Both drafts need indexed text to show changes.")
    elif compare:
        lines.append("Two indexed copies with matching filenames are needed.")
    return card("diff" if compare else "drafts", "Compare drafts" if compare else "Latest drafts", hits, lines[:14])


DATE_TOKEN = r"(?:\d{4}-\d{2}-\d{2}|\d{1,2}[ /.-](?:[a-zA-Z]{3,9}|\d{1,2})[ /.,-]+\d{4}|[a-zA-Z]{3,9} \d{1,2},? \d{4})"


def labeled_date(text, label):
    found = re.search(rf"(?:{label})\s*(?:date|on|by)?\s*[:–-]?\s*({DATE_TOKEN})\b", text, re.I)
    if found:
        parsed = parse_date_query(found[1])
        if parsed:
            return parsed.target_date, found[0]
    return None, ""


def document_facts(db, term, kind, limit):
    hits, reminder = [], None
    for f in files_for(db, term, limit=25):
        text = body(db, f)
        evidence = ""
        if kind == "deadline":
            due, quote = labeled_date(text, "deadline|due|submit by|submission date")
            if due:
                days = (due - date.today()).days
                evidence = f"{quote} · {abs(days)} days " + ("remaining" if days >= 0 else "ago")
                if not hits:
                    reminder = {"date": due.isoformat(), "title": f"{term} deadline"}
        elif kind == "warranty":
            purchase, quote = labeled_date(text, "purchase|purchased|invoice date")
            period = re.search(r"warranty\s*[:–-]?\s*(\d{1,2})[ -]*(years?|months?)|(?:(\d{1,2})[ -]*(years?|months?) warranty)", text, re.I)
            expiry, end_quote = labeled_date(text, "warranty expires|valid until|warranty expiry")
            facts = [v for v in (quote, period[0] if period else "", end_quote) if v]
            if purchase and period and not expiry:
                months = int(period[1] or period[3]) * (12 if (period[2] or period[4]).lower().startswith("year") else 1)
                year, month = divmod(purchase.year * 12 + purchase.month - 1 + months, 12)
                if year <= 9999:
                    end = date(year, month+1, min(purchase.day, calendar.monthrange(year, month+1)[1]))
                    facts.append(f"Estimated expiry {end.isoformat()} if coverage starts at purchase")
            if "warranty" in (text + f.filename).lower():
                evidence = " · ".join(facts) or "Warranty mentioned; coverage dates unavailable."
        if evidence:
            hits.append(hit(f, evidence))
    return card(kind, "Assignment deadline" if kind == "deadline" else "Warranty details", hits[:limit], reminder=reminder)


def sheet_rows(db, value, limit):
    rows = db.query(File, ExtractedContent.content_text).join(ExtractedContent, ExtractedContent.file_id == File.id).filter(
        ExtractedContent.content_type == "xlsx", ExtractedContent.content_text.contains(value, autoescape=True)).limit(40)
    hits = []
    for f, text in rows:
        header, sheet = [], ""
        for line in text.splitlines():
            if line.startswith("# "):
                sheet, header = line[2:], []
                continue
            cells = line.split("\t")
            if not header:
                if any("topic" in c.lower() for c in cells):
                    header = cells
                continue
            if any(i < len(cells) and "topic" in col.lower() and re.search(r"(?<!\w)"+re.escape(value)+r"(?!\w)", cells[i], re.I)
                   for i, col in enumerate(header)):
                detail = " · ".join(f"{k}: {v}" for k,v in zip(header,cells) if k and v) if len(header)==len(cells) else " | ".join(cells)
                hits.append(hit(f, f"{sheet} · {detail}"[:700]))
                if len(hits) >= limit:
                    break
        if len(hits) >= limit:
            break
    return card("sheet", f"Rows matching topic {value}", hits)


def local_card(db, q, limit):
    s = q.strip()
    m = re.fullmatch(r"(.+?)\s+files", s, re.I)
    if m and (parsed := parse_date_query(m[1])):
        day = parsed.target_date
        events = db.query(CalendarEvent).filter_by(event_date=day.isoformat()).order_by(CalendarEvent.event_time).limit(12)
        return card("day", day.strftime("%A, %d %B %Y"), day_files(db, day, limit),
                    [" ".join(filter(None,(e.event_time,e.title))) for e in events])
    for pattern, compare in [(r"what changed in (?:my |the )?(.+?)\??", True), (r"(.+) latest", False)]:
        if m := re.fullmatch(pattern,s,re.I):
            return versions(db,m[1],compare,limit)
    if m := re.fullmatch(r"(.+) (deadline|warranty)",s,re.I):
        return document_facts(db,m[1],m[2].lower(),limit)
    if m := re.fullmatch(r"who has topic (.+?)\??",s,re.I):
        return sheet_rows(db,m[1],limit)
    if m := re.fullmatch(r"(?:receipt|invoice)\s+([₹$€£]?)\s*([\d,]+(?:\.\d{2})?)",s,re.I):
        amount = m[2].replace(",","")
        if not re.fullmatch(r"\d{1,14}(?:\.\d{2})?",amount):
            return None
        formatted = format(int(amount.split(".")[0]),",") + (("." + amount.split(".")[1]) if "." in amount else "")
        candidates = db.query(File, ExtractedContent.content_text).join(ExtractedContent,ExtractedContent.file_id==File.id).filter(
            or_(ExtractedContent.content_text.contains(formatted),ExtractedContent.content_text.contains(amount))).limit(100)
        hits=[]
        for f,text in candidates:
            if not re.search(r"invoice|receipt|bill\b",f.filename+" "+text,re.I):
                continue
            currency = {"₹":r"(?:₹|INR|Rs\.?)","$":r"\$", "€":"€","£":"£"}.get(m[1],r"[$₹€£]?")
            found=re.search(r"(?<![\d,.])"+currency+r"\s*(?:"+re.escape(formatted)+"|"+re.escape(amount)+r")(?![\d,.]\d|\d)",text,re.I)
            if found:
                hits.append(hit(f,text[max(0,found.start()-95):found.end()+65].strip()))
            if len(hits)>=limit: break
        return card("receipt","Matching receipts",hits)
    if re.fullmatch(r"(?:before |prepare for )?my next meeting",s,re.I):
        now=datetime.now()
        e=db.query(CalendarEvent).filter(or_(CalendarEvent.event_date>now.date().isoformat(),
            (CalendarEvent.event_date==now.date().isoformat()) & (CalendarEvent.event_time>=now.strftime("%H:%M")))
            ).order_by(CalendarEvent.event_date,CalendarEvent.event_time).first()
        if not e: return card("meeting","Next meeting",[],["No upcoming local calendar events."])
        note=e.notes or ""
        names=re.findall(r'[^\n,;:/\\]+?\.(?:pdf|docx?|xlsx?|pptx?|md|txt)\b',note,re.I)
        files=[]
        for name in names[:8]:
            for f in files_for(db,Path(name).stem.strip().split()[-1] if Path(name).stem.strip() else name):
                if f.filename.lower() in note.lower() and f.id not in {h.file_id for h in files}:
                    files.append(hit(f,"Referenced in event notes"))
        return card("meeting",e.title,files,[f"{e.event_date} {e.event_time or ''}",note or "No agenda in the event notes."])
    if m := re.fullmatch(r"(?:that |find |show )?screenshots? (?:about|of|with) (.+)",s,re.I):
        hits=[]
        for f in files_for(db,m[1],25,"image"):
            text=body(db,f)
            pos=text.lower().find(m[1].lower())
            if pos>=0:
                hits.append(hit(f,text[max(0,pos-72):pos+len(m[1])+110]))
        return card("screenshot","Screenshot text matches",hits[:limit])
    return None


def people_card(term, hits):
    if not re.fullmatch(r"[^\W\d_]{2,30}(?: [^\W\d_]{2,30})?",term):
        return None
    groups = {}
    for h in hits:
        for m in re.finditer(r"\b("+re.escape(term)+r")\s+([A-Z][a-z]{1,30})\b", h.content_snippet, 0):
            name=m[0]
            groups.setdefault(name, set()).add(h.filename)
    if not groups and term != term.title():
        return people_card(term.title(),hits)
    if groups:
        return {"kind":"people","title":"Names in matching passages","lines":[f"{n} · {', '.join(sorted(files))}" for n,files in groups.items()][:10]}
    return None
