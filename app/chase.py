"""The hallway chase before Steven (2026-12-19, Grayson's design). Before the party reaches Steven's war
room they go through the maintenance halls under the stronghold: a dark maze (app/chase_layout.py).
A broken Voss security robot drops out of the ceiling behind them ("You can run, but you can't hide")
and chases them to the blast door at the far end.

- It starts when a hero walks a few squares into the maze (or the DM taps "Drop it now"). Everyone
  sees the robot fall from the ceiling (effects.js FX.hunterDrop), and a fight starts at once with the
  whole party in it. The robot always goes LAST: every hero moves, then the robot does.
- The robot's turn plays itself (app/ai.py auto_enemies calls robot_turn): it rolls a d6 to see how badly
  it's malfunctioning (froze / stutters / lurches / full speed / OVERDRIVE), takes off whatever the party
  did to slow it down, walks the maze towards the nearest hero it can reach, and if it ends next to one
  it grabs them (Crushing Grip: damage and Grappled until its next turn). Then it says something creepy.
- Slowing it down (a hero's action, on their turn, standing next to the control):
    * shutter: slam an emergency shutter across the hall. The robot has to tear it open, which ends its move.
    * pipe: burst a coolant pipe. The hall round it floods (coolant): every square costs it 2 extra.
    * cables: rip down live cables into the hall. The first time it walks into them it's shocked and stops dead.
    * crates: topple a stack of crates into the hall (rubble): each square costs it 2 extra.
    * "Throw something at it" (from the chase box, the robot within 30 ft): d20 + Dex vs DC 12. Hit: 2 squares
      slower next move; a natural 20 jams it (it loses its next move).
    * hurting it: every 10 damage it took since its last move costs it a square (up to 4). It can't be
      destroyed: at 0 HP it crashes down and reboots at full HP, losing its next move.
- It can't get through the blast door. A hero in the room behind it is safe. Everyone (still standing)
  behind the blast door: they made it ("escaped"), the door slams on the robot's arm, the fight ends.
  The DM can also call it, slow it, drop it again or put it all back from the map page.
"""
import heapq
import json
import random

from flask import Blueprint, jsonify, request

from . import dice
from . import fields as F
from .chase_layout import DOOR, DROP_X, HATCH, SAFE_ROOM
from .db import new_uid, now_iso, tx

bp = Blueprint("chase", __name__, url_prefix="/api")

ROBOT = "Corridor Security Robot"
BASE_STEPS = 5          # 25 ft: a little faster than the party (HERO_FT)
HERO_FT = 20            # heroes move at most 20 ft a turn in the chase (Dash included): the halls are tight and dark
THROW_DC = 12
THROW_SLOW = 2
DAMAGE_PER_SQUARE = 10
MAX_DAMAGE_SLOW = 4
COSTS = {"rubble": 3, "coolant": 3}  # (1 + 2 extra)
KINDS = ("shutter", "pipe", "cables", "crates")
WORDS = {"shutter": "Emergency shutter", "pipe": "Coolant pipe", "cables": "Live cables", "crates": "Stacked crates"}

# the malfunction roll (a d6 each turn): (steps, what the log says)
GLITCH = {
    1: (0, "it locks up and stands there ticking"),
    2: (3, "one knee won't bend: it drags the leg"),
    3: (5, "it walks after you"),
    4: (5, "it walks after you"),
    5: (5, "it walks after you"),
    6: (7, "something in its legs gives out and it runs"),
}
TAUNTS = [
    "You can run, but you can't hide.",
    "Please remain where you are.",
    "Please do not run in the corridors.",
    "You are not authorised to be in this area.",
    "Please return to your cell.",
    "A member of staff will be with you shortly.",
    "Thank you for your patience.",
    "Please keep your hands where I can see them.",
]
DROP_LINE = "You can run, but you can't hide."

ESCAPED = ("Through the blast door",
           "You get through the blast door and someone hits the release. It comes down on the robot's arm. "
           "The arm keeps reaching for a while, then it stops. Through the steel you hear it, very calm: "
           "\"Have a nice day.\" Then nothing.\n\nAhead, past one more door, you can hear Steven Voss's voice.")


def _maps():
    from . import maps as M
    return M


def _theme(m):
    return ((m.get("dungeon") or {}) if isinstance(m, dict) else {}).get("theme")


def info(m):
    d = m.get("dungeon") or {}
    return d.get("chase") if d.get("theme") == "chase" else None


def _new_state(objects=None):
    return {"dropped": False, "drop_id": 0, "drop_at": None, "robot": None, "slow": 0, "stall": 0, "traps": {},
            "hp_mark": None, "say": None, "path": None, "outcome": None, "last": None, "objects": objects or {}}


