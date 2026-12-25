"""Planning a fight: how hard it is, building one from the library, copying one, and handing out XP.

Two rulesets, never mixed (Settings > Rules):
* 2014: each hero has easy/medium/hard/deadly thresholds; monster XP is multiplied by how many there are.
* 2024: each hero adds to a low/moderate/high budget; monster XP is simply added up, no multiplier.
The tables are the published ones (Basic Rules 2014, "Building Combat Encounters"; Basic Rules 2024, "DM's Toolbox").
"""
import json
import re

from flask import Blueprint, jsonify, request

from . import fields as F
from .campaigns import get_campaign
from .combat import _insert_enemy, _instance_names, _resort, encounter_state, mutate, one_boss
from .db import claim_op, get_db, new_uid, now_iso, tx
from .rules import derived

bp = Blueprint("encounter_builder", __name__, url_prefix="/api")

CR_XP = {"0": 10, "1/8": 25, "1/4": 50, "1/2": 100, "1": 200, "2": 450, "3": 700, "4": 1100, "5": 1800, "6": 2300, "7": 2900, "8": 3900,
         "9": 5000, "10": 5900, "11": 7200, "12": 8400, "13": 10000, "14": 11500, "15": 13000, "16": 15000, "17": 18000, "18": 20000,
         "19": 22000, "20": 25000, "21": 33000, "22": 41000, "23": 50000, "24": 62000, "25": 75000, "26": 90000, "27": 105000,
         "28": 120000, "29": 135000, "30": 155000}
THRESHOLDS_2014 = [(25, 50, 75, 100), (50, 100, 150, 200), (75, 150, 225, 400), (125, 250, 375, 500), (250, 500, 750, 1100), (300, 600, 900, 1400),
                   (350, 750, 1100, 1700), (450, 900, 1400, 2100), (550, 1100, 1600, 2400), (600, 1200, 1900, 2800), (800, 1600, 2400, 3600),
                   (1000, 2000, 3000, 4500), (1100, 2200, 3400, 5100), (1250, 2500, 3800, 5700), (1400, 2800, 4300, 6400), (1600, 3200, 4800, 7200),
                   (2000, 3900, 5900, 8800), (2100, 4200, 6300, 9500), (2400, 4900, 7300, 10900), (2800, 5700, 8500, 12700)]
BUDGET_2024 = [(50, 75, 100), (100, 150, 200), (150, 225, 400), (250, 375, 500), (500, 750, 1100), (600, 1000, 1400), (750, 1300, 1700),
               (1000, 1700, 2100), (1300, 2000, 2600), (1600, 2300, 3100), (1900, 2900, 4100), (2200, 3700, 4700), (2600, 4200, 5400),
               (2900, 4900, 6200), (3300, 5400, 7800), (3800, 6100, 9800), (4500, 7200, 11700), (5000, 8700, 14200), (5500, 10700, 17200),
               (6400, 13200, 22000)]
STEPS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5]


def cr_key(cr):
    """'1/4', '0.25', 'CR 3 (700 XP)' -> the table's key, or None when it isn't one we know."""
    t = re.sub(r"\(.*?\)|cr|challenge", "", str(cr or "").lower()).strip()
    t = {"0.125": "1/8", ".125": "1/8", "0.25": "1/4", ".25": "1/4", "0.5": "1/2", ".5": "1/2", "½": "1/2", "¼": "1/4", "⅛": "1/8"}.get(t, t)
    return t if t in CR_XP else None


def multiplier(count, party):
    i = 1 if count <= 1 else 2 if count == 2 else 3 if count <= 6 else 4 if count <= 10 else 5 if count <= 14 else 6
    i += 1 if party < 3 else -1 if party > 5 else 0
    return STEPS[i]


