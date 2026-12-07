"""2026-11-15: Gnocchi's Totem Spirit: Bear. A buff on herself that lasts the whole fight: every kind of
damage but psychic is halved. Once a fight (the cooldown is the fight) and twice before a long rest."""
from tests.test_dice_map_players import battlemap, joined  # noqa: F401  (fixtures)

BEAR = {"name": "Totem Spirit: Bear", "level": 0, "effect": "buff", "condition": "Bear Totem", "resist_all": True,
        "per_fight": True, "per_rest": True, "rest_uses": 2}


def hp(st, cid):
    return next(c for c in st["combatants"] if c["id"] == cid)["hp"]


def fight(api, battlemap, aid, name):
    eid = api.encounter(battlemap["camp"]["id"], name)["encounter"]["id"]
    api.post(f"/api/encounters/{eid}/combatants", {"characters": [aid], "quick": {"name": "Ogre", "max_hp": 50}})
    api.post(f"/api/encounters/{eid}/start")
    me = next(c for c in api.get(f"/api/encounters/{eid}")["combatants"] if c["name"] == "Aria")["id"]
    api.post(f"/api/encounters/{eid}/set-turn", {"combatant_id": me})
    return eid, me


def test_bear_totem(api, battlemap):
    aid = battlemap["a"]["id"]
    aria = api.get(f"/api/characters/{aid}")["character"]
    api.set_char(aria, spells=[BEAR], current_hp=100, max_hp=100)
    eid = battlemap["eid"]
    api.post(f"/api/encounters/{eid}/start")
    me = next(c for c in api.get(f"/api/encounters/{eid}")["combatants"] if c["name"] == "Aria")["id"]
    st = api.post(f"/api/encounters/{eid}/damage", {"targets": [me], "amount": 10})
    assert hp(st, me) == 90, "no totem yet: full damage"
    api.post(f"/api/encounters/{eid}/set-turn", {"combatant_id": me})
    api.post(f"/api/encounters/{eid}/cast", {"caster_id": me, "spell": 0, "targets": [me]})
    st = api.post(f"/api/encounters/{eid}/damage", {"targets": [me], "amount": 11, "damage_type": "slashing", "attacker_id": me})
    assert hp(st, me) == 85, "halved, rounded down"
    st = api.post(f"/api/encounters/{eid}/damage", {"targets": [me], "amount": 10, "damage_type": "psychic", "attacker_id": me})
    assert hp(st, me) == 75, "psychic isn't resisted"
    # still on many rounds later
    for _ in range(12):
        api.post(f"/api/encounters/{eid}/next")
    st = api.post(f"/api/encounters/{eid}/damage", {"targets": [me], "amount": 10})
    assert hp(st, me) == 70, "lasts the whole fight"
    row = api.get(f"/api/characters/{aid}")["character"]["spells"][0]
    assert row["spent"] == 1 and not row.get("used")
    api.post(f"/api/encounters/{eid}/set-turn", {"combatant_id": me})
    r = api.post(f"/api/encounters/{eid}/cast", {"caster_id": me, "spell": 0, "targets": [me]}, 400)
    assert "this fight" in r["error"]
    # the fight ends: the totem goes
    api.post(f"/api/encounters/{eid}/end")
    e2, me2 = fight(api, battlemap, aid, "Second")
    st = api.post(f"/api/encounters/{e2}/damage", {"targets": [me2], "amount": 10})
    assert hp(st, me2) == 60
    cast = api.post(f"/api/encounters/{e2}/cast", {"caster_id": me2, "spell": 0, "targets": [me2]})
    row = api.get(f"/api/characters/{aid}")["character"]["spells"][0]
    assert row["spent"] == 2 and row["used"] is True
    # undo gives that use back
    api.post(f"/api/encounters/{e2}/casts/{cast['cast']['cast_id']}/undo")
    row = api.get(f"/api/characters/{aid}")["character"]["spells"][0]
    assert row["spent"] == 1 and not row.get("used")
    api.post(f"/api/encounters/{e2}/set-turn", {"combatant_id": me2})
    api.post(f"/api/encounters/{e2}/cast", {"caster_id": me2, "spell": 0, "targets": [me2]})
    api.post(f"/api/encounters/{e2}/end")
    # third fight the same day: none left
    e3, me3 = fight(api, battlemap, aid, "Third")
    r = api.post(f"/api/encounters/{e3}/cast", {"caster_id": me3, "spell": 0, "targets": [me3]}, 400)
    assert "after a long rest" in r["error"]
    api.post(f"/api/characters/{aid}/long-rest")
    row = api.get(f"/api/characters/{aid}")["character"]["spells"][0]
    assert not row.get("used") and not row.get("spent")
    api.post(f"/api/encounters/{e3}/cast", {"caster_id": me3, "spell": 0, "targets": [me3]})


def test_bear_totem_is_one_tap_on_herself_and_no_action(api, battlemap):
    """2026-12-07: Grayson: the bear totem shouldn't take an action, and it only ever goes on her."""
    aid, pa, eid = battlemap["a"]["id"], battlemap["pa"], battlemap["eid"]
    aria = api.get(f"/api/characters/{aid}")["character"]
    api.set_char(aria, spells=[dict(BEAR, self_only=True, no_action=True)], current_hp=100, max_hp=100,
                 attacks=[{"name": "Punch", "bonus": "+5", "damage": "1d6+3 bludgeoning"}])
    st = api.post(f"/api/encounters/{eid}/start")
    me = next(c for c in st["combatants"] if c["name"] == "Aria")["id"]
    api.post(f"/api/encounters/{eid}/set-turn", {"combatant_id": me})
    for _ in range(2):  # both actions used up first
        pa.post("/api/rolls", {"check": {"type": "attack", "key": 0, "character_id": aid}}, 201)
    assert pa.get("/api/play/state")["character"]["actions"]["left"] == 0
    pa.post("/api/play/cast", {"spell": 0, "targets": []})  # no one picked: it goes on her anyway
    ch = pa.get("/api/play/state")["character"]
    assert ch["actions"]["left"] == 0 and ch["actions"]["used"] == 2, "no action spent"
    st = api.post(f"/api/encounters/{eid}/damage", {"targets": [me], "amount": 10, "damage_type": "slashing"})
    assert hp(st, me) == 95, "the totem is on her"


def test_dm_cast_of_a_no_action_spell_skips_the_action_check(api, battlemap):
    aid, eid = battlemap["a"]["id"], battlemap["eid"]
    aria = api.get(f"/api/characters/{aid}")["character"]
    api.set_char(aria, spells=[dict(BEAR, self_only=True, no_action=True)], current_hp=100, max_hp=100)
    st = api.post(f"/api/encounters/{eid}/start")
    by = {c["name"]: c["id"] for c in st["combatants"]}
    api.post(f"/api/encounters/{eid}/set-turn", {"combatant_id": by["Aria"]})
    other = next(v for k, v in by.items() if k != "Aria")
    api.post(f"/api/encounters/{eid}/cast", {"caster_id": by["Aria"], "spell": 0, "targets": [other]})  # picked someone else: still her
    st = api.get(f"/api/encounters/{eid}")
    assert any(x.get("resist_all") for x in next(c for c in st["combatants"] if c["id"] == by["Aria"])["conditions"] if isinstance(x, dict))
    assert not any(isinstance(x, dict) and x.get("resist_all") for x in next(c for c in st["combatants"] if c["id"] == other)["conditions"])
