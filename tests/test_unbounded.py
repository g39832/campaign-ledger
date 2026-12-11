"""2026-12-11: after the Steven event the party goes to the Unbounded. Two maps (app/unbounded_layout.py,
app/unbounded.py): the training grounds (training waves in the sparring ring, XP for beating each one
the first time) and the battle for Steven's stronghold (the Unbounded line and its warriors, the clash
with the Voss front line, the execution units in the yard, Steven in his war room)."""
import re
from pathlib import Path

import pytest

from app import unbounded as U
from app.dungeon import generate, path_len
from app.maps import BLOCKING
from app.unbounded_layout import CAMP_SOLID, RING, WAR, YARD
from tests.test_dice_map_players import joined  # noqa: F401  (fixture)


@pytest.mark.parametrize("seed", [1, 7, 42, 999, 31337])
def test_both_maps_join_up(seed):
    t = generate("training", seed, 1)
    names = [r["name"] for r in t["rooms"]]
    assert names[0] == "Unbounded camp gate" and "Sparring ring" in names and "Seraphine's platform" in names
    assert {"banner", "weaponrack", "target", "tent", "fence"} <= set(t["terrain"].values())
    for r in t["rooms"]:  # every part of the camp can be walked to from the gate
        x0, y0, x1, y1 = r["box"]
        open_sq = [(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1) if t["terrain"][f"{x},{y}"] not in BLOCKING]
        assert any(path_len(t["terrain"], t["start"], p, t["cols"], t["rows"]) is not None for p in open_sq[:12]), r["name"]
    s = generate("stronghold", seed, 1)
    assert [r["name"] for r in s["rooms"]] == ["The Unbounded line", "The battlefront", "Execution yard", "Steven's war room"]
    assert s["rooms"][-1]["kind"] == "boss" and s["exit"] is None
    assert {"trench", "crater", "barricade", "gallows", "blastdoor", "dais"} <= set(s["terrain"].values())
    for goal in ((YARD[0] + 1, 13), (WAR[0] + 1, 13), (48, 13)):
        assert path_len(s["terrain"], s["start"], goal, s["cols"], s["rows"]) is not None


def test_every_new_block_has_a_look_and_blocks_where_it_should():
    js = (Path(__file__).resolve().parents[1] / "app/static/js/mapview.js").read_text(encoding="utf-8")
    for k in CAMP_SOLID | {"trench", "crater", "dais"}:
        assert re.search(r"\b" + k + r": \{ fill: \"#[0-9a-f]{6}\", label: \"[^\"]+\"[^}]*camp: true", js), k
    assert CAMP_SOLID <= BLOCKING and "trench" not in BLOCKING and "crater" not in BLOCKING


def _map(api, joined, theme):
    camp, a, b = joined["camp"], joined["a"], joined["b"]
    st = api.post(f"/api/campaigns/{camp['id']}/dungeons", {"theme": theme}, 201)
    mid = st["map"]["id"]
    api.post(f"/api/maps/{mid}/party-to-start", {})
    return mid, api.get(f"/api/maps/{mid}")


def test_the_stronghold_has_allies_the_front_the_units_and_steven(api, joined):
    mid, s = _map(api, joined, "stronghold")
    by = {}
    for t in s["tokens"]:
        base = re.sub(r" \d+$", "", t["display"])
        by.setdefault(base, []).append(t)
    allies = by["Unbounded Warrior"]
    assert len(allies) == 3 and all(t["kind"] == "npc" and not t["combatant_hidden"] for t in allies)
    assert len(by["Voss Front Trooper"]) == 4 and len(by["Voss War Drone"]) == 1 and len(by["Voss Execution Unit"]) == 3
    assert len(by["Steven Voss"]) == 1
    for name in ("Voss Front Trooper", "Voss War Drone", "Voss Execution Unit", "Steven Voss"):
        assert all(t["kind"] == "enemy" and t["combatant_hidden"] for t in by[name]), name
    steven = by["Steven Voss"][0]
    assert WAR[0] <= steven["x"] <= WAR[2] and WAR[1] <= steven["y"] <= WAR[3]
    for t in by["Voss Execution Unit"]:
        assert YARD[0] <= t["x"] <= YARD[2] and YARD[1] <= t["y"] <= YARD[3]