def difficulty(levels, monsters, ruleset="2014"):
    """levels: the heroes' levels. monsters: [{name, cr, count}]. No verdict is given when a
    monster has no challenge rating or there are no heroes: it says what's missing instead."""
    missing = sorted({m["name"] for m in monsters if cr_key(m.get("cr")) is None})
    count = sum(m["count"] for m in monsters)
    xp = sum(CR_XP[cr_key(m["cr"])] * m["count"] for m in monsters if cr_key(m.get("cr")))
    rows = [max(1, min(20, int(v or 1))) for v in levels]
    names, table = (("Easy", "Medium", "Hard", "Deadly"), THRESHOLDS_2014) if ruleset == "2014" else (("Low", "Moderate", "High"), BUDGET_2024)
    limits = [sum(table[lv - 1][i] for lv in rows) for i in range(len(names))]
    mult = multiplier(count, len(rows)) if ruleset == "2014" and count and rows else 1
    adjusted = int(xp * mult)
    verdict = why = None
    if not rows:
        why = "Add heroes to see how hard it is."
    elif not count:
        why = "Add monsters to see how hard it is."
    elif missing:
        why = "No challenge rating on: " + ", ".join(missing) + ". Set one in Creatures to see how hard this is."
    elif ruleset == "2014":
        verdict = "Trivial"
        for n, lim in zip(names, limits):
            if adjusted >= lim:
                verdict = n
    else:
        verdict = next((n for n, lim in zip(names, limits) if adjusted <= lim), "Above high")
    return {"ruleset": ruleset, "verdict": verdict, "why": why, "missing": missing, "xp": xp, "multiplier": mult, "adjusted": adjusted, "monsters": count,
            "heroes": len(rows), "limits": [{"name": n, "xp": v} for n, v in zip(names, limits)], "xp_each": xp // len(rows) if rows else 0}


def _ruleset(cid):
    return get_campaign(cid)["settings"]["rules"]["ruleset"]


def _monsters(conn, cid, rows):
    if not isinstance(rows, list) or len(rows) > 60:
        raise F.ApiError("monsters must be a list")
    out = []
    for m in rows:
        try:
            crid, n = int(m["creature_id"]), int(m.get("count", 1))
        except (KeyError, TypeError, ValueError, AttributeError):
            raise F.ApiError("That monster isn't valid")
        if not 1 <= n <= 50:
            raise F.ApiError("How many must be from 1 to 50")
        cr = conn.execute("SELECT * FROM creatures WHERE id = ? AND (campaign_id IS NULL OR campaign_id = ?)", (crid, cid)).fetchone()
        if cr is None:
            raise F.ApiError("That creature isn't in the library any more")
        out.append((cr, n))
    return out


def _heroes(conn, cid, ids):
    if not isinstance(ids, list) or not all(isinstance(i, int) for i in ids):
        raise F.ApiError("characters must be a list")
    out = []
    for i in dict.fromkeys(ids):
        ch = conn.execute("SELECT * FROM characters WHERE id = ? AND campaign_id = ?", (i, cid)).fetchone()
        if ch is None:
            raise F.ApiError("Character not found in this campaign")
        out.append(ch)
    return out


@bp.post("/campaigns/<int:cid>/encounter-difficulty")
def api_difficulty(cid):
    data = request.get_json(silent=True) or {}
    conn = get_db()
    mons = _monsters(conn, cid, data.get("monsters") or [])
    heroes = _heroes(conn, cid, data.get("characters") or [])
    return jsonify(difficulty([h["level"] for h in heroes], [{"name": m["name"], "cr": m["cr"], "count": n} for m, n in mons], _ruleset(cid)))


@bp.get("/encounters/<int:eid>/difficulty")
def api_encounter_difficulty(eid):
    """How hard a fight that already exists is, from what's in it now."""
    st = encounter_state(eid)
    conn = get_db()
    levels, mons = [], []
    for c in st["combatants"]:
        if c.get("character_id"):
            r = conn.execute("SELECT level, kind FROM characters WHERE id = ?", (c["character_id"],)).fetchone()
            if r and r["kind"] == "pc":
                levels.append(r["level"])
        elif c["kind"] == "enemy":
            mons.append({"name": (c.get("statblock") or {}).get("base_name") or c["name"], "cr": (c.get("statblock") or {}).get("cr"), "count": 1})
    return jsonify(difficulty(levels, mons, _ruleset(st["encounter"]["campaign_id"])))


def _add_hero(ctx, ch):
    order = ctx.conn.execute("SELECT COALESCE(MAX(sort_order), -1) + 1 FROM combatants WHERE encounter_id = ?", (ctx.enc["id"],)).fetchone()[0]
    ctx.conn.execute("INSERT INTO combatants (uid, encounter_id, character_id, kind, name, init_mod, init_roll, sort_order, max_hp, current_hp, ac, created_at) "
                     "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                     (new_uid(), ctx.enc["id"], ch["id"], ch["kind"], ch["name"], derived(F.decode_row(ch, F.CHARACTER))["initiative"], ch["initiative_roll"],
                      order, ch["max_hp"], ch["current_hp"], ch["ac"], now_iso()))


def _new_encounter(conn, cid, values, message):
    ts = now_iso()
    eid = F.insert(conn, "encounters", F.ENCOUNTER, values, {"uid": new_uid(), "campaign_id": cid, "created_at": ts, "updated_at": ts})
    conn.execute("INSERT INTO combat_log (encounter_id, round, kind, message, created_at) VALUES (?, 0, 'system', ?, ?)", (eid, message, ts))
    return eid


