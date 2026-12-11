"""After the Steven Voss event (2026-12-11, Grayson's plan): the party goes to the Unbounded, trains,
then takes the fight to Steven. Two made-up maps (layouts in app/unbounded_layout.py):

"training" — the Unbounded's training grounds. Nobody is placed on it at first. The DM sends training
waves into the sparring ring from the map's panel (WAVES: recruits, veterans, a beastwarden and her
wolves, Orion's training golem, and a final test against a captured execution unit, the kind they'll
meet at the stronghold). Each wave starts a fight with the party on the map; when the last of it drops,
every hero in that fight gets the wave's XP (the first time that wave is beaten; after that it's
practice) and a handout saying so. The sparring partners yield at 0 HP: nobody dies in training.

"stronghold" — the battle for Steven's stronghold, left to right. Three Unbounded warriors stand with
the party at the Unbounded line (allies: kind npc, they join each fight on this map, the DM runs them).
The Voss front line waits hidden across no man's land (troopers and a war drone): the small clash
between the two armies. Behind the gate, three execution units guard the execution yard. Steven Voss
stands on the dais in his war room. Each group comes out when a hero sees it (the usual sight fights).
"""
import json
import random

from flask import current_app

from . import fields as F
from .db import new_uid, now_iso

THEMES = ("training", "stronghold")

# Zephyra and her brother Orion train with the party (2026-12-11, Grayson): they stand at the gate with the
# heroes, fight in every wave and earn the XP too. Seraphine watches from her platform (she isn't sent in).
SIBLINGS = ("Zephyra Moonpetal", "Orion Moonpetal")


def sibling_ids(conn, campaign_id):
    """The siblings' character ids in this campaign (whichever of them it has)."""
    return [r["id"] for r in conn.execute(
        f"SELECT id FROM characters WHERE campaign_id = ? AND archived = 0 AND name IN ({','.join('?' * len(SIBLINGS))}) ORDER BY name",
        (campaign_id, *SIBLINGS))]

WAVES = [
    {"name": "Recruits", "foes": [("Unbounded Recruit", 3)], "xp": 150,
     "say": "Seraphine nods at three eager recruits: \"Go easy on them. Or don't.\""},
    {"name": "Veterans", "foes": [("Unbounded Veteran", 2), ("Unbounded Recruit", 1)], "xp": 400,
     "say": "Two scarred veterans step over the fence, a recruit trailing behind them."},
    {"name": "The beastwarden and her wolves", "foes": [("Unbounded Beastwarden", 1), ("Unbounded War Wolf", 2)], "xp": 600,
     "say": "A beastwarden whistles, and two war wolves lope into the ring beside her."},
    {"name": "Orion's training golem", "foes": [("Training Golem", 1)], "xp": 900,
     "say": "Orion cracks his knuckles: \"Built this one myself. Try not to break it.\""},
    {"name": "Final test: a captured execution unit", "foes": [("Captured Execution Unit", 1), ("Unbounded Veteran", 1)], "xp": 1300,
     "say": "Orion drags in one of Steven's execution units, patched up and switched back on: \"This is what's waiting at the yard.\""},
]


def _maps():
    from . import maps as M
    return M


def _theme(m):
    return ((m.get("dungeon") or {}) if isinstance(m, dict) else {}).get("theme")


def _open_cells(conn, m, box, used):
    M = _maps()
    x0, y0, x1, y1 = box
    return [(x, y) for y in range(y0, y1 + 1) for x in range(x0, x1 + 1)
            if m["terrain"].get(f"{x},{y}") not in M.BLOCKING and (x, y) not in used]


def _steven(conn, campaign_id):
    """Steven Voss from the creature library (the DM's own copy if they have one), added if he isn't there."""
    row = conn.execute("SELECT * FROM creatures WHERE lower(name) = 'steven voss' AND (campaign_id = ? OR campaign_id IS NULL) "
                       "ORDER BY campaign_id IS NULL LIMIT 1", (campaign_id,)).fetchone()
    if row is None:
        from .voss import add_to_library
        add_to_library(conn, current_app.config["UPLOAD_DIR"])
        row = conn.execute("SELECT * FROM creatures WHERE lower(name) = 'steven voss' AND campaign_id IS NULL").fetchone()
    return F.decode_row(row, F.CREATURE), row["id"]