def _save(conn, map_id, d):
    conn.execute("UPDATE maps SET dungeon = ? WHERE id = ?", (json.dumps(d), map_id))


def _state(conn, map_id):
    M = _maps()
    m = M.map_dict(M._map_row(conn, map_id))
    s = info(m)
    if s is None:
        raise F.ApiError("That isn't the hallway chase")
    return m, s


def _put(conn, m, s):
    d = m["dungeon"]
    d["chase"] = s
    _save(conn, m["id"], d)


def _in_safe(x, y):
    x0, y0, x1, y1 = SAFE_ROOM
    return x0 <= x <= x1 and y0 <= y <= y1


def _say(s, text):
    n = ((s.get("say") or {}).get("n") or 0) + 1
    s["say"] = {"n": n, "text": text, "at": now_iso()}


def _log(conn, m, text):
    if m.get("encounter_id"):
        enc = conn.execute("SELECT round, status FROM encounters WHERE id = ?", (m["encounter_id"],)).fetchone()
        if enc and enc["status"] != "ended":
            conn.execute("INSERT INTO combat_log (encounter_id, round, kind, message, created_at) VALUES (?, ?, 'system', ?, ?)",
                         (m["encounter_id"], enc["round"], text, now_iso()))
            conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), m["encounter_id"]))


# ---- setting the maze up ------------------------------------------------------------------------------

def furnish(conn, map_id, foes_only=False):
    """The slow-it-down controls on the walls, and the chase's state. (No enemies placed: the robot drops in.)"""
    from .chests import add_chest
    M = _maps()
    m = M.map_dict(M._map_row(conn, map_id))
    d = m.get("dungeon") or {}
    if d.get("theme") != "chase":
        return
    from .chase_layout import generate
    from .dungeon import path_len
    objects = d.get("objects")
    if objects is None:  # (made before the objects were kept: work them out again from the seed)
        objects = generate(int(d.get("seed") or 1), path_len)["objects"]
    conn.execute(f"DELETE FROM chests WHERE map_id = ? AND kind IN ({','.join('?' * len(KINDS))})", (map_id, *KINDS))
    placed = {}
    for o in objects:
        cid = add_chest(conn, map_id, o["kind"], o["at"][0], o["at"][1], None, False, WORDS[o["kind"]], "placed", [], 1)
        placed[str(cid)] = {"kind": o["kind"], "hall": o["hall"]}
    m = M.map_dict(M._map_row(conn, map_id))
    d = m["dungeon"]
    d["chase"] = _new_state(placed)
    _save(conn, map_id, d)
    M._bump(conn, map_id)


# ---- what everyone sees -----------------------------------------------------------------------------------

def _robot_token(conn, m, s):
    if not s.get("robot"):
        return None
    return conn.execute("SELECT * FROM map_tokens WHERE map_id = ? AND combatant_id = ?", (m["id"], s["robot"])).fetchone()


def _heroes(conn, m):
    """The heroes' tokens on this map (players' characters and NPC companions)."""
    from .dungeon_maps import _is_hero
    return [t for t in conn.execute("SELECT * FROM map_tokens WHERE map_id = ?", (m["id"],)).fetchall()
            if _is_hero(conn, t) and not t["hidden"]]


def _hero_alive(conn, t):
    cid = t["character_id"]
    if not cid and t["combatant_id"]:
        cid = conn.execute("SELECT character_id FROM combatants WHERE id = ?", (t["combatant_id"],)).fetchone()["character_id"]
    row = conn.execute("SELECT current_hp, status FROM characters WHERE id = ?", (cid,)).fetchone() if cid else None
    return bool(row and row["current_hp"] > 0 and row["status"] not in ("dead", "unconscious", "defeated"))


def _fight_on(conn, m):
    if not m.get("encounter_id"):
        return False
    row = conn.execute("SELECT status FROM encounters WHERE id = ?", (m["encounter_id"],)).fetchone()
    return bool(row and row["status"] == "active")


