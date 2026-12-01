"""2026-11-30: Seraphine Moonpetal, Zephyra's sister and leader of the Unbounded. A level 20 Moon druid
(Archdruid): unlimited Wild Shape, spells in beast form, the biggest forms up to the Tarrasque (her
trump card, once per long rest). Every attack +3 to hit, like her sister."""
from app import moonpetal_sister as SIS
from app.db import get_db
from tests.test_dice_map_players import battlemap, joined  # noqa: F401  (fixtures)


def _seraphine(api, app, bm):
    with app.app_context():
        conn = get_db()
        sid = SIS.add(conn, bm["camp"]["id"])
        conn.commit()
    eid = bm["eid"]
    st = api.post(f"/api/encounters/{eid}/combatants", {"characters": [sid]})
    me = next(c for c in st["combatants"] if c["character_id"] == sid)
    for c in st["combatants"]:
        api.patch(f"/api/combatants/{c['id']}", {"changes": {"init_roll": {"from": c["init_roll"], "to": 30 if c["id"] == me["id"] else 5}}})
    api.post(f"/api/encounters/{eid}/start")
    return eid, sid, me["id"]


def _me(api, eid, cid):
    return next(c for c in api.get(f"/api/encounters/{eid}")["combatants"] if c["id"] == cid)


def test_she_leads_the_unbounded_and_has_the_big_forms(api, app, battlemap):
    eid, sid, cid = _seraphine(api, app, battlemap)
    ch = api.get(f"/api/characters/{sid}")["character"]
    assert ch["kind"] == "npc" and ch["level"] == 20 and ch["subclass"] == "Circle of the Moon"
    assert "Unbounded" in ch["features"] and "Zephyra" in ch["notes"]
    assert ch["derived"]["spell"]["attack"] == 3
    names = [f["name"] for f in SIS.FORMS]
    for want in ("The Tarrasque", "Kraken", "Ancient Red Dragon", "Purple Worm", "Roc", "Tyrannosaurus Rex"):
        assert want in names
    for f in SIS.FORMS:
        assert all(a["bonus"] == "+3" for a in f["attacks"]), f["name"]
    ws = _me(api, eid, cid)["wild_shape"]
    assert ws["unlimited"] and ws["beast_spells"] and ws["trump_ready"]
    assert next(f for f in ws["forms"] if f["name"] == "The Tarrasque")["trump"]


def test_unlimited_shifts_spells_in_beast_form_and_the_tarrasque_once(api, app, battlemap):
    eid, sid, cid = _seraphine(api, app, battlemap)
    forms = {f["name"]: f["index"] for f in _me(api, eid, cid)["wild_shape"]["forms"]}
    out = api.post(f"/api/characters/{sid}/wild-shape", {"form": forms["Tyrannosaurus Rex"]})
    assert out["character"]["max_hp"] == 136
    me = _me(api, eid, cid)
    assert me["spells"], "Archdruid: she still has her spells in beast form"
    foe = next(c for c in api.get(f"/api/encounters/{eid}")["combatants"] if c["name"].startswith("Bandit"))
    api.post(f"/api/encounters/{eid}/cast", {"caster_id": cid, "spell": 0, "targets": [foe["id"]]})
    # outside her turn's bonus action limit, shifting many times never runs out
    with app.app_context():
        conn = get_db()
        for _ in range(5):
            SIS.wildshape.revert(conn, sid, why="test")
            SIS.wildshape.shift(conn, sid, forms["Kraken"], free=True)
        SIS.wildshape.revert(conn, sid, why="test")
        SIS.wildshape.shift(conn, sid, forms["The Tarrasque"], free=True)
        assert SIS.wildshape.state(conn, sid)["active"]["name"] == "The Tarrasque"
        SIS.wildshape.revert(conn, sid, why="test")
        try:
            SIS.wildshape.shift(conn, sid, forms["The Tarrasque"], free=True)
            raise AssertionError("the Tarrasque is once per long rest")
        except Exception as e:
            assert "trump card" in str(e)
        conn.commit()
    assert _me(api, eid, cid)["wild_shape"]["left"] > 0


def test_zephyra_still_cant_cast_in_beast_form(api, app, battlemap):
    from app import zephyra
    with app.app_context():
        conn = get_db()
        zid = zephyra.add(conn, battlemap["camp"]["id"])
        ws = zephyra.wildshape.state(conn, zid)
        assert not ws.get("unlimited") and not ws.get("beast_spells")
