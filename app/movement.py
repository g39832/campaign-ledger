"""A hero's turn in a fight, for players: they move only on their own turn and only as far
as their speed (twice that after Dash), and they get two actions (attacks, spells, Dash,
Disengage) plus Action Surge's extra ones. The DM can still move anyone and roll anything."""
import json
import math
import re

from . import fields as F

DEFAULT_SPEED = 30
ACTIONS_PER_TURN = 2


def speed_ft(conn, char_id):
    """The character's speed in feet, with speed boosts (Moni's magic item: ×2) on top."""
    row = conn.execute("SELECT speed, conditions FROM characters WHERE id = ?", (char_id,)).fetchone()
    if row is None:
        return DEFAULT_SPEED
    m = re.search(r"\d+", str(row["speed"] or ""))
    base = int(m.group()) if m else DEFAULT_SPEED
    conds = [x for x in json.loads(row["conditions"] or "[]") if isinstance(x, dict) and not x.get("expired")]
    mult = max([float(x.get("speed_mult") or 1) for x in conds] or [1])
    slow = 2 if any(x.get("slowed") for x in conds) else 1  # Slowed (Phantom Blade): half speed
    return int(base * max(mult, 1)) // slow


def ft_per_square(md):
    return int(md.get("scale_value") or 5) if (md.get("scale_unit") or "ft") == "ft" else 5


def step_ft(md, x0, y0, x1, y1):
    """Feet from one spot to another: diagonals count as one square, like the measure tool."""
    squares = math.ceil(max(abs(x1 - x0), abs(y1 - y0)) - 1e-6)
    return max(0, squares) * ft_per_square(md)


def _row(conn, cb_id):
    return conn.execute("SELECT cb.id AS cb_id, cb.name, cb.moved, cb.conditions, cb.statblock, cb.character_id, cb.current_hp, cb.max_hp, "
                        "e.id AS eid, e.status, e.current_id, e.round "
                        "FROM combatants cb JOIN encounters e ON e.id = cb.encounter_id WHERE cb.id = ?", (cb_id,)).fetchone()


def _turn(row):
    """What they've done this turn. It belongs to one round, so it starts over on their next turn."""
    try:
        done = json.loads(row["moved"] or "{}")
    except ValueError:
        done = {}
    return done if done.get("round") == row["round"] and row["current_id"] == row["cb_id"] else {}


def _save(conn, row, done):
    conn.execute("UPDATE combatants SET moved = ? WHERE id = ?", (json.dumps(dict(done, round=row["round"])), row["cb_id"]))


def monster_speed(row):
    """A monster's walking speed from its stat block ("30 ft., fly 60 ft." is 30), with speed boosts."""
    try:
        sb = json.loads(row["statblock"] or "{}")
    except ValueError:
        sb = {}
    m = re.search(r"\d+", str(sb.get("speed") or ""))
    base = int(m.group()) if m else DEFAULT_SPEED
    p2 = PHASE2_SPEED.search(str(sb.get("speed") or ""))
    if p2 and in_phase2(row, sb):
        base = int(p2.group(1))  # "30 ft. (90 ft. in phase 2)": Steven Voss on his steel wings
    conds = [x for x in json.loads(row["conditions"] or "[]") if isinstance(x, dict) and not x.get("expired")]
    mult = max([float(x.get("speed_mult") or 1) for x in conds] or [1])
    slow = 2 if any(x.get("slowed") for x in conds) else 1  # Slowed (Phantom Blade): half speed
    return int(base * max(mult, 1)) // slow


# a boss's own speed once it's in phase 2, written in its speed line: "30 ft. (90 ft. in phase 2)"
PHASE2_SPEED = re.compile(r"(\d+)\s*(?:ft|feet)\.?[^,;()\d]*?\bin\s+phase\s*2", re.I)


def in_phase2(row, sb):
    """A boss with a phase 2, at half HP or less (and still up): the same rule as combat.boss_info."""
    keys = row.keys()
    if "current_hp" not in keys or not sb.get("has_phase2"):
        return False
    hp, mx = row["current_hp"] or 0, row["max_hp"] or 0
    return bool(mx) and 0 < hp * 2 <= mx


