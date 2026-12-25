"""The table both 3D battle tests play on: water, lava, a platform with a ramp, a pit, a trench, and a few pieces."""
import json, os, sys, urllib.request, uuid
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import DM_URL, SHOTS_DIR  # noqa: E402
import engine  # noqa: E402

results, problems = [], []
CATCH = "let R; Object.defineProperty(window, 'MapView', { configurable: true, get() { return R; }, set(v) { R = class extends v { constructor(...a) { super(...a); window.__v = this; } }; } });"
T3 = "__v.three"


def call(m, path, body=None):
    data = json.dumps(dict(body or {}, op_id=uuid.uuid4().hex)).encode() if m != "GET" else None
    return json.load(urllib.request.urlopen(urllib.request.Request(DM_URL + path, data=data, method=m, headers={"Content-Type": "application/json"})))


def check(ok, msg):
    results.append((bool(ok), msg)); print(("  PASS " if ok else "  FAIL ") + msg, flush=True)


hero = [c for c in call("GET", "/api/campaigns/1/characters")["characters"] if c["kind"] == "pc" and not c["archived"]][0]
mid = call("POST", "/api/campaigns/1/maps", {"name": "Alive", "cols": 20, "rows": 14})["map"]["id"]
paint = lambda cells, v: call("POST", f"/api/maps/{mid}/terrain", {"cells": cells, "value": v})  # noqa: E731
rect = lambda x0, y0, x1, y1: [[x, y] for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]  # noqa: E731
paint(rect(0, 0, 19, 13), "stone")
paint(rect(0, 0, 19, 0) + rect(0, 0, 0, 13) + rect(19, 0, 19, 13), "wall")
paint(rect(2, 2, 5, 4), "platform"); paint([[6, 3]], "ramp"); paint([[2, 5], [3, 5]], "stone"); paint([[2, 2]], "railing")
paint(rect(9, 2, 12, 4), "water"); paint(rect(15, 2, 17, 4), "lava"); paint(rect(15, 7, 16, 8), "pit"); paint(rect(9, 11, 13, 11), "trench")
paint([[18, 6]], "brazier"); paint([[1, 8]], "pillar"); paint([[1, 10]], "barrel"); paint([[18, 12]], "stairs"); paint([[5, 9]], "crater")
call("POST", f"/api/maps/{mid}/tokens", {"character_id": hero["id"], "x": 7, "y": 8})
for i, (name, x, y) in enumerate([("Goblin", 11, 6), ("Orc", 11, 8), ("Wolf", 4, 11)]):
    call("POST", f"/api/maps/{mid}/monsters", {"book": name, "count": 1, "x": x, "y": y})
state = lambda: call("GET", f"/api/maps/{mid}")  # noqa: E731
tok = lambda n: [t for t in state()["tokens"] if t["display"].startswith(n)][0]  # noqa: E731
mid_of = lambda t: [t["x"] + t["size"] / 2, t["y"] + t["size"] / 2]  # noqa: E731


def effect(name, frm, to, kind="damage", type="", how=("hit",), **k):
    a, b = tok(frm), [tok(n) for n in to]
    return dict({"name": name, "kind": kind, "type": type, "from": mid_of(a), "to": [mid_of(x) for x in b], "how": list(how)}, **k)


def open_table(b):
    """The map in 3D at high detail. Returns the context, the page and a few helpers."""
    ctx = b.new_context(viewport={"width": 1400, "height": 900}); ctx.add_init_script(CATCH); ctx.add_init_script("if (!localStorage.getItem('cl-fx')) localStorage.setItem('cl-fx', JSON.stringify({ detail: 'high' }))"); pg = ctx.new_page()
    pg.on("pageerror", lambda e: problems.append(str(e))); pg.on("console", lambda m: problems.append(m.text) if m.type in ("error", "warning") and "404" not in m.text else None)
    pg.goto(f"{DM_URL}/map/{mid}"); pg.wait_for_function(f"window.__v && {T3} && {T3}.walls && {T3}.pieces.size > 3"); pg.wait_for_timeout(800)
    P = lambda t, what: pg.evaluate("([id]) => { const p = __v.three.pieces.get(id); return " + what + "; }", [t["id"]])  # noqa: E731
    shot = lambda n: pg.screenshot(path=f"{SHOTS_DIR}/battle3d_{n}.png")  # noqa: E731
    fx = lambda f: pg.evaluate("(f) => __v.attackFx(f, 0)", f)  # noqa: E731
    look = lambda x, z, d, tilt=0.95: pg.evaluate("([x,z,d,t]) => { Object.assign(__v.three.cam, { x, z, dist: d, tilt: t, turn: 0 }); Object.assign(__v.three.soft, { x: 0, z: 0, dist: 0, turn: 0 }); __v.three.touched = performance.now(); __v.three.invalidate(); }", [x, z, d, tilt])  # noqa: E731
    return ctx, pg, P, shot, fx, look


def launch(p):
    return p.chromium.launch(channel="chrome", headless=True, args=["--enable-gpu", "--ignore-gpu-blocklist"]) if engine.NAME == "chromium" else engine.launch(p)


def finish(name):
    bad = [m for ok, m in results if not ok]; print("PROBLEMS:", len(problems), problems[:6]); print(f"{name}: {len(results) - len(bad)} passed, {len(bad)} failed"); sys.exit(1 if bad or problems else 0)