def public(conn, m, viewer_char=None):
    """The chase box: has it dropped, how close it is, what's slowing it, how it ended. None on other maps."""
    s = info(m)
    if s is None:
        return None
    out = {"dropped": bool(s.get("dropped")), "drop_id": s.get("drop_id") or 0, "outcome": s.get("outcome"),
           "say": s.get("say"), "path": s.get("path"), "slow": s.get("slow") or 0, "stall": s.get("stall") or 0,
           "last": s.get("last"), "on": _fight_on(conn, m), "safe": 0, "heroes": 0, "near": None, "mine": None,
           "traps": len(s.get("traps") or {}), "used": sum(1 for _ in conn.execute(
               f"SELECT 1 FROM chests WHERE map_id = ? AND opened = 1 AND kind IN ({','.join('?' * len(KINDS))})", (m["id"], *KINDS)))}
    if s.get("drop_at"):
        from datetime import datetime, timezone
        try:
            at = datetime.fromisoformat(str(s["drop_at"]).replace("Z", "+00:00"))
            out["drop_fresh"] = (datetime.now(timezone.utc) - at).total_seconds() < 90  # (a yes/no: it doesn't change every poll)
        except ValueError:
            out["drop_fresh"] = False
    heroes = _heroes(conn, m)
    out["heroes"] = len(heroes)
    out["safe"] = sum(1 for t in heroes if _in_safe(int(round(t["x"])), int(round(t["y"]))))
    r = _robot_token(conn, m, s)
    out["robot_token"] = r["id"] if r is not None else None
    if r is not None and s.get("dropped") and not s.get("outcome"):
        here = (int(round(r["x"])), int(round(r["y"])))
        dist = _distances(m, here, conn, ignore_tokens=True)
        best = None
        for t in heroes:
            p = (int(round(t["x"])), int(round(t["y"])))
            steps = min((dist.get((p[0] + dx, p[1] + dy), 999) for dx in (-1, 0, 1) for dy in (-1, 0, 1)), default=999)
            ch = t["character_id"]
            if viewer_char and ch == viewer_char:
                out["mine"] = None if _in_safe(*p) else steps
                out["mine_safe"] = _in_safe(*p)
            if not _in_safe(*p) and (best is None or steps < best):
                best = steps
        out["near"] = best
    return out


# ---- the maze, as the robot walks it ----------------------------------------------------------------------

def _walkable(m, x, y):
    M = _maps()
    if not (0 <= x < m["cols"] and 0 <= y < m["rows"]):
        return False
    if _in_safe(x, y) or (x, y) == tuple(DOOR):
        return False  # it can't get past the blast door
    return m["terrain"].get(f"{x},{y}") not in (M.BLOCKING - {"sealed"})


def _step_cost(m, x, y):
    kind = m["terrain"].get(f"{x},{y}")
    if kind == "sealed":
        return 6  # a slammed shutter: it has to tear it open (in the walk it ends its move)
    return COSTS.get(kind, 1)


def _neighbours(m, x, y):
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            if not (dx or dy):
                continue
            nx, ny = x + dx, y + dy
            if not _walkable(m, nx, ny):
                continue
            if dx and dy and not (_walkable(m, x + dx, y) and _walkable(m, x, y + dy)):
                continue  # no squeezing round a corner
            yield nx, ny


def _distances(m, start, conn=None, ignore_tokens=False, taken=frozenset()):
    """Cheapest cost to every square from start (Dijkstra over the maze), and nothing else."""
    best = {start: 0}
    q = [(0, start)]
    while q:
        c, p = heapq.heappop(q)
        if c > best.get(p, 1e9):
            continue
        for n in _neighbours(m, *p):
            if n in taken:
                continue
            nc = c + _step_cost(m, *n)
            if nc < best.get(n, 1e9):
                best[n] = nc
                heapq.heappush(q, (nc, n))
    return best


def _route(m, start, goals, taken):
    """The cheapest way from start to any of the goal squares: [squares after start], or None."""
    best, prev = {start: 0}, {}
    q = [(0, start)]
    while q:
        c, p = heapq.heappop(q)
        if p in goals:
            path = []
            while p != start:
                path.append(p)
                p = prev[p]
            return path[::-1]
        if c > best.get(p, 1e9):
            continue
        for n in _neighbours(m, *p):
            if n in taken and n not in goals:
                continue
            nc = c + _step_cost(m, *n)
            if nc < best.get(n, 1e9):
                best[n] = nc
                prev[n] = p
                heapq.heappush(q, (nc, n))
    return None


# ---- the robot drops in --------------------------------------------------------------------------------

def _ensure_robot(conn, campaign_id):
    from .prison import ensure_creatures
    return ensure_creatures(conn, campaign_id, [ROBOT])[ROBOT]


def _drop_square(m, heroes):
    """Where it falls: behind the party (the hatch side), 4-6 squares from the nearest hero if it can be."""
    hero_at = [(int(round(t["x"])), int(round(t["y"]))) for t in heroes]
    taken = set(hero_at)
    from_hatch = _distances(m, tuple(HATCH))
    near = {}
    for p in hero_at:
        if not _walkable(m, *p):
            continue
        for q, c in _distances(m, p).items():
            near[q] = min(near.get(q, 999), c)
    open_ = [p for p in from_hatch if p not in taken and m["terrain"].get(f"{p[0]},{p[1]}") in ("metal", "grate") and p[0] >= HATCH[0]]
    for lo, hi in ((4, 6), (3, 8), (2, 99)):
        pool = [p for p in open_ if lo <= near.get(p, 999) <= hi]
        if pool:
            # behind them: the square in range that's closest to the hatch
            return min(pool, key=lambda p: (from_hatch.get(p, 999), near.get(p, 999)))
    return tuple(HATCH)


