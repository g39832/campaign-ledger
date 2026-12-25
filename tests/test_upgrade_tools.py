"""Leveling up, worn armor, the encounter planner, homebrew, tables, copies, backup and the v27 migration."""
import io
import json
import sqlite3

import pytest

from app.db import SCHEMA_VERSION
from app import create_app
from app.encounter_builder import difficulty


def beast(api, cid, **more):
    return api.post("/api/creatures", dict(dict(name="Wolf", cr="1/4", max_hp=11, ac=13, campaign_id=cid), **more), 201)["creature"]


# ---- levels ---------------------------------------------------------------------------
def test_level_up_and_undo_keep_everything_else(api):
    cid = api.campaign()["id"]
    c = api.character(cid, level=3)
    c = api.set_char(c, max_hp=20, current_hp=15, features="My own feature", notes="keep me")
    d = api.post(f"/api/characters/{c['id']}/level-up", {"hp": 7, "die": 8, "abilities": {"str": 2}, "feature": "Extra thing"})["character"]
    assert (d["level"], d["max_hp"], d["current_hp"], d["abilities"]["str"]) == (4, 27, 22, c["abilities"]["str"] + 2)
    assert d["features"].startswith("My own feature") and "Extra thing" in d["features"]
    u = api.post(f"/api/characters/{c['id']}/level-up/undo", {})["character"]
    for k in ("level", "max_hp", "abilities", "features", "notes", "hit_dice"):
        assert u[k] == c[k], k


def test_undo_refuses_rather_than_lose_what_was_written_since(api):
    cid = api.campaign()["id"]
    c = api.character(cid)
    d = api.post(f"/api/characters/{c['id']}/level-up", {"hp": 5, "die": 8, "abilities": {}, "feature": "New power"})["character"]
    api.set_char(d, features=d["features"] + "\nWritten later")
    api.post(f"/api/characters/{c['id']}/level-up/undo", {}, 400)
    assert "Written later" in api.get(f"/api/characters/{c['id']}")["character"]["features"]


def test_a_retried_undo_takes_back_one_level(api):
    c = api.character(api.campaign()["id"])
    for _ in range(2):
        api.post(f"/api/characters/{c['id']}/level-up", {"hp": 5, "die": 8})
    for _ in range(2):
        d = api.post(f"/api/characters/{c['id']}/level-up/undo", {"op_id": "once"})
    assert d["character"]["level"] == c["level"] + 1


@pytest.mark.parametrize("body", [{"hp": -5, "die": 8}, {"hp": 5, "die": 7}, {"hp": 5, "die": 8, "abilities": {"str": 3}}, {"hp": 5, "die": 8, "abilities": {"luck": 1}}])
def test_level_up_refuses_nonsense(api, body):
    c = api.character(api.campaign()["id"])
    api.post(f"/api/characters/{c['id']}/level-up", body, 400)
    assert api.get(f"/api/characters/{c['id']}")["character"]["level"] == c["level"]


def test_level_twenty_is_the_top(api):
    c = api.character(api.campaign()["id"], level=20)
    api.post(f"/api/characters/{c['id']}/level-up", {"hp": 5, "die": 8}, 400)


# ---- gear -------------------------------------------------------------------------------
def test_worn_ac_only_suggests(api):
    cid = api.campaign()["id"]
    c = api.character(cid)
    c = api.set_char(c, abilities=dict(c["abilities"], dex=16), ac=12, equipment=[
        {"name": "Chain mail", "qty": 1, "weight": 55, "worn": True}, {"name": "Shield", "qty": 1, "weight": 6, "worn": True}, {"name": "Leather", "qty": 1, "worn": False}])
    assert c["equipment"][0]["worn"] is True
    d = api.get(f"/api/characters/{c['id']}/worn-ac")
    assert (d["ac"], d["now"]) == (18, 12)  # heavy armor ignores Dexterity
    assert api.get(f"/api/characters/{c['id']}")["character"]["ac"] == 12