def make_allies(conn, m, block, name, creature_id, count, x, y):
    """Monsters on the party's side: kind npc tokens and combatants that join every fight on this map
    (dungeon_maps._start_fight brings them in). Returns their combatant ids."""
    M = _maps()
    names, _ = M.add_monsters(conn, m, block, name, creature_id, count, x, y, hidden=False, extra={"ally": True})
    ids = [r["id"] for r in conn.execute(f"SELECT id FROM combatants WHERE encounter_id = ? AND name IN ({','.join('?' * len(names))})",
                                         (m["encounter_id"], *names))]
    conn.execute(f"UPDATE combatants SET kind = 'npc' WHERE id IN ({','.join('?' * len(ids))})", ids)
    conn.execute(f"UPDATE map_tokens SET kind = 'npc' WHERE combatant_id IN ({','.join('?' * len(ids))})", ids)
    return ids


def furnish(conn, map_id, foes_only=False):
    """Put the stronghold's armies, execution units and Steven in place (the training grounds start empty)."""
    from .prison import ensure_creatures
    from .prison_monsters import STRONGHOLD_NAMES
    from .unbounded_layout import VOSS_LINE, YARD
    M = _maps()
    m = M.map_dict(M._map_row(conn, map_id))
    d = m.get("dungeon") or {}
    if d.get("theme") != "stronghold":
        return
    rnd = random.Random(int(d.get("seed") or 1) * 59)
    lib = ensure_creatures(conn, m["campaign_id"], STRONGHOLD_NAMES)
    used = {tuple(d.get("start") or (-1, -1))}

    def foe(name, box, count=1, prefer=None):
        block, cid = lib[name] if name in lib else _steven(conn, m["campaign_id"])
        spots = [p for p in (prefer or []) if p not in used and m["terrain"].get(f"{p[0]},{p[1]}") not in M.BLOCKING] or _open_cells(conn, m, box, used)
        if not spots:
            return
        x, y = spots[0] if prefer else rnd.choice(spots)
        M.add_monsters(conn, m, block, name, cid, count, x, y, hidden=True)
        used.update((x + dx, y + dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1))

    if not foes_only:  # the Unbounded warriors beside the party at the start
        block, cid = lib["Unbounded Warrior"]
        make_allies(conn, m, block, "Unbounded Warrior", cid, 3, 6, 13)
    # the Voss front line: troopers spread down their barricades, a war drone over them
    vx0, vy0, vx1, vy1 = VOSS_LINE
    for y in (6, 11, 16, 21):
        foe("Voss Front Trooper", (vx0 + 1, y - 2, vx1, y + 2))
    foe("Voss War Drone", (vx0, 10, vx1, 17))
    # the execution yard: three execution units on the hazard paint in front of the war room door
    foe("Voss Execution Unit", (35, 10, 39, 17), prefer=[(37, 10)])
    foe("Voss Execution Unit", (35, 10, 39, 17), prefer=[(37, 13)])
    foe("Voss Execution Unit", (35, 10, 39, 17), prefer=[(37, 16)])
    # Steven on his dais
    block, cid = _steven(conn, m["campaign_id"])
    M.add_monsters(conn, m, block, block["name"], cid, 1, 48, 13, hidden=True)
    M._bump(conn, map_id)


# ---- the training waves ----------------------------------------------------------------------------

def _arena(m):
    return dict((m.get("dungeon") or {}).get("arena") or {})


def public(conn, m):
    """What the DM's panel shows for the training grounds, or None on any other map."""
    if _theme(m) != "training":
        return None
    a = _arena(m)
    foes = a.get("foes") or []
    left = 0
    if foes:
        left = conn.execute(f"SELECT COUNT(*) FROM combatants WHERE id IN ({','.join('?' * len(foes))}) AND current_hp > 0 "
                            "AND status NOT IN ('dead', 'defeated', 'fled')", foes).fetchone()[0]
    return {"waves": [{"n": i + 1, "name": w["name"], "xp": w["xp"], "foes": ", ".join(f"{c} × {n}" if c > 1 else n for n, c in w["foes"]),
                       "cleared": (i + 1) in (a.get("cleared") or [])} for i, w in enumerate(WAVES)],
            "wave": a.get("wave") or 0, "left": left, "last": a.get("last")}