def drop(conn, map_id, by="The DM"):
    """The robot falls from the ceiling behind the party, and the chase (a fight) starts at once."""
    from .combat import Ctx, roll_missing_initiative, start_fight
    from .dungeon_maps import _live_foes, _start_fight
    M = _maps()
    m, s = _state(conn, map_id)
    if s.get("dropped") and not s.get("outcome"):
        raise F.ApiError("It's already hunting them", status=409)
    if _fight_on(conn, m):
        raise F.ApiError("A fight is already going on here: end it first")
    heroes = _heroes(conn, m)
    if not heroes:
        raise F.ApiError("Put the party on the map first")
    if s.get("robot"):  # a second go (after an undo): the old one leaves
        conn.execute("DELETE FROM map_tokens WHERE map_id = ? AND combatant_id = ?", (map_id, s["robot"]))
    if m.get("encounter_id"):  # a fresh encounter for the chase (not the last one)
        conn.execute("UPDATE maps SET encounter_id = NULL WHERE id = ?", (map_id,))
        m["encounter_id"] = None
    block, cid = _ensure_robot(conn, m["campaign_id"])
    x, y = _drop_square(m, heroes)
    before = {r["cb"] for r in _live_foes(conn, m)}
    M.add_monsters(conn, m, block, ROBOT, cid, 1, x, y, extra={"chase_robot": True})
    m = M.map_dict(M._map_row(conn, map_id))
    foes = [f for f in _live_foes(conn, m) if f["cb"] not in before]
    robot = foes[0]["cb"]
    conn.execute("UPDATE map_tokens SET x = ?, y = ? WHERE id = ?", (x, y, foes[0]["tok"]))  # right where it fell
    fight = _start_fight(conn, m, foes, heroes, "The maintenance halls", by, "Something drops out of the ceiling")
    eid = fight["eid"]
    conn.execute("UPDATE combatants SET init_roll = -99 WHERE id = ?", (robot,))  # it always goes after the party
    ctx = Ctx(conn, eid)
    roll_missing_initiative(ctx)
    start_fight(ctx)
    ctx.log("system", "A ceiling panel bursts open behind you and something heavy drops through it. "
                      "One red lens clicks on. \"" + DROP_LINE + "\"")
    ctx.log("system", "The chase: every hero moves, then the robot does. Get to the blast door at the far end. "
                      "Shutters, coolant pipes, live cables and crates on the walls can slow it down (your action, standing next to one).")
    conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), eid))
    m = M.map_dict(M._map_row(conn, map_id))
    d = m["dungeon"]
    d.pop("fight", None)
    s = dict(info(m) or s)
    sb = conn.execute("SELECT current_hp FROM combatants WHERE id = ?", (robot,)).fetchone()
    s.update(dropped=True, drop_id=(s.get("drop_id") or 0) + 1, drop_at=now_iso(), robot=robot, slow=0, stall=0,
             hp_mark=sb["current_hp"], outcome=None, path=None, last=None)
    _say(s, DROP_LINE)
    d["chase"] = s
    _save(conn, map_id, d)
    M._bump(conn, map_id)
    return fight


def hero_moved(conn, m, t, x, y):
    """dungeon_maps.after_move: a hero stepped somewhere on the chase map. Deep enough into the maze: it
    drops. Everyone still standing behind the blast door: they made it."""
    s = info(m)
    if s is None or s.get("outcome"):
        return
    if not s.get("dropped"):
        if x >= DROP_X and not _fight_on(conn, m):
            names = conn.execute("SELECT name FROM characters WHERE id = ?", (t["character_id"],)).fetchone() if t["character_id"] else None
            drop(conn, m["id"], names["name"] if names else "the chase")
        return
    if not _in_safe(x, y):
        return
    standing = [h for h in _heroes(conn, m) if _hero_alive(conn, h)]
    if standing and all(_in_safe(int(round(h["x"])), int(round(h["y"]))) for h in standing):
        decide(conn, m["id"], "escaped", "the chase")


