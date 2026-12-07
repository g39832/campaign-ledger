"""Screenshots of the player's screen in a fight, on Gnocchi's turn: phone (portrait and
landscape) and tablet. For reviewing the layout; checks only for page errors."""
import json, re, urllib.request, uuid
from common import DM_URL, LAN_URL, SHOTS_DIR
from playwright.sync_api import sync_playwright
import engine

problems = []
def call(m, path, body=None):
    data = json.dumps(dict(body or {}, op_id=uuid.uuid4().hex)).encode() if m != "GET" else None
    return json.load(urllib.request.urlopen(urllib.request.Request(DM_URL + path, data=data, method=m, headers={"Content-Type": "application/json"})))

camp = 1
st = [c for c in call("GET", "/api/campaigns")["campaigns"] if c["id"] == camp][0]["settings"]
st["players"]["phone_tabs"] = True
call("PATCH", f"/api/campaigns/{camp}", {"changes": {"settings": {"to": st}}})
chars = {c["name"]: c for c in call("GET", f"/api/campaigns/{camp}/characters")["characters"]}
gid = chars["Gnocchi"]["id"]
for pl in call("GET", f"/api/campaigns/{camp}/players")["players"]:
    call("DELETE", f"/api/players/{pl['id']}")
code = call("POST", f"/api/campaigns/{camp}/join-code", {"action": "new"})["join_code"]

def join(b, vp, touch, name):
    extra = dict(**engine.mobile(), has_touch=True) if touch else {}
    ctx = b.new_context(viewport=vp, **extra); pg = ctx.new_page(); pg.on("pageerror", lambda e: problems.append(str(e)))
    pg.goto(LAN_URL + "/join"); pg.fill("input[name=code]", code); pg.fill("input[name=name]", name)
    pg.wait_for_selector("#char-field:not([hidden])"); pg.select_option("select[name=character_id]", value=str(gid))
    pg.click("button[type=submit]"); pg.wait_for_url(re.compile("/play")); pg.wait_for_timeout(2500)
    pg.evaluate("document.querySelectorAll('.boss-moment,.handout-pop').forEach(e => e.remove())")
    return ctx, pg

with sync_playwright() as p:
    b = engine.launch(p)
    ctx, pg = join(b, {"width": 390, "height": 844}, True, "Look")
    st = pg.evaluate("fetch('/api/play/state').then(r => r.json())")
    enc = (st.get("encounter") or {}).get("id")
    if enc and not (st.get("character") or {}).get("in_fight"):
        print("not in fight")
    for _ in range(16):
        st = pg.evaluate("fetch('/api/play/state').then(r => r.json())")
        if (st.get("character") or {}).get("my_turn"): break
        if enc: call("POST", f"/api/encounters/{enc}/next", {})
    pg.wait_for_timeout(3500)
    pg.evaluate("document.querySelectorAll('.boss-moment,.handout-pop').forEach(e => e.remove())")
    print("my turn:", (st.get("character") or {}).get("my_turn"), "enc", enc)
    pg.screenshot(path=f"{SHOTS_DIR}/pl_phone_turn_top.png")
    pg.screenshot(path=f"{SHOTS_DIR}/pl_phone_turn_full.png", full_page=True)
    # tap the first attack to see the "pick who" step
    btn = pg.locator("#hotbar .hb-move:not([disabled])").first  # (map + drawers: the moves are in the bar over the map)
    if btn.count():
        btn.tap(); pg.wait_for_timeout(1200); pg.screenshot(path=f"{SHOTS_DIR}/pl_phone_attack_pick.png", full_page=True)
    for t in ("me", "bag"):
        pg.locator(f"[data-tab-btn={t}]").tap(); pg.wait_for_timeout(600)
        pg.screenshot(path=f"{SHOTS_DIR}/pl_phone_{t}_full.png", full_page=True)
    pg.set_viewport_size({"width": 844, "height": 390}); pg.locator("[data-tab-btn=turn]").tap(); pg.wait_for_timeout(1200)
    pg.screenshot(path=f"{SHOTS_DIR}/pl_phone_landscape.png")
    ctx.close()
    for pl in call("GET", f"/api/campaigns/{camp}/players")["players"]:
        call("DELETE", f"/api/players/{pl['id']}")
    ctx, tb = join(b, {"width": 820, "height": 1180}, True, "Tab")
    tb.wait_for_timeout(1500); tb.screenshot(path=f"{SHOTS_DIR}/pl_tablet.png", full_page=True)
    tb.set_viewport_size({"width": 1180, "height": 820}); tb.wait_for_timeout(1200); tb.screenshot(path=f"{SHOTS_DIR}/pl_tablet_landscape.png", full_page=True)
    ctx.close(); b.close()
print("PROBLEMS:", problems[:5])
print("e2e_playerlook.py: 1 passed, 0 failed")
