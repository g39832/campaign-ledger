"""Random tables: the DM's own, and ready-made generators (names, people, taverns, rumors...).
All the built-in text here was written for this app."""
import json
import random
import re

from flask import Blueprint, jsonify, request

from . import dice
from . import fields as F
from .db import claim_op, get_db, new_uid, now_iso, tx

bp = Blueprint("tables", __name__, url_prefix="/api")

_L = lambda s: [x.strip() for x in s.split("|")]  # noqa: E731
P = {
    "first": _L("Aldra|Bastien|Corvin|Dessa|Edrik|Fenna|Garrow|Hestia|Ilya|Joss|Kestrel|Liora|Maren|Nadir|Orla|Perrin|Quill|Rosalind|Soren|Tamsin|Ulric|Vesna|Wren|Yorick|Zara|Brannoc|Cille|Davin|Elspeth|Osric"),
    "last": _L("Ashdown|Blackmere|Copperfield|Dunmore|Eastwick|Fairweather|Greaves|Hollowell|Ironwood|Kettleby|Larkspur|Marsh|Nettle|Oakhand|Pike|Quarry|Ravensworth|Saltmarsh|Thorne|Underhill|Vane|Wexley|Yarrow"),
    "species": _L("human|human|human|elf|dwarf|halfling|gnome|half-elf|half-orc|tiefling|dragonborn"),
    "job": _L("blacksmith|ferry pilot|midwife|tax collector|grave digger|cartographer|baker|retired soldier|herbalist|smuggler|judge's clerk|bell ringer|horse trader|street performer|locksmith|night watch captain|shrine keeper|rat catcher|bookbinder|moneylender"),
    "look": _L("a burn scar shaped like a hand|spotless gloves they never take off|one gray eye and one brown|ink stains up to the elbow|a coat two sizes too big|a silver tooth|hair cut with a knife|a limp that changes sides|a child's bracelet on their wrist|boots worth more than the rest of their clothes"),
    "trait": _L("answers questions with questions|laughs at the wrong moments|counts everything|never sits with their back to a door|speaks to animals as if they're colleagues|hates being thanked|remembers every debt|lies about small things only|is always eating|whispers when excited"),
    "want": _L("to buy back the family home|to find a sibling who left years ago|to be forgiven for one bad night|to leave town before winter|to prove a rival is a fraud|to finish a map nobody asked for|to see the sea once|to keep a promise to someone dead|to be somebody, anybody, important|to get one good night's sleep"),
    "secret": _L("They sold the town's gate key, and the buyer hasn't used it yet.|They are using a dead person's name.|They know who started the fire.|They write to the enemy every month, and get answers.|They found something in the well and put it back.|They owe money to people who don't send letters.|They saw the party do something they shouldn't have.|They're the last member of a group everyone thinks is a story."),
    "adj": _L("Crooked|Drowned|Gilded|Hungry|Last|Laughing|Leaning|Lucky|Old|Quiet|Rusty|Salted|Sleeping|Smoking|Three-Legged|Wandering"),
    "thing": _L("Anchor|Badger|Candle|Crow|Duchess|Fiddle|Goat|Hammer|Kettle|Lantern|Mule|Oak|Pike|Stag|Tankard|Widow"),
    "tavern_detail": _L("The same two men have been playing the same card game for a week.|Nobody sits at the table by the window, and nobody says why.|The stew is excellent and the cook won't say what's in it.|A bard is paid extra not to sing about the mayor.|The cellar door is locked from the inside.|Every mug has a name scratched into it, and one of them is a party member's."),
    "drink": _L("smoked plum brandy|a black beer called Funeral|hot cider with pepper|mushroom wine|goat's milk and rum|a blue spirit that's cold in any weather"),
    "place_a": _L("Ash|Black|Bright|Cold|Deep|Elder|Fallow|Gray|High|Iron|Mist|Raven|Salt|Stone|Thorn|White|Winter|Wolf"),
    "place_b": _L("bridge|brook|cairn|cross|fall|field|ford|gate|haven|hollow|moor|mouth|reach|rest|ridge|stead|wall|watch|well|wick"),
    "place_about": _L("It was built around a well that has never frozen.|Half the houses are empty, but every chimney smokes.|Visitors must be gone by the second bell, or stay until morning.|Everyone here is related, and they'd rather you didn't bring it up.|It has two mayors, and each denies the other exists.|The roads all lead in, and only one leads out."),
    "rumor": _L("The bridge toll went up because something under it wants a cut.|A merchant is buying old keys, any keys, at silver a piece.|The new priest has never been seen in daylight.|Wolves have been walking the road in pairs, like a patrol.|Someone is paying children to draw maps of their houses.|The lord's wedding was called off, but the guests never went home.|There's a second moon some nights, if you stand on the mill roof.|The gravedigger has asked for a bigger spade and a lock."),
    "hook": _L("A stranger mistakes one of the party for someone they buried.|A letter arrives, addressed to the party, dated next week.|A village offers its whole savings to have nothing happen for one night.|Two people each hire the party to protect them from the other.|A wanted poster has the right face and the wrong name.|An animal keeps following them, wearing a collar with an address.|The body in the river has the party's own coin in its hand.|A child sells them a map of a building that hasn't been built yet."),
    "twist": _L("The floor, roof or bank starts to give way on round 3.|One enemy wants to surrender and is terrified of the others.|Something valuable is burning.|A bystander is caught in the middle.|The enemies are here for the same reason the party is.|Reinforcements arrive for whoever is losing.|The light goes out.|The leader recognizes a party member."),
    "weather": _L("Clear and cold, with a wind that finds every gap.|Low fog until midday; nothing visible past 60 feet.|Steady rain. Tracks are gone within the hour.|Heavy, still heat. Everyone is short-tempered.|A dry storm: thunder and lightning, no rain.|First snow, a week early.|Bright sun after rain, and every road is mud."),
    "trinket": _L("a compass that points at the nearest lie|a doll missing one button eye; the button is in your pocket|a key too small for any lock you've seen|a receipt for 40 coffins, unpaid|a whistle only dogs and one person can hear|a map of a coastline that doesn't exist|a ring that's warm when it rains|a glass vial with a single black feather"),
    "monster_twist": _L("It's protecting a nest, and backs off if the party does.|It's starving, and will take food over a fight.|It's wearing someone's armor.|It speaks, badly, one word: a name.|It's been trained, and it answers to a whistle.|It's already wounded by something bigger.|It has no shadow.|It hunts by sound alone."),
}
GENERATORS = {
    "npc": ("A person", None),
    "name": ("Five names", lambda r: "\n".join(f"{r.choice(P['first'])} {r.choice(P['last'])}" for _ in range(5))),
    "tavern": ("A tavern", lambda r: f"The {r.choice(P['adj'])} {r.choice(P['thing'])}\nKnown for: {r.choice(P['drink'])}.\n{r.choice(P['tavern_detail'])}"),
    "place": ("A town", lambda r: f"{r.choice(P['place_a'])}{r.choice(P['place_b'])}\n{r.choice(P['place_about'])}"),
    "rumor": ("A rumor", lambda r: r.choice(P["rumor"])),
    "hook": ("A plot hook", lambda r: r.choice(P["hook"])),
    "secret": ("A secret", lambda r: r.choice(P["secret"])),
    "twist": ("A fight twist", lambda r: r.choice(P["twist"])),
    "weather": ("Weather", lambda r: r.choice(P["weather"])),
    "trinket": ("A trinket", lambda r: "You find " + r.choice(P["trinket"]) + "."),
    "monster": ("A monster with a twist", None),
}


