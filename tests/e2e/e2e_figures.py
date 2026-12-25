"""E2E: the enemies' 3D miniatures. Every enemy in the Monster Book has a model of its own, a name that
says nothing falls back to the creature's type, heroes keep their pictures, pieces turn to face the
heroes, fall when beaten, can be clicked and dragged, and a player's screen shows them too.
Changes data: run it on a copy (run.py)."""
import json, os, re, sys, urllib.request, uuid
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import APP_DIR, DM_URL, LAN_URL, SHOTS_DIR  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402
import engine  # noqa: E402
src = "".join(open(os.path.join(APP_DIR, "app", f), encoding="utf-8").read() for f in ("monster_book.py", "prison_monsters.py"))
BOOK = list(dict.fromkeys(re.findall(r'_m\("([^"]+)", "', src)))

results, problems = [], []
CATCH = "let R; Object.defineProperty(window, 'MapView', { configurable: true, get() { return R; }, set(v) { R = class extends v { constructor(...a) { super(...a); window.__v = this; } }; } });"
SPOT = """([x, y, h]) => { const t = __v.three, r = __v.canvas.getBoundingClientRect(); t.place(); const p = t.camera.position.clone().set(x, h || 0, y).project(t.camera);
  return [r.left + (p.x + 1) / 2 * r.width, r.top + (1 - p.y) / 2 * r.height]; }"""


def call(m, path, body=None):
    data = json.dumps(dict(body or {}, op_id=uuid.uuid4().hex)).encode() if m != "GET" else None
    return json.load(urllib.request.urlopen(urllib.request.Request(DM_URL + path, data=data, method=m, headers={"Content-Type": "application/json"})))


def check(ok, msg):
    results.append((bool(ok), msg)); print(("  PASS " if ok else "  FAIL ") + msg, flush=True)


