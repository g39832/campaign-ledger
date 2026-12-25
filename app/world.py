"""The world database: people, places, factions, quests, mysteries, items, lore, events and sessions.

Every record is a journal entry (so everything written before is already in here), with a few extra
fields per kind (FIELDS), links to other records, and [[Name]] mentions in any text. A record is the
DM's alone until it's shared, and even then players get only `player_text` and the parts marked for them.
"""
import json
import os
import re
import uuid

from flask import Blueprint, current_app, jsonify, render_template, request
from PIL import Image

from . import fields as F
from .auth import current_identity
from .db import claim_op, get_db, now_iso, tx
from .journal import LINK_TABLES, entry_dict, get_entry_row

bp = Blueprint("world", __name__)

# kind -> (one, many, icon, what it's for)
KINDS = {
    "npc": ("NPC", "NPCs", "user", "Everyone the party meets: who they are, what they want, what they hide."),
    "location": ("Location", "Locations", "map-pin", "Places, from continents down to a single room."),
    "faction": ("Faction", "Factions", "flag", "Guilds, courts, cults: their goals and where the party stands with them."),
    "quest": ("Quest", "Quests", "scroll-text", "Jobs and storylines, with objectives to tick off."),
    "mystery": ("Mystery", "Mysteries", "search", "Open questions, the clues that lead there, and the truth."),
    "item": ("Item", "Items & artifacts", "gem", "Objects that matter to the story."),
    "lore": ("Lore", "Lore & history", "book-open", "Gods, customs, history, how magic works here."),
    "event": ("Event", "Events", "hourglass", "What happened in the world, in order, on the timeline."),
    "session": ("Session", "Sessions", "calendar", "Plan the next game and keep what happened in the last ones."),
    "discovery": ("Discovery", "Discoveries", "compass", "What the party has found out."),
    "decision": ("Decision", "Player decisions", "scale", "Choices the party made that will matter later."),
    "hook": ("Plot hook", "Plot hooks", "zap", "Loose threads you can pull on."),
    "loot": ("Loot", "Loot & rewards", "coins", "What was found and who has it."),
    "note": ("Note", "Notes", "feather", "Anything else."),
}
STATUSES = {
    "quest": ["active", "on hold", "completed", "failed"], "mystery": ["unresolved", "solved"],
    "hook": ["open", "used", "dropped"], "npc": ["alive", "dead", "missing", "unknown"],
    "faction": ["active", "hidden", "disbanded"], "loot": ["unclaimed", "claimed", "sold"],
    "location": ["unexplored", "visited", "cleared", "destroyed"], "session": ["planned", "played"],
    "item": ["lost", "found", "held by the party", "destroyed"],
}
LOCATION_TYPES = ["Continent", "Country", "Region", "City", "Town", "Village", "District", "Building", "Dungeon", "Landmark", "Other"]


def _f(key, label, kind="text", **kw):
    return dict(key=key, label=label, type=kind, **kw)


