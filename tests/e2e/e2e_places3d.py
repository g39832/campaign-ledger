"""E2E: the app's own places (dungeon, prison, silo, space, stronghold...) still open in 3D, each in its own
light, and draw fast enough. Changes data: run it on a copy (run.py)."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.sync_api import sync_playwright  # noqa: E402
from table3d import CATCH, DM_URL, SHOTS_DIR, call, check, finish, launch, problems  # noqa: E402

WANT = {"dungeon": "dungeon", "futureprison": "prison", "lab": "facility", "silo": "facility", "space": "space", "stronghold": "day", "volcano": "fire", "swamp": "day"}
with sync_playwright() as p:
    b = launch(p); ctx = b.new_context(viewport={"width": 1400, "height": 900}); ctx.add_init_script(CATCH); ctx.add_init_script("localStorage.setItem('cl-fx', JSON.stringify({ detail: 'high' }))"); pg = ctx.new_page()
    pg.on("pageerror", lambda e: problems.append(str(e))); pg.on("console", lambda m: problems.append(m.text) if m.type in ("error", "warning") and "404" not in m.text else None)
    for theme, mood in WANT.items():
        d = call("POST", "/api/campaigns/1/dungeons", {"theme": theme, "seed": 5, "level": 3}); mid = (d.get("map") or d)["id"]
        pg.goto(f"{DM_URL}/map/{mid}"); pg.wait_for_function("window.__v && __v.three && __v.three.walls !== undefined && __v.three.bake.tex"); pg.wait_for_timeout(700); pg.screenshot(path=f"{SHOTS_DIR}/place3d_{theme}.png")
        got = pg.evaluate("""async () => { const t = __v.three, gl = t.renderer.getContext(), px = new Uint8Array(4), out = []; for (let i = 0; i < 14; i++) { const a = performance.now(); t.acting = true; t.render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); out.push(performance.now() - a); } out.sort((a, b) => a - b); t.worldKey = ''; const a = performance.now(); t.render(); return [t.mood.name, out[7], t.renderer.info.render.triangles, performance.now() - a, t.renderer.info.render.calls]; }""")
        spot = pg.evaluate("(() => { const m = __v.map, k = Object.keys(m.terrain).find((q) => /floor|metal|stone|deck|concrete|grass/.test(m.terrain[q])); return k.split(',').map(Number); })()")
        room = next((r for r in (d["map"].get("dungeon") or {}).get("rooms", []) if r.get("w", 0) > 4), None); x, z = (room["x"] + room["w"] / 2, room["y"] + room["h"] / 2) if room else spot
        pg.evaluate("([x, z]) => { Object.assign(__v.three.cam, { x, z, dist: 15, tilt: .9 }); __v.three.invalidate(); }", [x, z]); pg.wait_for_timeout(700); pg.screenshot(path=f"{SHOTS_DIR}/place3d_{theme}_near.png")
        check(got[0] == mood and got[1] < 60, f"{theme}: {got[0]} light, {got[1]:.0f} ms a frame, {got[2]} triangles in {got[4]} draws, built in {got[3]:.0f} ms")
    ctx.close(); b.close()
finish("e2e_places3d.py")