hero = [c for c in call("GET", "/api/campaigns/1/characters")["characters"] if c["kind"] == "pc" and not c["archived"]][0]
mid = call("POST", "/api/campaigns/1/maps", {"name": "Miniatures", "cols": 22, "rows": 14})["map"]["id"]
call("POST", f"/api/maps/{mid}/terrain", {"cells": [[x, y] for x in range(22) for y in range(14)], "value": "stone"})
state = lambda: call("GET", f"/api/maps/{mid}")  # noqa: E731
add = lambda name, x, y, **k: call("POST", f"/api/maps/{mid}/monsters", {"book": name, "count": 1, "x": x, "y": y, **k})  # noqa: E731
call("POST", f"/api/maps/{mid}/tokens", {"character_id": hero["id"], "x": 10, "y": 12})
add("Ironclad Harlan", 19, 5)  # first, because the app refuses a boss once other Monster Book enemies are in the fight
for i, name in enumerate(["Goblin", "Orc", "Skeleton", "Giant Spider", "Young Red Dragon", "Mimic", "Gelatinous Cube", "Execution Unit", "Hazmat Trooper", "Security Drone", "Bio-Ooze", "Troll", "Owlbear"]):
    add(name, 1 + (i % 7) * 3, 1 + (i // 7) * 4)
call("POST", f"/api/maps/{mid}/tokens", {"label": "Lurker", "kind": "enemy", "x": 18, "y": 11})
piece = lambda name: [t for t in state()["tokens"] if t["display"].startswith(name)][0]  # noqa: E731

with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", headless=True, args=["--enable-gpu", "--ignore-gpu-blocklist"]) if engine.NAME == "chromium" else engine.launch(p)

    def page(**kw):
        ctx = b.new_context(**kw); ctx.add_init_script(CATCH); pg = ctx.new_page()
        pg.on("pageerror", lambda e: problems.append(str(e))); pg.on("console", lambda m: problems.append(m.text) if m.type == "error" else None)
        return ctx, pg
    ctx, pg = page(viewport={"width": 1500, "height": 950})
    pg.goto(f"{DM_URL}/map/{mid}"); pg.wait_for_function("__v.three && __v.three.walls !== undefined && __v.three.pieces.size > 10"); pg.wait_for_timeout(900)
    got = pg.evaluate("(names) => names.map((n) => [n, __v.three.figures.modelFor({ kind: 'enemy', display: n + ' 2' })])", BOOK)
    check(len(got) > 60 and not [n for n, m in got if m in (None, "stranger")], f"all {len(got)} enemies in the Monster Book have a model ({[n for n, m in got if m in (None, 'stranger')]})")
    fam = pg.evaluate("['dragon','undead','beast',''].map((b) => __v.three.figures.modelFor({ kind: 'enemy', display: 'Grix', body: b }))")
    check(fam == ["dragonRed", "zombie", "wolf", "stranger"], f"an unknown name goes by its creature type ({fam})")
    check(pg.evaluate("__v.three.figures.modelFor({ kind: 'enemy', display: 'Grix', portrait: 'x.png' })") is None, "an unknown name with its own picture keeps the picture")
    phase = pg.evaluate("[[50, 'ok'], [20, 'ok'], [0, 'defeated']].map(([hp, status]) => __v.three.figures.modelFor({ kind: 'enemy', display: 'Steven Voss', hp, max_hp: 50, status }))")
    check(phase == ["steven", "stevenWings", "steven"], f"Steven grows his wings at half health ({phase})")
    figs = pg.evaluate("Object.fromEntries(__v.tokens.map((t) => [t.display, (__v.three.pieces.get(t.id).figKey || '').split(',')[0]]))")
    check(figs[hero["name"]] == "" and figs["Lurker"] == "stranger" and sum(1 for v in figs.values() if v) == len(figs) - 1, f"enemies are miniatures and the hero keeps their picture ({figs})")
    pg.evaluate("__v.three.cam.dist *= 0.8; __v.three.cam.tilt = 0.85; __v.three.invalidate()"); pg.wait_for_timeout(300); pg.screenshot(path=f"{SHOTS_DIR}/figures_dm.png")
    face = lambda name: pg.evaluate("(n) => { const t = __v.tokens.find((q) => q.display.startsWith(n)), h = __v.tokens.find((q) => q.kind === 'pc'); return [__v.three.pieces.get(t.id).face, Math.atan2(h.x + h.size / 2 - t.x - t.size / 2, h.y + h.size / 2 - t.y - t.size / 2)]; }", name)  # noqa: E731
    a = face("Goblin"); check(abs(a[0] - a[1]) < 0.02, f"they face the hero ({a})")
    pg.evaluate("__v.fit()"); pg.wait_for_timeout(300)
    was = piece("Lurker"); s, e = (pg.evaluate(SPOT, [x + .5, y + .5, .6]) for x, y in ((was["x"], was["y"]), (was["x"] - 2, was["y"])))
    pg.mouse.move(*s); pg.mouse.down(); pg.mouse.move(*e, steps=8); pg.mouse.up(); pg.wait_for_timeout(700); now = piece("Lurker")
    check(now["x"] in (was["x"] - 2, was["x"] - 1, was["x"] - 3), f"dragging a miniature by its body moves it ({was['x']} to {now['x']})")
    for name in ("Goblin", "Security Drone", "Giant Spider", "Bio-Ooze", "Young Red", "Execution Unit"):
        t = piece(name); call("POST", f"/api/combatants/{t['combatant_id']}/hp", {"op": "damage", "amount": 9999}) if t.get("combatant_id") else None
    pg.wait_for_timeout(4000); down = pg.evaluate("__v.tokens.filter((t) => ((p) => p.fig && p.down && p.actor.lying(performance.now()) && !p.base.visible)(__v.three.pieces.get(t.id))).map((t) => t.display)")
    check(len(down) == 6, f"beaten enemies fall over ({down})"); pg.evaluate("__v.three.cam.dist *= 0.8; __v.three.cam.tilt = 0.85; __v.three.invalidate()"); pg.wait_for_timeout(300); pg.screenshot(path=f"{SHOTS_DIR}/figures_down.png"); ctx.close()

    call("POST", "/api/campaigns/1/live-map", {"map_id": mid})
    for pl in call("GET", "/api/campaigns/1/players")["players"]: call("DELETE", f"/api/players/{pl['id']}")
    code = call("POST", "/api/campaigns/1/join-code", {"action": "new"})["join_code"]
    ctx, pg = page(viewport={"width": 390, "height": 844}, has_touch=True, **engine.mobile())
    pg.goto(LAN_URL + "/join"); pg.fill("input[name=code]", code); pg.fill("input[name=name]", "T"); pg.wait_for_selector("#char-field:not([hidden])"); pg.select_option("select[name=character_id]", value=str(hero["id"]))
    pg.click("button[type=submit]"); pg.wait_for_url(re.compile("/play")); pg.wait_for_function("window.__v && __v.map"); pg.wait_for_timeout(800)
    pg.evaluate("document.querySelectorAll('.boss-moment,.handout-pop').forEach(e => e.remove())")
    pg.wait_for_function("__v.three && __v.three.pieces.size > 3"); pg.wait_for_timeout(700); pg.screenshot(path=f"{SHOTS_DIR}/figures_phone.png")
    seen = pg.evaluate("[__v.tokens.filter((t) => t.kind === 'enemy').length, __v.tokens.filter((t) => t.kind === 'enemy' && __v.three.pieces.get(t.id).fig).length, JSON.stringify(__v.tokens).includes('chaotic')]")
    check(seen[0] and seen[0] == seen[1] and not seen[2], f"a player's phone shows them too, without the stat block's words ({seen})")
    ctx.close(); b.close()
bad = [m for ok, m in results if not ok]
print("PROBLEMS:", problems[:8])
print(f"e2e_figures.py: {len(results) - len(bad)} passed, {len(bad)} failed")
sys.exit(1 if bad or problems else 0)
