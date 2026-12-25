"""E2E: the 3D battle map. The DM's tools work on it (move a piece, measure, reveal, paint, areas, ping),
it goes back to 2D cleanly, a device without 3D stays on the flat map, and a player on a phone moves
their own piece and never receives what's in the fog. Changes data: run it on a copy (run.py)."""
import json, os, re, sys, urllib.request, uuid
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import DM_URL, LAN_URL, SHOTS_DIR  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402
import engine  # noqa: E402

results, problems = [], []
CATCH = "let R; Object.defineProperty(window, 'MapView', { configurable: true, get() { return R; }, set(v) { R = class extends v { constructor(...a) { super(...a); window.__v = this; } }; } });"
# where a spot on the table is on the page
SPOT = """([x, y, h]) => { const t = __v.three, r = __v.canvas.getBoundingClientRect(); t.place(); const p = t.camera.position.clone().set(x, h || 0, y).project(t.camera);
  return [r.left + (p.x + 1) / 2 * r.width, r.top + (1 - p.y) / 2 * r.height]; }"""


def call(m, path, body=None):
    data = json.dumps(dict(body or {}, op_id=uuid.uuid4().hex)).encode() if m != "GET" else None
    return json.load(urllib.request.urlopen(urllib.request.Request(DM_URL + path, data=data, method=m, headers={"Content-Type": "application/json"})))


def check(ok, msg):
    results.append((bool(ok), msg)); print(("  PASS " if ok else "  FAIL ") + msg, flush=True)


hero = [c for c in call("GET", "/api/campaigns/1/characters")["characters"] if c["kind"] == "pc" and not c["archived"]][0]
mid = call("POST", "/api/campaigns/1/maps", {"name": "3D test", "cols": 16, "rows": 12}).get("map", {}).get("id")
paint = lambda cells, v: call("POST", f"/api/maps/{mid}/terrain", {"cells": cells, "value": v})  # noqa: E731
paint([[x, y] for x in range(16) for y in range(12)], "stone")
paint([[x, y] for x in range(16) for y in (0, 11)] + [[x, y] for x in (0, 15) for y in range(12)] + [[8, y] for y in range(12) if y != 5], "wall")
paint([[8, 5]], "door"); paint([[12, 3]], "reactor"); paint([[3, 9], [4, 9], [5, 9]], "fence"); paint([[13, 9]], "tree")
call("POST", f"/api/maps/{mid}/tokens", {"character_id": hero["id"], "x": 3, "y": 4})
call("POST", f"/api/maps/{mid}/tokens", {"label": "Lurker", "kind": "enemy", "x": 12, "y": 7})
state = lambda: call("GET", f"/api/maps/{mid}")  # noqa: E731
piece = lambda name: [t for t in state()["tokens"] if t["display"] == name][0]  # noqa: E731

