"""2026-12-11: Orion Moonpetal, Zephyra and Seraphine's brother. Druid 10 / Artificer 7. Weapon Shift: only
his arms turn into weapons (never animals); he keeps his own HP, AC and speed and gets that weapon's
attacks, melee and ranged. Stronger than Zephyra, weaker than Seraphine."""
from app.rules import melee_reach
from app import moonpetal_brother as BRO
from app import moonpetal_sister as SIS
from app import wildshape
from app import zephyra
from app.db import get_db
from tests.test_dice_map_players import battlemap, joined  # noqa: F401  (fixtures)


def _orion(api, app, bm):
    with app.app_context():
        conn = get_db()
        oid = BRO.add(conn, bm["camp"]["id"])
        conn.commit()
    eid = bm["eid"]
    st = api.post(f"/api/encounters/{eid}/combatants", {"characters": [oid]})
    me = next(c for c in st["combatants"] if c["character_id"] == oid)
    for c in st["combatants"]:
        api.patch(f"/api/combatants/{c['id']}", {"changes": {"init_roll": {"from": c["init_roll"], "to": 30 if c["id"] == me["id"] else 5}}})
    api.post(f"/api/encounters/{eid}/start")
    return eid, oid, me["id"]


def _me(api, eid, cid):
    return next(c for c in api.get(f"/api/encounters/{eid}")["combatants"] if c["id"] == cid)


def test_his_sheet_and_weapon_forms(api, app, battlemap):
    eid, oid, cid = _orion(api, app, battlemap)
    ch = api.get(f"/api/characters/{oid}")["character"]
    assert ch["kind"] == "npc" and ch["level"] == 17 and "Artificer" in ch["class_name"] and "Druid" in ch["class_name"]
    assert ch["ac"] == 18 and ch["max_hp"] == 150
    assert "Zephyra" in ch["notes"] and "Seraphine" in ch["notes"]
    assert ch["derived"]["spell"]["attack"] == 3
    assert len(ch["spells"]) >= 6 and len(ch["attacks"]) == 2
    for f in BRO.FORMS:  # arms only: no HP or size of its own; +3 on every attack, a map look on every move
        assert "hp" not in f and "size" not in f, f["name"]
        hits = [a for a in f["attacks"] if a.get("damage")]
        melee = [a for a in hits if melee_reach(a) is not None]
        ranged = [a for a in hits if melee_reach(a) is None]
        assert melee and ranged, f"{f['name']}: melee and ranged"
        for a in f["attacks"]:
            if a.get("damage"):
                assert a["bonus"] == "+3" and a.get("look"), (f["name"], a["name"])
    ws = _me(api, eid, cid)["wild_shape"]
    assert ws["label"] == "Weapon Shift" and ws["form_word"] == "weapon arms" and ws["pronoun"] == "he" and ws["keep_body"]
    assert ws["uses"] == 3 and ws["left"] == 3 and not ws["unlimited"] and not ws["beast_spells"] and ws["trump_ready"]
    assert next(f for f in ws["forms"] if f["name"] == "The Moonforged Arsenal")["trump"]
    # his attack rows carry their map look to the fight
    assert {a["name"]: a["look"] for a in _me(api, eid, cid)["attacks"]}["Moonsteel Warhammer"] == "hammer"


def _avg(dmg):
    import re
    total = 0.0
    for n, d in re.findall(r"(\d+)d(\d+)", dmg):
        total += int(n) * (int(d) + 1) / 2
    flat = re.findall(r"[+-]\s*(\d+)(?!\s*d)\b", dmg.split(" ")[0])
    return total + sum(int(x) for x in flat)


def test_between_his_sisters(api, app, battlemap):
    """Stronger than Zephyra, weaker than Seraphine: level, his own HP, and the best hit of his normal arms."""
    def best(forms):
        return max(_avg(a["damage"]) for f in forms if not f.get("trump") for a in f["attacks"] if a.get("damage") and not a.get("area"))
    assert best(wildshape.MOON_FORMS) < best(BRO.FORMS) < best(SIS.FORMS)
    assert zephyra.CHARACTER["level"] < BRO.CHARACTER["level"] < SIS.CHARACTER["level"]
    assert zephyra.CHARACTER["max_hp"] < BRO.CHARACTER["max_hp"] < SIS.CHARACTER["max_hp"]