# ---- encounters ----------------------------------------------------------------------------
def test_difficulty_2014_and_2024_numbers():
    four = [3, 3, 3, 3]
    d = difficulty(four, [{"name": "Ogre", "cr": "2", "count": 2}], "2014")
    assert (d["xp"], d["multiplier"], d["adjusted"]) == (900, 1.5, 1350)
    assert [x["xp"] for x in d["limits"]] == [300, 600, 900, 1600] and d["verdict"] == "Hard"
    d = difficulty(four, [{"name": "Ogre", "cr": "2", "count": 2}], "2024")
    assert d["adjusted"] == 900 and [x["xp"] for x in d["limits"]] == [600, 900, 1600]


def test_difficulty_does_not_guess(api):
    d = difficulty([3], [{"name": "Thing", "cr": "", "count": 1}], "2014")
    assert not d["verdict"] and "Thing" in d["why"]
    assert not difficulty([], [{"name": "Ogre", "cr": "2", "count": 1}], "2014")["verdict"]


def test_plan_edit_copy_and_start(api):
    cid = api.campaign()["id"]
    a, b, wolf, bear = api.character(cid, name="A"), api.character(cid, name="B"), beast(api, cid), beast(api, cid, name="Bear", cr="1")
    build = lambda body, code=201: api.post(f"/api/campaigns/{cid}/encounters/build", body, code)  # noqa: E731
    st = build({"name": "Den", "characters": [a["id"]], "monsters": [{"creature_id": wolf["id"], "count": 3}]})
    eid = st["encounter"]["id"]
    assert len(st["combatants"]) == 4 and st["encounter"]["status"] == "planning"
    kept = {c["name"]: c["id"] for c in st["combatants"]}
    st = build({"encounter_id": eid, "name": "Den", "characters": [a["id"], b["id"]], "monsters": [{"creature_id": wolf["id"], "count": 1}, {"creature_id": bear["id"], "count": 1}]})
    names = [c["name"] for c in st["combatants"]]
    assert len(names) == 4 and any("Bear" in n for n in names) and {c["name"]: c["id"] for c in st["combatants"]}["A"] == kept["A"]
    copy = api.post(f"/api/encounters/{eid}/duplicate", {}, 201)
    assert len(copy["combatants"]) == 4 and copy["encounter"]["status"] == "planning"
    api.post(f"/api/encounters/{eid}/start", {})
    build({"encounter_id": eid, "name": "Den", "characters": [], "monsters": []}, 400)
    assert len(api.get(f"/api/encounters/{eid}")["combatants"]) == 4
    build({"name": "  ", "characters": [], "monsters": []}, 400)


def test_award_xp_once(api):
    cid = api.campaign()["id"]
    a = api.character(cid)
    body = {"characters": [a["id"]], "amount": 300, "op_id": "same"}
    first = api.post(f"/api/campaigns/{cid}/award-xp", body)["characters"][0]
    assert first["xp"] == a["xp"] + 300 and first["ready"]
    assert api.post(f"/api/campaigns/{cid}/award-xp", body)["characters"][0]["xp"] == first["xp"]  # a retry isn't paid twice
    api.post(f"/api/campaigns/{cid}/award-xp", {"characters": [a["id"]], "amount": -5}, 400)


# ---- creatures, tokens ----------------------------------------------------------------------
def test_copy_a_creature_and_its_new_fields(api):
    cid = api.campaign()["id"]
    w = beast(api, cid, saves="Dex +4", skills="Stealth +6", reactions="Parry.", lair="Fog rises.")
    c = api.post(f"/api/creatures/{w['id']}/duplicate", {}, 201)["creature"]
    assert c["id"] != w["id"] and (c["saves"], c["skills"], c["reactions"], c["lair"]) == ("Dex +4", "Stealth +6", "Parry.", "Fog rises.")
    st = api.post(f"/api/campaigns/{cid}/encounters/build", {"name": "X", "characters": [], "monsters": [{"creature_id": c["id"], "count": 1}]}, 201)
    assert st["combatants"][0]["statblock"]["lair"] == "Fog rises."