def decide(conn, map_id, outcome="escaped", by="The DM"):
    """They made it: the blast door slams on the robot, it's gone, the fight ends, everyone gets the handout."""
    M = _maps()
    m, s = _state(conn, map_id)
    if s.get("outcome"):
        raise F.ApiError("It's already over: they made it through", status=409)
    title, body = ESCAPED
    if s.get("robot"):
        conn.execute("DELETE FROM map_tokens WHERE map_id = ? AND combatant_id = ?", (map_id, s["robot"]))
        conn.execute("UPDATE combatants SET status = 'fled' WHERE id = ?", (s["robot"],))
    # anyone it was still holding is let go
    if m.get("encounter_id"):
        from .combat import Ctx, drop_conditions
        enc = conn.execute("SELECT status FROM encounters WHERE id = ?", (m["encounter_id"],)).fetchone()
        if enc and enc["status"] == "active":
            ctx = Ctx(conn, m["encounter_id"])
            for c in ctx.combatants():
                held = {x["id"] for x in c["conditions"] if isinstance(x, dict) and x.get("note") == "Crushing Grip"}
                if held:
                    drop_conditions(ctx, c, held, quiet=True)
            ctx.log("system", f"{title}. The blast door comes down on the robot. ({by})")
            ctx.save_enc(status="ended", ended_at=now_iso())
            ctx.log("system", f"Encounter ended after {ctx.enc['round']} round{'s' if ctx.enc['round'] != 1 else ''}")
    ts = now_iso()
    conn.execute("INSERT INTO handouts (uid, campaign_id, title, body, image, to_characters, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
                 (new_uid(), m["campaign_id"], title, body, None, None, ts, ts))
    m = M.map_dict(M._map_row(conn, map_id))
    s = dict(info(m))
    s.update(outcome=outcome, by=by, at=ts, path=None)
    _say(s, "Have a nice day.")
    _put(conn, m, s)
    M._bump(conn, map_id)
    return title


def reset(conn, map_id):
    """The DM's undo: the robot gone, the shutters, pipes, cables and crates back as they were, nobody hunted yet."""
    M = _maps()
    m, s = _state(conn, map_id)
    if s.get("robot"):
        conn.execute("DELETE FROM map_tokens WHERE map_id = ? AND combatant_id = ?", (map_id, s["robot"]))
        conn.execute("UPDATE combatants SET status = 'fled' WHERE id = ?", (s["robot"],))
    if _fight_on(conn, m):
        from .combat import Ctx
        ctx = Ctx(conn, m["encounter_id"])
        ctx.log("system", "The DM put the chase back to the start")
        ctx.save_enc(status="ended", ended_at=now_iso())
    from .chase_layout import generate
    from .dungeon import path_len
    fresh = generate(int(m["dungeon"].get("seed") or 1), path_len)["terrain"]
    t = m["terrain"]
    for k, v in list(t.items()):
        if v in ("sealed", "rubble", "coolant", "cable") or fresh.get(k) != v and fresh.get(k) == "metal":
            t[k] = fresh.get(k, v)
    conn.execute("UPDATE maps SET terrain = ?, encounter_id = NULL WHERE id = ?", (json.dumps(t), map_id))
    conn.execute(f"UPDATE chests SET opened = 0, opened_by = '', opened_at = NULL WHERE map_id = ? AND kind IN ({','.join('?' * len(KINDS))})",
                 (map_id, *KINDS))
    m = M.map_dict(M._map_row(conn, map_id))
    d = m["dungeon"]
    d.pop("fight", None)
    d["chase"] = dict(_new_state(s.get("objects")), drop_id=s.get("drop_id") or 0, say=s.get("say"))
    _save(conn, map_id, d)
    M._bump(conn, map_id)


def slow(conn, map_id, n=2):
    """The DM slows it (or speeds it up, n < 0) on its next move."""
    M = _maps()
    m, s = _state(conn, map_id)
    s = dict(s, slow=max(-6, min(12, (s.get("slow") or 0) + int(n))))
    _put(conn, m, s)
    _log(conn, m, f"The DM: the robot is {abs(s['slow'])} square{'s' if abs(s['slow']) != 1 else ''} "
                  + ("slower" if s["slow"] >= 0 else "faster") + " on its next move")
    M._bump(conn, map_id)


# ---- the robot's turn ---------------------------------------------------------------------------------

def _chase_map(conn, eid):
    M = _maps()
    row = conn.execute("SELECT * FROM maps WHERE encounter_id = ? AND dungeon LIKE '%\"chase\"%'", (eid,)).fetchone()
    return M.map_dict(row) if row else None


def is_robot(c):
    return bool((c.get("statblock") or {}).get("chase_robot"))


def robot_turn(ctx, depth=0):
    """ai.auto_enemies: the turn just moved on. If it's the hunter's, it acts and passes the turn on.
    Returns True when it did."""
    from .combat import next_turn
    if depth > 30 or ctx.enc["status"] != "active":
        return False
    try:
        c = ctx.combatant(ctx.enc["current_id"])
    except F.NotFound:
        return False
    if not is_robot(c):
        return False
    m = _chase_map(ctx.conn, ctx.enc["id"])
    if m is None or info(m) is None:
        return False
    if any(o["kind"] != "enemy" and o["hp"] > 0 for o in ctx.combatants()):
        act(ctx, m, c)
    next_turn(ctx, depth + 1)
    return True