def generate(kind, conn, cid, rng=None):
    """{kind, text, record}: record is what "Save it" makes in the world database."""
    r = rng or random.SystemRandom()
    if kind == "npc":
        name, sp, job = f"{r.choice(P['first'])} {r.choice(P['last'])}", r.choice(P["species"]), r.choice(P["job"])
        look, trait, want, secret = (r.choice(P[k]) for k in ("look", "trait", "want", "secret"))
        return {"kind": kind, "text": f"{name}, {sp} {job}\nHas {look}. {trait[0].upper() + trait[1:]}.\nWants {want}.\nSecret: {secret}",
                "record": {"kind": "npc", "title": name, "status": "alive", "details": {"race": sp, "occupation": job, "appearance": f"Has {look}.", "personality": trait[0].upper() + trait[1:] + ".",
                                                                                      "motivations": f"Wants {want}.", "secrets": secret}}}
    if kind == "monster":
        rows = conn.execute("SELECT id, name, cr FROM creatures WHERE (campaign_id IS NULL OR campaign_id = ?) AND boss = 0", (cid,)).fetchall()
        if not rows:
            raise F.ApiError("The creature library is empty. Add some from the Monster Book first.")
        m = r.choice(rows)
        return {"kind": kind, "text": f"{m['name']}{' (CR ' + m['cr'] + ')' if m['cr'] else ''}\n{r.choice(P['monster_twist'])}", "record": None, "href": f"/creatures?open={m['id']}"}
    if kind not in GENERATORS:
        raise F.NotFound("No such generator")
    text = GENERATORS[kind][1](r)
    first, _, rest = text.partition("\n")
    rec = {"tavern": lambda: {"kind": "location", "title": first, "body": rest, "status": "unexplored", "details": {"place_type": "Building"}},
           "place": lambda: {"kind": "location", "title": first, "body": rest, "status": "unexplored", "details": {"place_type": "Town"}},
           "hook": lambda: {"kind": "hook", "title": text[:80], "body": text, "status": "open"},
           "rumor": lambda: {"kind": "hook", "title": "Rumor: " + text[:70], "body": text, "status": "open"}}.get(kind)
    return {"kind": kind, "text": text, "record": rec() if rec else None}