# type: line (one line), text (long), choice, suggest (type or pick), number, list (tick-off lines).
# secret: always the DM's alone. players: shown to players when the record is shared.
FIELDS = {
    "npc": [_f("race", "Species", "line", players=True), _f("age", "Age", "line"), _f("occupation", "Occupation", "line", players=True),
            _f("alignment", "Alignment or morals", "line"), _f("appearance", "Appearance", players=True), _f("personality", "Personality"),
            _f("voice", "Voice & mannerisms", "line"), _f("motivations", "Motivations"), _f("goals", "Goals"), _f("secrets", "Secrets", secret=True)],
    "location": [_f("place_type", "Kind of place", "suggest", options=LOCATION_TYPES, players=True), _f("population", "Population", "line"),
                 _f("rulers", "Who's in charge", "line"), _f("features", "What stands out"), _f("dangers", "Dangers"), _f("secrets", "Secrets", secret=True)],
    "faction": [_f("motto", "Motto or symbol", "line", players=True), _f("reputation", "Standing with the party (−10 to 10)", "number", lo=-10, hi=10),
                _f("goals", "Goals"), _f("resources", "Resources"), _f("territory", "Territory"), _f("history", "History"), _f("secrets", "Secrets", secret=True)],
    "quest": [_f("quest_type", "Kind", "choice", options=["Main quest", "Side quest", "Personal quest"], players=True),
              _f("giver", "Given by", "line", players=True), _f("objectives", "Objectives", "list", players=True), _f("reward", "Reward", "line", players=True),
              _f("prerequisites", "Before it can start", "line"), _f("failure", "If they fail or ignore it"), _f("secrets", "Secrets", secret=True)],
    "mystery": [_f("question", "The question", "line", players=True), _f("clues", "Clues", "list", players=True), _f("truth", "The truth", secret=True)],
    "item": [_f("item_type", "Kind of item", "line", players=True), _f("rarity", "Rarity", "suggest", players=True,
             options=["Common", "Uncommon", "Rare", "Very rare", "Legendary", "Artifact"]), _f("holder", "Who has it", "line"),
             _f("properties", "What it does", players=True), _f("history", "History"), _f("secrets", "Secrets", secret=True)],
    "lore": [_f("topic", "Topic", "suggest", options=["History", "Religion", "Magic", "Culture", "Politics", "Nature"], players=True), _f("secrets", "Secrets", secret=True)],
    "event": [_f("world_date", "When (in the world)", "line", players=True), _f("order", "Place in the timeline", "number", lo=-1000000, hi=1000000),
              _f("event_type", "Kind of event", "suggest", players=True, options=["World event", "Battle", "Death", "Discovery", "Faction change", "Decision", "Session"]),
              _f("effects", "What it changed")],
    "session": [_f("world_date", "When (in the world)", "line"), _f("opening", "How it opens"), _f("scenes", "Scenes & events planned", "list"),
                _f("dialogue", "Lines worth saying"), _f("secrets", "Secrets & clues to reveal", "list", secret=True), _f("prep", "To do before the game", "list"),
                _f("decisions", "What the players decided"), _f("discoveries", "What they found out")],
}
RELATIONS = ["ally of", "enemy of", "member of", "leads", "family of", "friend of", "rival of", "works for", "lives in", "found in",
             "part of", "rules", "wants", "owns", "gives", "takes place in", "appears in", "caused"]
INVERSE = {"member of": "has member", "leads": "led by", "works for": "employs", "lives in": "home of", "found in": "holds",
           "part of": "contains", "rules": "ruled by", "wants": "wanted by", "owns": "owned by", "gives": "given by",
           "takes place in": "setting of", "appears in": "features", "caused": "caused by"}
MENTION = re.compile(r"\[\[([^\[\]|\n]{1,300})(?:\|([^\[\]\n]{1,300}))?\]\]")
HREF = {"character": "/characters/{}", "creature": "/creatures?open={}", "encounter": "/combat/{}", "map": "/map/{}", "entry": "/world/{}", "morality": "/morality"}
MAX_PINS = 200


def spec_for_client():
    return {"kinds": {k: dict(one=v[0], many=v[1], icon=v[2], about=v[3]) for k, v in KINDS.items()},
            "statuses": STATUSES, "fields": FIELDS, "relations": RELATIONS, "inverse": INVERSE}


def clean_details(kind, details, campaign_id=None, conn=None):
    """Check a record's extra fields. Ones this kind doesn't have are kept as they are, so changing
    a record's kind (or restoring an older backup) never throws away what was typed."""
    if not isinstance(details, dict):
        raise F.ApiError("details must be an object")
    out = dict(details)
    for f in FIELDS.get(kind, []):
        k = f["key"]
        if k not in out:
            continue
        v = out[k]
        if f["type"] == "list":
            if not isinstance(v, list) or len(v) > 200:
                raise F.ApiError(f"{f['label']} must be a list of up to 200 lines")
            rows = []
            for r in v:
                r = {"text": r} if isinstance(r, str) else r
                if not isinstance(r, dict):
                    raise F.ApiError(f"{f['label']} has a line that isn't text")
                rows.append({"text": str(r.get("text") or "")[:2000], "done": bool(r.get("done")), "hidden": bool(r.get("hidden"))})
            out[k] = rows
        elif f["type"] == "number":
            if v in ("", None):
                out[k] = None
            elif isinstance(v, bool) or not isinstance(v, (int, float)) or not f["lo"] <= v <= f["hi"]:
                raise F.ApiError(f"{f['label']} must be a number from {f['lo']} to {f['hi']}")
        elif not isinstance(v, str) or len(v) > 50000:
            raise F.ApiError(f"{f['label']} must be text")
    if "pins" in out:
        pins = out["pins"]
        if not isinstance(pins, list) or len(pins) > MAX_PINS:
            raise F.ApiError(f"A picture can have up to {MAX_PINS} pins")
        rows = []
        for p in pins:
            try:
                x, y = float(p["x"]), float(p["y"])
                entry = int(p["entry"]) if p.get("entry") else None
            except (KeyError, TypeError, ValueError, AttributeError):
                raise F.ApiError("That pin isn't valid")
            if not (0 <= x <= 1 and 0 <= y <= 1):
                raise F.ApiError("Pins must be on the picture")
            rows.append({"x": round(x, 4), "y": round(y, 4), "entry": entry, "label": str(p.get("label") or "")[:120]})
        out["pins"] = rows
    return out


