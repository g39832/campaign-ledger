"""The space chase (2026-12-06, Grayson's design): after the silo, Steven Voss's shuttle runs for a giant
planet and the party chases it in a stolen Voss courier ship (app/space_layout.py). However it goes, the
party ends up shot down onto that planet: the chase decides how close behind Steven they land.

- A few Voss crew are still aboard (hidden on the bridge and at a gun): walking in on them starts the fight.
- The chase runs while a fight is running on this map, one tick each new round (app/combat.py next_turn):
    * the GAP to Steven's shuttle starts at START_GAP. A hero standing next to the helm closes it by 1;
      nobody at the helm, it opens by 1. Each open hull breach slows the ship: +1 each.
    * every WAVE_EVERY rounds Voss boarding pods latch onto the airlocks (two pods, three on the last wave),
      two boarders each. A hero next to each gun seat shoots one pod down before it latches on.
    * every BREACH_EVERY rounds a hull breach blows open in the hold or the engine room. Anyone near it is
      pulled towards it (the DM rolls the saves). A hero next to it spends their action to patch it.
- The gap reaching 0: they're right on Steven's tail ("tail"). The rounds running out first: Steven drops
  into the clouds ahead of them ("planet"). Either way the ground guns shoot them down; the handout says where.
- The DM can move the gap, send boarders or a breach now, decide it, or put it all back (map page).
"""
import json
import random

from .db import new_uid, now_iso
from .space_layout import AIRLOCKS, GUNS, HELM, boarding_spots, breach_spots

START_GAP = 5
MAX_GAP = 10
CHASE_ROUNDS = 10
WAVE_EVERY = 3
BREACH_EVERY = 4
# The giant planet's name, for the handouts. Empty: they say "the giant planet" (the DM names it at the table).
PLANET = ""

PODS = [["Voss Boarding Trooper", "Voss Hull Crawler"], ["Voss Hull Crawler", "Voss Boarding Trooper"],
        ["Voss Void Marine", "Voss Boarding Trooper"]]

PAPERS = [
    ("Flight orders",
     "VOSS INDUSTRIES — COURIER 7\n\nIf the silo falls: follow Mr. Voss's shuttle home. Do not stop for anyone.\n\n"
     "Clearance at the capital is by the four district commanders only. Each holds a part of the code.\n"
     "No code, no landing. The ground guns fire on anything without one."),
    ("Note taped to the galley fridge",
     "Whoever keeps eating my lunch: the boarding pods are armed and I know how to launch one at you.\n\n— Kessler, ventral gun"),
]

OUTCOMES = {
    "tail": ("Right on his tail",
             "You stay glued to Steven's shuttle all the way in. {planet_cap} fills the viewport, then both ships punch "
             "through the clouds together.\n\n"
             "The ground opens fire. Steven's shuttle is waved through. Yours isn't.\n\n"
             "Alarms, smoke, a long scream of metal, and then nothing. When you crawl out of the wreck, the lights of a "
             "huge city burn on the horizon, and you saw exactly where his shuttle went down: the capital."),
    "planet": ("Lost in the clouds",
               "Steven's shuttle drops into the clouds of {planet} and is gone. You follow it in blind.\n\n"
               "The ground guns find you before you find him. Alarms, smoke, a long scream of metal, and then nothing.\n\n"
               "You crawl out of the wreck far out in the wilds. Somewhere on this world is the capital, and Steven Voss."),
}


def _maps():
    from . import maps as M
    return M


def _planet(cap=False):
    if PLANET:
        return PLANET
    return "The giant planet" if cap else "the giant planet"


def _new_state():
    return {"gap": START_GAP, "rounds": CHASE_ROUNDS, "ticks": 0, "waves": 0, "outcome": None}


def _save_info(conn, map_id, d):
    conn.execute("UPDATE maps SET dungeon = ? WHERE id = ?", (json.dumps(d), map_id))


def info(m):
    d = m.get("dungeon") or {}
    return d.get("space") if d.get("theme") == "space" else None


# ---- stocking the ship ----------------------------------------------------------------------------------