def test_allies_join_the_fight_with_the_front(api, app, joined):
    mid, s = _map(api, joined, "stronghold")
    from app.db import get_db
    from app.dungeon_maps import _is_hero, _live_foes, _start_fight
    from app.maps import _map_row, map_dict
    with app.app_context():
        conn = get_db()
        m = map_dict(_map_row(conn, mid))
        front = [f for f in _live_foes(conn, m) if f["name"].startswith("Voss Front Trooper")]
        heroes = [t for t in conn.execute("SELECT * FROM map_tokens WHERE map_id = ?", (mid,)).fetchall() if _is_hero(conn, t)]
        fight = _start_fight(conn, m, front, heroes, "The battlefront", "Aria", "Aria sees the Voss line")
        conn.commit()
    names = [c["name"] for c in api.get(f"/api/encounters/{fight['eid']}")["combatants"]]
    assert sum(n.startswith("Unbounded Warrior") for n in names) == 3, names
    assert sum(n.startswith("Voss Front Trooper") for n in names) == 4
    assert "Aria" in names and not any(n.startswith("Voss Execution Unit") or n == "Steven Voss" for n in names)


def _down(api, eid, name_start):
    for c in api.get(f"/api/encounters/{eid}")["combatants"]:
        if c["name"].startswith(name_start) and c["hp"] > 0:
            api.post(f"/api/combatants/{c['id']}/hp", {"op": "damage", "amount": c["hp"] + 50})


def test_training_waves_fight_and_give_xp_once(api, joined):
    mid, s = _map(api, joined, "training")
    assert not [t for t in s["tokens"] if t["kind"] == "enemy"], "the camp starts with nobody to fight"
    arena = s["map"]["arena"]
    assert [w["name"] for w in arena["waves"]][0] == "Recruits" and len(arena["waves"]) == 6
    assert arena["waves"][4]["name"].startswith("Final test") and arena["waves"][5]["name"] == "The Moonpetal siblings: Zephyra and Orion"
    st = api.post(f"/api/maps/{mid}/arena", {"action": "wave", "wave": 1})
    f = st["map"]["dungeon"]["fight"]
    assert f["room"] == "Sparring ring" and len(f["foes"]) == 3 and set(f["heroes"]) == {"Aria", "Bram"}
    foes = [t for t in st["tokens"] if t["kind"] == "enemy"]
    assert all(RING[0] <= t["x"] <= RING[2] and RING[1] <= t["y"] <= RING[3] for t in foes)
    assert st["map"]["arena"]["wave"] == 1 and st["map"]["arena"]["left"] == 3
    r = api.post(f"/api/maps/{mid}/arena", {"action": "wave", "wave": 2}, 400)
    assert "still in the ring" in r["error"]
    api.post(f"/api/maps/{mid}/room-fight", {"action": "start"})
    _down(api, f["eid"], "Unbounded Recruit")
    st = api.get(f"/api/maps/{mid}")
    a = st["map"]["arena"]
    assert a["wave"] == 0 and a["waves"][0]["cleared"] and a["last"]["xp"] == 150
    assert not [t for t in st["tokens"] if t["kind"] == "enemy"], "the beaten recruits leave the ring"
    xp = {c["name"]: c["xp"] for c in api.get(f"/api/campaigns/{joined['camp']['id']}/characters")["characters"]}
    assert xp["Aria"] == 150 and xp["Bram"] == 150
    assert any(h["title"] == "Training: wave 1 beaten" for h in joined["pa"].get("/api/play/state")["handouts"])
    log = " ".join(e["message"] for e in api.get(f"/api/encounters/{f['eid']}")["log"])
    assert "Training wave 1 (Recruits) beaten! +150 XP each" in log and "eager recruits" in log
    # again: practice, no new XP
    api.post(f"/api/encounters/{f['eid']}/end", {})
    st = api.post(f"/api/maps/{mid}/arena", {"action": "wave", "wave": 1})
    eid2 = st["map"]["dungeon"]["fight"]["eid"]
    api.post(f"/api/maps/{mid}/room-fight", {"action": "start"})
    _down(api, eid2, "Unbounded Recruit")
    xp = {c["name"]: c["xp"] for c in api.get(f"/api/campaigns/{joined['camp']['id']}/characters")["characters"]}
    assert xp["Aria"] == 150
    assert api.get(f"/api/maps/{mid}")["map"]["arena"]["last"]["xp"] == 0


