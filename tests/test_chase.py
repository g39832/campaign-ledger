"""2026-12-19: the hallway chase before Steven (app/chase_layout.py, app/chase.py). A maze; a broken hunter
robot drops from the ceiling behind the party; every hero moves, then it does (its turn plays itself);
shutters, pipes, cables, crates and thrown junk slow it down; it can't be destroyed; everyone behind the
blast door = they made it."""
import json
import random

import pytest

from app import chase as C
from app.chase_layout import DROP_X, SAFE_ROOM
from app.dungeon import generate, path_len
from tests.test_dice_map_players import joined  # noqa: F401  (fixture)


@pytest.mark.parametrize("seed", [1, 7, 42, 999, 31337, 5, 123456])
def test_the_maze_joins_up_and_has_its_controls(seed):
    g = generate("chase", seed, 1)
    assert g["cols"] == 37 and g["rows"] == 23 and g["theme"] == "chase"
    assert path_len(g["terrain"], g["start"], [SAFE_ROOM[0] + 1, 11], g["cols"], g["rows"]) >= 34
    kinds = [o["kind"] for o in g["objects"]]
    assert len(kinds) >= 9 and set(kinds) == set(C.KINDS)
    for o in g["objects"]:
        assert g["terrain"][f"{o['at'][0]},{o['at'][1]}"] == "bulkhead"  # on the wall
        assert g["terrain"][f"{o['hall'][0]},{o['hall'][1]}"] == "metal"  # working on the hall beside it
        assert abs(o["at"][0] - o["hall"][0]) + abs(o["at"][1] - o["hall"][1]) == 1
    assert "blastdoor" in g["terrain"].values() and "redlight" in g["terrain"].values()
    assert generate("chase", seed, 1)["terrain"] == g["terrain"], "the same seed, the same maze"


def _setup(api, joined):
    camp = joined["camp"]
    st = api.post(f"/api/campaigns/{camp['id']}/dungeons", {"theme": "chase"}, 201)
    mid = st["map"]["id"]
    api.post(f"/api/maps/{mid}/party-to-start", {})
    api.post(f"/api/campaigns/{camp['id']}/live-map", {"map_id": mid})
    return mid, api.get(f"/api/maps/{mid}")


def _heroes(s):
    return [t for t in s["tokens"] if t["kind"] in ("pc", "npc") and t.get("character_id")]


def _robot(s):
    return next(t for t in s["tokens"] if t["display"].startswith(C.ROBOT))


def _deep_square(s, col):
    """An open hall square at this column or past it, on the way from the start."""
    terr = s["map"]["terrain"]
    for x in range(col, col + 6):
        for y in range(1, 22):
            if terr.get(f"{x},{y}") == "metal" and path_len(terr, s["map"]["dungeon"]["start"], [x, y], 37, 23) is not None:
                return x, y
    raise AssertionError("no hall square")


def test_walking_in_drops_the_robot_and_starts_the_chase(api, joined):
    mid, s = _setup(api, joined)
    assert s["map"]["chase"]["dropped"] is False
    assert sum(1 for c in s["map"]["chests"] if c["kind"] in C.KINDS) >= 9
    assert not any(t["display"].startswith(C.ROBOT) for t in s["tokens"])
    h = _heroes(s)[0]
    x, y = _deep_square(s, DROP_X)
    s = api.post(f"/api/tokens/{h['id']}/move", {"x": x, "y": y, "free": True})
    ch = s["map"]["chase"]
    assert ch["dropped"] and ch["drop_id"] == 1 and ch["say"]["text"] == C.DROP_LINE and ch["on"]
    r = _robot(s)
    enc = api.get(f"/api/encounters/{s['map']['encounter_id']}")
    assert enc["encounter"]["status"] == "active"
    order = [c["name"] for c in enc["combatants"]]
    assert order[-1].startswith(C.ROBOT) and {"Aria", "Bram"} <= set(order)  # it goes last
    assert enc["encounter"]["current_id"] != next(c["id"] for c in enc["combatants"] if c["name"].startswith(C.ROBOT))
    # it fell behind them, not on top of them
    for t in _heroes(s):
        assert max(abs(t["x"] - r["x"]), abs(t["y"] - r["y"])) >= 2
    # players see it in their state (how close it is)
    st = joined["pa"].get("/api/play/state")
    ch = st["map"]["map"]["chase"]
    assert ch["dropped"] and ch["near"] is not None and ch["mine"] is not None


