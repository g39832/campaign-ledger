"""E2E (2026-12-07): Yamato's Phantom Blade cone is pointed by the player: tap it, then drag (or tap) on the
map and the cone turns to face that way; Use hits whoever's in it."""
import json, re, urllib.request, urllib.error, uuid, math
from common import DM_URL, LAN_URL, SHOTS_DIR
from playwright.sync_api import sync_playwright
import engine

results, problems = [], []
CATCH_VIEW = """
(() => { let real; Object.defineProperty(window, 'MapView', { configurable: true, get() { return real; },
  set(v) { real = class extends v { constructor(...a) { super(...a); window.__view = this; } }; } }); })();
"""
def call(m, path, body=None):
    data = json.dumps(dict(body or {}, op_id=uuid.uuid4().hex)).encode() if m != "GET" else None
    try:
        return json.load(urllib.request.urlopen(urllib.request.Request(DM_URL + path, data=data, method=m, headers={"Content-Type": "application/json"})))
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{m} {path}: {e.code} {e.read()[:300]}")
def check(c, msg):
    results.append((bool(c), msg)); print(("  PASS " if c else "  FAIL ") + msg, flush=True)

camp = 1
call("POST", f"/api/campaigns/{camp}/test-room/end")
for pl in call("GET", f"/api/campaigns/{camp}/players")["players"]:
    call("DELETE", f"/api/players/{pl['id']}")
chars = {c["name"]: c for c in call("GET", f"/api/campaigns/{camp}/characters")["characters"]}
room = call("POST", f"/api/campaigns/{camp}/test-room")["test_room"]
enc, mid = room["encounter_id"], room["map_id"]
by = {c["name"]: c["id"] for c in call("GET", f"/api/encounters/{enc}")["combatants"]}
toks = {t["display"]: t for t in call("GET", f"/api/maps/{mid}")["tokens"]}
yt, d1 = toks["Yamato"], toks["Training Dummy 1 (AC 10)"]
call("POST", f"/api/encounters/{enc}/set-turn", {"combatant_id": by["Yamato"]})
call("POST", f"/api/tokens/{yt['id']}/move", {"x": d1["x"] - 2, "y": d1["y"]})
call("POST", f"/api/encounters/{enc}/set-turn", {"combatant_id": by["Yamato"]})
code = call("POST", f"/api/campaigns/{camp}/join-code", {"action": "new"})["join_code"]

with sync_playwright() as p:
    b = engine.launch(p)
    ctx = b.new_context(viewport={"width": 1400, "height": 900}); ctx.add_init_script(CATCH_VIEW)
    pg = ctx.new_page(); pg.on("pageerror", lambda e: problems.append(str(e)))
    pg.goto(LAN_URL + "/join"); pg.fill("input[name=code]", code); pg.fill("input[name=name]", "Yam")
    pg.wait_for_selector("#char-field:not([hidden])"); pg.select_option("select[name=character_id]", value=str(chars["Yamato"]["id"]))
    pg.click("button[type=submit]"); pg.wait_for_url(re.compile("/play")); pg.wait_for_timeout(3000)
    pg.evaluate("document.querySelectorAll('.boss-moment,.handout-pop').forEach(e => e.remove())")
    blade = pg.locator("#hotbar .hb-move", has_text="Phantom Blade")
    check(blade.count() == 1, "the bar has Phantom Blade")
    blade.first.click(); pg.wait_for_timeout(700)
    st = pg.evaluate("({tool: window.__view.tool, dir: window.__view.aim && window.__view.aim.shape.dir, drawer: document.body.classList.contains('drawer-open'), bar: document.getElementById('hotbar').innerText})")
    check(st["tool"] == "aim" and st["dir"] is not None, f"tap it: aiming on the map ({st['tool']}, dir {st['dir']})")
    check(not st["drawer"], "the side drawer stays shut")
    check("drag on the map" in st["bar"], f"the bar says drag to point it ({st['bar'][:80]!r})")
    pg.screenshot(path=f"{SHOTS_DIR}/yamato_aim_1_{engine.NAME}.png")
    # point it straight down (south of Yamato): drag on the map
    box = pg.locator("#stage canvas").first.bounding_box()
    sp = pg.evaluate("""() => { const v = window.__view, t = v.tokens.find((x) => x.display === 'Yamato'), cp = v.map.cell_px * (v.view.s || 1);
        const r = v.canvas.getBoundingClientRect(); const [ox, oy] = [v.view.x || 0, v.view.y || 0];
        return { cp, ox, oy, tx: t.x, ty: t.y, w: r.width, h: r.height, keys: Object.keys(v.view) }; }""")
    print("view", sp)
    def screen(gx, gy):  # grid -> page pixels, via the map's own transform
        return pg.evaluate("""([gx, gy]) => { const v = window.__view, r = v.canvas.getBoundingClientRect(), m = v.map;
            const k = r.width / v.canvas.width || 1, px = v.view.tx + v.view.s * (m.offset_x + gx * m.cell_px), py = v.view.ty + v.view.s * (m.offset_y + gy * m.cell_px);
            const [cx, cy] = v.toCell(px, py); window.__chk = [cx, cy];
            return [r.left + px * (v.pos ? 1 : 1), r.top + py]; }""", [gx, gy])
    cx, cy = yt and (d1["x"] - 2 + 0.5), d1["y"] + 0.5
    for tx, ty, want in ((cx, cy + 4, 90), (cx - 4, cy, 180), (cx, cy - 4, -90)):
        x, y = screen(tx, ty)
        pg.mouse.move(x, y); pg.mouse.down(); pg.mouse.move(x + 2, y + 2); pg.mouse.move(x, y); pg.mouse.up(); pg.wait_for_timeout(400)
        d = pg.evaluate("window.__view.aim && window.__view.aim.shape.dir")
        ok = d is not None and abs(((d - want + 180) % 360) - 180) <= 10
        check(ok, f"drag toward {want}°: the cone faces {d}°")
    pg.screenshot(path=f"{SHOTS_DIR}/yamato_aim_2_{engine.NAME}.png")
    ctx.close(); b.close()
call("POST", f"/api/campaigns/{camp}/test-room/end")
check(not problems, "no page errors" + ("" if not problems else ": " + "; ".join(problems[:3])))
print(f"e2e_yamato_aim.py [{engine.NAME}]: {sum(1 for ok, _ in results if ok)} passed, {sum(1 for ok, _ in results if not ok)} failed")
