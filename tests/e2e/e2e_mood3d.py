"""E2E: each 3D map's light (every mood, saved and brought back, picked in the side panel), detail levels,
frame times, and that effects leave nothing behind. Changes data: run it on a copy (run.py)."""
import json, os, sys, urllib.error
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.sync_api import sync_playwright  # noqa: E402
from table3d import T3, call, check, effect, finish, hero, launch, mid, open_table, state, tok  # noqa: E402

with sync_playwright() as p:
    b = launch(p); ctx, pg, P, shot, fx, look = open_table(b)
    # --- light: every mood, saved with the map
    seen = {}
    for mood in ("dungeon", "prison", "space", "day", "fire", "night"):
        call("PATCH", f"/api/maps/{mid}", {"changes": {"lighting": {"to": {"preset": mood}}}}); pg.evaluate("(m) => { __v.map.lighting = { preset: m }; __v.three.invalidate(); }", mood); pg.evaluate("Object.assign(__v.three.cam, { tilt: .85 }); __v.fit()"); pg.wait_for_timeout(900); shot("light_" + mood)
        seen[mood] = pg.evaluate("[__v.three.hemi.intensity, __v.three.sun.color.getHexString(), __v.three.lamps.length]")
    check(len({json.dumps(v) for v in seen.values()}) == 6, f"each mood lights the map its own way ({seen})")
    call("PATCH", f"/api/maps/{mid}", {"changes": {"lighting": {"to": {"preset": "prison", "fog": 0.8, "lamps": 2}}}}); pg.reload(); pg.wait_for_function(f"window.__v && {T3} && {T3}.walls"); pg.wait_for_timeout(500)
    got = pg.evaluate("[__v.three.mood.name, __v.three.mood.fog, __v.three.mood.lamps]"); check(got == ["prison", 0.8, 2], f"a map's light comes back when it's opened again ({got})")
    pg.evaluate("document.querySelector('#light-panel').open = true"); pg.wait_for_selector("#light-more input[data-light=ambient]"); pg.select_option("#light-preset", "day"); pg.wait_for_timeout(900); got = state()["map"]["lighting"]; hour = pg.locator("#light-more input[data-light=hour]").count()
    check(got == {"preset": "day"} and hour == 1, f"the DM picks a mood in the side panel and it's saved ({got})")
    try: call("PATCH", f"/api/maps/{mid}", {"changes": {"lighting": {"to": {"preset": "rave"}}}}); check(False, "a made-up light is refused")
    except urllib.error.HTTPError as e: check(e.code == 400, "a made-up light is refused")
    # --- the graphics programs are ready before they're needed (built mid-fight, they freeze the picture)
    pg.wait_for_timeout(2500); before = pg.evaluate("__v.three.renderer.info.programs.map((p) => p.cacheKey)")
    pg.evaluate("""() => { const t = __v.tokens, a = t[0], b = t[1]; for (const s of ['flames', 'frost', 'sparks', 'laser', 'fireball', 'slash', 'ward', 'heal', 'rocks']) __v.attackFx({ name: s, kind: 'damage', type: '', style: s, from: [a.x + .5, a.y + .5], to: [[b.x + .5, b.y + .5]], how: ['hit'] }, 0); }"""); pg.wait_for_timeout(1500)
    new = pg.evaluate("(n) => __v.three.renderer.info.programs.filter((p) => !n.includes(p.cacheKey)).map((p) => p.name + p.type + ' ' + p.cacheKey.slice(-90))", before); check(not new, f"spells need no new graphics programs once a map is open ({len(before)} ready, new: {new})")
    # --- nothing left behind
    leak = pg.evaluate("""async () => { const t = __v.three, wait = (ms) => new Promise((r) => setTimeout(r, ms)), a = __v.tokens[0], b = __v.tokens[1], go = async (n) => { for (let i = 0; i < n; i++) for (const s of ['flames', 'frost', 'sparks', 'laser', 'fireball', 'slash']) __v.attackFx({ name: s, kind: 'damage', type: '', style: s, from: [a.x + .5, a.y + .5], to: [[b.x + .5, b.y + .5]], how: ['hit'], area: s === 'fireball' ? { kind: 'circle', squares: 3 } : undefined }, 0); await wait(5600); };
      await go(2); const one = [t.renderer.info.memory.geometries, t.renderer.info.memory.textures, t.scene.children.length]; await go(2); await go(2); return [one, [t.renderer.info.memory.geometries, t.renderer.info.memory.textures, t.scene.children.length], t.fx.runs.length, t.renderer.info.programs.length]; }""")
    check(leak[0] == leak[1] and leak[2] == 0, f"36 more spells later nothing piled up ({leak})")
    # --- how fast (this computer)
    for level in ("low", "medium", "high"):
        pg.evaluate("async (l) => { FX.set('detail', l); await __v.redo3d(); }", level); pg.wait_for_function(f"{T3} && {T3}.walls && {T3}.level === '{level}'"); pg.wait_for_timeout(700)
        ms = pg.evaluate("""async () => { const t = __v.three; const gl = t.renderer.getContext(), px = new Uint8Array(4), out = []; for (let i = 0; i < 30; i++) { const a = performance.now(); t.dirty = true; t.acting = true; t.render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); out.push(performance.now() - a); } out.sort((a, b) => a - b); return [out[15], out[27], t.renderer.info.render.calls, t.renderer.info.render.triangles]; }""")
        print(f"  {level}: {ms[0]:.1f} ms a frame (slowest tenth {ms[1]:.1f}), {ms[2]} draws, {ms[3]} triangles", flush=True)
    print("  graphics:", pg.evaluate("(() => { const g = __v.three.renderer.getContext(), e = g.getExtension('WEBGL_debug_renderer_info'); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : '?'; })()"))
    check(pg.evaluate("__v.three.renderer.shadowMap.enabled"), "high detail has shadows"); ctx.close(); b.close()
finish("e2e_mood3d.py")