def test_call_off_and_the_final_test(api, joined):
    mid, s = _map(api, joined, "training")
    st = api.post(f"/api/maps/{mid}/arena", {"action": "wave", "wave": 5})
    names = st["map"]["dungeon"]["fight"]["foes"]
    assert any(n.startswith("Captured Execution Unit") for n in names)
    st = api.post(f"/api/maps/{mid}/arena", {"action": "stop"})
    assert st["map"]["arena"]["wave"] == 0 and not [t for t in st["tokens"] if t["kind"] == "enemy"]
    assert not st["map"]["arena"]["waves"][4]["cleared"]
    api.post(f"/api/maps/{mid}/arena", {"action": "wave", "wave": 9}, 400)


def test_waves_need_the_party_and_only_work_on_the_training_grounds(api, joined):
    camp = joined["camp"]
    mid = api.post(f"/api/campaigns/{camp['id']}/dungeons", {"theme": "training"}, 201)["map"]["id"]
    for t in api.get(f"/api/maps/{mid}")["tokens"]:
        api.delete(f"/api/tokens/{t['id']}")
    r = api.post(f"/api/maps/{mid}/arena", {"action": "wave", "wave": 1}, 400)
    assert "party" in r["error"]
    other, _ = _map(api, joined, "stronghold")
    assert api.get(f"/api/maps/{other}")["map"]["arena"] is None
    api.post(f"/api/maps/{other}/arena", {"action": "wave", "wave": 1}, 400)


def test_new_layout_restocks_the_stronghold(api, joined):
    mid, s = _map(api, joined, "stronghold")
    st = api.post(f"/api/maps/{mid}/reroll", {})
    kinds = [re.sub(r" \d+$", "", t["display"]) for t in st["tokens"]]
    assert kinds.count("Unbounded Warrior") == 3 and kinds.count("Voss Execution Unit") == 3 and kinds.count("Steven Voss") == 1


def test_the_siblings_come_in_as_the_last_wave_without_touching_their_sheets(api, joined):
    camp = joined["camp"]
    zep = api.character(camp["id"], name="Zephyra Moonpetal", kind="npc", max_hp=108)
    mid, s = _map(api, joined, "training")
    assert not [t for t in s["tokens"] if t["kind"] == "npc"], "they aren't on the party's side"
    st = api.post(f"/api/maps/{mid}/arena", {"action": "wave", "wave": 6})
    f = st["map"]["dungeon"]["fight"]
    assert sorted(f["foes"]) == ["Orion Moonpetal (sparring)", "Zephyra Moonpetal (sparring)"]
    combatants = {c["name"]: c for c in api.get(f"/api/encounters/{f['eid']}")["combatants"]}
    assert combatants["Zephyra Moonpetal (sparring)"]["max_hp"] == 108 and combatants["Orion Moonpetal (sparring)"]["max_hp"] == 150
    assert combatants["Orion Moonpetal (sparring)"]["ac"] == 18
    from app.monster_book import BY_NAME
    for n in ("Zephyra Moonpetal (sparring)", "Orion Moonpetal (sparring)"):
        hits = re.findall(r"[+-]\d+ to hit", BY_NAME[n]["attacks"])
        assert hits and set(hits) == {"+3 to hit"}, n  # NPCs: every attack at +3
    api.post(f"/api/maps/{mid}/room-fight", {"action": "start"})
    _down(api, f["eid"], "Zephyra Moonpetal (sparring)")
    _down(api, f["eid"], "Orion Moonpetal (sparring)")
    a = api.get(f"/api/maps/{mid}")["map"]["arena"]
    assert a["waves"][5]["cleared"] and a["last"]["xp"] == 2000
    real = next(c for c in api.get(f"/api/campaigns/{camp['id']}/characters")["characters"] if c["id"] == zep["id"])
    assert real["current_hp"] == 108, "the real Zephyra isn't hurt"
