"""Resolve straightforward roster questions from tab-separated indexed rows."""
import re

from sqlalchemy import text
from sqlalchemy.orm import Session


def roster_answer(db: Session, question: str) -> dict | None:
    match = re.fullmatch(r"who\s+is\s+([^\W\d_]{2,35}(?:\s+[^\W\d_]{2,35}){0,2})\s*[?.!]*", question.strip(), re.I)
    if not match:
        return None
    term = " ".join(match[1].casefold().split())
    rows = db.execute(text("""
        SELECT filename, local_path, substr(content,1,250000) AS body
        FROM file_fts WHERE file_fts MATCH :term AND lower(filename) LIKE '%.xlsx'
        ORDER BY rank LIMIT 8
    """), {"term": 'content:"' + term + '"'}).mappings()
    people = {}
    sources = []
    for row in rows:
        lines = (row["body"] or "").splitlines()
        columns = {}
        for line in lines:
            if line.startswith("# "):
                columns = {}
            cells = [c.strip() for c in line.split("\t")]
            if len(cells) < 2:
                continue
            keys = [re.sub(r"[^a-z]", "", c.lower()) for c in cells]
            header = next((i for i,k in enumerate(keys) if k in {"name","studentname","nameofstudent","fullname"}),None)
            if header is not None:
                columns = {"name": header, **{k: i for i,k in enumerate(keys) if k in {"topic","postertopic","topicname","rollno","enrollmentno","enrolmentno"}}}
                continue
            if not columns or len(cells) <= max(columns.values()):
                continue
            name = " ".join(cells[columns["name"]].split())
            if not (name.casefold() == term or name.casefold().startswith(term + " ")):
                continue
            if not re.fullmatch(r"[^\W\d_]+(?:[ .'-]+[^\W\d_]+){0,5}", name):
                continue
            def field(*keys):
                return next((cells[columns[k]] for k in keys if k in columns), "")
            roll = field("rollno", "enrollmentno", "enrolmentno")
            topic = field("topic","postertopic","topicname")[:110]
            if not (roll or topic):
                continue
            key = (name.casefold(), roll, topic.casefold())
            if key in people:
                continue
            if row["local_path"] not in [s["local_path"] for s in sources]:
                sources.append(dict(filename=row["filename"], file_type="document",
                                    local_path=row["local_path"], snippet=name))
            detail = f" · ID ending {roll[-4:]}" if roll else ""
            if topic:
                detail += " — " + re.sub(r"[\[\]*`<>]", "", topic)
            people[key] = f"- **{name.title()}**{detail}"
            if len(people) == 10:
                break
        if len(people) == 10:
            break
    if not people:
        return None
    intro = "I found several matching entries. Which one do you mean?" if len(people)>1 else "I found one matching entry in the indexed spreadsheets."
    return dict(answer=intro+"\n\n"+"\n".join(people.values()), provider="Local files",
                model="Spreadsheet lookup", local_sources=sources, web_sources=[], error=None)