def test_the_robot_moves_after_every_hero_and_grabs_who_it_reaches(api, joined):
    mid, s = _setup(api, joined)
    api.post(f"/api/maps/{mid}/chase", {"action": "drop"})
    s = api.get(f"/api/maps/{mid}")
    eid = s["map"]["encounter_id"]
    before = _robot(s)
    enc = api.get(f"/api/encounters/{eid}")
    heroes = [c for c in enc["combatants"] if not c["name"].startswith(C.ROBOT)]
    for _ in heroes:  # each hero ends their turn: after the last one, the robot moves by itself
        enc = api.post(f"/api/encounters/{eid}/next", {})
    e = enc["encounter"]
    assert e["round"] == 2 and not next(c for c in enc["combatants"] if c["id"] == e["current_id"])["name"].startswith(C.ROBOT)
    log = " ".join(x["message"] for x in enc["log"])
    s = api.get(f"/api/maps/{mid}")
    ch = s["map"]["chase"]
    assert ch["path"] and ch["path"]["n"] == 1 and ch["say"]["n"] == 2
    after = _robot(s)
    assert ch["path"]["cells"][0] == [before["x"], before["y"]] and ch["path"]["cells"][-1] == [after["x"], after["y"]]
    for a, b in zip(ch["path"]["cells"], ch["path"]["cells"][1:]):  # square by square, never through a wall
        assert max(abs(a[0] - b[0]), abs(a[1] - b[1])) == 1
        assert s["map"]["terrain"][f"{b[0]},{b[1]}"] not in ("bulkhead", "redlight")
    assert "malfunction roll" in log.lower() and C.ROBOT + ": \"" in log


def test_slowdowns_shutters_cables_and_reboot(app, api, joined):
    mid, s = _setup(api, joined)
    api.post(f"/api/maps/{mid}/chase", {"action": "drop"})
    from app.combat import Ctx
    from app.db import get_db
    from app.maps import _map_row, map_dict
    with app.app_context():
        conn = get_db()
        m = map_dict(_map_row(conn, mid))
        st = C.info(m)
        ctx = Ctx(conn, m["encounter_id"])
        robot = ctx.combatant(st["robot"])
        tok = conn.execute("SELECT * FROM map_tokens WHERE combatant_id = ?", (robot["id"],)).fetchone()
        here = (int(tok["x"]), int(tok["y"]))
        # a shutter on its way: it tears it open and stops there
        heroes = C._heroes(conn, m)
        route = C._route(m, here, {(int(heroes[0]["x"]) + 1, int(heroes[0]["y"]))} | {(int(h["x"]) + dx, int(h["y"]) + dy) for h in heroes
                                                                                         for dx in (-1, 0, 1) for dy in (-1, 0, 1)},
                         {(int(h["x"]), int(h["y"])) for h in heroes})
        assert route and len(route) >= 2
        block = route[1]
        m["terrain"][f"{block[0]},{block[1]}"] = "sealed"
        lines = []
        path = C._walk(conn, ctx, m, dict(st), tok, here, 8, lines)
        assert path == route[:1] and m["terrain"][f"{block[0]},{block[1]}"] == "rubble" and "pulls it open" in " ".join(lines)
        # live cables: it stops dead in them
        m["terrain"][f"{block[0]},{block[1]}"] = "cable"
        st2 = dict(st, traps={f"{block[0]},{block[1]}": "cables"})
        lines = []
        path = C._walk(conn, ctx, m, st2, tok, here, 8, lines)
        assert path == route[:2] and not st2["traps"] and "stops dead" in " ".join(lines)
        # 0 HP: it reboots at full and loses its next move
        from app.combat import apply_hp
        apply_hp(ctx, robot["id"], {"op": "damage", "amount": 999}, "test")
        robot = ctx.combatant(robot["id"])
        assert robot["hp"] == robot["max_hp"] and robot["status"] == "ok"
        assert C.info(map_dict(_map_row(conn, mid)))["stall"] == 1
        conn.commit()


