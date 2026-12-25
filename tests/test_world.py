"""The world database, sessions, timeline and what players may read (app/world.py)."""
import io

from PIL import Image

from tests.test_dice_map_players import joined  # noqa: F401  (fixture)



def rec(api, cid, kind, title, **more):
    return api.post(f"/api/campaigns/{cid}/journal", dict(kind=kind, title=title, **more), 201)["entry"]


def save(api, e, **values):
    return api.patch(f"/api/journal/{e['id']}", {"changes": {k: {"from": e.get(k), "to": v} for k, v in values.items()}})["entry"]


def related(api, e):
    return {(r["name"], r["label"], r["how"]) for r in api.get(f"/api/world/{e['id']}")["entry"]["related"]}


def png():
    b = io.BytesIO()
    Image.new("RGB", (40, 30), "red").save(b, "PNG")
    b.seek(0)
    return b


def test_links_read_right_from_both_sides(api):
    cid = api.campaign()["id"]
    npc, guild = rec(api, cid, "npc", "Mira"), rec(api, cid, "faction", "Lantern Guild")
    api.post(f"/api/world/{npc['id']}/link", {"type": "entry", "id": guild["id"], "label": "member of"})
    assert ("Lantern Guild", "member of", "link") in related(api, npc)
    back = [r for r in api.get(f"/api/world/{guild['id']}")["entry"]["related"] if r["name"] == "Mira"][0]
    assert back["label"] != "member of" and back["removable"]
    api.post(f"/api/world/{guild['id']}/unlink", back["removable"])  # can be taken off from either side
    assert related(api, npc) == set()


def test_mentions_make_backlinks_and_follow_a_rename(api):
    cid = api.campaign()["id"]
    npc = rec(api, cid, "npc", "Mira")
    quest = rec(api, cid, "quest", "The Lost Bell", body="Ask [[Mira]] or [[mira|the innkeeper]].")
    assert ("The Lost Bell", "", "mention") in related(api, npc)
    save(api, npc, title="Mira Vane")
    api.post(f"/api/world/{npc['id']}/renamed", {"from": "Mira"})
    body = api.get(f"/api/journal/{quest['id']}")["entry"]["body"]
    assert body == "Ask [[Mira Vane]] or [[Mira Vane|the innkeeper]]."
    assert ("The Lost Bell", "", "mention") in related(api, npc)


def test_rename_leaves_mentions_of_someone_else_with_the_old_name(api):
    cid = api.campaign()["id"]
    a = rec(api, cid, "npc", "Mira")
    rec(api, cid, "npc", "Mira")
    q = rec(api, cid, "note", "n", body="[[Mira]]")
    save(api, a, title="Tov")
    api.post(f"/api/world/{a['id']}/renamed", {"from": "Mira"})
    assert api.get(f"/api/journal/{q['id']}")["entry"]["body"] == "[[Mira]]"


def test_deleting_a_record_takes_its_links_with_it(api):
    cid = api.campaign()["id"]
    a, b = rec(api, cid, "npc", "A"), rec(api, cid, "location", "B")
    ch = api.character(cid)
    api.post(f"/api/world/{a['id']}/link", {"type": "entry", "id": b["id"], "label": ""})
    api.post(f"/api/world/{a['id']}/link", {"type": "character", "id": ch["id"], "label": ""})
    assert len(related(api, a)) == 2
    api.delete(f"/api/journal/{b['id']}")
    assert {r[0] for r in related(api, a)} == {"Hero"}


def test_places_nest_but_never_in_themselves(api):
    cid = api.campaign()["id"]
    a, b = rec(api, cid, "location", "Coast"), rec(api, cid, "location", "Town")
    save(api, b, parent_id=a["id"])
    assert [p["title"] for p in api.get(f"/api/world/{b['id']}")["entry"]["parents"]] == ["Coast"]
    api.patch(f"/api/journal/{a['id']}", {"changes": {"parent_id": {"from": None, "to": b["id"]}}}, 400)
    other = rec(api, api.campaign("Other")["id"], "location", "Elsewhere")
    api.patch(f"/api/journal/{a['id']}", {"changes": {"parent_id": {"from": None, "to": other["id"]}}}, 400)
    api.post(f"/api/world/{a['id']}/link", {"type": "entry", "id": other["id"], "label": ""}, 400)


def test_details_are_checked_and_kept(api):
    cid = api.campaign()["id"]
    q = rec(api, cid, "quest", "Q")
    d = {"objectives": [{"text": "Find it", "done": True}, {"text": "Hide it", "hidden": True}], "something_newer": 1}
    q = save(api, q, details=d)
    assert q["details"]["objectives"][0] == {"text": "Find it", "done": True, "hidden": False}
    assert q["details"]["something_newer"] == 1
    api.patch(f"/api/journal/{q['id']}", {"changes": {"details": {"from": q["details"], "to": {"objectives": "no"}}}}, 400)
    api.patch(f"/api/journal/{q['id']}", {"changes": {"details": {"from": q["details"], "to": {"pins": [{"x": 3, "y": 0}]}}}}, 400)


