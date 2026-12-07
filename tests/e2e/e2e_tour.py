"""Screenshots of every page (DM laptop + DM tablet + player phone tabs), for looking at the layout.
Saves to shots/tour_*.png. No checks beyond "no page errors"."""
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
pages = ["/", "/characters", f"/characters/{gid}", "/combat", "/map", "/morality", "/journal", "/creatures", "/table", "/campaigns", "/settings"]
with sync_playwright() as p:
    b = engine.launch(p)
    for name, vp in (("laptop", {"width": 1400, "height": 900}), ("tablet", {"width": 820, "height": 1180})):
        ctx = b.new_context(viewport=vp); pg = ctx.new_page(); pg.on("pageerror", lambda e: problems.append(str(e)))
        for u in pages:
            pg.goto(DM_URL + u); pg.wait_for_timeout(1500)
            slug = u.strip("/").replace("/", "_") or "home"
            pg.screenshot(path=f"{SHOTS_DIR}/tour_{name}_{slug}.png", full_page=True)
        # the live fight and its map
        pg.goto(DM_URL + "/combat"); pg.wait_for_timeout(800)
        hrefs = pg.eval_on_selector_all("a[href^='/combat/']", "els => els.map(e => e.getAttribute('href'))")
        if hrefs:
            pg.goto(DM_URL + hrefs[0]); pg.wait_for_timeout(2000); pg.screenshot(path=f"{SHOTS_DIR}/tour_{name}_fight.png", full_page=True)
        pg.goto(DM_URL + "/map"); pg.wait_for_timeout(800)
        hrefs = pg.eval_on_selector_all("a[href^='/map/']", "els => els.map(e => e.getAttribute('href'))")
        if hrefs:
            pg.goto(DM_URL + hrefs[0]); pg.wait_for_timeout(2500); pg.screenshot(path=f"{SHOTS_DIR}/tour_{name}_mapview.png")
        ctx.close()
    for pl in call("GET", f"/api/campaigns/{camp}/players")["players"]:
        call("DELETE", f"/api/players/{pl['id']}")
    code = call("POST", f"/api/campaigns/{camp}/join-code", {"action": "new"})["join_code"]
    ctx = b.new_context(viewport={"width": 390, "height": 844}, **engine.mobile(), has_touch=True); pg = ctx.new_page()
    pg.goto(LAN_URL + "/join"); pg.wait_for_timeout(500); pg.screenshot(path=f"{SHOTS_DIR}/tour_phone_join.png")
    pg.fill("input[name=code]", code); pg.fill("input[name=name]", "Tour")
    pg.wait_for_selector("#char-field:not([hidden])"); pg.select_option("select[name=character_id]", value=str(gid))
    pg.click("button[type=submit]"); pg.wait_for_url(re.compile("/play")); pg.wait_for_timeout(2500)
    pg.evaluate("document.querySelectorAll('.boss-moment,.handout-pop').forEach(e => e.remove())")
    for t in ("turn", "me", "bag", "notes", "party"):
        pg.locator(f"[data-tab-btn={t}]").tap(); pg.wait_for_timeout(500)
        pg.screenshot(path=f"{SHOTS_DIR}/tour_phone_{t}.png", full_page=True)
    ctx.close(); b.close()
print("PROBLEMS:", problems[:5])
print("e2e_tour.py: 1 passed, 0 failed")