@bp.post("/campaigns/<int:cid>/generate/<kind>")
def api_generate(cid, kind):
    return jsonify(generate(kind, get_db(), cid))


# ---- the DM's own tables --------------------------------------------------------------------

def _dict(r):
    return {"id": r["id"], "name": r["name"], "description": r["description"], "rows": json.loads(r["rows"])}


def listing(conn, cid):
    return [_dict(r) for r in conn.execute("SELECT * FROM roll_tables WHERE campaign_id = ? ORDER BY name COLLATE NOCASE, id", (cid,))]


def _clean(d):
    name = str(d.get("name") or "").strip()[:200]
    if not name:
        raise F.ApiError("Name the table")
    rows = d.get("rows")
    if not isinstance(rows, list) or len(rows) > 1000:
        raise F.ApiError("A table can have up to 1000 lines")
    out = []
    for r in rows:
        text = str((r or {}).get("text") or "").strip()[:2000] if isinstance(r, dict) else ""
        w = r.get("weight", 1) if isinstance(r, dict) else 1
        if not isinstance(w, int) or isinstance(w, bool) or not 1 <= w <= 1000:
            raise F.ApiError("How often a line comes up must be a whole number from 1 to 1000")
        if text:
            out.append({"text": text, "weight": w})
    return name, str(d.get("description") or "")[:2000], json.dumps(out)


@bp.get("/campaigns/<int:cid>/tables")
def api_list(cid):
    return jsonify({"tables": listing(get_db(), cid)})


@bp.post("/campaigns/<int:cid>/tables")
def api_create(cid):
    d = request.get_json(silent=True) or {}
    name, desc, rows = _clean(d)
    if get_db().execute("SELECT 1 FROM campaigns WHERE id = ?", (cid,)).fetchone() is None:
        raise F.NotFound("Campaign not found")
    with tx() as conn:
        if claim_op(conn, d.get("op_id")):
            conn.execute("INSERT INTO roll_tables (uid, campaign_id, name, description, rows, created_at, updated_at) VALUES (?,?,?,?,?,?,?)", (new_uid(), cid, name, desc, rows, now_iso(), now_iso()))
    all_ = listing(get_db(), cid)
    return jsonify({"table": max(all_, key=lambda t: t["id"]), "tables": all_}), 201


def _row(conn, tid):
    r = conn.execute("SELECT * FROM roll_tables WHERE id = ?", (tid,)).fetchone()
    if r is None:
        raise F.NotFound("Table not found")
    return r


@bp.put("/tables/<int:tid>")
def api_save(tid):
    name, desc, rows = _clean(request.get_json(silent=True) or {})
    with tx() as conn:
        r = _row(conn, tid)
        conn.execute("UPDATE roll_tables SET name = ?, description = ?, rows = ?, updated_at = ? WHERE id = ?", (name, desc, rows, now_iso(), tid))
    return jsonify({"tables": listing(get_db(), r["campaign_id"])})


@bp.delete("/tables/<int:tid>")
def api_delete(tid):
    with tx() as conn:
        r = _row(conn, tid)
        conn.execute("DELETE FROM roll_tables WHERE id = ?", (tid,))
    return jsonify({"tables": listing(get_db(), r["campaign_id"])})


INLINE = re.compile(r"\{([^{}]{1,60})\}")


def roll_table(conn, cid, table, rng=None, depth=0):
    """One line, by weight. {2d6} in it is rolled, {Another table} is rolled on that table."""
    r = rng or random.SystemRandom()
    rows = table["rows"]
    if not rows:
        raise F.ApiError(f"“{table['name']}” has no lines yet")
    pick = r.choices(range(len(rows)), weights=[x["weight"] for x in rows])[0]

    def fill(m):
        inner = m.group(1).strip()
        if re.fullmatch(r"[\dd+\-\s]+", inner, re.I) and re.search(r"\d*d\d", inner, re.I):
            try:
                return str(dice.roll(inner)["total"])
            except Exception:  # noqa: BLE001  (not dice we can roll: leave it as typed)
                return m.group(0)
        other = next((t for t in listing(conn, cid) if t["name"].strip().lower() == inner.lower()), None)
        return roll_table(conn, cid, other, r, depth + 1)["text"] if other and other["rows"] and depth < 5 else m.group(0)
    return {"table": table["name"], "line": pick + 1, "text": INLINE.sub(fill, rows[pick]["text"])}


@bp.post("/tables/<int:tid>/roll")
def api_roll(tid):
    conn = get_db()
    r = _row(conn, tid)
    return jsonify(roll_table(conn, r["campaign_id"], _dict(r)))
