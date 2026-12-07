"""E2E (2026-12-07): the bar over the map. On the player's turn their moves sit on the map itself
(phone, iPad on its side, laptop): tap one and the bar asks who, with Cancel; off their turn it's gone."""
import json, re, urllib.request, uuid
from common import DM_URL, LAN_URL, SHOTS_DIR
from playwright.sync_api import sync_playwright
import engine

results, problems = [], []
def call(m, path, body=None):
    data = json.dumps(dict(body or {}, op_id=uuid.uuid4().hex)).encode() if m != "GET" else None
    return json.load(urllib.request.urlopen(urllib.request.Request(DM_URL + path, data=data, method=m, headers={"Content-Type": "application/json"})))
def check(c, msg):
    results.append((bool(c), msg)); print(("  PASS " if c else "  FAIL ") + msg, flush=True)

camp = 1
st = [c for c in call("GET", "/api/campaigns")["campaigns"] if c["id"] == camp][0]["settings"]
st["players"]["phone_tabs"] = True
call("PATCH", f"/api/campaigns/{camp}", {"changes": {"settings": {"to": st}}})
chars = {c["name"]: c for c in call("GET", f"/api/campaigns/{camp}/characters")["characters"]}
gid = chars["Gnocchi"]["id"]
for pl in call("GET", f"/api/campaigns/{camp}/players")["players"]:
    call("DELETE", f"/api/players/{pl['id']}")
code = call("POST", f"/api/campaigns/{camp}/join-code", {"action": "new"})["join_code"]

with sync_playwright() as p:
    b = engine.launch(p)
    ctx = b.new_context(viewport={"width": 390, "height": 844}, **engine.mobile(), has_touch=True)
    pg = ctx.new_page(); pg.on("pageerror", lambda e: problems.append(str(e)))
    pg.goto(LAN_URL + "/join"); pg.fill("input[name=code]", code); pg.fill("input[name=name]", "Bar")
    pg.wait_for_selector("#char-field:not([hidden])"); pg.select_option("select[name=character_id]", value=str(gid))
    pg.click("button[type=submit]"); pg.wait_for_url(re.compile("/play")); pg.wait_for_timeout(2500)
    pg.evaluate("document.querySelectorAll('.boss-moment,.handout-pop').forEach(e => e.remove())")
    st = pg.evaluate("fetch('/api/play/state').then(r => r.json())")
    enc = (st.get("encounter") or {}).get("id")
    # not my turn first
    for _ in range(16):
        st = pg.evaluate("fetch('/api/play/state').then(r => r.json())")
        if not (st.get("character") or {}).get("my_turn"): break
        call("POST", f"/api/encounters/{enc}/next", {})
    pg.wait_for_timeout(3000)
    check(not pg.locator("#hotbar").is_visible(), "off your turn: no bar over the map")
    for _ in range(16):
        st = pg.evaluate("fetch('/api/play/state').then(r => r.json())")
        if (st.get("character") or {}).get("my_turn"): break
        call("POST", f"/api/encounters/{enc}/next", {})
    pg.wait_for_timeout(3500)
    pg.evaluate("document.querySelectorAll('.boss-moment,.handout-pop').forEach(e => e.remove())")
    check(pg.locator("#hotbar").is_visible(), "your turn: the bar is on the map")
    bar, stage = pg.locator("#hotbar").bounding_box(), pg.locator("#stage").bounding_box()
    check(bar and stage and bar["y"] >= stage["y"] and bar["y"] + bar["height"] <= stage["y"] + stage["height"] + 1, "it sits inside the map")
    check(bar and bar["y"] + bar["height"] <= 844, "it's on screen without scrolling")
    names = pg.locator("#hotbar .hb-move span").all_inner_texts()
    check("Pasta" in [n.strip() for n in names], f"it has her moves ({names})")
    check(pg.locator("#hotbar .end-turn-btn").count() == 1, "and End turn")
    check(pg.locator("#hotbar .hb-acts").count() == 1, "and how many actions are left")
    pg.screenshot(path=f"{SHOTS_DIR}/hotbar_phone_{engine.NAME}.png")
    pg.locator("#hotbar .hb-move", has_text="Pasta").first.tap(); pg.wait_for_timeout(600)
    check("tap the enemy" in pg.locator("#hotbar").inner_text(), "tap Pasta: the bar asks for the enemy")
    pg.screenshot(path=f"{SHOTS_DIR}/hotbar_pick_{engine.NAME}.png")
    pg.locator("#hotbar .btn", has_text="Cancel").tap(); pg.wait_for_timeout(500)
    check(pg.locator("#hotbar .hb-move").count() >= 1, "Cancel: the moves are back")
    pg.set_viewport_size({"width": 1180, "height": 820}); pg.wait_for_timeout(800)
    check(pg.locator("#hotbar").is_visible(), "iPad on its side: the bar too")
    pg.screenshot(path=f"{SHOTS_DIR}/hotbar_ipad_{engine.NAME}.png")
    ctx.close(); b.close()
for pl in call("GET", f"/api/campaigns/{camp}/players")["players"]:
    call("DELETE", f"/api/players/{pl['id']}")
check(not problems, "no page errors" + ("" if not problems else ": " + "; ".join(problems[:3])))
print(f"e2e_hotbar.py [{engine.NAME}]: {sum(1 for ok, _ in results if ok)} passed, {sum(1 for ok, _ in results if not ok)} failed")