def act(ctx, m, c, rnd=None):
    """The hunter's turn: the malfunction roll, the slow-downs, the walk, the grab, the taunt."""
    from .rolls import save_roll
    M = _maps()
    conn = ctx.conn
    rnd = rnd or random.SystemRandom()
    s = dict(info(m))
    if s.get("outcome"):
        return
    me = _robot_token(conn, m, s)
    if me is None:
        ctx.log("system", f"{c['name']} has no token on the map: it can't hunt anyone")
        return
    DMV = {"role": "dm", "name": c["name"]}
    ids = {"combatant_id": c["id"], "encounter_id": ctx.enc["id"]}
    here = (int(round(me["x"])), int(round(me["y"])))
    lines = []
    # hurt since its last move: slower (it can't be destroyed: enemy_down reboots it)
    mark = s.get("hp_mark")
    hurt = max(0, (mark - c["hp"]) if mark is not None else 0)
    from_hurt = min(MAX_DAMAGE_SLOW, hurt // DAMAGE_PER_SQUARE)
    if (s.get("stall") or 0) > 0:
        s["stall"] -= 1
        lines.append(f"{c['name']} is still standing there ticking: it doesn't move this turn")
        steps, path = 0, []
    else:
        r = dice.roll("1d6", rng=rnd)
        save_roll(conn, DMV, ctx.enc["campaign_id"], r, label="Malfunction roll", kind="check", subject=c["name"], ids=ids,
                  outcome={1: "Locks up", 2: "Limps", 6: "Runs"}.get(r["total"], "Moves"))
        base, what = GLITCH[r["total"]]
        off = (s.get("slow") or 0) + from_hurt
        steps = max(0, base - off) if base else 0
        why = []
        if s.get("slow"):
            why.append(f"{s['slow']} from what you did to it" if s["slow"] > 0 else f"{-s['slow']} faster (DM)")
        if from_hurt:
            why.append(f"{from_hurt} from the {hurt} damage it took")
        lines.append(f"{c['name']}: malfunction roll {r['total']}: {what}"
                     + (f" ({steps} square{'s' if steps != 1 else ''}" + (", " + ", ".join(why) + " slower" if why else "") + ")" if base else ""))
        s["slow"] = 0
        path = []
        if steps:
            path = _walk(conn, ctx, m, s, me, here, steps, lines)
    start = here
    if path:
        end = path[-1]
        conn.execute("UPDATE map_tokens SET x = ?, y = ?, updated_at = ? WHERE id = ?", (end[0], end[1], now_iso(), me["id"]))
        here = end
    # the way it went, square by square, so the maps can walk its token along the halls (not through the walls)
    s["path"] = {"n": ((s.get("path") or {}).get("n") or 0) + 1, "token": me["id"], "cells": [list(p) for p in [start] + path]}
    for line in lines:
        ctx.log("system", line)
    # next to a hero (not behind the blast door): it grabs them
    grabbed = _grab(ctx, m, c, here, rnd)
    # it speaks
    if grabbed:
        _say(s, rnd.choice(["Please hold still.", "Thank you for your cooperation.", "There you are."]))
    else:
        _say(s, rnd.choice(TAUNTS[1:]))
    ctx.log("system", f"{c['name']}: \"{s['say']['text']}\"")
    s["hp_mark"] = ctx.combatant(c["id"])["hp"]
    s["last"] = " ".join(x if x.endswith((".", "!", "?")) else x + "." for x in lines)[:300]
    m2 = M.map_dict(M._map_row(conn, m["id"]))
    d = m2["dungeon"]
    d["chase"] = s
    _save(conn, m["id"], d)
    M._bump(conn, m["id"])


def _walk(conn, ctx, m, s, me, here, steps, lines):
    """Along the maze towards the nearest hero it can reach. Shutters stop it (it tears them open);
    live cables shock it to a stop; flooded and wrecked squares cost it more."""
    M = _maps()
    heroes = [h for h in _heroes(conn, m) if _hero_alive(conn, h)]
    taken = {(int(round(t["x"])), int(round(t["y"]))) for t in conn.execute("SELECT x, y FROM map_tokens WHERE map_id = ? AND id != ?",
                                                                            (m["id"], me["id"]))}
    goals = set()
    for h in heroes:
        hx, hy = int(round(h["x"])), int(round(h["y"]))
        if _in_safe(hx, hy):
            continue
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                g = (hx + dx, hy + dy)
                if (dx or dy) and (g == here or (g not in taken and _walkable(m, *g))):
                    goals.add(g)
    if not goals or here in goals:
        if not goals:
            lines.append(f"{ROBOT} can't reach anyone: it prowls the halls")
        return []
    route = _route(m, here, goals, taken)
    if not route:
        lines.append(f"{ROBOT} can't find a way to anyone: it bangs on the walls")
        return []
    budget, path = steps, []
    terrain_changed = False
    for p in route:
        key = f"{p[0]},{p[1]}"
        kind = m["terrain"].get(key)
        if kind == "sealed":  # a slammed shutter: it tears it open, and that's its move done
            m["terrain"][key] = "rubble"
            terrain_changed = True
            lines.append(f"{ROBOT} hits the shutter and pulls it open, which takes it the rest of its turn")
            break
        cost = COSTS.get(kind, 1)
        if cost > budget:
            break
        budget -= cost
        path.append(p)
        if key in (s.get("traps") or {}):  # live cables: shocked to a stop
            s["traps"].pop(key)
            m["terrain"][key] = "metal"
            terrain_changed = True
            lines.append(f"{ROBOT} walks into the live cables: ZZZT! It convulses, smoking, and stops dead")
            break
        if budget <= 0:
            break
    if terrain_changed:
        conn.execute("UPDATE maps SET terrain = ? WHERE id = ?", (json.dumps(m["terrain"]), m["id"]))
    if path:
        lines.append(f"{ROBOT} moves {len(path)} square{'s' if len(path) != 1 else ''}")
    return path


def _grab(ctx, m, c, here, rnd):
    """Crushing Grip on a hero next to it (the one with the least HP, if there's a choice)."""
    from .ai import _strike, parse_moves
    conn = ctx.conn
    near = []
    for o in ctx.combatants():
        if o["kind"] == "enemy" or o["hp"] <= 0 or o["status"] in ("dead", "defeated", "fled", "unconscious"):
            continue
        t = conn.execute("SELECT * FROM map_tokens WHERE map_id = ? AND (combatant_id = ? OR (character_id IS NOT NULL AND character_id = ?)) LIMIT 1",
                         (m["id"], o["id"], o["character_id"] or -1)).fetchone()
        if not t:
            continue
        p = (int(round(t["x"])), int(round(t["y"])))
        if _in_safe(*p) or max(abs(p[0] - here[0]), abs(p[1] - here[1])) > 1:
            continue
        near.append(o)
    if not near:
        return False
    target = min(near, key=lambda o: o["hp"])
    _, moves = parse_moves((c["statblock"] or {}).get("attacks") or "")
    mv = next((x for x in moves if x["kind"] == "melee"), None)
    if mv is None:
        return False
    mv = dict(mv, cond=None)  # the grab below lasts until its next turn
    before = target["hp"]
    _strike(ctx, c, mv, target, "normal", [], {"role": "dm", "name": c["name"]},
            {"combatant_id": c["id"], "encounter_id": ctx.enc["id"]}, lambda text: ctx.log("system", text), rnd)
    after = ctx.combatant(target["id"])
    if after["hp"] < before and after["hp"] > 0:
        from .combat import add_conditions
        add_conditions(ctx, [target["id"]], "Grappled", 1, caster=c, note="Crushing Grip", auto_expire=True)
        return True
    return after["hp"] < before


def enemy_down(ctx, c):
    """combat.apply_hp: an enemy dropped to 0. The hunter can't be destroyed here: it crashes down in
    sparks, then reboots at full HP and loses its next move."""
    if not is_robot(c):
        return
    m = _chase_map(ctx.conn, ctx.enc["id"])
    ctx.set_vitals(c, hp=c["max_hp"], status="ok")
    ctx.log("system", f"{c['name']} drops to the floor and goes still. A few seconds later its lamp comes back on "
                      "and it gets up. It loses its next move, and it's at full HP again.")
    if m is not None:
        s = dict(info(m))
        s["stall"] = max(1, s.get("stall") or 0)
        s["hp_mark"] = c["max_hp"]
        _say(s, "Restarting. Please remain where you are.")
        _put(ctx.conn, m, s)
        _maps()._bump(ctx.conn, m["id"])


# ---- the party slowing it down ----------------------------------------------------------------------------

def use(conn, m, r, ch):
    """A hero next to a control taps its button (app/chests.py checked they're next to it): refused when it's over."""
    s = info(m) or {}
    if s.get("outcome"):
        raise F.ApiError("It's over: you made it through", status=409)
    if r["opened"]:
        raise F.ApiError("That's already been used", status=409)
    o = (s.get("objects") or {}).get(str(r["id"]))
    if o is None:
        raise F.ApiError("That doesn't do anything", status=409)
    hx, hy = o["hall"]
    who = conn.execute("SELECT 1 FROM map_tokens WHERE map_id = ? AND CAST(ROUND(x) AS INTEGER) = ? AND CAST(ROUND(y) AS INTEGER) = ?",
                       (m["id"], hx, hy)).fetchone()
    if o["kind"] == "shutter" and who:
        raise F.ApiError("Someone's standing right under the shutter", status=409)


def after_use(conn, m, r, ch):
    """The control was used (the chest marked open): the hall changes."""
    M = _maps()
    m = M.map_dict(M._map_row(conn, m["id"]))
    s = dict(info(m))
    o = s["objects"][str(r["id"])]
    hx, hy = o["hall"]
    t = m["terrain"]
    kind = o["kind"]
    if kind == "shutter":
        t[f"{hx},{hy}"] = "sealed"
        text = f"{ch['name']} slams the emergency shutter down across the hall. It'll have to tear through it."
    elif kind == "pipe":
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                k = f"{hx + dx},{hy + dy}"
                if t.get(k) in ("metal", "grate"):
                    t[k] = "coolant"
        text = f"{ch['name']} bursts the coolant pipe: freezing coolant floods the hall. It'll slip and skid through it."
    elif kind == "cables":
        t[f"{hx},{hy}"] = "cable"
        s.setdefault("traps", {})[f"{hx},{hy}"] = "cables"
        text = f"{ch['name']} rips the live cables down into the hall. They spit and crackle on the floor."
    else:
        n = [(hx + dx, hy + dy) for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)) if t.get(f"{hx + dx},{hy + dy}") in ("metal", "grate")]
        for x, y in [(hx, hy)] + n[:1]:
            t[f"{x},{y}"] = "rubble"
        text = f"{ch['name']} topples the stacked crates into the hall. It'll have to climb over the wreckage."
    conn.execute("UPDATE maps SET terrain = ? WHERE id = ?", (json.dumps(t), m["id"]))
    _put(conn, m, s)
    _log(conn, m, text)
    M._bump(conn, m["id"])