def test_players_see_only_what_is_shared(app, api):
    cid = api.campaign()["id"]
    api.post(f"/api/campaigns/{cid}/join-code", {"action": "new"})
    npc = rec(api, cid, "npc", "Vess", body="PRIVATE NOTE")
    rec(api, cid, "npc", "Hidden Hand")
    save(api, npc, shared=True, player_text="Runs the inn. Fears [[Hidden Hand]].", details={"secrets": "SECRET LINE", "goals": "SECRET GOAL"})
    quest = rec(api, cid, "quest", "Bell")
    save(api, quest, shared=True, details={"objectives": [{"text": "Go north", "done": False}, {"text": "HIDDEN STEP", "hidden": True}]})
    page = app.test_client().get("/play/world", environ_base={"REMOTE_ADDR": "127.0.0.1"}).get_data(as_text=True)
    assert "Runs the inn" in page and "Go north" in page
    for leak in ("PRIVATE NOTE", "SECRET", "HIDDEN STEP", "[[Hidden Hand"):
        assert leak not in page
    # someone on the network who hasn't joined gets nothing, and the DM's own world pages stay the DM's
    out = app.test_client()
    for url in ("/play/world", "/world", f"/world/{npc['id']}", "/gm", f"/api/world/{npc['id']}", f"/api/campaigns/{cid}/search?q=vess"):
        r = out.get(url, environ_base={"REMOTE_ADDR": "192.168.1.77"})
        assert r.status_code in (302, 401, 403) and "PRIVATE" not in r.get_data(as_text=True), url


def test_pictures(client, api):
    cid = api.campaign()["id"]
    e = rec(api, cid, "location", "Town")
    r = client.post(f"/api/world/{e['id']}/image", data={"file": (png(), "a.png")})
    name = r.get_json()["entry"]["image"]
    assert client.get("/api/uploads/" + name).status_code == 200
    assert client.post(f"/api/world/{e['id']}/image", data={"file": (io.BytesIO(b"nope"), "a.png")}).status_code == 400
    assert client.post("/api/world/pictures", data={"file": (png(), "b.png")}).get_json()["name"]
    assert api.delete(f"/api/world/{e['id']}/image")["entry"]["image"] in (None, "")


def test_duplicate_is_private_and_separate(api):
    cid = api.campaign()["id"]
    e = save(api, rec(api, cid, "npc", "Guard"), shared=True, details={"goals": "sleep"})
    copy = api.post(f"/api/world/{e['id']}/duplicate", {}, 201)["entry"]
    assert copy["id"] != e["id"] and copy["details"]["goals"] == "sleep" and not copy["shared"]


def test_timeline_order_sticks(api):
    cid = api.campaign()["id"]
    a, b, c = (rec(api, cid, "event", t) for t in "abc")
    d = api.post(f"/api/campaigns/{cid}/timeline/order", {"ids": [c["id"], a["id"], b["id"]]})
    assert [x["title"] for x in d["timeline"]] == ["c", "a", "b"]
    api.post(f"/api/campaigns/{cid}/timeline/order", {"ids": [999]}, 400)


def test_search_finds_all_kinds(api):
    cid = api.campaign()["id"]
    rec(api, cid, "npc", "Ravenna", body="keeps the lighthouse")
    api.character(cid, name="Raven")
    names = {r["name"] for r in api.get(f"/api/campaigns/{cid}/search?q=raven")["results"]}
    assert {"Ravenna", "Raven"} <= names
    assert any(r["name"] == "Ravenna" for r in api.get(f"/api/campaigns/{cid}/search?q=lighthouse")["results"])
    assert any(r["name"] == "Prone" for r in api.get(f"/api/campaigns/{cid}/search?q=prone")["results"])
    assert api.get(f"/api/campaigns/{cid}/search?q=%25")["results"] == []


def test_every_page_opens_empty_and_full(client, api):
    urls = ["/", "/world", "/timeline", "/gm", "/tables", "/homebrew", "/encounters/plan", "/play/world", "/combat", "/journal", "/creatures", "/settings", "/characters", "/map"]
    cid = api.campaign()["id"]
    kinds = ["npc", "location", "faction", "quest", "mystery", "item", "lore", "event", "session", "discovery", "decision", "hook", "loot", "note"]
    for u in urls + ["/world/kind/" + k for k in kinds]:
        assert client.get(u).status_code == 200, u
    ids = [rec(api, cid, k, k)["id"] for k in kinds]
    ch, enc = api.character(cid), api.encounter(cid)["encounter"]["id"]
    for u in urls + [f"/world/{i}" for i in ids] + [f"/characters/{ch['id']}", f"/combat/{enc}", f"/encounters/{enc}/plan"]:
        assert client.get(u).status_code == 200, u
    assert client.get("/world/kind/nothing").status_code == 404 and client.get("/world/9999").status_code == 404


def test_pages_send_the_browser_to_a_campaign_first(client):
    for u in ("/world", "/gm", "/tables", "/homebrew", "/timeline", "/encounters/plan"):
        assert client.get(u).status_code == 302, u


def test_a_joined_player_reads_the_shared_world_and_nothing_else(client, api, joined):
    cid, pc = joined["camp"]["id"], joined["pa"].c
    e = rec(api, cid, "npc", "Vess", body="PRIVATE NOTE")
    client.post(f"/api/world/{e['id']}/image", data={"file": (png(), "a.png")})
    name = api.get(f"/api/world/{e['id']}")["entry"]["image"]
    assert "Vess" not in pc.get("/play/world").get_data(as_text=True)
    assert pc.get("/api/uploads/" + name).status_code == 404
    save(api, e, shared=True, player_text="The innkeeper.")
    page = pc.get("/play/world").get_data(as_text=True)
    assert "The innkeeper." in page and "PRIVATE" not in page
    assert pc.get("/api/uploads/" + name).status_code == 200
    for url in (f"/world/{e['id']}", "/gm", f"/api/world/{e['id']}", f"/api/campaigns/{cid}/names", f"/api/campaigns/{cid}/search?q=vess", f"/api/campaigns/{cid}/tables", f"/api/campaigns/{cid}/homebrew"):
        r = pc.get(url)
        assert r.status_code in (302, 401, 403) and "PRIVATE" not in r.get_data(as_text=True), url
    assert pc.post(f"/api/world/{e['id']}/duplicate", json={"op_id": "x"}).status_code == 403
    assert '/play/world' in pc.get("/play").get_data(as_text=True)