with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", headless=True, args=["--enable-gpu", "--ignore-gpu-blocklist"]) if engine.NAME == "chromium" else engine.launch(p)

    def page(**kw):
        ctx = b.new_context(**kw); ctx.add_init_script(CATCH); pg = ctx.new_page()
        pg.on("pageerror", lambda e: problems.append(str(e))); pg.on("console", lambda m: problems.append(m.text) if m.type == "error" else None)
        return ctx, pg
    ctx, pg = page(viewport={"width": 1300, "height": 860})
    pg.goto(f"{DM_URL}/map/{mid}"); pg.wait_for_function("__v.three && __v.three.walls"); pg.wait_for_timeout(500)
    check(pg.locator("canvas.map-3d").count() == 1 and pg.inner_text("#map-3d") == "2D", "it opens in 3D")
    pg.screenshot(path=f"{SHOTS_DIR}/map3d_dm.png")
    at = lambda x, y, h=0: pg.evaluate(SPOT, [x, y, h])  # noqa: E731

    def drag(a, c, button="left"):
        pg.mouse.move(*a); pg.mouse.down(button=button); pg.mouse.move((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, steps=4); pg.mouse.move(*c, steps=6); pg.mouse.up(button=button); pg.wait_for_timeout(500)
    good = pg.evaluate("[[2.5,3.5],[10.5,8.5],[14.5,1.5]].every(([x,y]) => { const s = (" + SPOT + ")([x,y,0]), r = __v.canvas.getBoundingClientRect(), c = __v.toCell(s[0]-r.left, s[1]-r.top); return Math.hypot(c[0]-x, c[1]-y) < 0.1; })")
    check(good, "the pointer finds the right square")
    drag(at(3.5, 4.5, 0.55), at(5.5, 6.5, 0.55)); t = piece(hero["name"])
    check(4 <= t["x"] <= 6 and 5 <= t["y"] <= 7 and (t["x"], t["y"]) != (3, 4), f"dragging a piece moves it ({t['x']}, {t['y']})")
    turn = pg.evaluate("__v.three.cam.turn"); drag(at(11.5, 9.5), [at(11.5, 9.5)[0] + 120, at(11.5, 9.5)[1] + 20])
    check(abs(pg.evaluate("__v.three.cam.turn") - turn) > 0.5, "dragging the table turns it")
    spot = pg.evaluate("[__v.three.cam.x, __v.three.cam.z]"); drag(at(11.5, 9.5), at(9.5, 8.5), "right")
    check(pg.evaluate("[__v.three.cam.x, __v.three.cam.z]") != spot, "right-drag slides it")
    check(pg.evaluate("(() => { const c = __v.three.cam; c.tilt = 9; __v.three.place(); const lo = c.tilt; c.tilt = -9; __v.three.place(); const ok = lo < 1.3 && c.tilt > 0; c.tilt = 0.72; __v.three.place(); return ok; })()"), "the camera can't go down to eye level or under the table")
    # after turning, the tools still find their squares
    pg.click("[data-tool=paint]"); pg.click("#terrain-palette button >> nth=2"); before = state()["map"]["terrain"]; pg.mouse.click(*at(2.5, 2.5)); changed = []
    for _ in range(25):  # a busy computer can take a moment to save
        pg.wait_for_timeout(200); now = state()["map"]["terrain"]; changed = [k for k in now if now[k] != before.get(k)]
        if changed: break
    check(changed == ["2,2"], f"painting the ground hits the square under the pointer ({changed})")
    pg.click("[data-tool=area]"); pg.mouse.click(*at(11.5, 7.5))
    try: pg.wait_for_function("__v.map.shapes.length === 1 && __v.three.under.mesh.visible", timeout=5000)
    except Exception: print("  no area after 5s")
    sh = state()["map"]["shapes"]; check(len(sh) == 1 and abs(sh[0]["x"] - 11.5) <= 1 and pg.evaluate("__v.three.under.mesh.visible"), f"a spell area lands there and shows ({[(q['x'], q['y']) for q in sh]})")
    pg.click("[data-tool=ping]"); pg.mouse.click(*at(10.5, 9.5)); pg.wait_for_timeout(350); check(pg.evaluate("__v.three.over.mesh.visible"), "a ping ripples on the table")
    pg.click("[data-tool=select]"); pg.evaluate("__v.fit()"); pg.wait_for_timeout(300); pg.screenshot(path=f"{SHOTS_DIR}/map3d_tools.png")
    pg.click("#map-3d"); pg.wait_for_timeout(500)
    check(pg.locator("canvas.map-3d").count() == 0 and pg.evaluate("__v.ctx.getImageData(__v.canvas.width/2, __v.canvas.height/2, 1, 1).data[3]") > 0, "one press goes back to the flat map")
    pg.reload(); pg.wait_for_function("window.__v && __v.map"); pg.wait_for_timeout(1500); check(pg.locator("canvas.map-3d").count() == 0, "this device remembers it chose 2D")
    pg.click("#map-3d"); pg.wait_for_function("__v.three && __v.three.walls"); check(True, "and one press brings 3D back")
    ctx.close()

    ctx, pg = page(viewport={"width": 1000, "height": 700})
    pg.add_init_script("const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, ...a) { return /webgl/.test(k) ? null : g.call(this, k, ...a); };")
    pg.goto(f"{DM_URL}/map/{mid}"); pg.wait_for_timeout(500); n = len(problems); pg.click("#map-3d"); pg.wait_for_selector("text=can't show the 3D map"); del problems[n:]
    check(pg.evaluate("!__v.three && __v.ctx.getImageData(__v.canvas.width/2, __v.canvas.height/2, 1, 1).data[3] > 0"), "a device without 3D stays on the flat map and says so"); ctx.close()

    # a player on a phone: fog on, only the left room revealed
    m = state()["map"]
    call("PATCH", f"/api/maps/{mid}", {"changes": {"fog_enabled": {"from": m["fog_enabled"], "to": True}, "players_can_move": {"from": m["players_can_move"], "to": True}}})
    call("POST", f"/api/maps/{mid}/fog", {"cells": [[x, y] for x in range(16) for y in range(12)], "reveal": False})
    call("POST", f"/api/maps/{mid}/fog", {"cells": [[x, y] for x in range(9) for y in range(12)], "reveal": True})
    call("POST", "/api/campaigns/1/live-map", {"map_id": mid})
    for pl in call("GET", "/api/campaigns/1/players")["players"]: call("DELETE", f"/api/players/{pl['id']}")
    code = call("POST", "/api/campaigns/1/join-code", {"action": "new"})["join_code"]
    ctx, pg = page(viewport={"width": 390, "height": 844}, has_touch=True, **engine.mobile())
    pg.goto(LAN_URL + "/join"); pg.fill("input[name=code]", code); pg.fill("input[name=name]", "T"); pg.wait_for_selector("#char-field:not([hidden])"); pg.select_option("select[name=character_id]", value=str(hero["id"]))
    pg.click("button[type=submit]"); pg.wait_for_url(re.compile("/play")); pg.wait_for_function("window.__v && __v.map"); pg.wait_for_timeout(800)
    pg.evaluate("document.querySelectorAll('.boss-moment,.handout-pop').forEach(e => e.remove())")
    pg.wait_for_function("__v.three && __v.three.walls"); pg.wait_for_timeout(500); pg.screenshot(path=f"{SHOTS_DIR}/map3d_phone.png")
    check(pg.evaluate("__v.three.small && !__v.three.renderer.shadowMap.enabled"), "phones get the lighter picture")
    check(pg.evaluate("!__v.tokens.some(t => t.display === 'Lurker') && !Object.keys(__v.map.terrain).some(k => +k.split(',')[0] > 8) && __v.three.pieces.size === 1"), "what's in the fog never reached the player's phone")
    was = piece(hero["name"]); own = pg.evaluate("(() => { const t = __v.tokens.find(t => t.own); return t && [t.x, t.y, t.movable]; })()"); print("  own piece:", own)
    if own and own[2]:
        a, c = pg.evaluate(SPOT, [own[0] + .5, own[1] + .5, .55]), pg.evaluate(SPOT, [own[0] - .5, own[1] + .5, .55]); s = ctx.new_cdp_session(pg)
        s.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": a[0], "y": a[1]}]})
        for i in range(1, 7): s.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": a[0] + (c[0] - a[0]) * i / 6, "y": a[1] + (c[1] - a[1]) * i / 6}]})
        s.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []}); pg.wait_for_timeout(900); now = piece(hero["name"])
        check(now["x"] == was["x"] - 1 and abs(now["y"] - was["y"]) <= 1, f"a finger moves the player's own piece ({was['x']},{was['y']} to {now['x']},{now['y']})")
    else: check(False, "the player's own piece can be moved")
    ctx.close(); b.close()
bad = [m for ok, m in results if not ok]
print("PROBLEMS:", problems[:8])
print(f"e2e_map3d.py: {len(results) - len(bad)} passed, {len(bad)} failed")
sys.exit(1 if bad or problems else 0)
