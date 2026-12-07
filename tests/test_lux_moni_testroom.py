"""2026-12-07: Lux's Sun Hawk (a summon whose Flame Strike is a 10 ft area with a Dex save, run from
his phone on the hawk's turn, gone when Lux drops), Holy Arsenal (+4 AC, +2d8 damage, a Con save
or Blinded), Moni's Grappler feat (advantage on whoever she's holding), and the test battle room
(a practice fight that puts everyone back afterwards)."""
from app import dice
from tests.test_clone_parry import setup
from tests.test_dice_map_players import battlemap, joined, tok  # noqa: F401  (fixtures)
from tests.test_spells import Loaded

HAWK = "Talons +6 to hit 1d8+3 slashing\nFlame Strike: 3d6+3d6 fire, Dex save DC 14, 10 ft radius, range 60, 3 turn cooldown"
SUN_HAWK = {"name": "Sun Hawk", "effect": "buff", "level": 0, "summon": "Sun Hawk", "leaves_when_down": True}
ARSENAL = {"name": "Holy Arsenal", "effect": "buff", "level": 1, "ac": 4, "dmg_mod": "2d8", "condition": "Holy Arsenal",
           "backlash": "con", "cooldown": 3}


def hawk_fight(api, bm):
    eid, by = setup(api, bm)
    api.post("/api/creatures", {"name": "Sun Hawk", "max_hp": 30, "ac": 15, "speed": "40 ft., fly 40 ft.", "attacks": HAWK}, 201)
    aria = api.get(f"/api/characters/{bm['a']['id']}")["character"]
    api.set_char(aria, spells=[SUN_HAWK, ARSENAL], spellcasting_ability="wis")
    api.patch(f"/api/maps/{bm['mid']}", {"changes": {"cols": {"to": 20}}})
    api.post(f"/api/campaigns/{bm['camp']['id']}/live-map", {"map_id": bm["mid"]})
    api.post(f"/api/encounters/{eid}/start")
    api.post(f"/api/encounters/{eid}/set-turn", {"combatant_id": by["Aria"]["id"]})
    return eid, by


def test_sun_hawk_flame_strike_from_the_phone(api, battlemap, monkeypatch):
    loaded = Loaded()
    monkeypatch.setattr(dice, "_rng", loaded)
    eid, by = hawk_fight(api, battlemap)
    pa = battlemap["pa"]
    st = api.post(f"/api/encounters/{eid}/cast", {"caster_id": by["Aria"]["id"], "spell": 0, "targets": []})
    hawk = next(c for c in st["combatants"] if c["name"] == "Sun Hawk")
    assert hawk["statblock"]["leaves_when_down"] and hawk["ac"] == 15 and hawk["hp"] == 30
    m = api.get(f"/api/maps/{battlemap['mid']}")
    api.post(f"/api/tokens/{tok(m, 'Sun Hawk')['id']}/move", {"x": 4, "y": 3, "free": True})
    api.post(f"/api/tokens/{tok(m, 'Bandit 1')['id']}/move", {"x": 12, "y": 3, "free": True})
    api.post(f"/api/tokens/{tok(m, 'Bandit 2')['id']}/move", {"x": 13, "y": 3, "free": True})
    pa.post("/api/play/me/end-turn", {"op_id": "end-aria"})
    k = pa.get("/api/play/state")["character"]["clones"][0]
    assert k["my_turn"] and k["name"] == "Sun Hawk"
    fs = k["attacks"][1]
    assert fs["name"] == "Flame Strike" and fs["area"] == {"kind": "radius", "size": 10, "range": 60} or fs["area"]["size"] == 10
    assert fs["save"] == "dex" and fs["cooldown"] == 3 and fs["recharging"] == 0
    loaded.next(3, 3, 3, 3, 3, 3, 2, 2)  # the damage (6d6), then both bandits roll low on the save
    r = pa.post("/api/play/me/use", {"what": "attack", "index": 1, "targets": [by["Bandit 1"]["id"], by["Bandit 2"]["id"]],
                                     "as": hawk["id"], "aim_at": [12.5, 3.5], "op_id": "fs1"})
    assert r["cast"]["spell"] == "Flame Strike" and r["cast"]["lands"] == "save"
    assert [t["how"] for t in r["cast"]["targets"]] == ["failed", "failed"]
    assert "fire" in r["cast"]["summary"]
    k = pa.get("/api/play/state")["character"]["clones"][0]
    assert k["attacks"][1]["recharging"] > 0  # 3-turn cooldown
    # Talons: a plain attack roll, 5 ft
    assert k["attacks"][0]["area"] is None and k["attacks"][0]["save"] == ""
    # Lux drops to 0 HP: the hawk is gone
    st = api.post(f"/api/combatants/{by['Aria']['id']}/hp", {"op": "damage", "amount": 99})
    assert not any(c["name"] == "Sun Hawk" for c in st["combatants"]) if "combatants" in st else True
    st = api.get(f"/api/encounters/{eid}")
    assert not any(c["name"] == "Sun Hawk" for c in st["combatants"])
    assert not any(t["display"] == "Sun Hawk" for t in api.get(f"/api/maps/{battlemap['mid']}")["tokens"])