# ---- names: what a [[mention]] can point at ---------------------------------------

def name_index(conn, cid):
    """Everything in the campaign that has a page of its own."""
    out = [dict(type="entry", id=r["id"], name=r["title"], kind=r["kind"]) for r in conn.execute(
        "SELECT id, title, kind FROM journal_entries WHERE campaign_id = ? AND title != '' ORDER BY id", (cid,))]
    for typ, sql in (("character", "SELECT id, name FROM characters WHERE campaign_id = ? ORDER BY archived, id"),
                     ("creature", "SELECT id, name FROM creatures WHERE campaign_id IS NULL OR campaign_id = ? ORDER BY id"),
                     ("encounter", "SELECT id, name FROM encounters WHERE campaign_id = ? ORDER BY id DESC"),
                     ("map", "SELECT id, name FROM maps WHERE campaign_id = ? ORDER BY id")):
        out += [dict(type=typ, id=r["id"], name=r["name"], kind=typ) for r in conn.execute(sql, (cid,))]
    for x in out:
        x["href"] = HREF[x["type"]].format(x["id"])
    return out


def _texts(row):
    """Every piece of text in a record, for finding mentions."""
    parts = [row["body"], row["player_text"]]

    def walk(v):
        if isinstance(v, str):
            parts.append(v)
        elif isinstance(v, dict):
            for x in v.values():
                walk(x)
        elif isinstance(v, list):
            for x in v:
                walk(x)
    walk(json.loads(row["details"] or "{}"))
    return parts


def mentioned_by(conn, cid, name, skip=None):
    """Records whose text says [[name]]."""
    want = name.strip().lower()
    if not want:
        return []
    out = []
    for r in conn.execute("SELECT * FROM journal_entries WHERE campaign_id = ? AND (body LIKE '%[[%' OR player_text LIKE '%[[%' OR details LIKE '%[[%') "
                          "ORDER BY updated_at DESC", (cid,)):
        if r["id"] != skip and any(m.group(1).strip().lower() == want for t in _texts(r) for m in MENTION.finditer(t)):
            out.append(r)
    return out


def related(conn, row):
    """Every record tied to this one, whichever side made the link, grouped for the page."""
    out, seen = [], set()

    def add(typ, tid, label, how, removable=None):
        key = (typ, tid, label)
        if key in seen:
            return
        seen.add(key)
        table = LINK_TABLES[typ]
        t = conn.execute(f"SELECT * FROM {table} WHERE id = ?", (tid,)).fetchone()
        if t is None:
            return
        cols = t.keys()
        out.append({"type": typ, "id": tid, "name": t["title"] if "title" in cols else t["name"], "label": label, "how": how,
                    "kind": t["kind"] if typ == "entry" else typ, "status": t["status"] if "status" in cols and typ in ("entry",) else "",
                    "image": t["image"] if typ == "entry" else t["portrait"] if "portrait" in cols else None,
                    "href": HREF[typ].format(tid), "removable": removable})
    for l in conn.execute("SELECT * FROM journal_links WHERE entry_id = ? ORDER BY rowid", (row["id"],)).fetchall():
        if l["target_type"] in LINK_TABLES:
            add(l["target_type"], l["target_id"], l["label"], "link", {"entry": row["id"], "type": l["target_type"], "id": l["target_id"]})
    for l in conn.execute("SELECT * FROM journal_links WHERE target_type = 'entry' AND target_id = ? ORDER BY rowid", (row["id"],)).fetchall():
        add("entry", l["entry_id"], INVERSE.get(l["label"], l["label"]), "link", {"entry": l["entry_id"], "type": "entry", "id": row["id"]})
    if row["parent_id"]:
        add("entry", row["parent_id"], "inside", "parent")
    for c in conn.execute("SELECT id FROM journal_entries WHERE parent_id = ? ORDER BY title COLLATE NOCASE", (row["id"],)).fetchall():
        add("entry", c["id"], "contains", "child")
    linked = {(x["type"], x["id"]) for x in out}
    for m in mentioned_by(conn, row["campaign_id"], row["title"], skip=row["id"]):
        if ("entry", m["id"]) not in linked:
            add("entry", m["id"], "", "mention")
    return out