def furnish(conn, map_id, foes_only=False):
    from .chests import add_chest
    from .prison import _cells_of, ensure_creatures
    from .prison_monsters import SPACE_NAMES
    M = _maps()
    m = M.map_dict(M._map_row(conn, map_id))
    d = m.get("dungeon") or {}
    if d.get("theme") != "space":
        return
    rnd = random.Random(int(d.get("seed") or 1) * 43)
    lib = ensure_creatures(conn, m["campaign_id"], SPACE_NAMES)
    rooms = {r["name"]: r for r in d["rooms"]}
    used = {(r["x"], r["y"]) for r in conn.execute("SELECT x, y FROM chests WHERE map_id = ?", (map_id,))}
    used |= set(boarding_spots()) | {tuple(d.get("start") or (-1, -1))}

    def open_in(room):
        return [(x, y) for x, y in _cells_of(room["box"]) if m["terrain"].get(f"{x},{y}") not in M.BLOCKING and (x, y) not in used]

    def foe(name, room):
        block, cid = lib[name]
        spots = open_in(room)
        if not spots:
            return
        x, y = rnd.choice(spots)
        M.add_monsters(conn, m, block, name, cid, 1, x, y, hidden=True)
        used.add((x, y))

    foe("Voss Void Marine", rooms["The bridge"])
    foe("Voss Boarding Trooper", rooms["The bridge"])
    foe("Voss Boarding Trooper", rooms[rnd.choice(["Dorsal gun", "Ventral gun"])])
    if not foes_only:
        for room in ("Crew berths", "Engine room"):  # money only: no healing items since the silo
            spots = open_in(rooms[room])
            if spots:
                x, y = rnd.choice(spots)
                used.add((x, y))
                add_chest(conn, map_id, "silo", x, y, None, False, "Cargo crate", "placed", None, rnd.randrange(1, 2 ** 31))
        for (title, text), room in zip(PAPERS, ("The bridge", "Galley")):
            spots = open_in(rooms[room])
            if spots:
                x, y = rnd.choice(spots)
                used.add((x, y))
                note = {"id": "%08x" % rnd.getrandbits(32), "name": title, "qty": 1, "rarity": "common", "type": "note", "weight": 0, "desc": text}
                add_chest(conn, map_id, "papers", x, y, "", False, title, "placed", [note], rnd.randrange(1, 2 ** 31))
    m = M.map_dict(M._map_row(conn, map_id))
    d = m["dungeon"]
    d["space"] = _new_state()
    _save_info(conn, map_id, d)
    M._bump(conn, map_id)


# ---- what everyone sees -------------------------------------------------------------------------------

def _heroes(conn, map_id):
    return [dict(r) for r in conn.execute("SELECT x, y, size FROM map_tokens WHERE map_id = ? AND character_id IS NOT NULL "
                                         "AND kind IN ('pc', 'npc')", (map_id,))]


def _manned(conn, map_id, x, y):
    from .chests import next_to
    return any(next_to(t, x, y) for t in _heroes(conn, map_id))


def _fight_on(conn, m):
    if not m.get("encounter_id"):
        return False
    row = conn.execute("SELECT status FROM encounters WHERE id = ?", (m["encounter_id"],)).fetchone()
    return bool(row and row["status"] == "active")


def _open_breaches(conn, map_id):
    return conn.execute("SELECT COUNT(*) FROM chests WHERE map_id = ? AND kind = 'breach' AND opened = 0", (map_id,)).fetchone()[0]


def public(conn, m):
    """The gap to Steven, rounds to the planet, who's at the helm and the guns, open breaches, the next wave."""
    s = info(m)
    if not s:
        return None
    on = _fight_on(conn, m)
    nxt = WAVE_EVERY - s["ticks"] % WAVE_EVERY
    return {"gap": s["gap"], "max_gap": MAX_GAP, "rounds_left": max(0, s["rounds"] - s["ticks"]), "rounds": s["rounds"], "on": on,
            "outcome": s.get("outcome"), "helm": _manned(conn, m["id"], *HELM),
            "guns": sum(_manned(conn, m["id"], *g) for g in GUNS), "breaches": _open_breaches(conn, m["id"]),
            "next_wave": nxt, "planet": PLANET}


# ---- the ending ---------------------------------------------------------------------------------------