def test_holy_arsenal_ac_damage_and_the_blind_check(api, battlemap, monkeypatch):
    loaded = Loaded()
    monkeypatch.setattr(dice, "_rng", loaded)
    eid, by = hawk_fight(api, battlemap)
    loaded.next(1)  # the Con save: a 1, so Blinded
    st = api.post(f"/api/encounters/{eid}/cast", {"caster_id": by["Aria"]["id"], "spell": 1, "targets": [by["Aria"]["id"]]})
    assert "Holy Arsenal" in st["cast"]["summary"] and "Blinded" in st["cast"]["summary"]
    aria = next(c for c in st["combatants"] if c["name"] == "Aria")
    names = {x["name"]: x for x in aria["conditions"]}
    assert names["Holy Arsenal"]["ac"] == 4 and names["Holy Arsenal"]["dmg_mod"] == "2d8"
    assert names["Blinded"]["rounds_left"] == 1
    # a good save: no Blinded (on a bandit, again after the cooldown)
    for _ in range(12):
        api.post(f"/api/encounters/{eid}/next")
    api.post(f"/api/encounters/{eid}/set-turn", {"combatant_id": by["Aria"]["id"]})
    loaded.next(20)
    st = api.post(f"/api/encounters/{eid}/cast", {"caster_id": by["Aria"]["id"], "spell": 1, "targets": [by["Bandit 1"]["id"]]})
    b1 = next(c for c in st["combatants"] if c["name"] == "Bandit 1")
    assert any(x["name"] == "Holy Arsenal" for x in b1["conditions"]) and not any(x["name"] == "Blinded" for x in b1["conditions"])
    assert "not blinded" in st["cast"]["summary"]


def test_grappler_gives_advantage_on_her_own_grab_only(app, api, battlemap):
    eid, by = hawk_fight(api, battlemap)
    aria = api.get(f"/api/characters/{battlemap['a']['id']}")["character"]
    from app.combat import Ctx
    from app.db import get_db
    from app.spells import _grappling
    grab = {"id": "g1", "name": "Grappled", "expired": False, "source": {"caster": by["Aria"]["id"]}}
    other = {"id": "g2", "name": "Grappled", "expired": False, "source": {"caster": by["Bandit 2"]["id"]}}
    with app.test_request_context():
        conn = get_db()
        ctx = Ctx(conn, eid)
        me, t = ctx.combatant(by["Aria"]["id"]), ctx.combatant(by["Bandit 1"]["id"])
        assert not _grappling(ctx, me, dict(t, conditions=[grab]))  # no feat yet
    api.set_char(aria, features="Grappler (feat): Punch and Grab, advantage on whoever she's grappling")
    with app.test_request_context():
        ctx = Ctx(get_db(), eid)
        me, t = ctx.combatant(by["Aria"]["id"]), ctx.combatant(by["Bandit 1"]["id"])
        assert _grappling(ctx, me, dict(t, conditions=[grab]))
        assert not _grappling(ctx, me, dict(t, conditions=[other]))  # someone else's grab
        assert not _grappling(ctx, me, dict(t, conditions=[]))


