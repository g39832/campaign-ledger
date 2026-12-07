"""E2E (2026-12-07): on the DM's battle map, Yamato's Phantom Blade is pointed like any area move: Aim it,
drag on the map to turn the cone, Confirm. It goes through the technique (rolls, knockback, cooldown)."""
import json, re, urllib.request, urllib.error, uuid
from common import DM_URL, SHOTS_DIR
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
room = call("POST", f"/api/campaigns/{camp}/test-room")["test_room"]
enc, mid = room["encounter_id"], room["map_id"]
by = {c["name"]: c["id"] for c in call("GET", f"/api/encounters/{enc}")["combatants"]}
toks = {t["display"]: t for t in call("GET", f"/api/maps/{mid}")["tokens"]}
yt, d1 = toks["Yamato"], toks["Training Dummy 1 (AC 10)"]
call("POST", f"/api/encounters/{enc}/set-turn", {"combatant_id": by["Yamato"]})
call("POST", f"/api/tokens/{yt['id']}/move", {"x": d1["x"] - 2, "y": d1["y"]})
call("POST", f"/api/encounters/{enc}/set-turn", {"combatant_id": by["Yamato"]})
YX, YY = d1["x"] - 2 + 0.5, d1["y"] + 0.5

with sync_playwright() as p:
    b = engine.launch(p)
    ctx = b.new_context(viewport={"width": 1400, "height": 1000}); ctx.add_init_script(CATCH_VIEW)
    pg = ctx.new_page(); pg.on("pageerror", lambda e: problems.append(str(e)))
    pg.goto(DM_URL + f"/map/{mid}"); pg.wait_for_timeout(2500)
    def screen(gx, gy):
        return pg.evaluate("""([gx, gy]) => { const v = window.__view, r = v.canvas.getBoundingClientRect(), m = v.map;
            return [r.left + v.view.tx + v.view.s * (m.offset_x + gx * m.cell_px), r.top + v.view.ty + v.view.s * (m.offset_y + gy * m.cell_px)]; }""", [gx, gy])
    x, y = screen(YX, YY); pg.mouse.click(x, y); pg.wait_for_timeout(1200)
    aim_btn = pg.locator('.tech-row[data-key="phantom_blade"] button', has_text="Aim it")
    check(aim_btn.count() >= 1, "Yamato's panel: Phantom Blade has Aim it (not a list of enemies)")
    aim_btn.first.click(); pg.wait_for_timeout(800)
    st = pg.evaluate("({tool: window.__view.tool, dir: window.__view.aim && window.__view.aim.shape.dir, kind: window.__view.aim && window.__view.aim.shape.kind})")
    check(st["tool"] == "aim" and st["kind"] == "cone", f"Aim it: a cone to point on the map ({st})")
    for tx, ty, want in ((YX, YY + 4, 90), (YX - 4, YY, 180), (YX + 3, YY, 0)):
        x, y = screen(tx, ty)
        pg.mouse.move(x, y); pg.mouse.down(); pg.mouse.move(x + 2, y + 2); pg.mouse.move(x, y); pg.mouse.up(); pg.wait_for_timeout(400)
        d = pg.evaluate("window.__view.aim && window.__view.aim.shape.dir")
        check(d is not None and abs(((d - want + 180) % 360) - 180) <= 10, f"drag toward {want}°: the cone faces {d}°")
    pg.screenshot(path=f"{SHOTS_DIR}/dm_blade_aim_{engine.NAME}.png")
    conf = pg.locator("button", has_text="Confirm")
    check(conf.count() >= 1, "a Confirm button")
    conf.first.click(); pg.wait_for_timeout(5000)
    toasts = pg.evaluate("[...document.querySelectorAll('.toast')].map(t => t.innerText)")
    check(any("Phantom Blade" in t for t in toasts), f"Confirm: Phantom Blade goes off ({toasts[:1]})")
    st = call("GET", f"/api/encounters/{enc}")
    me = next(c for c in st["combatants"] if c["name"] == "Yamato")
    check(any("Phantom Blade" in str(x.get("cooldown") or x.get("name")) for x in me["conditions"]), "its cooldown started")
    ctx.close(); b.close()
call("POST", f"/api/campaigns/{camp}/test-room/end")
check(not problems, "no page errors" + ("" if not problems else ": " + "; ".join(problems[:3])))
print(f"e2e_dm_blade_aim.py [{engine.NAME}]: {sum(1 for ok, _ in results if ok)} passed, {sum(1 for ok, _ in results if not ok)} failed")
