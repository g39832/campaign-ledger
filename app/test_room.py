"""The test battle room (2026-12-07): one button puts the whole party in a practice fight
on an arena map, with training dummies to hit and one sparring knight that hits back
gently, and shares that map with the players. Nothing done there sticks: when the DM
ends the test, everyone's HP, conditions, spells and items go back to how they were,
the practice fight and its map are deleted, and any real fight that was running picks
up again where it was (same round, same turn), on the map the players had before."""
import json

from flask import Blueprint, jsonify

from . import fields as F
from .db import get_db, new_uid, now_iso, tx

bp = Blueprint("test_room", __name__, url_prefix="/api")

NAME = "Test battle room"
# NPCs who join the party in the test room too (2026-12-11 Grayson: Orion, to try his Weapon Shift)
NPCS = ("Orion Moonpetal",)
# the parts of a sheet a fight can change, put back when the test ends
RESTORE = ("current_hp", "max_hp", "temp_hp", "status", "conditions", "death_successes", "death_failures",
           "spell_slots", "spells", "attacks", "hit_dice_used", "exhaustion", "equipment", "currency", "wild_shape")
DUMMY = {"creature_type": "construct", "cr": "0", "speed": "0 ft.", "abilities": {"str": 10, "dex": 1, "con": 20, "int": 1, "wis": 1, "cha": 1},
         "attacks": "", "traits": "A straw-and-leather practice target. It never takes a turn.",
         "notes": "Test battle room: hit it with anything. Nothing here is real."}
KNIGHT = {"creature_type": "humanoid", "cr": "1", "speed": "30 ft.", "abilities": {"str": 14, "dex": 12, "con": 14, "int": 10, "wis": 10, "cha": 10},
          "attacks": "Wooden sword +4 to hit 1d6+2 bludgeoning", "traits": "Swings back gently, so reactions (Deflect, Parry, Absorb) can be tried.",
          "notes": "Test battle room: a sparring partner."}


def running(conn, cid):
    """The test room running in this campaign: {encounter_id, map_id} or None."""
    r = conn.execute("SELECT id FROM encounters WHERE campaign_id = ? AND test_room != '' ORDER BY id DESC LIMIT 1", (cid,)).fetchone()
    if r is None:
        return None
    m = conn.execute("SELECT id FROM maps WHERE encounter_id = ? ORDER BY id LIMIT 1", (r["id"],)).fetchone()
    return {"encounter_id": r["id"], "map_id": m["id"] if m else None}


@bp.get("/campaigns/<int:cid>/test-room")
def api_get(cid):
    return jsonify({"test_room": running(get_db(), cid)})


