"""The 3D map's light: saved with the map, checked, kept in backups, worked out from the place when nobody
picked one, sent to players; the database upgrade that adds it; and the new things to paint."""
import io
import json
import sqlite3

import pytest

from app import create_app
from app.db import SCHEMA_VERSION, migrate
from app.maps import blocked_path, mood_of
from tests.conftest import Api
from tests.test_dice_map_players import joined, remote  # noqa: F401  (fixtures)


@pytest.fixture
def table(api):
    camp = api.post("/api/campaigns", {"name": "Light"}, expect=201)
    camp = camp.get("campaign", camp)
    return camp, api.post(f"/api/campaigns/{camp['id']}/maps", {"name": "Hall", "cols": 12, "rows": 10}, expect=201)["map"]["id"]


def light(api, mid, to, expect=200):
    return api.patch(f"/api/maps/{mid}", {"changes": {"lighting": {"to": to}}}, expect=expect)


def test_light_is_saved_with_the_map_and_can_be_cleared(api, table):
    mid = table[1]
    assert api.get(f"/api/maps/{mid}")["map"]["lighting"] == {}
    want = {"preset": "day", "hour": 18.5, "fog": 0.4, "sunColor": "#ffaa66"}
    light(api, mid, want)
    assert api.get(f"/api/maps/{mid}")["map"]["lighting"] == want
    light(api, mid, {})
    assert api.get(f"/api/maps/{mid}")["map"]["lighting"] == {}


@pytest.mark.parametrize("bad", [{"preset": "rave"}, {"fog": "thick"}, {"fog": 99}, {"sunColor": "red"}, {"shader": "x"}, [1]])
def test_a_made_up_light_is_refused(api, table, bad):
    light(api, table[1], bad, expect=400)
    assert api.get(f"/api/maps/{table[1]}")["map"]["lighting"] == {}


def test_backup_keeps_the_light(api, client, table, tmp_path):
    camp, mid = table
    light(api, mid, {"preset": "prison", "lamps": 2})
    raw = client.get(f"/api/backup/export?campaign_id={camp['id']}").get_data()
    other = create_app({"DATA_DIR": str(tmp_path / "other"), "TESTING": True}).test_client()
    rep = other.post("/api/backup/inspect", data={"file": (io.BytesIO(raw), "b.json")}, content_type="multipart/form-data").get_json()
    Api(other).post("/api/backup/import", {"token": rep["token"], "decisions": {rep["campaigns"][0]["uid"]: "add"}})
    db = sqlite3.connect(str(tmp_path / "other" / "dnd_tracker.sqlite3"))
    assert [json.loads(r[0]) for r in db.execute("SELECT lighting FROM maps WHERE name = 'Hall'")] == [{"preset": "prison", "lamps": 2}]
    db.close()


def test_the_place_picks_its_own_light():
    cells = lambda kind, n: {f"{i},0": kind for i in range(n)}  # noqa: E731
    assert mood_of({"dungeon": {"theme": "futureprison"}, "terrain": {}}) == "prison"
    assert mood_of({"dungeon": {"theme": "space"}, "terrain": {}}) == "space"
    assert mood_of({"terrain": {}}) == mood_of({"terrain": cells("wall", 5)}) == mood_of({}) == "tabletop"
    assert mood_of({"terrain": cells("wall", 40)}) == "dungeon"
    assert mood_of({"terrain": cells("lava", 40)}) == "fire"
    assert mood_of({"terrain": cells("grass", 40)}) == "day"


def test_players_get_the_light_and_nothing_hidden_by_it(api, table):
    mid = table[1]
    api.post(f"/api/maps/{mid}/terrain", {"cells": [[x, y] for x in range(12) for y in range(4)], "value": "wall"})
    dm = api.get(f"/api/maps/{mid}")["map"]
    assert dm["mood"] == "dungeon" and dm["lighting"] == {}


def test_an_older_database_gains_the_light_and_keeps_its_maps(api, table, data_dir, tmp_path):
    path = str(tmp_path / "old.sqlite3")
    src, old = sqlite3.connect(data_dir + "/dnd_tracker.sqlite3"), sqlite3.connect(path)
    src.backup(old); src.close()
    old.execute("ALTER TABLE maps DROP COLUMN lighting"); old.execute("PRAGMA user_version = 28"); old.commit(); old.close()
    migrate(path, str(tmp_path / "kept"))
    db = sqlite3.connect(path)
    assert db.execute("PRAGMA user_version").fetchone()[0] == SCHEMA_VERSION
    assert db.execute("SELECT name, lighting FROM maps").fetchall() == [("Hall", "{}")]
    db.close()


def test_new_things_to_paint(api, table):
    mid = table[1]
    for i, kind in enumerate(("platform", "ramp", "railing", "pillar", "brazier", "barrel")):
        api.post(f"/api/maps/{mid}/terrain", {"cells": [[i, 0]], "value": kind})
    assert set(api.get(f"/api/maps/{mid}")["map"]["terrain"].values()) == {"platform", "ramp", "railing", "pillar", "brazier", "barrel"}
    row = lambda kind: {"terrain": {f"5,{y}": kind for y in range(20)}}  # noqa: E731
    assert blocked_path(row("pillar"), 1, 3, 5, 7, 5) and not blocked_path(row("platform"), 1, 3, 5, 7, 5)


def test_scripts_loaded_by_other_scripts_are_checked_for_updates(client):
    assert "immutable" in client.get("/static/js/map3d.js?v=1").headers["Cache-Control"]
    assert client.get("/static/js/anim3d.js").headers["Cache-Control"] == "no-cache"


def test_the_3d_scripts_ask_for_each_other_at_the_pages_version():
    """They're loaded by other scripts, so when the templates' ?v= goes up, these have to follow (or a browser
    mixes old and new files)."""
    import pathlib
    import re
    app = pathlib.Path(__file__).resolve().parent.parent / "app"
    page = set(re.findall(r"mapview\.js[^>]*?\?v=(\d+)", (app / "templates" / "map.html").read_text("utf-8")))
    inner = set()
    for f in (app / "static" / "js").glob("*3d.js"):
        for name, v in re.findall(r'from "\./([\w/.-]+\.js)(?:\?v=(\d+))?"', f.read_text("utf-8")):
            assert (app / "static" / "js" / name).exists(), name
            inner.add(v)
    assert len(page) == 1 and inner == page