def test_test_room_puts_everything_back(api, battlemap):
    camp = battlemap["camp"]["id"]
    eid, by = hawk_fight(api, battlemap)
    real = api.get(f"/api/encounters/{eid}")["encounter"]
    aria = api.get(f"/api/characters/{battlemap['a']['id']}")["character"]
    r = api.post(f"/api/campaigns/{camp}/test-room", {}, 201)["test_room"]
    assert api.post(f"/api/campaigns/{camp}/test-room", {})["test_room"] == r  # only one at a time
    assert api.get(f"/api/encounters/{eid}")["encounter"]["status"] == "planning"  # the real fight waits
    assert api.get(f"/api/campaigns/{camp}/test-room")["test_room"] == r
    st = api.get(f"/api/encounters/{r['encounter_id']}")
    assert st["encounter"]["status"] == "active"
    names = [c["name"] for c in st["combatants"]]
    assert "Aria" in names and "Sparring Knight" in names and sum(n.startswith("Training Dummy") for n in names) == 3
    # the players see the practice map
    assert battlemap["pa"].get("/api/play/state")["map"]["map"]["id"] == r["map_id"]
    # dummies never take a turn
    seen = set()
    for _ in range(12):
        st = api.post(f"/api/encounters/{r['encounter_id']}/next")
        cur = next(c for c in st["combatants"] if c["id"] == st["encounter"]["current_id"])
        seen.add(cur["name"])
    assert not any(n.startswith("Training Dummy") for n in seen) and "Sparring Knight" in seen
    # a beating, a spell used: then the test ends
    me = next(c for c in st["combatants"] if c["name"] == "Aria")
    api.post(f"/api/combatants/{me['id']}/hp", {"op": "damage", "amount": 15})
    api.post(f"/api/encounters/{r['encounter_id']}/set-turn", {"combatant_id": me["id"]})
    api.post(f"/api/encounters/{r['encounter_id']}/cast", {"caster_id": me["id"], "spell": 1, "targets": [me["id"]]})
    assert api.get(f"/api/characters/{aria['id']}")["character"]["current_hp"] != aria["current_hp"]
    assert api.post(f"/api/campaigns/{camp}/test-room/end", {})["ended"]
    after = api.get(f"/api/characters/{aria['id']}")["character"]
    assert after["current_hp"] == aria["current_hp"] and after["conditions"] == aria["conditions"]
    back = api.get(f"/api/encounters/{eid}")["encounter"]
    assert (back["status"], back["round"], back["current_id"]) == ("active", real["round"], real["current_id"])
    assert battlemap["pa"].get("/api/play/state")["map"]["map"]["id"] == battlemap["mid"]
    api.get(f"/api/encounters/{r['encounter_id']}", 404)
    assert api.get(f"/api/campaigns/{camp}/test-room")["test_room"] is None
    assert not api.post(f"/api/campaigns/{camp}/test-room/end", {})["ended"]


def test_holy_arsenal_blinds_only_enemies_beside_who_gets_it(api, battlemap, monkeypatch):
    """2026-12-07 Grayson: the flash only blinds ENEMIES standing beside the one who gets Holy Arsenal,
    and only if they fail the Con save. The one who gets it is never blinded."""
    loaded = Loaded()
    monkeypatch.setattr(dice, "_rng", loaded)
    eid, by = hawk_fight(api, battlemap)
    aria = api.get(f"/api/characters/{battlemap['a']['id']}")["character"]
    api.set_char(aria, spells=[SUN_HAWK, dict(ARSENAL, backlash_on="foes_beside")])
    m = api.get(f"/api/maps/{battlemap['mid']}")
    me = tok(m, "Aria")
    api.post(f"/api/tokens/{tok(m, 'Bandit 1')['id']}/move", {"x": me["x"] + 1, "y": me["y"], "free": True})  # right beside her
    api.post(f"/api/tokens/{tok(m, 'Bandit 2')['id']}/move", {"x": me["x"] + 5, "y": me["y"], "free": True})  # far off
    loaded.next(1)  # Bandit 1's Con save: a 1
    st = api.post(f"/api/encounters/{eid}/cast", {"caster_id": by["Aria"]["id"], "spell": 1, "targets": [by["Aria"]["id"]]})
    cs = {c["name"]: c for c in st["combatants"]}
    blind = lambda n: any(x["name"] == "Blinded" and not x.get("expired") for x in cs[n]["conditions"])
    assert any(x["name"] == "Holy Arsenal" for x in cs["Aria"]["conditions"])
    assert not blind("Aria"), "the one who gets it is never blinded"
    assert blind("Bandit 1"), "an enemy beside her who failed"
    assert not blind("Bandit 2"), "an enemy far off isn't touched"
    # beside her but makes the save: not blinded
    for _ in range(12):
        api.post(f"/api/encounters/{eid}/next")
    api.post(f"/api/encounters/{eid}/set-turn", {"combatant_id": by["Aria"]["id"]})
    api.post(f"/api/tokens/{tok(m, 'Bandit 2')['id']}/move", {"x": me["x"], "y": me["y"] + 1, "free": True})
    loaded.next(20, 20)
    st = api.post(f"/api/encounters/{eid}/cast", {"caster_id": by["Aria"]["id"], "spell": 1, "targets": [by["Aria"]["id"]]})
    b2 = next(c for c in st["combatants"] if c["name"] == "Bandit 2")
    assert not any(x["name"] == "Blinded" and not x.get("expired") for x in b2["conditions"])
