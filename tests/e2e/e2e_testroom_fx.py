"""E2E (2026-12-07): the test battle room and the new spell animations.
The DM opens the room from the dashboard (one button): the party, three training dummies and a
sparring knight on an arena map, shared with the players. On it the new looks play on the DM's
map and a phone: Fireball's blast, the Sun Hawk's Flame Strike pillar, Burning Hands' fan of fire,
Blight's withering, Holy Arsenal's golden shield, Blur's afterimages, a summon's beam. Ending the
test (two taps on the bar) puts everything back and closes the room."""
import json, re, urllib.request, uuid
from common import DM_URL, LAN_URL, SHOTS_DIR  # noqa: E402
from playwright.sync_api import sync_playwright
import engine

DM, LAN, SHOTS = DM_URL, LAN_URL, SHOTS_DIR
results, problems = [], []
CATCH_VIEW = """
(() => { let real; Object.defineProperty(window, 'MapView', { configurable: true, get() { return real; },
  set(v) { real = class extends v { constructor(...a) { super(...a); window.__view = this; } }; } }); })();
"""
FX = "() => (window.__view && window.__view.fx || []).map((f) => f.type + (f.style ? ':' + f.style : ''))"


def call(m, path, body=None):
    data = json.dumps(dict(body or {}, op_id=uuid.uuid4().hex)).encode() if m != "GET" else None
    return json.load(urllib.request.urlopen(urllib.request.Request(DM + path, data=data, method=m, headers={"Content-Type": "application/json"})))


def check(c, msg):
    results.append((bool(c), msg)); print(("  PASS " if c else "  FAIL ") + msg, flush=True)


camp = 1
call("POST", f"/api/campaigns/{camp}/test-room/end")
for pl in call("GET", f"/api/campaigns/{camp}/players")["players"]:
    call("DELETE", f"/api/players/{pl['id']}")
chars = {c["name"]: c for c in call("GET", f"/api/campaigns/{camp}/characters")["characters"]}
hp_before = {n: c["current_hp"] for n, c in chars.items()}
live_before = next(c for c in call("GET", "/api/campaigns")["campaigns"] if c["id"] == camp).get("live_map_id")
code = call("POST", f"/api/campaigns/{camp}/join-code", {"action": "new"})["join_code"]

