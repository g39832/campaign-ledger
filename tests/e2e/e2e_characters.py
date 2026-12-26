"""E2E: the people on the 3D map. Heroes and NPCs get a figure from their sheet, named heroes get their own, the same
sheet always gives the same figure, equipment and Appearance change it, and an NPC's class isn't given away. They stand,
walk without their feet sliding, swing, cast, flinch and fall, with no new graphics programs and nothing left behind.
Changes data: run it on a copy (run.py)."""
import json, os, re, sys, urllib.request, uuid
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import APP_DIR, DM_URL, LAN_URL, SHOTS_DIR  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402
import engine  # noqa: E402

results, problems = [], []
CATCH = "let R; Object.defineProperty(window, 'MapView', { configurable: true, get() { return R; }, set(v) { R = class extends v { constructor(...a) { super(...a); window.__v = this; } }; } });"


def call(m, path, body=None):
    data = json.dumps(dict(body or {}, op_id=uuid.uuid4().hex)).encode() if m != "GET" else None
    return json.load(urllib.request.urlopen(urllib.request.Request(DM_URL + path, data=data, method=m, headers={"Content-Type": "application/json"})))


def check(ok, msg):
    results.append((bool(ok), msg)); print(("  PASS " if ok else "  FAIL ") + msg, flush=True)


chars = {c["name"]: c for c in call("GET", "/api/campaigns/1/characters")["characters"]}
new = lambda **k: call("POST", "/api/campaigns/1/characters", k)["character"]  # noqa: E731
item = lambda *n: [{"name": q, "qty": 1} for q in n]  # noqa: E731
MADE = [
    new(name="Brannoch", kind="pc", race="Dwarf", class_name="Cleric", max_hp=40, current_hp=40, equipment=item("Warhammer", "Shield", "Plate armor"), appearance="Stout, with a long red beard."),
    new(name="Ilse", kind="pc", race="High Elf", class_name="Wizard", max_hp=22, current_hp=22, equipment=item("Quarterstaff", "Spellbook"), appearance="She is tall and thin with long silver hair and green robes."),
    new(name="Tamsin", kind="pc", race="Halfling", class_name="Rogue", max_hp=26, current_hp=26, equipment=item("Dagger", "Leather armor")),
    new(name="Ser Aldous", kind="pc", race="Human", class_name="Paladin", max_hp=52, current_hp=52, equipment=item("Longsword", "Shield")),
    new(name="Ravka", kind="pc", race="Half-Orc", class_name="Barbarian", max_hp=60, current_hp=60, equipment=item("Greataxe")),
    new(name="Old Marrow", kind="npc", race="Human", class_name="Warlock", max_hp=20, current_hp=20, equipment=item("Dagger", "Pact tome"), appearance="An old innkeeper with a grey beard."),
]
mid = call("POST", "/api/campaigns/1/maps", {"name": "Character line-up", "cols": 18, "rows": 12})["map"]["id"]
call("POST", f"/api/maps/{mid}/terrain", {"cells": [[x, y] for x in range(18) for y in range(12)], "value": "stone"})
real = [chars[n] for n in chars if chars[n]["kind"] == "pc" and re.match("Lux|Moni|Yamato|Gnocchi", n)]
for i, c in enumerate(real + MADE):
    call("POST", f"/api/maps/{mid}/tokens", {"character_id": c["id"], "x": 2 + (i % 5) * 3, "y": 8 if i < 5 else 6})
for i, name in enumerate(["Steven Voss", "Goblin", "Orc", "Bandit", "Skeleton", "Vampire", "Cultist"]):
    try: call("POST", f"/api/maps/{mid}/monsters", {"book": name, "count": 1, "x": 1 + i * 2, "y": 3})
    except Exception: call("POST", f"/api/maps/{mid}/tokens", {"label": name, "kind": "enemy", "x": 1 + i * 2, "y": 3})
state = lambda: call("GET", f"/api/maps/{mid}")  # noqa: E731

