"""Search everything in the campaign at once (Ctrl+K, and the GM screen)."""
import json

from flask import Blueprint, jsonify, request

from .campaigns import get_campaign
from .db import get_db
from .reference import for_ruleset
from .world import HREF, KINDS, MENTION

bp = Blueprint("search", __name__, url_prefix="/api")


def _words(details):
    out = []

    def walk(v):
        if isinstance(v, str):
            out.append(v)
        elif isinstance(v, (list, dict)):
            for x in (v.values() if isinstance(v, dict) else v):
                walk(x)
    walk(json.loads(details or "{}"))
    return " ".join(out)


def search(conn, cid, q, limit=40):
    words = [w for w in q.lower().split() if w][:8]
    if not words:
        return []
    hits = []

    def look(typ, group, href, name, text="", icon="search", extra=""):
        low, body = name.lower(), text.lower()
        if not all(w in low or w in body or w in extra.lower() for w in words):
            return
        rank = 0 if low == q.lower() else 1 if low.startswith(words[0]) else 2 if all(w in low for w in words) else 3 if any(w in low for w in words) else 4
        at = next((body.find(w) for w in words if w in body and w not in low), -1)
        bit = ""
        if at >= 0:
            start = max(0, at - 40)
            bit = ("…" if start else "") + " ".join(text[start:at + 90].split()) + "…"
        hits.append((rank, len(hits), {"type": typ, "group": group, "href": href, "name": name, "text": bit or extra, "icon": icon}))
    for r in conn.execute("SELECT * FROM characters WHERE campaign_id = ? ORDER BY archived, kind DESC, name", (cid,)):
        look("character", "Player character" if r["kind"] == "pc" else "Character", HREF["character"].format(r["id"]), r["name"],
             " ".join([r["backstory"], r["notes"], r["features"], r["equipment"]]), "user", f"{r['race']} {r['class_name']} {r['level']}".strip())
    for r in conn.execute("SELECT * FROM journal_entries WHERE campaign_id = ? ORDER BY pinned DESC, updated_at DESC", (cid,)):
        k = KINDS.get(r["kind"], KINDS["note"])
        look("entry", k[0], HREF["entry"].format(r["id"]), r["title"] or "Untitled",
             MENTION.sub(lambda m: m.group(2) or m.group(1), f"{r['body']} {_words(r['details'])} {r['player_text']}"), k[2], " ".join([r["status"]] + json.loads(r["tags"] or "[]")).strip())
    for r in conn.execute("SELECT * FROM creatures WHERE campaign_id IS NULL OR campaign_id = ? ORDER BY name", (cid,)):
        look("creature", "Creature", HREF["creature"].format(r["id"]), r["name"], " ".join([r["traits"], r["attacks"], r["notes"]]), "paw-print",
             " · ".join(x for x in (r["creature_type"], f"CR {r['cr']}" if r["cr"] else "") if x))
    for r in conn.execute("SELECT * FROM encounters WHERE campaign_id = ? ORDER BY id DESC", (cid,)):
        look("encounter", "Encounter", HREF["encounter"].format(r["id"]), r["name"], r["notes"], "swords", r["location"])
    for r in conn.execute("SELECT id, name, notes FROM maps WHERE campaign_id = ? ORDER BY id DESC", (cid,)):
        look("map", "Battle map", HREF["map"].format(r["id"]), r["name"], r["notes"], "map")
    for r in conn.execute("SELECT * FROM homebrew WHERE campaign_id = ? ORDER BY name", (cid,)):
        look("homebrew", "Homebrew " + r["kind"], f"/homebrew?open={r['id']}", r["name"], _words(r["data"]), "wand-sparkles")
    for r in conn.execute("SELECT * FROM roll_tables WHERE campaign_id = ? ORDER BY name", (cid,)):
        look("table", "Random table", f"/tables?open={r['id']}", r["name"], r["description"], "dice-5")
    for r in for_ruleset(get_campaign(cid)["settings"]["rules"]["ruleset"]):
        look("rule", "Rule", "/gm?rule=" + r["name"].replace(" ", "+"), r["name"], r["text"], "book-open", r["group"])
    hits.sort(key=lambda x: x[:2])
    return [h[2] for h in hits[:limit]]


@bp.get("/campaigns/<int:cid>/search")
def api_search(cid):
    get_campaign(cid)
    return jsonify({"results": search(get_db(), cid, request.args.get("q", "").strip()[:200])})