with sync_playwright() as p:
    b = engine.launch(p)
    dctx = b.new_context(viewport={"width": 1400, "height": 900}); dctx.add_init_script(CATCH_VIEW)
    pg = dctx.new_page(); pg.on("pageerror", lambda e: problems.append(f"DM JS error: {e}"))
    print(f"== [{engine.NAME}] the DM opens the test battle room")
    pg.goto(DM + "/"); pg.wait_for_timeout(800)
    btn = pg.locator("[data-test-room=open]")
    check(btn.is_visible(), "the dashboard has a Test battle room button")
    btn.click(); pg.wait_for_url(re.compile(r"/map/\d+"), timeout=15000); pg.wait_for_timeout(1500)
    room = call("GET", f"/api/campaigns/{camp}/test-room")["test_room"]
    check(room and pg.url.endswith(f"/map/{room['map_id']}"), "it opens straight onto the practice map")
    check(pg.locator(".test-room-bar").is_visible(), "a bar says the test room is open")
    st = call("GET", f"/api/encounters/{room['encounter_id']}")
    by = {c["name"]: c for c in st["combatants"]}
    check(sum(n.startswith("Training Dummy") for n in by) == 3 and "Sparring Knight" in by, "three dummies and a sparring knight")
    check(all(n in by for n in chars if chars[n].get("kind", "pc") == "pc" and not chars[n].get("archived")), "the whole party is in it")
    check(st["encounter"]["status"] == "active", "the practice fight has started")

    ctx = b.new_context(viewport={"width": 390, "height": 844}, **engine.mobile(), has_touch=True); ctx.add_init_script(CATCH_VIEW)
    ph = ctx.new_page(); ph.on("pageerror", lambda e: problems.append(f"phone JS error: {e}"))
    ph.goto(LAN + "/join"); ph.fill("input[name=code]", code); ph.fill("input[name=name]", "Lux")
    ph.wait_for_selector("#char-field:not([hidden])"); ph.select_option("select[name=character_id]", value=str(chars["Lux Fedelis"]["id"]))
    ph.click("button[type=submit]"); ph.wait_for_url(re.compile("/play")); ph.wait_for_timeout(2500)
    ph.evaluate("document.querySelectorAll('.boss-moment').forEach(e => e.remove())")
    names = ph.evaluate("(window.__view && window.__view.tokens || []).map((t) => t.display)")
    check(any(n.startswith("Training Dummy") for n in names), "the player's phone shows the practice map")

    # the animations, sent the way a cast sends them
    toks = {t["display"]: t for t in call("GET", f"/api/maps/{room['map_id']}")["tokens"]}
    d1, d2 = toks["Training Dummy 1 (AC 10)"], toks["Training Dummy 2 (AC 14)"]
    lux, moni = by["Lux Fedelis"]["id"], by["Moni Easter"]["id"]
    dummies = [by[n]["id"] for n in by if n.startswith("Training Dummy")]
    mid_xy = [d1["x"] + 0.5, (d1["y"] + d2["y"]) / 2 + 0.5]
    shows = [
        ("fireball", "blast", {"by": moni, "targets": [{"id": i, "how": "failed"} for i in dummies[:2]], "name": "Fireball", "damage_type": "fire",
                               "area": {"kind": "circle", "size": 20, "at": mid_xy}}, 700),
        ("flamestrike", "pillar", {"by": lux, "targets": [{"id": dummies[0], "how": "failed"}], "name": "Flame Strike", "damage_type": "fire",
                                   "area": {"kind": "circle", "size": 10, "at": [d1["x"] + 0.5, d1["y"] + 0.5]}}, 1100),
        ("burninghands", "flamecone", {"by": moni, "targets": [{"id": dummies[0], "how": "failed"}], "name": "Burning Hands", "damage_type": "fire",
                                       "area": {"kind": "cone", "size": 15}}, 500),
        ("blight", "attack:wither", {"by": moni, "targets": [{"id": dummies[1], "how": "failed"}], "name": "Blight", "damage_type": "necrotic"}, 500),
        ("holyarsenal", "attack:ward", {"by": lux, "targets": [{"id": moni, "how": "auto"}], "name": "Holy Arsenal", "kind": "buff"}, 500),
        ("blur", "attack:blur", {"by": moni, "targets": [{"id": moni, "how": "auto"}], "name": "Blur", "kind": "buff"}, 500),
        ("summon", "attack:summon", {"targets": [{"id": by["Sparring Knight"]["id"], "how": "auto"}], "name": "Sun Hawk", "kind": "buff", "style": "summon"}, 400),
    ]
    for key, want, body, wait in shows:
        call("POST", f"/api/maps/{room['map_id']}/fx", body)
        seen_dm = seen_ph = None
        for _ in range(60):
            pg.wait_for_timeout(100)
            seen_dm = pg.evaluate(FX); seen_ph = ph.evaluate(FX)
            if want in seen_dm and want in seen_ph:
                break
        check(want in (seen_dm or []), f"{body['name']}: the DM's map plays it ({want})")
        check(want in (seen_ph or []), f"{body['name']}: the phone plays it too")
        pg.wait_for_timeout(wait)
        pg.screenshot(path=f"{SHOTS}/fx_{key}_{engine.NAME}.png")
        pg.wait_for_timeout(2600)

    # a hit in the test room, then the test ends: HP back, room gone
    call("POST", f"/api/combatants/{by['Lux Fedelis']['id']}/hp", {"op": "damage", "amount": 7})
    pg.goto(DM + "/"); pg.wait_for_timeout(600)
    end = pg.locator(".test-room-bar [data-test-room=end]")
    check(end.is_visible() and pg.locator("[data-test-room=open]").count() == 0, "on the dashboard: the bar, no second Open button")
    end.click(); pg.wait_for_timeout(300)
    check("Tap again" in end.inner_text(), "ending asks for a second tap")
    end.click(); pg.wait_for_timeout(2500)
    check(call("GET", f"/api/campaigns/{camp}/test-room")["test_room"] is None, "the test room is closed")
    after = {c["name"]: c["current_hp"] for c in call("GET", f"/api/campaigns/{camp}/characters")["characters"]}
    check(after == hp_before, "everyone's HP is back how it was")
    live_after = next(c for c in call("GET", "/api/campaigns")["campaigns"] if c["id"] == camp).get("live_map_id")
    check(live_after == live_before, "the players are back on the map they had before")
    check(pg.locator(".test-room-bar").count() == 0, "the bar is gone")
    ctx.close(); dctx.close(); b.close()

for pl in call("GET", f"/api/campaigns/{camp}/players")["players"]:
    call("DELETE", f"/api/players/{pl['id']}")
check(not problems, "no page errors" + ("" if not problems else ": " + "; ".join(problems[:3])))
print(f"e2e_testroom_fx.py [{engine.NAME}]: {sum(1 for ok, _ in results if ok)} passed, {sum(1 for ok, _ in results if not ok)} failed")