def turn_info(conn, cb_id):
    """{cb_id, name, my_turn, speed, used, dash, left} for someone in a running fight, or None."""
    row = _row(conn, cb_id)
    if row is None or row["status"] != "active":
        return None
    mine = row["current_id"] == row["cb_id"]
    done = _turn(row)
    speed = speed_ft(conn, row["character_id"]) if row["character_id"] else monster_speed(row)
    capped = None
    if row["character_id"]:
        from .chase import hero_speed_cap
        capped = hero_speed_cap(conn, row["eid"])
        if capped and speed > capped:
            speed = capped  # the hallway chase: 20 ft a turn, Dash or not
    held = held_by(conn, row)
    if held:
        speed = 0  # Grappled, Restrained, down...: they can't move at all
    slowed = zone_slowing(conn, row)
    if slowed and speed:
        speed = int(speed * slowed[1] // 5 * 5)  # inside an enemy's Spirit Guardians: half speed
    used = done.get("ft", 0) if mine else 0
    # "spent": movement locked in when they used an action (moving out, attacking and walking back
    # isn't free); "budget": what's left to move from where they stand since then
    budget = max(0, speed * (2 if done.get("dash") and not capped else 1) - (done.get("spent", 0) if mine else 0))
    return {"cb_id": row["cb_id"], "name": row["name"], "my_turn": mine, "speed": speed, "used": used, "dash": bool(done.get("dash")),
            "left": max(0, budget - used) if mine else 0, "budget": budget if mine else 0, "held": held, "spent": done.get("spent", 0) if mine else 0,
            "slowed": slowed[0] if slowed else None, "from": done.get("from") if mine else None}


def held_by(conn, row):
    """What keeps someone in place (speed 0), or None: a condition like Grappled, or being down."""
    from .play import SPEED_ZERO
    if row["character_id"]:
        ch = conn.execute("SELECT conditions, status FROM characters WHERE id = ?", (row["character_id"],)).fetchone()
        conds, status = ch["conditions"], ch["status"]
    else:
        st = conn.execute("SELECT status FROM combatants WHERE id = ?", (row["cb_id"],)).fetchone()
        conds, status = row["conditions"], st["status"]
    if status in ("unconscious", "dead", "defeated"):
        return status.capitalize()
    for x in json.loads(conds or "[]"):
        if isinstance(x, dict) and not x.get("expired") and str(x.get("name") or "").strip().capitalize() in SPEED_ZERO:
            return x["name"].strip()
    return None


def fight_turn(conn, md, char_id):
    """The hero's place in the fight on this map, or None when they aren't in a running one."""
    if not md.get("encounter_id") or not char_id:
        return None
    hit = conn.execute("SELECT cb.id FROM combatants cb JOIN encounters e ON e.id = cb.encounter_id "
                       "WHERE e.id = ? AND e.status = 'active' AND cb.character_id = ?", (md["encounter_id"], char_id)).fetchone()
    return turn_info(conn, hit["id"]) if hit else None


def token_fighter(conn, md, token):
    """The combatant a token stands for in this map's running fight, or None."""
    if not md.get("encounter_id"):
        return None
    if token["combatant_id"]:
        row = conn.execute("SELECT cb.id FROM combatants cb JOIN encounters e ON e.id = cb.encounter_id "
                           "WHERE cb.id = ? AND e.id = ? AND e.status = 'active'", (token["combatant_id"], md["encounter_id"])).fetchone()
        if row:
            return row["id"]
    if token["character_id"]:
        row = conn.execute("SELECT cb.id FROM combatants cb JOIN encounters e ON e.id = cb.encounter_id "
                           "WHERE cb.character_id = ? AND e.id = ? AND e.status = 'active'", (token["character_id"], md["encounter_id"])).fetchone()
        if row:
            return row["id"]
    return None


def check_move(conn, md, char_id, x0, y0, x1, y1):
    """Refuses a player's move that's out of turn or too far; records it otherwise."""
    turn = fight_turn(conn, md, char_id)
    return _check(conn, md, turn, x0, y0, x1, y1, None) if turn else None


def check_dm_move(conn, md, token, x1, y1):
    """The DM's map follows the same rules in a fight (unless they choose Free move)."""
    cb = token_fighter(conn, md, token)
    turn = turn_info(conn, cb) if cb else None
    return _check(conn, md, turn, token["x"], token["y"], x1, y1, turn["name"]) if turn else None


def _check(conn, md, turn, x0, y0, x1, y1, name):
    if not turn["my_turn"]:
        raise F.ApiError("Wait for your turn to move" if name is None else f"It's not {name}'s turn — they can move on their turn (or switch on Free move)", status=403)
    if turn["held"]:
        raise F.ApiError((f"You're {turn['held']}" if name is None else f"{name} is {turn['held']}") + " and can't move", status=403, stuck=turn["held"])
    # measured from where they started this turn: they can drag again to readjust (even back),
    # as long as they end up within their speed of that spot
    origin = turn["from"] or [x0, y0]
    cost = step_ft(md, origin[0], origin[1], x1, y1)
    if cost > turn["budget"]:
        who = "you can" if name is None else f"{name} can"
        since = ("where you" if name is None else "where they") + (" last used an action" if turn["spent"] else " started this turn")
        raise F.ApiError(f"That's {cost} ft from {since}, and {who} only go {turn['budget']} ft"
                         + ("" if turn["dash"] else " (Dash for more)"), status=403, left=turn["left"])
    row = _row(conn, turn["cb_id"])
    _save(conn, row, dict(_turn(row), ft=cost, **{"from": origin}))
    return dict(turn, used=cost, left=turn["budget"] - cost, **{"from": origin})


# ---- zones: an area around a caster that stays up (Spirit Guardians) ------------------------

def zone_half(area, per=5):
    """How many squares a zone reaches out from the caster's token: a "20 ft radius" reaches
    20 ft (4 squares) every way; a "15 ft cube" is 15 ft across with the caster in the middle (1)."""
    size = (area or {}).get("size") or 15
    if (area or {}).get("kind") == "circle":
        return max(1, round(size / per))
    return max(0, (max(1, round(size / per)) - 1) // 2)


def _live_map(conn, eid):
    return conn.execute("SELECT m.* FROM maps m LEFT JOIN campaigns c ON c.live_map_id = m.id WHERE m.encounter_id = ? "
                        "ORDER BY c.id IS NULL, m.id DESC LIMIT 1", (eid,)).fetchone()


def in_zone(owner_tok, half, tok):
    """Does a token stand (even partly) in the zone around the owner's token?"""
    x0, y0 = owner_tok["x"] - half, owner_tok["y"] - half
    x1, y1 = owner_tok["x"] + owner_tok["size"] + half, owner_tok["y"] + owner_tok["size"] + half
    return tok["x"] < x1 - 1e-6 and tok["x"] + tok["size"] > x0 + 1e-6 and tok["y"] < y1 - 1e-6 and tok["y"] + tok["size"] > y0 + 1e-6


def active_zones(conn, eid):
    """[{cb_id, side, half, speed, name}] for every zone up in this fight."""
    out = []
    rows = conn.execute("SELECT c.id, c.kind, COALESCE(ch.conditions, c.conditions) AS conds FROM combatants c "
                        "LEFT JOIN characters ch ON ch.id = c.character_id WHERE c.encounter_id = ?", (eid,)).fetchall()
    for r in rows:
        for x in json.loads(r["conds"] or "[]"):
            if isinstance(x, dict) and x.get("zone") and not x.get("expired") and x.get("encounter_id") in (None, eid):
                out.append({"cb_id": r["id"], "side": "enemy" if r["kind"] == "enemy" else "party", "half": int(x["zone"].get("half", 1)),
                            "speed": float(x["zone"].get("speed", 1)), "name": x.get("name", "")})
    return out


def zone_slowing(conn, row):
    """(zone name, speed factor) when this combatant stands in an enemy's zone that slows."""
    zones = [z for z in active_zones(conn, row["eid"]) if z["speed"] < 1]
    if not zones:
        return None
    me = conn.execute("SELECT kind FROM combatants WHERE id = ?", (row["cb_id"],)).fetchone()
    side = "enemy" if me["kind"] == "enemy" else "party"
    m = _live_map(conn, row["eid"])
    if m is None:
        return None
    mine = _token_of(conn, m["id"], row["cb_id"])
    for z in zones:
        if z["side"] == side or z["cb_id"] == row["cb_id"]:
            continue
        owner = _token_of(conn, m["id"], z["cb_id"])
        if mine and owner and in_zone(owner, z["half"], mine):
            return z["name"], z["speed"]
    return None


def foes_in_zone(conn, eid, caster_id, half):
    """The caster's enemies standing in the zone around them now (None: no battle map to tell)."""
    m = _live_map(conn, eid)
    if m is None:
        return None
    owner = _token_of(conn, m["id"], caster_id)
    if owner is None:
        return None
    me = conn.execute("SELECT kind FROM combatants WHERE id = ?", (caster_id,)).fetchone()
    out = []
    for r in conn.execute("SELECT c.id, c.kind, COALESCE(ch.status, c.status) AS status FROM combatants c "
                          "LEFT JOIN characters ch ON ch.id = c.character_id WHERE c.encounter_id = ? AND c.hidden = 0", (eid,)):
        if r["id"] == caster_id or (r["kind"] == "enemy") == (me["kind"] == "enemy") or r["status"] in ("dead", "defeated", "fled"):
            continue
        t = _token_of(conn, m["id"], r["id"])
        if t and in_zone(owner, half, t):
            out.append(r["id"])
    return out


# ---- reach: how far apart two fighters stand -------------------------------------------

def _token_of(conn, map_id, cb_id):
    row = conn.execute("SELECT character_id FROM combatants WHERE id = ?", (cb_id,)).fetchone()
    char = row["character_id"] if row else None
    return conn.execute("SELECT x, y, size FROM map_tokens WHERE map_id = ? AND (combatant_id = ? OR (? IS NOT NULL AND character_id = ?)) "
                        "ORDER BY combatant_id = ? DESC LIMIT 1", (map_id, cb_id, char, char, cb_id)).fetchone()


def distance_ft(conn, eid, a_cb, b_cb):
    """Feet between two fighters on this fight's battle map (5 ft when they're side by side),
    or None when there's no map with both on it."""
    for m in conn.execute("SELECT m.* FROM maps m LEFT JOIN campaigns c ON c.live_map_id = m.id "
                          "WHERE m.encounter_id = ? ORDER BY c.id IS NULL, m.id DESC", (eid,)).fetchall():
        a, b = _token_of(conn, m["id"], a_cb), _token_of(conn, m["id"], b_cb)
        if a and b:
            gx = max(0.0, b["x"] - (a["x"] + a["size"]), a["x"] - (b["x"] + b["size"]))
            gy = max(0.0, b["y"] - (a["y"] + a["size"]), a["y"] - (b["y"] + b["size"]))
            per = ft_per_square(dict(m))
            return (math.ceil(max(gx, gy) - 1e-6) + 1) * per
    return None


def check_reach(conn, eid, attacker, targets, reach, move):
    """A melee move only reaches enemies within its reach (5 ft: right next to you)."""
    if not reach:
        return
    for t in targets:
        d = distance_ft(conn, eid, attacker, t)
        if d is not None and d > reach:
            name = conn.execute("SELECT COALESCE(ch.name, c.name) AS n FROM combatants c LEFT JOIN characters ch ON ch.id = c.character_id "
                                "WHERE c.id = ?", (t,)).fetchone()["n"]
            raise F.ApiError(f"{name} is {d} ft away — {move} only reaches {reach} ft. Move next to them first.", status=403, far=d)


# ---- actions ---------------------------------------------------------------------------

def actions(conn, cb_id):
    """{used, limit, left} for this turn, or None when it isn't their turn in a running fight."""
    row = _row(conn, cb_id)
    if row is None or row["status"] != "active" or row["current_id"] != row["cb_id"]:
        return None
    conds = conn.execute("SELECT conditions FROM characters WHERE id = ?", (row["character_id"],)).fetchone()["conditions"] \
        if row["character_id"] else row["conditions"]
    extra = sum(int(x.get("extra_total") or 0) for x in json.loads(conds or "[]")
                if isinstance(x, dict) and x.get("extra_moves") is not None and not x.get("expired")
                and x.get("encounter_id") in (None, row["eid"]) and x.get("applied_round") in (None, row["round"]))
    # Shaken by a clone's burst (Phantasmal Killers): one action fewer on their next turn
    now = f"{row['round']}:{row['cb_id']}"
    lost = sum(int(x.get("lose_actions") or 0) for x in json.loads(conds or "[]")
               if isinstance(x, dict) and x.get("lose_actions") and not x.get("expired") and x.get("skip_turn") != now
               and x.get("encounter_id") in (None, row["eid"]))
    used = _turn(row).get("acts", 0)
    limit = max(0, ACTIONS_PER_TURN + extra - lost)
    out = {"used": used, "limit": limit, "left": max(0, limit - used), "extra": extra}
    if lost:
        out["lost"] = lost
    return out


def check_action(conn, cb_id, what="that"):
    """A player is about to use an action on their turn: refused when they're out of them."""
    a = actions(conn, cb_id)
    if a is not None and a["left"] <= 0:
        raise F.ApiError(f"You've used your {a['limit']} actions this turn — no more for {what} until your next turn"
                         + ("" if a["extra"] else " (Action Surge gives two more)"), status=403)
    return a


def check_hero_action(conn, cb_id, what="that"):
    """The same two actions for a hero when the DM rolls or casts for them (monsters are the DM's call)."""
    row = conn.execute("SELECT character_id FROM combatants WHERE id = ?", (cb_id,)).fetchone()
    return check_action(conn, cb_id, what) if row and row["character_id"] else None


def spend_action(conn, cb_id):
    """An action was used on their own turn. Returns how many they've used now (None: not their turn)."""
    row = _row(conn, cb_id)
    if row is None or row["status"] != "active" or row["current_id"] != row["cb_id"]:
        return None
    done = _turn(row)
    done["acts"] = done.get("acts", 0) + 1
    # acting locks in the movement so far: it's spent, and readjusting starts again from here
    if done.get("ft") or done.get("from"):
        done["spent"] = done.get("spent", 0) + done.get("ft", 0)
        done["ft"] = 0
        m = _live_map(conn, row["eid"])
        here = _token_of(conn, m["id"], cb_id) if m else None
        done["from"] = [here["x"], here["y"]] if here else None
    _save(conn, row, done)
    return done["acts"]


def dash(conn, cb_id):
    """The Dash action: this turn's movement doubles. It uses one of their actions."""
    row = _row(conn, cb_id)
    if row["current_id"] != row["cb_id"]:
        raise F.ApiError("Dash is for your own turn", status=403)
    if _turn(row).get("dash"):
        raise F.ApiError("You've already dashed this turn")
    check_action(conn, cb_id, "Dash")
    spend_action(conn, cb_id)
    row = _row(conn, cb_id)
    _save(conn, row, dict(_turn(row), dash=True))


# ---- shoves (Steven Voss's phase 2) -------------------------------------------------------

PULL_ALL = -999   # "pull all the way": dragged right up to the attacker (Magnet Pull)
FLY_INTO = 4      # a player character the pulled fighter flies into takes this much from the impact


def _fighter_at(ctx, map_id, token_id, size, x, y):
    """The (token row, combatant) standing on the squares a token of `size` would take at (x, y),
    or (None, None). Markers, traps, the fallen and hidden tokens don't count."""
    for r in ctx.conn.execute(
            "SELECT t.*, COALESCE(ch.status, cb.status, '') AS st FROM map_tokens t LEFT JOIN combatants cb ON cb.id = t.combatant_id "
            "LEFT JOIN characters ch ON ch.id = COALESCE(t.character_id, cb.character_id) WHERE t.map_id = ? AND t.id != ?",
            (map_id, token_id)):
        if r["kind"] in ("marker", "trap") or r["st"] in ("dead", "defeated") or r["hidden"]:
            continue
        if x < r["x"] + r["size"] - 1e-6 and r["x"] < x + size - 1e-6 and y < r["y"] + r["size"] - 1e-6 and r["y"] < y + size - 1e-6:
            cb = None
            if r["combatant_id"]:
                cb = ctx.conn.execute("SELECT * FROM combatants WHERE id = ?", (r["combatant_id"],)).fetchone()
            elif r["character_id"]:
                cb = ctx.conn.execute("SELECT * FROM combatants WHERE encounter_id = ? AND character_id = ?",
                                      (ctx.enc["id"], r["character_id"])).fetchone()
            return r, cb
    return None, None


def shove(ctx, by, target_id, feet):
    """Push a fighter straight away from `by` (pull them in when feet < 0), one square at a time,
    stopping at walls, other fighters and the map's edge. PULL_ALL drags them right up next to
    `by`: they fly past any player character in the way, who takes FLY_INTO damage from the impact.
    Returns a line for the log ('' when nothing moved or there's no battle map)."""
    from .maps import SOLID, _bump, map_dict
    m = _live_map(ctx.conn, ctx.enc["id"])
    if m is None or not feet:
        return ""
    a, t = _token_of(ctx.conn, m["id"], by["id"]), _token_of(ctx.conn, m["id"], target_id)
    if a is None or t is None:
        return ""
    tok = ctx.conn.execute("SELECT id FROM map_tokens WHERE map_id = ? AND x = ? AND y = ? LIMIT 1", (m["id"], t["x"], t["y"])).fetchone()
    if tok is None:
        return ""
    md = map_dict(m)
    per = ft_per_square(dict(m))
    ax, ay = a["x"] + a["size"] / 2, a["y"] + a["size"] / 2
    size, all_way = t["size"], feet <= PULL_ALL

    def step_from(x, y):
        cx, cy = x + size / 2, y + size / 2
        sx, sy = (cx > ax) - (cx < ax), (cy > ay) - (cy < ay)
        if feet < 0:  # a pull re-aims every square so it ends right beside the attacker
            sx, sy = -sx, -sy
        return sx, sy

    x, y = int(round(t["x"])), int(round(t["y"]))
    sx, sy = step_from(x, y)
    if not (sx or sy):
        return ""
    cur_x, cur_y, hit = x, y, []   # cur: where they are in flight (maybe over someone); x, y: last square they could land on
    for _ in range(200 if all_way else abs(int(feet)) // per):
        if feet < 0:
            sx, sy = step_from(cur_x, cur_y)
            if not (sx or sy):
                break
        nx, ny = cur_x + sx, cur_y + sy
        if not (0 <= nx <= md["cols"] - size and 0 <= ny <= md["rows"] - size):
            break
        if any(md["terrain"].get(f"{nx + dx},{ny + dy}") in SOLID for dx in range(size) for dy in range(size)):
            break
        who_tok, who = _fighter_at(ctx, m["id"], tok["id"], size, nx, ny)
        if who_tok is not None:
            if all_way and who is not None and who["id"] != by["id"] and who["character_id"] is not None:
                if who["id"] not in hit:
                    hit.append(who["id"])   # flies straight into a player character and keeps going
                cur_x, cur_y = nx, ny
                continue
            break  # the attacker himself, or anyone else, stops them
        cur_x, cur_y = nx, ny
        x, y = nx, ny
    moved = max(abs(x - int(round(t["x"]))), abs(y - int(round(t["y"]))))
    name = ctx.combatant(target_id)["name"]
    out = []
    if moved:
        ctx.conn.execute("UPDATE map_tokens SET x = ?, y = ? WHERE id = ?", (x, y, tok["id"]))
        _bump(ctx.conn, m["id"])
        out.append(f"{name} is {'pulled' if feet < 0 else 'shoved'} {moved * per} ft by {by['name']}")
    if hit:
        from .combat import apply_hp
        names = []
        for cid in hit:
            apply_hp(ctx, cid, {"op": "damage", "amount": FLY_INTO}, by=f"{name} flew into them")
            names.append(ctx.combatant(cid)["name"])
        out.append(f"{name} slams into {', '.join(names)} on the way ({FLY_INTO} damage each)")
    return "; ".join(out)