def _handout_all(conn, campaign_id, title, body):
    ts = now_iso()
    conn.execute("INSERT INTO handouts (uid, campaign_id, title, body, image, to_characters, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
                 (new_uid(), campaign_id, title, body, None, None, ts, ts))


def _log(conn, m, text):
    if m.get("encounter_id"):
        enc = conn.execute("SELECT round, status FROM encounters WHERE id = ?", (m["encounter_id"],)).fetchone()
        if enc and enc["status"] != "ended":
            conn.execute("INSERT INTO combat_log (encounter_id, round, kind, message, created_at) VALUES (?, ?, 'system', ?, ?)",
                         (m["encounter_id"], enc["round"], text, now_iso()))
            conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), m["encounter_id"]))


def _state(conn, map_id):
    M = _maps()
    m = M.map_dict(M._map_row(conn, map_id))
    s = info(m)
    if not s:
        from . import fields as F
        raise F.ApiError("That isn't the space chase")
    return m, s


def decide(conn, map_id, outcome, by="The DM"):
    """tail | planet: everyone gets the handout saying where they came down."""
    M = _maps()
    m, s = _state(conn, map_id)
    if s.get("outcome"):
        from . import fields as F
        raise F.ApiError("It's already over: " + OUTCOMES[s["outcome"]][0].lower(), status=409)
    d = m["dungeon"]
    d["space"] = dict(s, outcome=outcome, by=by, at=now_iso())
    _save_info(conn, map_id, d)
    title, body = OUTCOMES[outcome]
    _handout_all(conn, m["campaign_id"], title, body.format(planet=_planet(), planet_cap=_planet(True)))
    _log(conn, m, f"{title}! ({by})")
    M._bump(conn, map_id)
    return title


def nudge(conn, map_id, n):
    """The DM moves the gap by hand (+ further away, - closer). Reaching 0 ends it: right on his tail."""
    M = _maps()
    m, s = _state(conn, map_id)
    if s.get("outcome"):
        return
    d = m["dungeon"]
    d["space"] = dict(s, gap=max(0, min(MAX_GAP, s["gap"] + n)))
    _save_info(conn, map_id, d)
    _log(conn, m, f"The gap to Steven's shuttle: {d['space']['gap']}")
    M._bump(conn, map_id)
    if d["space"]["gap"] == 0:
        decide(conn, map_id, "tail")


def reset(conn, map_id):
    """The DM's undo: the gap and rounds from the start, breaches gone (the boarders already aboard stay)."""
    M = _maps()
    m, s = _state(conn, map_id)
    t = m["terrain"]
    for k, v in list(t.items()):
        if v in ("breach", "patch"):
            t[k] = "hull"
    conn.execute("UPDATE maps SET terrain = ? WHERE id = ?", (json.dumps(t), map_id))
    conn.execute("DELETE FROM chests WHERE map_id = ? AND kind = 'breach'", (map_id,))
    d = m["dungeon"]
    d["space"] = _new_state()
    _save_info(conn, map_id, d)
    M._bump(conn, map_id)


# ---- the boarders and the breaches ----------------------------------------------------------------------

def board(conn, map_id, pods=2, rnd=None, log=None):
    """Voss boarding pods latch onto the airlocks: each manned gun shoots one down first. Returns who came aboard."""
    from .prison import ensure_creatures
    from .prison_monsters import SPACE_NAMES
    M = _maps()
    m, s = _state(conn, map_id)
    rnd = rnd or random.Random()
    log = log or (lambda text: _log(conn, m, text))
    wave = s.get("waves", 0)
    shot = min(pods, sum(_manned(conn, map_id, *g) for g in GUNS))
    landing = pods - shot
    lib = ensure_creatures(conn, m["campaign_id"], SPACE_NAMES)
    came = []
    spots = boarding_spots()
    for i in range(landing):
        crew = PODS[(wave + i) % len(PODS)] if pods <= 2 else PODS[i % len(PODS)]
        sx, sy = spots[(wave + i) % len(spots)]
        for name in crew:
            block, cid = lib[name]
            names, _ = M.add_monsters(conn, m, block, name, cid, 1, sx, sy)
            m = M.map_dict(M._map_row(conn, map_id))
            came += names
    d = m["dungeon"]
    d["space"] = dict(info(m) or s, waves=wave + 1)
    _save_info(conn, map_id, d)
    msg = f"BOARDING PODS! {pods} incoming"
    if shot:
        msg += f", the guns shoot down {shot}"
    msg += (f": {', '.join(came)} cut{'s' if len(came) == 1 else ''} in through the airlocks" if came else ": none of them get through")
    log(msg)
    M._bump(conn, map_id)
    return came