def world_entry(conn, row):
    d = entry_dict(row, conn)
    d["related"] = related(conn, row)
    parents, p, guard = [], row["parent_id"], set()
    while p and p not in guard:
        guard.add(p)
        r = conn.execute("SELECT id, title, parent_id FROM journal_entries WHERE id = ?", (p,)).fetchone()
        if r is None:
            break
        parents.insert(0, {"id": r["id"], "title": r["title"]})
        p = r["parent_id"]
    d["parents"] = parents
    return d


def check_parent(conn, row, parent_id):
    """A place can be inside another record of the same campaign, never inside itself."""
    seen, p = {row["id"]}, parent_id
    while p:
        if p in seen:
            raise F.ApiError("That would put it inside itself")
        seen.add(p)
        r = conn.execute("SELECT campaign_id, parent_id FROM journal_entries WHERE id = ?", (p,)).fetchone()
        if r is None or r["campaign_id"] != row["campaign_id"]:
            raise F.ApiError("That record isn't in this campaign")
        p = r["parent_id"]


@bp.get("/api/campaigns/<int:cid>/names")
def api_names(cid):
    return jsonify({"names": name_index(get_db(), cid)})


@bp.get("/api/world/<int:eid>")
def api_world_entry(eid):
    conn = get_db()
    return jsonify({"entry": world_entry(conn, get_entry_row(conn, eid))})


@bp.post("/api/world/<int:eid>/link")
def api_link(eid):
    """Tie this record to another one: {type, id, label}. Linking again just changes the label."""
    data = request.get_json(silent=True) or {}
    typ, label = data.get("type"), str(data.get("label") or "").strip()[:60]
    if typ not in LINK_TABLES:
        raise F.ApiError(f"Can't link to {typ}")
    try:
        tid = int(data.get("id"))
    except (TypeError, ValueError):
        raise F.ApiError("Pick something to link")
    with tx() as conn:
        row = get_entry_row(conn, eid)
        if typ == "entry" and tid == eid:
            raise F.ApiError("A record can't be linked to itself")
        t = conn.execute(f"SELECT campaign_id FROM {LINK_TABLES[typ]} WHERE id = ?", (tid,)).fetchone()
        if t is None or t["campaign_id"] not in ((row["campaign_id"], None) if typ == "creature" else (row["campaign_id"],)):
            raise F.ApiError("Linked item isn't in this campaign")
        conn.execute("INSERT INTO journal_links (entry_id, target_type, target_id, label) VALUES (?,?,?,?) "
                     "ON CONFLICT(entry_id, target_type, target_id) DO UPDATE SET label = excluded.label", (eid, typ, tid, label))
        conn.execute("UPDATE journal_entries SET updated_at = ? WHERE id = ?", (now_iso(), eid))
    return jsonify({"entry": world_entry(get_db(), get_entry_row(get_db(), eid))})


@bp.post("/api/world/<int:eid>/unlink")
def api_unlink(eid):
    """Remove a link, from either end: {entry, type, id} is the link as it's stored."""
    data = request.get_json(silent=True) or {}
    src, typ, tid = data.get("entry"), data.get("type"), data.get("id")
    if eid not in (src, tid if typ == "entry" else None):
        raise F.ApiError("That link isn't on this record")
    with tx() as conn:
        get_entry_row(conn, eid)
        conn.execute("DELETE FROM journal_links WHERE entry_id = ? AND target_type = ? AND target_id = ?", (src, typ, tid))
    return jsonify({"entry": world_entry(get_db(), get_entry_row(get_db(), eid))})