SLIDE = """async (id) => { // walk three squares and see how far the foot that is on the ground moves over it
  const v = __v, t = v.tokens.find((q) => q.id === id), p = v.three.pieces.get(id), V = v.three.camera.position.clone(), seen = []; v.glides.set(id, { x: t.x - 3, y: t.y, t0: performance.now(), ms: 1300, walk: true }); v.three.invalidate();
  const end = performance.now() + 1250; let last = null; while (performance.now() < end) { await new Promise(requestAnimationFrame); if (!v.glides.has(id)) break; const f = p.actor, spots = {}; for (const S of ['R', 'L']) { f.by['foot' + S].getWorldPosition(V); spots[S] = [V.x, V.y, V.z]; } seen.push([p.group.position.x, spots, f.pace]); }
  let slid = 0, body = 0, low = 9, stood = 0; const down = Math.min(...seen.flatMap((q) => [q[1].R[1], q[1].L[1]])); for (let i = 1; i < seen.length; i++) { if (seen[i][2] < 0.9 || seen[i - 1][2] < 0.9) continue; const step = (S) => (Math.max(seen[i][1][S][1], seen[i - 1][1][S][1]) < down + 0.012 ? Math.hypot(seen[i][1][S][0] - seen[i - 1][1][S][0], seen[i][1][S][2] - seen[i - 1][1][S][2]) : 9), least = Math.min(step('R'), step('L')); if (least === 9) continue; stood++; slid += least; body += seen[i][0] - seen[i - 1][0]; low = Math.min(low, seen[i][1].R[1], seen[i][1].L[1]); }
  return { slid: +(slid / body).toFixed(3), body: +body.toFixed(2), frames: seen.length, stood, low: +low.toFixed(3) }; }"""