def test_weapon_shift_uses_words_and_trump(api, app, battlemap):
    eid, oid, cid = _orion(api, app, battlemap)
    forms = {f["name"]: f["index"] for f in _me(api, eid, cid)["wild_shape"]["forms"]}
    api.post(f"/api/combatants/{cid}/hp", {"op": "damage", "amount": 20})
    out = api.post(f"/api/characters/{oid}/wild-shape", {"form": forms["Blade Arms"]})
    assert out["character"]["max_hp"] == 150 and out["character"]["current_hp"] == 130 and out["character"]["ac"] == 18
    me = _me(api, eid, cid)
    assert me["wild_shape"]["active"]["name"] == "Blade Arms" and me["wild_shape"]["left"] == 2
    assert [a["name"] for a in me["attacks"]] == ["Arm-Blade Cleave", "Sweeping Arc", "Blade Toss"]
    assert any(c["name"] == "Weapon Shift: Blade Arms" for c in me["conditions"])
    assert not me["spells"], "no spells while his arms are weapons"
    log = " ".join(e["message"] for e in api.get(f"/api/encounters/{eid}")["log"][-5:])
    assert "uses Weapon Shift: Blade Arms" in log
    foe = next(c for c in api.get(f"/api/encounters/{eid}")["combatants"] if c["name"].startswith("Bandit"))
    r = api.post(f"/api/encounters/{eid}/cast", {"caster_id": cid, "spell": 0, "targets": [foe["id"]]}, expect=400)
    assert "arms are weapons" in r["error"]
    # a bonus action: the second shift this turn is refused, in his words
    api.post(f"/api/characters/{oid}/wild-shape", {"back": True}, expect=400)
    with app.app_context():
        conn = get_db()
        wildshape.revert(conn, oid, why="test")
        hp = conn.execute("SELECT current_hp FROM characters WHERE id = ?", (oid,)).fetchone()[0]
        assert hp == 130, "changing back keeps the damage he took"
        wildshape.shift(conn, oid, forms["Shield Arm"], free=True)  # costs 2, he has 2 left; +4 AC
        assert conn.execute("SELECT ac FROM characters WHERE id = ?", (oid,)).fetchone()[0] == 22
        assert wildshape.info(conn, oid)["left"] == 0
        wildshape.revert(conn, oid, why="test")
        assert conn.execute("SELECT ac FROM characters WHERE id = ?", (oid,)).fetchone()[0] == 18
        try:
            wildshape.shift(conn, oid, forms["Spear Arm"], free=True)
            raise AssertionError("out of uses")
        except Exception as e:
            assert "Not enough" in str(e)
        wildshape.shift(conn, oid, forms["The Moonforged Arsenal"], free=True)  # the trump is on top of his uses
        assert wildshape.state(conn, oid)["active"]["name"] == "The Moonforged Arsenal"
        wildshape.revert(conn, oid, why="test")
        try:
            wildshape.shift(conn, oid, forms["The Moonforged Arsenal"], free=True)
            raise AssertionError("once per long rest")
        except Exception as e:
            assert "his trump card" in str(e)
        wildshape.rest(conn, oid)
        assert wildshape.info(conn, oid)["left"] == 3 and wildshape.info(conn, oid)["trump_ready"]
        conn.commit()


def test_hits_land_on_him_while_his_arms_are_weapons(api, app, battlemap):
    """No weapon HP to soak a hit: damage comes off his own HP and he stays shifted."""
    eid, oid, cid = _orion(api, app, battlemap)
    forms = {f["name"]: f["index"] for f in _me(api, eid, cid)["wild_shape"]["forms"]}
    api.post(f"/api/characters/{oid}/wild-shape", {"form": forms["Crossbow Arm"]})
    api.post(f"/api/combatants/{cid}/hp", {"op": "damage", "amount": 105})
    me = _me(api, eid, cid)
    assert me["wild_shape"]["active"]["name"] == "Crossbow Arm" and me["max_hp"] == 150 and me["hp"] == 45
    tok = [t for t in api.get(f"/api/maps/{battlemap['map']['id']}")["tokens"] if t.get("combatant_id") == cid] if battlemap.get("map") else []
    assert all(t["size"] == 1 for t in tok), "his token never grows"


def test_refresh_keeps_his_id_and_sisters_keep_their_words(api, app, battlemap):
    with app.app_context():
        conn = get_db()
        camp = battlemap["camp"]["id"]
        a, b = BRO.add(conn, camp), BRO.add(conn, camp)
        assert a == b
        zid, sid = zephyra.add(conn, camp), SIS.add(conn, camp)
        for cid in (zid, sid):
            w = wildshape.info(conn, cid)
            assert w["label"] == "Wild Shape" and w["pronoun"] == "she" and w["form_word"] == "beast form"
        conn.commit()


def test_new_map_looks_are_allowed():
    from app.maps import LOOKS
    for look in ("forge", "greatsword", "hammer", "chain", "spear", "bladestorm"):
        assert look in LOOKS


def test_he_joins_the_test_battle_room_and_is_put_back(api, app, battlemap):
    """2026-12-11: Orion is in the test battle room with the party (other NPCs aren't); ending it puts
    him back as he was, in his own form with all his uses."""
    camp = battlemap["camp"]["id"]
    with app.app_context():
        conn = get_db()
        oid, zid = BRO.add(conn, camp), zephyra.add(conn, camp)
        conn.commit()
    r = api.post(f"/api/campaigns/{camp}/test-room", {}, 201)["test_room"]
    ids = [c["character_id"] for c in api.get(f"/api/encounters/{r['encounter_id']}")["combatants"]]
    assert oid in ids and zid not in ids
    assert any(t["character_id"] == oid or t.get("display") == BRO.NAME for t in api.get(f"/api/maps/{r['map_id']}")["tokens"])
    with app.app_context():
        conn = get_db()
        forms = {f["name"]: f["index"] for f in wildshape.info(conn, oid)["forms"]}
        wildshape.shift(conn, oid, forms["Hammer Arms"], free=True)
        conn.commit()
    api.post(f"/api/campaigns/{camp}/test-room/end", {})
    with app.app_context():
        w = wildshape.info(get_db(), oid)
        assert w["active"] is None and w["left"] == 3
    assert api.get(f"/api/characters/{oid}")["character"]["max_hp"] == 150