@bp.post("/play/chase/throw")
def api_throw():
    """A hero throws junk at the hunter: their action, on their turn, the robot within 30 ft.
    d20 + Dexterity against DC 12. Hit: it's 2 squares slower next move. A natural 20 jams it."""
    from .chests import _fight_action, _hero, _live_map, _player
    from .rolls import save_roll
    from .rules import derived
    ident = _player()
    with tx() as conn:
        m = _live_map(conn, ident)
        s = info(m)
        if s is None or not s.get("dropped") or s.get("outcome"):
            raise F.ApiError("There's nothing to throw things at", status=409)
        t, ch = _hero(conn, ident, m)
        r = _robot_token(conn, m, s)
        if r is None:
            raise F.ApiError("You can't see it", status=409)
        gap = max(abs(int(round(t["x"])) - int(round(r["x"]))), abs(int(round(t["y"])) - int(round(r["y"]))))
        if gap > 6:
            raise F.ApiError("It's too far away: get within 30 ft", status=403)
        _fight_action(conn, m, ch["id"], "throw something")
        mod = derived(ch)["mods"]["dex"]
        roll = dice.roll(f"1d20{mod:+d}")
        nat = roll.get("natural")
        hit = nat == 20 or (nat != 1 and roll["total"] >= THROW_DC)
        save_roll(conn, dict(ident, name=ch["name"]), m["campaign_id"], roll,
                  label=f"Throw something at the robot (DC {THROW_DC})", kind="check", subject=ch["name"],
                  ids={"character_id": ch["id"], "encounter_id": m.get("encounter_id")}, outcome="JAMMED!" if nat == 20 else "Hit" if hit else "Miss")
        s = dict(s)
        if nat == 20:
            s["stall"] = max(1, s.get("stall") or 0)
            text = f"{ch['name']} hits the robot's lamp dead on ({roll['total']}). It stops to reset its sensors and loses its next move."
        elif hit:
            s["slow"] = (s.get("slow") or 0) + THROW_SLOW
            text = f"{ch['name']} hits the robot ({roll['total']}). It turns its head to find you. {THROW_SLOW} squares slower next move."
        else:
            text = f"{ch['name']} throws something at the robot ({roll['total']}). It doesn't notice."
        _put(conn, m, s)
        _log(conn, m, text)
        _maps()._bump(conn, m["id"])
    return jsonify({"hit": hit, "total": roll["total"], "jammed": nat == 20, "text": text})


def hero_speed_cap(conn, encounter_id):
    """HERO_FT while this encounter is a hallway chase (app/movement.py turn_info caps the heroes), else None."""
    row = conn.execute("SELECT 1 FROM maps WHERE encounter_id = ? AND dungeon LIKE '%\"chase\"%'", (encounter_id,)).fetchone()
    return HERO_FT if row else None