def test_using_controls_and_throwing_junk(app, api, joined):
    mid, s = _setup(api, joined)
    api.post(f"/api/maps/{mid}/chase", {"action": "drop"})
    s = api.get(f"/api/maps/{mid}")
    pa = joined["pa"]
    me = next(t for t in _heroes(s) if t["character_id"] == joined["a"]["id"])
    pipe = next(c for c in s["map"]["chests"] if c["kind"] == "pipe")
    # stand on the hall square the pipe works on (DM free move)
    spot = s["map"]["dungeon"]["chase"]["objects"][str(pipe["id"])]["hall"]
    s = api.post(f"/api/tokens/{me['id']}/move", {"x": spot[0], "y": spot[1], "free": True})
    me = next(t for t in _heroes(s) if t["character_id"] == joined["a"]["id"])
    eid = s["map"]["encounter_id"]
    enc = api.get(f"/api/encounters/{eid}")
    aria = next(c for c in enc["combatants"] if c["name"] == "Aria")
    api.post(f"/api/encounters/{eid}/set-turn", {"combatant_id": aria["id"]})
    pa.post(f"/api/play/chests/{pipe['id']}/open", {})
    s = api.get(f"/api/maps/{mid}")
    assert "coolant" in s["map"]["terrain"].values()
    assert next(c for c in s["map"]["chests"] if c["id"] == pipe["id"])["opened"]
    pa.post(f"/api/play/chests/{pipe['id']}/open", {}, 409)  # once only
    # throwing junk: too far away is refused; close enough it rolls (on the next hero turn)
    r = _robot(s)
    api.post(f"/api/encounters/{eid}/set-turn", {"combatant_id": aria["id"]})
    far = max(abs(r["x"] - me["x"]), abs(r["y"] - me["y"])) > 6
    if far:
        pa.post("/api/play/chase/throw", {}, 403)
        x, y = _near_free(api.get(f"/api/maps/{mid}"), r)
        api.post(f"/api/tokens/{me['id']}/move", {"x": x, "y": y, "free": True})
    random.seed(1)
    out = pa.post("/api/play/chase/throw", {})
    assert "total" in out and ("slower" in out["text"] or "notice" in out["text"] or "loses its next move" in out["text"])


def _near_free(s, r):
    taken = {(t["x"], t["y"]) for t in s["tokens"]}
    for d in range(1, 5):
        for dx in range(-d, d + 1):
            for dy in range(-d, d + 1):
                p = (int(r["x"]) + dx, int(r["y"]) + dy)
                if p not in taken and s["map"]["terrain"].get(f"{p[0]},{p[1]}") in ("metal", "grate", "coolant", "rubble", "cable"):
                    return p
    raise AssertionError


def test_everyone_behind_the_blast_door_ends_it(api, joined):
    mid, s = _setup(api, joined)
    api.post(f"/api/maps/{mid}/chase", {"action": "drop"})
    s = api.get(f"/api/maps/{mid}")
    eid = s["map"]["encounter_id"]
    x0, y0, x1, y1 = SAFE_ROOM
    spots = [(x0 + 1, y0 + 1), (x0 + 1, y0 + 3)]
    for t, (x, y) in zip(_heroes(s), spots):
        s = api.post(f"/api/tokens/{t['id']}/move", {"x": x, "y": y, "free": True})
    ch = s["map"]["chase"]
    assert ch["outcome"] == "escaped" and ch["safe"] == 2
    assert not any(t["display"].startswith(C.ROBOT) for t in s["tokens"])
    assert api.get(f"/api/encounters/{eid}")["encounter"]["status"] == "ended"
    # the DM's undo: back to the start, controls unused, the robot gone
    s = api.post(f"/api/maps/{mid}/chase", {"action": "reset"})
    ch = s["map"]["chase"]
    assert not ch["dropped"] and ch["outcome"] is None and ch["used"] == 0
    # and it can drop again
    s = api.post(f"/api/maps/{mid}/chase", {"action": "drop"})
    assert s["map"]["chase"]["dropped"] and s["map"]["chase"]["drop_id"] == 2


def test_heroes_move_at_most_20_ft_in_the_chase_even_dashing(app, api, joined):
    from app.db import get_db
    from app.movement import turn_info
    mid, s = _setup(api, joined)
    api.post(f"/api/maps/{mid}/chase", {"action": "drop"})
    s = api.get(f"/api/maps/{mid}")
    enc = api.get(f"/api/encounters/{s['map']['encounter_id']}")
    cur = enc["encounter"]["current_id"]
    with app.app_context():
        info = turn_info(get_db(), cur)
        assert info["speed"] == C.HERO_FT and info["left"] == C.HERO_FT
        conn = get_db()
        conn.execute("UPDATE combatants SET moved = ? WHERE id = ?", (json.dumps({"round": enc["encounter"]["round"], "dash": True}), cur))
        assert turn_info(conn, cur)["left"] == C.HERO_FT  # Dash doesn't help in the halls