@bp.post("/api/world/<int:eid>/renamed")
def api_renamed(eid):
    """After a record's title was changed: every [[old name]] in the campaign says the new one.
    Left alone when something else still has the old name (the mention may mean that one)."""
    old = str((request.get_json(silent=True) or {}).get("from") or "").strip()
    n = 0
    with tx() as conn:
        row = get_entry_row(conn, eid)
        new = row["title"].strip()
        taken = any(x["name"].strip().lower() == old.lower() for x in name_index(conn, row["campaign_id"]) if (x["type"], x["id"]) != ("entry", eid))
        if old and new and old.lower() != new.lower() and not taken and not re.search(r"[\[\]|]", new):
            def swap(text):
                return MENTION.sub(lambda m: f"[[{new}{'|' + m.group(2) if m.group(2) else ''}]]" if m.group(1).strip().lower() == old.lower() else m.group(0), text)

            def deep(v):
                return swap(v) if isinstance(v, str) else {k: deep(x) for k, x in v.items()} if isinstance(v, dict) else [deep(x) for x in v] if isinstance(v, list) else v
            for r in mentioned_by(conn, row["campaign_id"], old, skip=eid):
                conn.execute("UPDATE journal_entries SET body = ?, player_text = ?, details = ? WHERE id = ?",
                             (swap(r["body"]), swap(r["player_text"]), json.dumps(deep(json.loads(r["details"] or "{}"))), r["id"]))
                n += 1
    return jsonify({"updated": n})


@bp.post("/api/world/<int:eid>/duplicate")
def api_duplicate(eid):
    from .db import new_uid
    data = request.get_json(silent=True) or {}
    with tx() as conn:
        row = dict(get_entry_row(conn, eid))
        ts = now_iso()
        row.pop("id")
        row.update(uid=new_uid(), title=(row["title"] + " (copy)")[:300], shared=0, pinned=0, created_at=ts, updated_at=ts)
        if claim_op(conn, data.get("op_id")):
            cur = conn.execute(f"INSERT INTO journal_entries ({', '.join(row)}) VALUES ({', '.join('?' * len(row))})", list(row.values()))
            conn.execute("INSERT INTO journal_links (entry_id, target_type, target_id, label) SELECT ?, target_type, target_id, label FROM journal_links WHERE entry_id = ?", (cur.lastrowid, eid))
            new = cur.lastrowid
        else:
            new = conn.execute("SELECT MAX(id) FROM journal_entries WHERE campaign_id = ?", (row["campaign_id"],)).fetchone()[0]
    return jsonify({"entry": world_entry(get_db(), get_entry_row(get_db(), new))}), 201


def _save_picture():
    from .characters import PORTRAIT_TYPES
    f = request.files.get("file")
    if f is None or not f.filename:
        raise F.ApiError("Choose an image file")
    ext = PORTRAIT_TYPES.get(f.mimetype)
    if ext is None:
        raise F.ApiError("Pictures must be PNG, JPEG, WebP or GIF")
    try:  # really a picture, whatever the file calls itself
        with Image.open(f.stream) as im:
            im.verify()
    except Exception:  # noqa: BLE001  (Pillow raises many kinds)
        raise F.ApiError("That file isn't a picture that can be opened")
    f.stream.seek(0)
    name = f"{uuid.uuid4().hex}{ext}"
    f.save(os.path.join(current_app.config["UPLOAD_DIR"], name))
    return name


@bp.post("/api/world/<int:eid>/image")
def api_image(eid):
    get_entry_row(get_db(), eid)
    name = _save_picture()
    with tx() as conn:
        conn.execute("UPDATE journal_entries SET image = ?, updated_at = ? WHERE id = ?", (name, now_iso(), eid))
    return jsonify({"entry": world_entry(get_db(), get_entry_row(get_db(), eid))})


@bp.delete("/api/world/<int:eid>/image")
def api_image_clear(eid):
    with tx() as conn:
        get_entry_row(conn, eid)
        conn.execute("UPDATE journal_entries SET image = NULL, updated_at = ? WHERE id = ?", (now_iso(), eid))
    return jsonify({"entry": world_entry(get_db(), get_entry_row(get_db(), eid))})


@bp.post("/api/world/pictures")
def api_picture():
    """A picture to put in the middle of a text: ![what it shows](the-name)."""
    return jsonify({"name": _save_picture()}), 201


# ---- the timeline --------------------------------------------------------------------