@bp.post("/campaigns/<int:cid>/test-room")
def api_open(cid):
    """Open the test room (or return the one already open)."""
    from .combat import _insert_enemy, mutate, roll_missing_initiative, start_fight
    from .maps import _bump, create_map_from_preset, place_encounter_tokens
    from .rules import derived
    conn = get_db()
    camp = conn.execute("SELECT * FROM campaigns WHERE id = ?", (cid,)).fetchone()
    if camp is None:
        raise F.NotFound("Campaign not found")
    have = running(conn, cid)
    if have:
        return jsonify({"test_room": have})
    ts = now_iso()
    with tx() as conn:
        chars = conn.execute("SELECT * FROM characters WHERE campaign_id = ? AND archived = 0 AND "
                             f"(kind = 'pc' OR (kind = 'npc' AND name IN ({','.join('?' * len(NPCS))}))) ORDER BY name COLLATE NOCASE",
                             (cid, *NPCS)).fetchall()
        if not any(c["kind"] == "pc" for c in chars):
            raise F.ApiError("There's no party in this campaign yet")
        # every fight running now is paused (exactly as it is) and picks up again after the test
        paused = [dict(r) for r in conn.execute("SELECT id, status, round, current_id, started_at FROM encounters "
                                                "WHERE campaign_id = ? AND status = 'active'", (cid,))]
        snap = {"chars": [{k: c[k] for k in RESTORE} | {"id": c["id"]} for c in chars], "paused": paused,
                "live_map_id": camp["live_map_id"], "opened_at": ts}
        for p in paused:
            conn.execute("UPDATE encounters SET status = 'planning' WHERE id = ?", (p["id"],))
        eid = F.insert(conn, "encounters", F.ENCOUNTER,
                       {"name": NAME, "notes": "Practice fight: everyone's HP, spells and items go back when the DM ends the test."},
                       {"uid": new_uid(), "campaign_id": cid, "created_at": ts, "updated_at": ts})
        conn.execute("UPDATE encounters SET test_room = ? WHERE id = ?", (json.dumps(snap), eid))
        conn.execute("INSERT INTO combat_log (encounter_id, round, kind, message, created_at) VALUES (?, 0, 'system', ?, ?)",
                     (eid, "Test battle room opened — nothing here sticks", ts))

    def fill(ctx):
        for ch in chars:
            chd = F.decode_row(ch, F.CHARACTER)
            ctx.conn.execute(
                """INSERT INTO combatants (uid, encounter_id, character_id, kind, name, init_mod, init_roll,
                   sort_order, max_hp, current_hp, ac, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
                (new_uid(), eid, ch["id"], ch["kind"], ch["name"], derived(chd)["initiative"], None,
                 ctx.conn.execute("SELECT COALESCE(MAX(sort_order), -1) + 1 FROM combatants WHERE encounter_id = ?", (eid,)).fetchone()[0],
                 ch["max_hp"], ch["current_hp"], ch["ac"], now_iso()))
        for i, ac in enumerate((10, 14, 18)):  # easy, middling and hard to hit
            _insert_enemy(ctx, f"Training Dummy {i + 1} (AC {ac})", dict(DUMMY, base_name="Training Dummy", no_turn=True, ac=ac, max_hp=300),
                          300, ac, -5)
        _insert_enemy(ctx, "Sparring Knight", dict(KNIGHT, base_name="Sparring Knight", ac=15, max_hp=80), 80, 15, 1)
        ctx.log("roster", "The party, three training dummies (they never take a turn) and a sparring knight")
        roll_missing_initiative(ctx)
        start_fight(ctx)
    mutate(eid, fill)
    with tx() as conn:
        map_id = create_map_from_preset(conn, cid, "arena", name=NAME, encounter_id=eid)
        place_encounter_tokens(conn, map_id)
        _arrange(conn, map_id, eid)
        conn.execute("UPDATE campaigns SET live_map_id = ? WHERE id = ?", (map_id, cid))
        _bump(conn, map_id)
    return jsonify({"test_room": {"encounter_id": eid, "map_id": map_id}}), 201


def _arrange(conn, map_id, eid):
    """The party in a column left of the middle, the targets spread out 4 squares to their right
    (in reach of a 20 ft cone, a Fireball can catch two), the knight beside them."""
    from .maps import BLOCKING, map_dict, _map_row
    m = map_dict(_map_row(conn, map_id))
    cx, cy = m["cols"] // 2, m["rows"] // 2
    toks = conn.execute("SELECT t.id, c.kind, c.statblock FROM map_tokens t JOIN combatants c ON c.id = t.combatant_id "
                        "WHERE t.map_id = ? AND c.encounter_id = ? ORDER BY c.sort_order, c.id", (map_id, eid)).fetchall()
    heroes = [t for t in toks if t["kind"] != "enemy"]
    foes = [t for t in toks if t["kind"] == "enemy"]
    used = set()

    def put(t, x, y):
        for dx, dy in ((0, 0), (0, 1), (1, 0), (0, -1), (-1, 0), (1, 1), (-1, -1)):
            xx, yy = x + dx, y + dy
            if 0 <= xx < m["cols"] and 0 <= yy < m["rows"] and m["terrain"].get(f"{xx},{yy}") not in BLOCKING and (xx, yy) not in used:
                used.add((xx, yy))
                conn.execute("UPDATE map_tokens SET x = ?, y = ? WHERE id = ?", (xx, yy, t["id"]))
                return
    for i, t in enumerate(heroes):
        put(t, cx - 3, cy - len(heroes) + 1 + i * 2)
    for i, t in enumerate(foes):
        put(t, cx + 1 + (i % 2), cy - len(foes) + 1 + i * 2)


@bp.post("/campaigns/<int:cid>/test-room/end")
def api_end(cid):
    """End the test: put everyone back, delete the practice fight and map, carry on the real fight."""
    from .combat import delete_encounter
    from .maps import _bump
    conn = get_db()
    have = running(conn, cid)
    if have is None:
        return jsonify({"test_room": None, "ended": False})
    with tx() as conn:
        enc = conn.execute("SELECT * FROM encounters WHERE id = ?", (have["encounter_id"],)).fetchone()
        snap = json.loads(enc["test_room"] or "{}")
        cols = {r[1] for r in conn.execute("PRAGMA table_info(characters)")}
        for ch in snap.get("chars", []):
            keep = {k: v for k, v in ch.items() if k in cols and k in RESTORE}
            if keep:
                conn.execute(f"UPDATE characters SET {', '.join(k + ' = ?' for k in keep)}, updated_at = ? WHERE id = ?",
                             (*keep.values(), now_iso(), ch["id"]))
        maps = [r["id"] for r in conn.execute("SELECT id FROM maps WHERE encounter_id = ?", (enc["id"],))]
        conn.execute("UPDATE encounters SET status = 'ended', ended_at = ? WHERE id = ?", (now_iso(), enc["id"]))
        delete_encounter(conn, enc["id"])
        for mid in maps:
            conn.execute("UPDATE campaigns SET live_map_id = NULL WHERE live_map_id = ?", (mid,))
            conn.execute("DELETE FROM maps WHERE id = ?", (mid,))
        for p in snap.get("paused", []):  # the real fight carries on exactly where it was
            conn.execute("UPDATE encounters SET status = 'active', round = ?, current_id = ?, started_at = ?, rev = rev + 1, updated_at = ? "
                         "WHERE id = ? AND status = 'planning'", (p["round"], p["current_id"], p["started_at"], now_iso(), p["id"]))
        back = snap.get("live_map_id")
        if back and conn.execute("SELECT 1 FROM maps WHERE id = ?", (back,)).fetchone():
            conn.execute("UPDATE campaigns SET live_map_id = ? WHERE id = ?", (back, cid))
            _bump(conn, back)
    return jsonify({"test_room": None, "ended": True})