def send_wave(conn, map_id, n):
    """Send training wave n into the sparring ring: a fight with the party on the map, waiting for the DM to start it."""
    from .dungeon_maps import _fight_running, _is_hero, _live_foes, _start_fight
    from .prison import ensure_creatures
    from .prison_monsters import ARENA_NAMES
    from .unbounded_layout import RING
    M = _maps()
    m = M.map_dict(M._map_row(conn, map_id))
    if _theme(m) != "training":
        raise F.ApiError("Training waves are for the Unbounded's training grounds")
    try:
        wave = WAVES[int(n) - 1]
    except (TypeError, ValueError, IndexError):
        raise F.ApiError(f"Pick a wave from 1 to {len(WAVES)}")
    st = public(conn, m)
    if st["wave"] and st["left"]:
        raise F.ApiError(f"Wave {st['wave']} is still in the ring — finish it or call it off first")
    if _fight_running(conn, m) or (m.get("dungeon") or {}).get("fight"):
        raise F.ApiError("A fight is already going on this map")
    heroes = [t for t in conn.execute("SELECT * FROM map_tokens WHERE map_id = ?", (map_id,)).fetchall() if _is_hero(conn, t) and not t["hidden"]]
    if not heroes:
        raise F.ApiError("Put the party on the map first")
    lib = ensure_creatures(conn, m["campaign_id"], ARENA_NAMES)
    before = {r["cb"] for r in _live_foes(conn, m)}
    x0, y0, x1, y1 = RING
    rows = [y0 + 2, (y0 + y1) // 2, y1 - 2]
    for i, (name, count) in enumerate(wave["foes"]):
        block, cid = lib[name]
        M.add_monsters(conn, m, block, name, cid, count, x1 - 2, rows[i % len(rows)])
    foes = [f for f in _live_foes(conn, m) if f["cb"] not in before]
    d = m["dungeon"]
    a = _arena(m)
    a.update(wave=int(n), foes=[f["cb"] for f in foes])
    d["arena"] = a
    m["dungeon"] = d
    fight = _start_fight(conn, m, foes, heroes, "Sparring ring", "Seraphine", f"Training wave {n}: {wave['name']}")
    from .combat import Ctx
    Ctx(conn, fight["eid"]).log("system", wave["say"])
    M._bump(conn, map_id)
    return fight


def call_off(conn, map_id):
    """The DM calls the wave off: whoever's still standing leaves the ring (no XP)."""
    M = _maps()
    m = M.map_dict(M._map_row(conn, map_id))
    if _theme(m) != "training":
        raise F.ApiError("Training waves are for the Unbounded's training grounds")
    a = _arena(m)
    for cid in a.get("foes") or []:
        conn.execute("DELETE FROM map_tokens WHERE combatant_id = ?", (cid,))
        conn.execute("UPDATE combatants SET status = 'fled' WHERE id = ? AND current_hp > 0", (cid,))
    a.update(wave=0, foes=[])
    d = m["dungeon"]
    d["arena"] = a
    d.pop("fight", None)
    conn.execute("UPDATE maps SET dungeon = ? WHERE id = ?", (json.dumps(d), map_id))
    M._bump(conn, map_id)


def enemy_down(ctx, c):
    """combat.apply_hp: an enemy dropped to 0. If it was the last of a training wave, the wave is beaten:
    XP for every hero in the fight (the first time), a handout each, and a line in the log."""
    M = _maps()
    for row in ctx.conn.execute("SELECT * FROM maps WHERE dungeon LIKE '%\"training\"%'").fetchall():
        m = M.map_dict(row)
        a = _arena(m)
        if c["id"] not in (a.get("foes") or []):
            continue
        st = public(ctx.conn, m)
        if st["left"]:
            return
        n = int(a.get("wave") or 0)
        wave = WAVES[n - 1]
        first = n not in (a.get("cleared") or [])
        heroes = [r for r in ctx.conn.execute("SELECT ch.id, ch.name, ch.xp FROM combatants cb JOIN characters ch ON ch.id = cb.character_id "
                                              "WHERE cb.encounter_id = ? ORDER BY ch.kind = 'npc', ch.name", (ctx.enc["id"],))]  # the siblings too
        xp = wave["xp"] if first else 0
        for h in heroes:
            if xp:
                ctx.conn.execute("UPDATE characters SET xp = xp + ?, updated_at = ? WHERE id = ?", (xp, now_iso(), h["id"]))
            body = (f"You beat training wave {n} ({wave['name']}) in the Unbounded's sparring ring."
                    + (f" +{xp} XP." if xp else " You've beaten this one before: good practice, no new XP."))
            ctx.conn.execute("INSERT INTO handouts (uid, campaign_id, title, body, image, to_characters, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
                             (new_uid(), m["campaign_id"], f"Training: wave {n} beaten", body, None, json.dumps([h["id"]]), now_iso(), now_iso()))
        ctx.log("system", f"Training wave {n} ({wave['name']}) beaten!" + (f" +{xp} XP each for {', '.join(h['name'] for h in heroes)}" if xp else " (practice: no new XP)"))
        cleared = sorted(set((a.get("cleared") or []) + [n]))
        a.update(wave=0, foes=[], cleared=cleared, last={"wave": n, "name": wave["name"], "xp": xp, "who": [h["name"] for h in heroes]})
        d = m["dungeon"]
        d["arena"] = a
        ctx.conn.execute("UPDATE maps SET dungeon = ? WHERE id = ?", (json.dumps(d), m["id"]))
        M._bump(ctx.conn, m["id"])
        return