def test_copy_a_trap_token_but_not_a_hero(api):
    cid = api.campaign()["id"]
    m = api.post(f"/api/campaigns/{cid}/maps", {"name": "M"}, 201)
    mid = (m.get("map") or m)["id"]
    t = api.post(f"/api/maps/{mid}/tokens", {"label": "Pit", "kind": "trap", "x": 2, "y": 2, "hidden": True}, 201)["tokens"][0]
    toks = api.post(f"/api/tokens/{t['id']}/duplicate", {}, 201)["tokens"]
    assert [(x["label"], x["x"], x["hidden"]) for x in toks] == [("Pit", 2, True), ("Pit", 3, True)]
    ch = api.character(cid)
    hero = [x for x in api.post(f"/api/maps/{mid}/tokens", {"character_id": ch["id"]}, 201)["tokens"] if x["character_id"]][0]
    api.post(f"/api/tokens/{hero['id']}/duplicate", {}, 400)


# ---- homebrew, tables, ruleset -----------------------------------------------------------------
def test_homebrew_shows_up_where_it_is_used(client, api):
    cid = api.campaign()["id"]
    x = api.post(f"/api/campaigns/{cid}/homebrew", {"kind": "condition", "name": "Moonstruck", "data": {"text": "Howls."}}, 201)["item"]
    eid = api.encounter(cid)["encounter"]["id"]
    page = client.get(f"/combat/{eid}").get_data(as_text=True)
    assert "Moonstruck" in page and "Howls." in page
    api.put = lambda u, b, code=200: api._check(client.put(u, json=api._with_op(b)), code)
    api.put(f"/api/homebrew/{x['id']}", {"name": "Moonsick", "data": {"text": "Howls."}})
    api.delete(f"/api/homebrew/{x['id']}")
    assert "Moonsick" not in client.get(f"/combat/{eid}").get_data(as_text=True)
    api.post(f"/api/campaigns/{cid}/homebrew", {"kind": "spaceship", "name": "x"}, 400)


def test_tables_roll_dice_and_other_tables(api):
    cid = api.campaign()["id"]
    api.post(f"/api/campaigns/{cid}/tables", {"name": "Beasts", "rows": [{"text": "bears"}]}, 201)
    t = api.post(f"/api/campaigns/{cid}/tables", {"name": "Road", "rows": [{"text": "{2d6} {Beasts}", "weight": 3}]}, 201)["table"]
    assert api.post(f"/api/tables/{t['id']}/roll", {})["text"] in [f"{n} bears" for n in range(2, 13)]
    loop = api.post(f"/api/campaigns/{cid}/tables", {"name": "Loop", "rows": [{"text": "{Loop}"}]}, 201)["table"]
    api.post(f"/api/tables/{loop['id']}/roll", {})  # a table that points at itself still answers


def test_every_generator_answers(api):
    from app.tables import GENERATORS
    cid = api.campaign()["id"]
    beast(api, cid)
    for k in GENERATORS:
        k = k if isinstance(k, str) else k[0]
        d = api.post(f"/api/campaigns/{cid}/generate/{k}", {})
        assert d["text"].strip() and "{" not in d["text"], k


def test_old_campaigns_stay_on_2014(api):
    c = api.campaign()
    assert c["settings"]["rules"]["ruleset"] == "2014"
    bad = json.loads(json.dumps(c["settings"]))
    bad["rules"]["ruleset"] = "1974"
    api.patch(f"/api/campaigns/{c['id']}", {"changes": {"settings": {"from": c["settings"], "to": bad}}}, 400)


