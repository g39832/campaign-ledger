"""2026-12-06: Reckless attack has its price now: once Gnocchi uses it, attacks against her have
advantage until her next turn starts (every enemy turn in the rest of the round). Frenzy, a row with
one extra move, gets a one-turn cooldown on her sheet (cooldown 1 = she skips it on her next turn)."""
from app.rules import attack_mode
from tests.test_dice_map_players import battlemap, joined  # noqa: F401  (fixtures)

ROWS = [{"name": "Pasta", "bonus": "+2", "damage": "2d20 + 15"},
        {"name": "Reckless attack", "bonus": "", "damage": "", "hit_bonus": 2, "cooldown": 1},
        {"name": "Frenzy", "bonus": "", "damage": "", "extra_moves": 1, "cooldown": 1}]


def _me(api, eid, name="Aria"):
    return next(c for c in api.get(f"/api/encounters/{eid}")["combatants"] if c["name"] == name)


def _open(c):
    return [x for x in c["conditions"] if x["name"] == "Reckless (open)" and not x.get("expired")]


def test_reckless_leaves_her_open_until_her_next_turn(api, battlemap):
    aria = api.get(f"/api/characters/{battlemap['a']['id']}")["character"]
    api.set_char(aria, attacks=ROWS)
    eid = battlemap["eid"]
    by = {c["name"]: c for c in api.post(f"/api/encounters/{eid}/start")["combatants"]}
    me = by["Aria"]["id"]
    api.post(f"/api/encounters/{eid}/set-turn", {"combatant_id": me})
    assert attack_mode([], _me(api, eid)["conditions"])[0] == "normal"
    st = api.post(f"/api/combatants/{me}/surge", {"index": 1})
    assert any("attacks against them have advantage" in e["message"] for e in st["log"])
    assert _open(_me(api, eid)) and attack_mode([], _me(api, eid)["conditions"])[0] == "advantage"
    api.post(f"/api/combatants/{me}/surge", {"index": 2})  # Frenzy on the same turn keeps her open
    assert _open(_me(api, eid))
    # her turn ends: the +2 is gone, but she is still open through everyone else's turns
    order = [c["id"] for c in api.get(f"/api/encounters/{eid}")["combatants"]]
    for _ in range(len(order) - 1):
        api.post(f"/api/encounters/{eid}/next")
        c = _me(api, eid)
        assert _open(c), "open for the enemies' turns"
        assert not any(x["name"] == "Reckless attack" and not x.get("cooldown") and not x.get("expired") for x in c["conditions"])
    # back to her: the opening is over
    api.post(f"/api/encounters/{eid}/next")
    assert api.get(f"/api/encounters/{eid}")["encounter"]["current_id"] == me
    assert not _open(_me(api, eid)) and attack_mode([], _me(api, eid)["conditions"])[0] == "normal"


def test_frenzy_cooldown_one_turn(api, battlemap):
    aria = api.get(f"/api/characters/{battlemap['a']['id']}")["character"]
    api.set_char(aria, attacks=ROWS)
    eid = battlemap["eid"]
    by = {c["name"]: c for c in api.post(f"/api/encounters/{eid}/start")["combatants"]}
    me = by["Aria"]["id"]
    n = len(by)
    api.post(f"/api/encounters/{eid}/set-turn", {"combatant_id": me})
    api.post(f"/api/combatants/{me}/surge", {"index": 2})
    assert not _open(_me(api, eid)), "Frenzy doesn't leave her open"
    for _ in range(n):
        api.post(f"/api/encounters/{eid}/next")
    err = api.post(f"/api/combatants/{me}/surge", {"index": 2}, expect=400)
    assert "recharging" in err["error"], "her very next turn: not yet"
    for _ in range(n):
        api.post(f"/api/encounters/{eid}/next")
    api.post(f"/api/combatants/{me}/surge", {"index": 2})  # the turn after: ready again