@bp.post("/campaigns/<int:cid>/encounters/build")
def api_build(cid):
    """Save a planned fight: {name, location, notes, characters, monsters, encounter_id}. With
    encounter_id, a fight that hasn't started yet is changed to match instead."""
    data = request.get_json(silent=True) or {}
    get_campaign(cid)
    values = F.validate_new(F.ENCOUNTER, {k: data[k] for k in ("name", "location", "notes") if k in data})
    if not values.get("name", "").strip():
        raise F.ApiError("Name the encounter")
    conn = get_db()
    mons, heroes = _monsters(conn, cid, data.get("monsters") or []), _heroes(conn, cid, data.get("characters") or [])
    eid = data.get("encounter_id")
    if eid:
        row = conn.execute("SELECT * FROM encounters WHERE id = ? AND campaign_id = ?", (eid, cid)).fetchone()
        if row is None:
            raise F.NotFound("Encounter not found")
        if row["status"] != "planning":
            raise F.ApiError("That fight has already started. Change it on the Combat screen.")
    else:
        with tx() as conn:
            if not claim_op(conn, data.get("op_id")):
                raise F.ApiError("That was already saved", status=409)
            eid = _new_encounter(conn, cid, values, f"Encounter “{values['name']}” created")

    def fill(ctx):
        if ctx.enc["status"] != "planning":
            raise F.ApiError("That fight has already started. Change it on the Combat screen.")
        ctx.save_enc(**values)
        now = ctx.combatants()
        # heroes: only the difference, so one already placed on a map keeps their token
        want = {h["id"] for h in heroes}
        for c in now:
            if c["linked"] and c["character_id"] not in want:
                ctx.conn.execute("DELETE FROM combatants WHERE id = ?", (c["id"],))
        have = {c["character_id"] for c in now if c["linked"]}
        for h in heroes:
            if h["id"] not in have:
                _add_hero(ctx, h)
        # monsters from the library: up or down to the number asked for. Ones typed in by hand stay.
        counts = {m["id"]: (m, n) for m, n in mons}
        for crid in {c["creature_id"] for c in now if not c["linked"] and c["creature_id"]} - set(counts):
            ctx.conn.execute("DELETE FROM combatants WHERE encounter_id = ? AND creature_id = ? AND character_id IS NULL", (eid, crid))
        for crid, (m, n) in counts.items():
            mine = [c for c in now if not c["linked"] and c["creature_id"] == crid]
            for c in mine[n:]:
                ctx.conn.execute("DELETE FROM combatants WHERE id = ?", (c["id"],))
            if n > len(mine):
                block = F.decode_row(m, F.CREATURE)
                add = one_boss(ctx, block, m["name"], n - len(mine), crid)
                sb = {k: block[k] for k in F.CREATURE if k != "name"}
                sb["base_name"] = m["name"]
                for name in _instance_names(ctx, m["name"], add):
                    _insert_enemy(ctx, name, sb, m["max_hp"], m["ac"], m["initiative_mod"], crid)
        if ctx.settings["auto_sort"]:
            _resort(ctx)
    mutate(eid, fill)
    return jsonify(encounter_state(eid)), 201


@bp.post("/encounters/<int:eid>/duplicate")
def api_duplicate(eid):
    """The same fight again, not started: heroes as they are now, every monster back to full HP."""
    data = request.get_json(silent=True) or {}
    with tx() as conn:
        src = conn.execute("SELECT * FROM encounters WHERE id = ?", (eid,)).fetchone()
        if src is None:
            raise F.NotFound("Encounter not found")
        if not claim_op(conn, data.get("op_id")):
            raise F.ApiError("That was already copied", status=409)
        new = _new_encounter(conn, src["campaign_id"], {"name": (src["name"] + " (copy)")[:200], "location": src["location"], "notes": src["notes"]},
                             f"Copied from “{src['name']}”")

    def fill(ctx):
        for r in ctx.conn.execute("SELECT * FROM combatants WHERE encounter_id = ? ORDER BY sort_order, id", (eid,)).fetchall():
            if r["character_id"]:
                ch = ctx.conn.execute("SELECT * FROM characters WHERE id = ? AND archived = 0", (r["character_id"],)).fetchone()
                if ch:
                    _add_hero(ctx, ch)
            elif r["kind"] == "enemy":
                sb = json.loads(r["statblock"] or "{}")
                if sb.get("base_name"):  # (clones, summons and the like have no stat block of their own)
                    _insert_enemy(ctx, r["name"], sb, int(sb.get("max_hp") or r["max_hp"]), int(sb.get("ac") or r["ac"]), r["init_mod"], r["creature_id"])
    mutate(new, fill)
    return jsonify(encounter_state(new)), 201


@bp.post("/campaigns/<int:cid>/award-xp")
def api_award(cid):
    """Give XP to heroes: {characters, amount} (amount is for each of them)."""
    data = request.get_json(silent=True) or {}
    amount = data.get("amount")
    if not isinstance(amount, int) or isinstance(amount, bool) or not 1 <= amount <= 1_000_000:
        raise F.ApiError("XP must be a whole number of 1 or more")
    from .progression import level_for_xp
    out = []
    with tx() as conn:
        heroes = _heroes(conn, cid, data.get("characters") or [])
        if not heroes:
            raise F.ApiError("Pick who gets it")
        fresh = claim_op(conn, data.get("op_id"))
        for h in heroes:
            if fresh:
                conn.execute("UPDATE characters SET xp = MIN(10000000, xp + ?), updated_at = ? WHERE id = ?", (amount, now_iso(), h["id"]))
            xp = conn.execute("SELECT xp FROM characters WHERE id = ?", (h["id"],)).fetchone()[0]
            out.append({"id": h["id"], "name": h["name"], "xp": xp, "level": h["level"], "ready": level_for_xp(xp) > h["level"]})
    return jsonify({"characters": out})