def open_breach(conn, map_id, rnd=None, log=None):
    """A hull breach blows open in the hold or the engine room. Returns its square (or None: nowhere left)."""
    from .chests import add_chest
    M = _maps()
    m, s = _state(conn, map_id)
    rnd = rnd or random.Random()
    log = log or (lambda text: _log(conn, m, text))
    t = m["terrain"]
    taken = {(r["x"], r["y"]) for r in conn.execute("SELECT x, y FROM chests WHERE map_id = ?", (map_id,))}
    spots = [p for p in breach_spots(t) if p not in taken]
    if not spots:
        return None
    x, y = rnd.choice(spots)
    t[f"{x},{y}"] = "breach"
    conn.execute("UPDATE maps SET terrain = ? WHERE id = ?", (json.dumps(t), map_id))
    add_chest(conn, map_id, "breach", x, y, None, False, "Hull breach", "placed", [], 1)
    log("HULL BREACH! The air screams out into space. Anyone within 10 ft of it: DC 13 Strength save or be pulled "
        "5 ft towards it (a creature pulled into it is blown out, the DM decides). Patch it to stop the ship slowing.")
    M._bump(conn, map_id)
    return (x, y)


def use(conn, m, r, ch):
    """A hero next to a breach taps Patch it (app/chests.py has checked they're next to it)."""
    return


def after_use(conn, m, r, ch):
    """The breach is patched (the chest marked open): the hole becomes a welded patch."""
    M = _maps()
    m = M.map_dict(M._map_row(conn, m["id"]))
    t = m["terrain"]
    t[f"{r['x']},{r['y']}"] = "patch"
    conn.execute("UPDATE maps SET terrain = ? WHERE id = ?", (json.dumps(t), m["id"]))
    _log(conn, m, f"{ch['name']} patches the hull breach")
    M._bump(conn, m["id"])


def round_begins(ctx):
    """combat.next_turn, a new round: the chase moves on (while a fight runs on the ship)."""
    conn = ctx.conn
    row = conn.execute("SELECT * FROM maps WHERE encounter_id = ? AND dungeon LIKE '%\"space\"%'", (ctx.enc["id"],)).fetchone()
    if row is None:
        return
    M = _maps()
    m = M.map_dict(row)
    s = info(m)
    if not s or s.get("outcome"):
        return
    map_id = m["id"]
    helm = _manned(conn, map_id, *HELM)
    holes = _open_breaches(conn, map_id)
    gap = max(0, min(MAX_GAP, s["gap"] + (-1 if helm else 1) + holes))
    s = dict(s, gap=gap, ticks=s["ticks"] + 1)
    d = m["dungeon"]
    d["space"] = s
    _save_info(conn, map_id, d)
    why = ("someone's at the helm" if helm else "nobody's at the helm") + (f", {holes} breach{'es' if holes != 1 else ''} slowing the ship" if holes else "")
    left = s["rounds"] - s["ticks"]
    if gap <= 0:
        decide(conn, map_id, "tail", "the chase")
        return
    if left <= 0:
        decide(conn, map_id, "planet", "the chase")
        return
    ctx.log("system", f"THE CHASE: Steven's shuttle is {gap} away ({why}). {left} round{'s' if left != 1 else ''} to {_planet()}.")
    rnd = random.Random()
    if s["ticks"] % WAVE_EVERY == 0:
        last = s["ticks"] + WAVE_EVERY >= s["rounds"]
        board(conn, map_id, 3 if last else 2, rnd, log=lambda text: ctx.log("system", text))
    if s["ticks"] % BREACH_EVERY == BREACH_EVERY // 2:
        open_breach(conn, map_id, rnd, log=lambda text: ctx.log("system", text))
    M._bump(conn, map_id)
