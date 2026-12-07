"""The space chase (app/space_layout.py, app/space.py): one ship, the helm, the guns, boarders and breaches,
ending on the giant planet either way."""
import re
from pathlib import Path

import pytest

from app import space as SPACE
from app.dungeon import generate, path_len
from app.maps import BLOCKING
from app.space_layout import AIRLOCKS, GUNS, HELM, boarding_spots
from tests.test_dice_map_players import joined  # noqa: F401  (fixture)

NEW_BLOCKS = {"deck", "hatch", "airlock", "void", "hull", "viewport", "helm", "gunseat", "engine", "cargo", "berth"}


@pytest.mark.parametrize("seed", [1, 7, 42, 999])
def test_the_ship_joins_up_and_uses_the_space_blocks(seed):
    g = generate("space", seed, 1)
    t = g["terrain"]
    assert NEW_BLOCKS <= set(t.values())
    assert g["exit"] is None, "one level: no way down"
    for goal in [(HELM[0] - 1, HELM[1])] + boarding_spots():
        assert path_len(t, g["start"], goal, g["cols"], g["rows"]) is not None
    assert t["%d,%d" % HELM] == "helm" and all(t["%d,%d" % a] == "airlock" for a in AIRLOCKS)
    assert all(t["%d,%d" % gun] == "gunseat" for gun in GUNS)


def test_every_new_block_has_a_look_on_the_map():
    js = (Path(__file__).resolve().parents[1] / "app/static/js/mapview.js").read_text(encoding="utf-8")
    for k in NEW_BLOCKS | {"breach", "patch"}:
        assert re.search(r"\b" + k + r": \{ fill: \"#[0-9a-f]{6}\", label: \"[^\"]+\", space: true", js), k


def _ship(api, joined, fog=False):
    camp, a = joined["camp"], joined["a"]
    st = api.post(f"/api/campaigns/{camp['id']}/dungeons", {"theme": "space"}, 201)
    mid = st["map"]["id"]
    api.post(f"/api/campaigns/{camp['id']}/live-map", {"map_id": mid})
    if not fog:
        api.patch(f"/api/maps/{mid}", {"changes": {"fog_enabled": {"from": True, "to": False}}})
    s = api.get(f"/api/maps/{mid}")
    tok = next((t for t in s["tokens"] if t.get("character_id") == a["id"]), None)
    if tok is None:
        s = api.post(f"/api/maps/{mid}/tokens", {"character_id": a["id"], "x": 11, "y": 13}, 201)
        tok = next(t for t in s["tokens"] if t.get("character_id") == a["id"])
    return mid, s, tok


def _stand(api, tok, x, y):
    api.post(f"/api/tokens/{tok['id']}/move", {"x": x, "y": y, "free": True})


def test_the_ship_is_stocked_with_crew_papers_and_no_healing(api, joined):
    mid, s, tok = _ship(api, joined)
    enemies = [t for t in s["tokens"] if t["kind"] == "enemy"]
    assert len(enemies) == 3 and all(t["combatant_hidden"] for t in enemies)
    kinds = [c["kind"] for c in s["map"]["chests"]]
    assert kinds.count("papers") == 2 and "medical" not in kinds and "lab" not in kinds
    for c in s["map"]["chests"]:
        assert s["map"]["terrain"][f"{c['x']},{c['y']}"] not in BLOCKING
    sp = s["map"]["space"]
    assert sp["gap"] == SPACE.START_GAP and sp["outcome"] is None and sp["rounds_left"] == SPACE.CHASE_ROUNDS
    assert not sp["on"] and not sp["helm"]


def _start(api, mid):
    """Start the fight the map is running now (walking onto the bridge sets off the crew there: a new fight)."""
    eid = api.get(f"/api/maps/{mid}")["map"]["encounter_id"]
    api.post(f"/api/encounters/{eid}/start", {})
    return eid


def _round(api, eid):
    """Next until a new round starts."""
    enc = api.get(f"/api/encounters/{eid}")
    r0 = (enc.get("encounter") or enc)["round"]
    for _ in range(100):
        enc = api.post(f"/api/encounters/{eid}/next", {})
        if (enc.get("encounter") or enc)["round"] != r0:
            return


def test_holding_the_helm_closes_the_gap_and_ends_right_on_his_tail(api, joined, monkeypatch):
    monkeypatch.setattr(SPACE, "BREACH_EVERY", 100)  # no breaches slowing the ship in this one
    pa = joined["pa"]
    mid, s, tok = _ship(api, joined)
    _stand(api, tok, HELM[0] - 1, HELM[1])
    assert api.get(f"/api/maps/{mid}")["map"]["space"]["helm"]
    eid = _start(api, mid)
    for n in range(1, SPACE.START_GAP):
        _round(api, eid)
        sp = api.get(f"/api/maps/{mid}")["map"]["space"]
        assert sp["gap"] == SPACE.START_GAP - n and sp["outcome"] is None
    _round(api, eid)
    sp = api.get(f"/api/maps/{mid}")["map"]["space"]
    assert sp["outcome"] == "tail"
    assert any(h["title"] == "Right on his tail" for h in pa.get("/api/play/state")["handouts"])
    api.post(f"/api/maps/{mid}/space", {"action": "planet"}, 409)