def timeline(conn, cid):
    """Events and played sessions. Events go by their place in the timeline; one without a place
    comes after those that have one, in the order they were written."""
    rows = []
    for r in conn.execute("SELECT * FROM journal_entries WHERE campaign_id = ? AND kind IN ('event','session','decision','discovery') ORDER BY id", (cid,)):
        d = json.loads(r["details"] or "{}")
        if r["kind"] == "session" and r["status"] == "planned":
            continue
        o = d.get("order")
        rows.append({"id": r["id"], "kind": r["kind"], "title": r["title"], "date": d.get("world_date") or "", "order": o if isinstance(o, (int, float)) else None,
                     "type": d.get("event_type") or KINDS[r["kind"]][0], "session_number": r["session_number"], "played_on": r["session_date"],
                     "text": MENTION.sub(lambda m: m.group(2) or m.group(1), r["body"])[:400], "shared": bool(r["shared"]), "created_at": r["created_at"],
                     "links": [{"name": x["name"], "href": x["href"]} for x in related(conn, r) if x["how"] == "link"][:8]})
    rows.sort(key=lambda x: (x["order"] is None, x["order"] or 0, x["session_number"] or 0, x["id"]))
    return rows


@bp.post("/api/campaigns/<int:cid>/timeline/order")
def api_timeline_order(cid):
    """The whole timeline in its new order: {ids: [...]}. Each gets a place 10 apart, so one can
    still be typed in between."""
    ids = (request.get_json(silent=True) or {}).get("ids")
    if not isinstance(ids, list) or not all(isinstance(i, int) for i in ids) or len(set(ids)) != len(ids):
        raise F.ApiError("ids must be a list")
    with tx() as conn:
        have = {r["id"]: r for r in conn.execute("SELECT id, details FROM journal_entries WHERE campaign_id = ?", (cid,))}
        if not set(ids) <= set(have):
            raise F.ApiError("That event isn't in this campaign")
        for n, i in enumerate(ids, 1):
            d = json.loads(have[i]["details"] or "{}")
            d["order"] = n * 10
            conn.execute("UPDATE journal_entries SET details = ? WHERE id = ?", (json.dumps(d), i))
    return jsonify({"timeline": timeline(get_db(), cid)})


# ---- what the players may read ------------------------------------------------------------

def player_world(conn, cid):
    """Shared records, cut down to what players may know. Built from nothing (not by removing secrets
    from the full record), so a field added later stays private until someone marks it for players."""
    rows = conn.execute("SELECT * FROM journal_entries WHERE campaign_id = ? AND shared = 1 ORDER BY title COLLATE NOCASE", (cid,)).fetchall()
    known = {r["title"].strip().lower(): r["id"] for r in rows}
    ids = {r["id"] for r in rows}

    def tidy(text):  # a mention of something not shared is just its words, with no hint there's more
        return MENTION.sub(lambda m: m.group(0) if m.group(1).strip().lower() in known else (m.group(2) or m.group(1)), text or "")
    out = []
    for r in rows:
        d = json.loads(r["details"] or "{}")
        facts = []
        for f in FIELDS.get(r["kind"], []):
            v = d.get(f["key"])
            if not f.get("players") or f.get("secret") or not v:
                continue
            if f["type"] == "list":
                # clues show once they're found; objectives show unless they're hidden
                v = [{"text": tidy(x["text"]), "done": x["done"]} for x in v if x.get("text") and not x.get("hidden") and (x["done"] or f["key"] != "clues")]
                if not v:
                    continue
            elif isinstance(v, str):
                v = tidy(v)
            facts.append({"label": f["label"], "type": f["type"], "value": v})
        out.append({"id": r["id"], "kind": r["kind"], "title": r["title"], "status": "" if r["kind"] in ("npc", "session") else r["status"],
                    "image": r["image"], "text": tidy(r["player_text"]), "facts": facts,
                    "pins": [{"x": p["x"], "y": p["y"], "entry": p["entry"], "label": p.get("label") or ""} for p in d.get("pins") or [] if p.get("entry") in ids]})
    return out


def player_may_see_image(conn, cid, name):
    for r in conn.execute("SELECT image, player_text FROM journal_entries WHERE campaign_id = ? AND shared = 1", (cid,)):
        if r["image"] == name or f"]({name})" in r["player_text"]:
            return True
    return False


@bp.get("/play/world")
def play_world():
    """The players' side of the world. The DM opening it sees exactly what the players do."""
    from .campaigns import active_campaign, get_campaign
    ident = current_identity()
    camp = active_campaign() if ident["role"] == "dm" else get_campaign(ident["campaign_id"])
    return render_template("play_world.html", campaign_name=camp["name"] if camp else "", is_dm=ident["role"] == "dm",
                           records=player_world(get_db(), camp["id"]) if camp else [],
                           kinds={k: {"one": v[0], "many": v[1], "icon": v[2]} for k, v in KINDS.items()})