# ---- backup and migration ------------------------------------------------------------------------
def test_everything_new_survives_export_and_import(client, api, tmp_path):
    other_first = api.campaign("Other")["id"]
    api.post(f"/api/campaigns/{other_first}/journal", {"kind": "note", "title": "so the numbers differ"}, 201)
    cid = api.campaign("Old")["id"]
    a = api.post(f"/api/campaigns/{cid}/journal", {"kind": "location", "title": "Coast"}, 201)["entry"]
    b = api.post(f"/api/campaigns/{cid}/journal", {"kind": "location", "title": "Town"}, 201)["entry"]
    api.patch(f"/api/journal/{b['id']}", {"changes": {"parent_id": {"from": None, "to": a["id"]}, "details": {"from": {}, "to": {"pins": [{"x": .5, "y": .5, "entry": a["id"]}]}}}})
    api.post(f"/api/world/{b['id']}/link", {"type": "entry", "id": a["id"], "label": "near"})
    api.post(f"/api/campaigns/{cid}/homebrew", {"kind": "feat", "name": "Bold", "data": {"text": "x"}}, 201)
    api.post(f"/api/campaigns/{cid}/tables", {"name": "T", "rows": [{"text": "x"}]}, 201)
    raw = client.get(f"/api/backup/export?campaign_id={cid}").get_data()
    other = create_app({"DATA_DIR": str(tmp_path / "second"), "TESTING": True}).test_client()  # a different computer
    rep = other.post("/api/backup/inspect", data={"file": (io.BytesIO(raw), "x.json")}).get_json()
    r = other.post("/api/backup/import", json={"token": rep["token"], "decisions": {rep["campaigns"][0]["uid"]: "add"}, "op_id": "i"})
    assert r.status_code == 200, r.get_data(as_text=True)
    api = type(api)(other)
    new = max(c["id"] for c in api.get("/api/campaigns")["campaigns"])
    ents = {e["title"]: e for e in api.get(f"/api/campaigns/{new}/journal")["entries"]}
    town, coast = ents["Town"], ents["Coast"]
    assert town["parent_id"] == coast["id"] and town["details"]["pins"][0]["entry"] == coast["id"]
    assert any(x["id"] == coast["id"] and x["label"] == "near" for x in api.get(f"/api/world/{town['id']}")["entry"]["related"])
    assert [x["name"] for x in api.get(f"/api/campaigns/{new}/homebrew")["homebrew"]] == ["Bold"]
    assert [x["name"] for x in api.get(f"/api/campaigns/{new}/tables")["tables"]] == ["T"]


def test_migration_from_26_changes_no_existing_row(data_dir):
    app = create_app({"DATA_DIR": data_dir, "TESTING": True})
    c = app.test_client()
    cid = c.post("/api/campaigns", json={"name": "Old", "op_id": "1"}).get_json()["campaign"]["id"]
    c.post(f"/api/campaigns/{cid}/journal", json={"kind": "note", "title": "Kept", "body": "Every word.", "op_id": "2"})
    db = sqlite3.connect(app.config["DATABASE"])
    for t in ("roll_tables", "homebrew", "level_ups"):
        db.execute(f"DROP TABLE {t}")
    for (t,) in db.execute("SELECT name FROM sqlite_master WHERE type = 'trigger'").fetchall():
        db.execute(f"DROP TRIGGER {t}")
    for t, cols in (("journal_entries", ("details", "image", "player_text", "shared", "parent_id")), ("journal_links", ("label",)), ("creatures", ("saves", "skills", "reactions", "lair"))):
        for col in cols:
            db.execute(f"ALTER TABLE {t} DROP COLUMN {col}")
    db.execute("PRAGMA user_version = 26")
    db.commit()
    before = db.execute("SELECT id, title, body, created_at FROM journal_entries").fetchall()
    db.close()
    for _ in range(2):  # and opening it again does nothing more
        app = create_app({"DATA_DIR": data_dir, "TESTING": True})
    db = sqlite3.connect(app.config["DATABASE"])
    assert db.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
    assert db.execute("SELECT id, title, body, created_at FROM journal_entries").fetchall() == before
    db.close()
    assert app.test_client().get("/world").status_code == 200