with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", headless=True, args=["--enable-gpu", "--ignore-gpu-blocklist"]) if engine.NAME == "chromium" else engine.launch(p)

    def page(**kw):
        ctx = b.new_context(**kw); ctx.add_init_script(CATCH); pg = ctx.new_page()
        pg.on("pageerror", lambda e: problems.append(str(e))); pg.on("console", lambda m: problems.append(m.text) if m.type == "error" else None)
        return ctx, pg

    def ready(pg):
        pg.goto(f"{DM_URL}/map/{mid}"); pg.wait_for_function("window.__v && __v.three && __v.three.walls !== undefined && __v.three.pieces.size > 15", timeout=60000); pg.wait_for_timeout(2500)

    def look(pg, name, dist, tilt, shot, turn=0):
        pg.evaluate("([n, d, tilt, turn]) => { const t = __v.tokens.find((q) => q.display.startsWith(n)), c = __v.three.cam; c.x = t.x + t.size / 2; c.z = t.y + t.size / 2; c.dist = d; c.tilt = tilt; c.turn = turn; __v.three.invalidate(); }", [name, dist, tilt, turn]); pg.wait_for_timeout(500); pg.screenshot(path=f"{SHOTS_DIR}/{shot}.png")
    ctx, pg = page(viewport={"width": 1500, "height": 950}); ready(pg)
    names = pg.evaluate("Object.fromEntries(__v.tokens.map((t) => [t.display, (__v.three.pieces.get(t.id).fig || {}).name || null]))")
    check(all(names.values()), f"everyone on the map has a figure ({[n for n, v in names.items() if not v]})")
    own = [names[c["name"]] for c in real]; check(sorted(own) == ["gnocchi", "lux", "moni", "samurai"], f"the party's heroes have their own ({own})")
    looks = {c["name"]: names[c["name"]] for c in MADE}; check(all(v.startswith("look:") for v in looks.values()) and len(set(looks.values())) == len(MADE), "everyone else gets one from their sheet, each different")
    j = json.loads(looks["Brannoch"][5:]); check(j["race"] == "dwarf" and j["trade"] == "cleric" and "warhammer" in j["held"] and "shield" in j["held"] and j["worn"] == "plate" and "stout" in j["marks"], f"race, class, gear and Appearance all count ({j})")
    j = json.loads(looks["Old Marrow"][5:]); check("warlock" not in json.dumps(j) and "held" not in j and j["trade"] == "villager" and "old" in j["marks"], f"an NPC's class and bag aren't given away ({j})")
    pg.screenshot(path=f"{SHOTS_DIR}/people_map.png")
    for n, s in (("Lux", "lux"), ("Steven", "steven"), ("Ser Aldous", "aldous"), ("Orc", "orc")): look(pg, n, 6.5, 0.75, f"people_{s}")
    look(pg, "Steven", 3.2, 1.05, "people_steven_close"); look(pg, "Yamato", 3.2, 1.05, "people_yamato_close")
    pg.evaluate("__v.fit()"); pg.wait_for_timeout(400)
    ids = {t["display"]: t["id"] for t in state()["tokens"]}
    bent = pg.evaluate("""() => { const V = __v.three.camera.position.clone(), out = []; for (const t of __v.tokens) { const p = __v.three.pieces.get(t.id), a = p.actor; if (!a.rig || !a.rig.feet) continue; for (const S of ['R', 'L']) { a.by['foot' + S].getWorldPosition(V); p.fig.body.worldToLocal(V); const F = a.rig.feet[S]; out.push([t.display, Math.hypot(V.x - F[0], V.y - F[1], V.z - F[2])]); } } return out.filter((q) => q[1] > 0.02).map(([n, d]) => n + ' ' + d.toFixed(3)); }""")
    check(not bent, f"standing still, breathing and shifting, every foot stays where it was planted ({bent})")
    for n in ("Lux Fedelis", "Tamsin", "Ravka", "Ilse"):
        r = pg.evaluate(SLIDE, ids[n]); check(r["stood"] > 8 and r["body"] > 0.3 and r["slid"] < 0.12 and r["low"] > 0.05, f"{n} walks without sliding ({r})"); pg.wait_for_timeout(300)
    STEP = "async ([id, ms]) => { const v = __v, t = v.tokens.find((q) => q.id === id), c = v.three.cam; v.glides.set(id, { x: t.x - 3, y: t.y, t0: performance.now(), ms: 1300, walk: true }); c.x = t.x - 0.6; c.z = t.y + 0.5; c.dist = 4.2; c.tilt = 1; c.turn = 0; v.three.invalidate(); const e = performance.now() + ms; while (performance.now() < e) await new Promise(requestAnimationFrame); }"
    for n in ("Lux Fedelis", "Ilse", "Ser Aldous"):
        for ms in (640, 740): pg.evaluate(STEP, [ids[n], ms]); pg.screenshot(path=f"{SHOTS_DIR}/walk_{n.split()[-1].lower()}_{ms}.png"); pg.wait_for_timeout(900)
    # blows, spells, flinches and a fall, watched on real bones
    pg.evaluate("window.__p0 = __v.three.renderer.info.programs.length")
    MOVE = """async ([id, name, at]) => { const v = __v.three, p = v.pieces.get(id), a = p.actor, q = {}; const was = a.by.chest.quaternion.clone(); if (name === 'hurt') a.hurt(performance.now(), [0, 1], true); else a.play(name, performance.now(), [0, -1], name === 'cast' ? 0 : 0.6); v.invalidate(); const end = performance.now() + at; while (performance.now() < end) await new Promise(requestAnimationFrame);
      const J = []; a.bones.forEach((b, i) => { b.updateWorldMatrix(true, false); if (b.matrixWorld.elements.some((e) => !isFinite(e))) J.push(a.rig.bones[i].name); }); return { bad: J, turned: +was.angleTo(a.by.chest.quaternion).toFixed(2), jaw: +a.by.jaw.rotation.x.toFixed(2), lids: +a.by.lids.rotation.x.toFixed(2) }; }"""
    for n, m, at in (("Ser Aldous", "slash", 420), ("Ravka", "heavy", 720), ("Ilse", "cast", 440), ("Tamsin", "stab", 270), ("Steven Voss", "slashDown", 430), ("Orc", "hurt", 160)):
        look(pg, n, 5, 0.85, f"act_{m}_0") if m == "slash" else pg.evaluate("(n) => { const t = __v.tokens.find((q) => q.display.startsWith(n)), c = __v.three.cam; c.x = t.x + .5; c.z = t.y + .5; c.dist = 5; c.tilt = .85; __v.three.invalidate(); }", n)
        pg.wait_for_timeout(200); r = pg.evaluate(MOVE, [ids[n], m, at]); pg.screenshot(path=f"{SHOTS_DIR}/act_{m}.png"); check(not r["bad"] and r["turned"] > 0.12, f"{n}: {m} ({r})"); pg.wait_for_timeout(1300)
    call("POST", f"/api/characters/{MADE[4]['id']}/hp", {"op": "damage", "amount": 40}); pg.wait_for_timeout(2500); look(pg, "Ravka", 5, 0.85, "act_injured")
    lean = pg.evaluate("(id) => __v.three.pieces.get(id).actor.by.chest.rotation.z", ids["Ravka"]); check(lean > 0.02, f"at half health they favour a side ({lean:.3f})")
    gape = pg.evaluate("(id) => __v.three.pieces.get(id).actor.by.jaw.rotation.x", ids["Ravka"]); check(abs(gape) < 0.02, f"and keep their mouth shut: from above, an open one looks like a mustache ({gape:.3f})")
    call("POST", f"/api/characters/{MADE[4]['id']}/hp", {"op": "damage", "amount": 500}); pg.wait_for_timeout(1200); pg.screenshot(path=f"{SHOTS_DIR}/act_fall.png"); pg.wait_for_timeout(2500); pg.screenshot(path=f"{SHOTS_DIR}/act_down.png")
    check(pg.evaluate("(id) => { const q = __v.three.pieces.get(id); return q.down && q.actor.lying(performance.now()); }", ids["Ravka"]), "at death they fall and stay down")
    n = pg.evaluate("[__p0, __v.three.renderer.info.programs.length]"); check(n[1] <= n[0], f"none of it needed a new graphics program ({n})")
    # saving and loading; changing gear; leaving nothing behind
    ready(pg); again = pg.evaluate("Object.fromEntries(__v.tokens.map((t) => [t.display, __v.three.pieces.get(t.id).fig.name]))")
    check({k: v for k, v in again.items() if k != "Ravka"} == {k: v for k, v in names.items() if k != "Ravka"}, "loaded again, everyone looks exactly the same")
    call("PATCH", f"/api/characters/{MADE[3]['id']}", {"changes": {"equipment": {"from": MADE[3]["equipment"], "to": item("Greatsword")}}}); pg.wait_for_timeout(2500)
    ready(pg); two = pg.evaluate("(id) => { const a = __v.three.pieces.get(id).actor.rig; return [a.weapon, a.two]; }", ids["Ser Aldous"]); check(two == ["greatsword", True], f"a new weapon is in their hands ({two})")
    mem = pg.evaluate("""async () => { const v = __v.three, id = __v.tokens.find((t) => t.display === 'Ilse').id, t = __v.tokens.find((q) => q.id === id), i = v.renderer.info.memory, wait = () => new Promise((r) => { v.invalidate(); requestAnimationFrame(() => requestAnimationFrame(r)); }); await wait(); const a = [i.geometries, i.textures], list = __v.tokens;
      for (let k = 0; k < 12; k++) { __v.tokens = list.filter((q) => q.id !== id); await wait(); __v.tokens = list; await wait(); } return [a, [i.geometries, i.textures]]; }""")
    check(mem[1][0] <= mem[0][0] + 1 and mem[1][1] <= mem[0][1] + 1, f"coming and going twelve times leaves nothing on the graphics chip ({mem})")
    ms = pg.evaluate("""async () => { __v.fit(); const v = __v.three, g = v.renderer.getContext(), px = new Uint8Array(4), t = []; for (let i = 0; i < 40; i++) { await new Promise(requestAnimationFrame); const a = performance.now(); v.invalidate(); v.render(); g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px); t.push(performance.now() - a); } t.sort((a, b) => a - b); return [+t[20].toFixed(1), v.renderer.info.render.triangles]; }""")
    check(ms[0] < 30, f"{len(ids)} characters draw in {ms[0]} ms a frame ({ms[1]} triangles)"); ctx.close()

    call("POST", "/api/campaigns/1/live-map", {"map_id": mid})
    for pl in call("GET", "/api/campaigns/1/players")["players"]: call("DELETE", f"/api/players/{pl['id']}")
    code = call("POST", "/api/campaigns/1/join-code", {"action": "new"})["join_code"]
    ctx, pg = page(viewport={"width": 390, "height": 844}, has_touch=True, **engine.mobile())
    pg.goto(LAN_URL + "/join"); pg.fill("input[name=code]", code); pg.fill("input[name=name]", "T"); pg.wait_for_selector("#char-field:not([hidden])"); pg.select_option("select[name=character_id]", value=str(MADE[0]["id"]))
    pg.click("button[type=submit]"); pg.wait_for_url(re.compile("/play")); pg.wait_for_function("window.__v && __v.three && __v.three.pieces.size > 15", timeout=60000); pg.wait_for_timeout(2500)
    pg.evaluate("document.querySelectorAll('.boss-moment,.handout-pop').forEach(e => e.remove())"); pg.screenshot(path=f"{SHOTS_DIR}/people_phone.png")
    ph = pg.evaluate("Object.fromEntries(__v.tokens.map((t) => [t.display, (__v.three.pieces.get(t.id).fig || {}).name || null]))")
    check(ph["Brannoch"] == names["Brannoch"] and ph["Old Marrow"] == names["Old Marrow"] and all(ph.values()), "a player's phone shows the same people")
    check("Pact tome" not in pg.evaluate("JSON.stringify(__v.tokens)") and "arlock" not in pg.evaluate("JSON.stringify(__v.tokens)"), "and is told nothing secret about them")
    ctx.close(); b.close()
bad = [m for ok, m in results if not ok]
print("PROBLEMS:", problems[:8])
print(f"e2e_characters.py: {len(results) - len(bad)} passed, {len(bad)} failed")
sys.exit(1 if bad or problems else 0)