def test_nobody_at_the_helm_and_the_planet_comes_first(api, joined, monkeypatch):
    monkeypatch.setattr(SPACE, "CHASE_ROUNDS", 3)
    mid, s, tok = _ship(api, joined)
    eid = _start(api, mid)
    _round(api, eid)
    assert api.get(f"/api/maps/{mid}")["map"]["space"]["gap"] == SPACE.START_GAP + 1
    _round(api, eid)
    _round(api, eid)
    sp = api.get(f"/api/maps/{mid}")["map"]["space"]
    assert sp["outcome"] == "planet"
    assert any(h["title"] == "Lost in the clouds" for h in joined["pa"].get("/api/play/state")["handouts"])


def test_boarders_join_the_fight_and_a_manned_gun_shoots_a_pod_down(api, joined):
    mid, s, tok = _ship(api, joined)
    eid = _start(api, mid)
    before = len([t for t in s["tokens"] if t["kind"] == "enemy"])
    st = api.post(f"/api/maps/{mid}/space", {"action": "board"})
    assert len([t for t in st["tokens"] if t["kind"] == "enemy"]) == before + 4, "two pods, two boarders each"
    _stand(api, tok, GUNS[0][0], GUNS[0][1] + 1)
    st = api.post(f"/api/maps/{mid}/space", {"action": "board"})
    assert len([t for t in st["tokens"] if t["kind"] == "enemy"]) == before + 6, "the gun shot one pod down"
    enc = api.get(f"/api/encounters/{eid}")
    names = [c["name"] for c in (enc.get("combatants") or enc.get("encounter", {}).get("combatants") or [])]
    assert not names or any(n.startswith("Voss Hull Crawler") for n in names)


def test_a_breach_slows_the_ship_until_a_hero_patches_it(api, joined):
    pa = joined["pa"]
    mid, s, tok = _ship(api, joined)
    st = api.post(f"/api/maps/{mid}/space", {"action": "breach"})
    br = next(c for c in st["map"]["chests"] if c["kind"] == "breach")
    assert st["map"]["terrain"][f"{br['x']},{br['y']}"] == "breach" and st["map"]["space"]["breaches"] == 1
    _stand(api, tok, HELM[0] - 1, HELM[1])
    eid = _start(api, mid)
    _round(api, eid)
    assert api.get(f"/api/maps/{mid}")["map"]["space"]["gap"] == SPACE.START_GAP, "helm -1, breach +1"
    api.post(f"/api/encounters/{eid}/end", {})  # (in a fight you'd patch it on your turn, as an action)
    _stand(api, tok, 11, 13)
    pa.post(f"/api/play/chests/{br['id']}/open", {}, 403)  # too far away
    _stand(api, tok, br["x"], br["y"] + (1 if br["y"] < 13 else -1))
    pa.post(f"/api/play/chests/{br['id']}/open", {})
    st = api.get(f"/api/maps/{mid}")
    assert st["map"]["terrain"][f"{br['x']},{br['y']}"] == "patch" and st["map"]["space"]["breaches"] == 0
    st = api.post(f"/api/maps/{mid}/space", {"action": "reset"})
    assert "patch" not in st["map"]["terrain"].values() and not any(c["kind"] == "breach" for c in st["map"]["chests"])
    assert st["map"]["space"]["gap"] == SPACE.START_GAP


def test_the_dm_moves_the_gap_by_hand(api, joined):
    mid, s, tok = _ship(api, joined)
    for _ in range(2):
        api.post(f"/api/maps/{mid}/space", {"action": "further"})
    assert api.get(f"/api/maps/{mid}")["map"]["space"]["gap"] == SPACE.START_GAP + 2
    for _ in range(SPACE.START_GAP + 2):
        api.post(f"/api/maps/{mid}/space", {"action": "closer"})
    assert api.get(f"/api/maps/{mid}")["map"]["space"]["outcome"] == "tail"


def test_the_new_enemies_are_in_the_book_and_have_tactics():
    from app.monster_book import BY_NAME
    from app.prison_monsters import SPACE_NAMES, TACTICS
    assert all(n in BY_NAME and n in TACTICS for n in SPACE_NAMES)


def test_the_dm_cant_add_a_breach_from_the_chest_list(api):
    kinds = [k["key"] for k in api.get("/api/chest-kinds")["kinds"]]
    assert "breach" not in kinds
