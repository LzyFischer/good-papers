"""Real poster boards for NeurIPS Quest, from neurips.cc's export (which now carries board numbers).

Reads the export (default: neurips-2026-orals-posters.json, or a path given as the first argument),
maps each OpenReview forum to the paper id we store (one read of papers.openreview_url), and writes
lib/data/quest-boards.json: every poster session (city, times, hall) with its boards in order.
Papers we haven't stored yet keep their title and first authors, so the halls are complete; they
show as "not rated yet" in the game. No writes to the database.

    worker/.venv-embed/bin/python scripts/neurips_boards.py [export.json]
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "lib" / "data" / "quest-boards.json"
CITIES = ("Sydney", "Atlanta", "Paris")


def stored_ids() -> dict[str, str]:
    sys.path.insert(0, str(HERE))
    import iclr_sync as S

    out: dict[str, str] = {}
    with S.db() as db:
        for start in range(0, 100_000, 1000):
            res = db.get("/papers", params={"select": "id,openreview_url", "venue": "eq.NeurIPS 2026", "order": "id", "offset": start, "limit": 1000})
            res.raise_for_status()
            rows = res.json()
            for r in rows:
                m = re.search(r"id=([\w-]+)", r.get("openreview_url") or "")
                if m and (m.group(1) not in out or not r["id"].startswith("nips26-")):
                    out[m.group(1)] = r["id"]
            if len(rows) < 1000:
                break
    return out


def main() -> None:
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parent / "neurips-2026-orals-posters.json"
    entries = json.loads(src.read_text())["results"]
    ids = stored_ids()
    sessions: dict[str, dict] = {}
    boards: dict[str, dict[str, list]] = {}
    missing = 0
    for e in entries:
        name, pos = e.get("session") or "", (e.get("poster_position") or "").lstrip("#")
        city = name.split(" ")[0]
        if city not in CITIES or not re.search(r"Poster Session \d", name) or not re.fullmatch(r"[SAP]\d+", pos):
            continue
        forum = (re.search(r"id=([\w-]+)", e.get("paper_url") or "") or [None, None])[1]
        sessions.setdefault(name, {"name": name, "city": city, "start": e["starttime"], "end": e["endtime"],
                                   "room": re.sub(r"\s+", " ", e.get("room_name") or "").replace(" - ", "-").strip()})
        pid = ids.get(forum) if forum else None
        key = pid or forum or e["uid"]
        if key in boards.setdefault(name, {}):
            continue  # the same paper twice in one session
        if pid:
            boards[name][key] = [pos, pid]
        else:
            missing += 1
            authors = [a["fullname"] for a in e.get("authors") or [] if a.get("fullname")][:3]
            boards[name][key] = [pos, None, forum, e["name"].strip(), authors]
    out = {
        "source": src.name,
        "sessions": sorted(sessions.values(), key=lambda s: (s["start"], s["name"])),
        "boards": {k: sorted(v.values(), key=lambda b: (b[0][0], int(b[0][1:]))) for k, v in sorted(boards.items())},
    }
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    n = sum(len(v) for v in boards.values())
    print(f"{len(sessions)} sessions, {n} boards, {n - missing} stored papers, {missing} not stored yet -> {OUT} ({OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
