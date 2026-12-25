"""E2E: the 3D battle comes alive: walking, attacking, being hit, falling, healing, spells, water, lava,
platforms, pits and conditions. Changes data: run it on a copy (run.py)."""
import json, os, sys, urllib.error
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.sync_api import sync_playwright  # noqa: E402
from table3d import T3, call, check, effect, finish, hero, launch, mid, open_table, state, tok  # noqa: E402

with sync_playwright() as p:
    b = launch(p); ctx, pg, P, shot, fx, look = open_table(b)
    gob, orc, wolf, me = tok("Goblin"), tok("Orc"), tok("Wolf"), tok(hero["name"])
    shot("whole")
    # --- the land
    h = pg.evaluate(f"Object.fromEntries(Object.entries({{ floor: [7.5, 6.5], platform: [3.5, 3.5], low: [6.95, 3.5], high: [6.05, 3.5], water: [10.5, 3.5], pit: [15.9, 7.9], trench: [11.5, 11.5] }}).map(([k, [x, z]]) => [k, {T3}.land.height(x, z)]))")
    check(h["floor"] == 0 and h["platform"] == 0.5 and h["low"] < 0.1 < 0.4 < h["high"] and h["water"] < -0.2 and h["pit"] < -0.6 and h["trench"] < -0.3, f"the ground really rises and drops ({ {k: round(v, 2) for k, v in h.items()} })")
    good = pg.evaluate("""[[3.5,3.5],[10.5,3.5],[7.5,6.5],[11.5,11.5],[4.5,2.5]].map(([x,z]) => { const t = __v.three, r = __v.canvas.getBoundingClientRect(); t.place(); const q = t.camera.position.clone().set(x, t.land.height(x,z), z).project(t.camera);
      const c = __v.toCell((q.x + 1) / 2 * r.width, (1 - q.y) / 2 * r.height); return [Math.floor(c[0]) === Math.floor(x) && Math.floor(c[1]) === Math.floor(z), x, z, c]; }).filter((q) => !q[0])""")
    check(not good, f"the pointer finds the right square on every level ({good})")
    # --- moving
    look(8, 8, 11)
    call("POST", f"/api/tokens/{gob['id']}/move", {"x": 8, "y": 7})
    pg.evaluate("window.__s = []; window.__i = setInterval(() => { const p = __v.three.pieces.get(%d); __s.push([p.x, p.y, p.actor.pace, p.face]); }, 40)" % gob["id"])
    pg.wait_for_timeout(5500); s = pg.evaluate("clearInterval(__i), __s"); going = [q for q in s if 8 < q[0] < 11]
    check(len(going) > 4 and max(q[2] for q in s) > 0.4 and s[-1][2] < 0.05 and [s[-1][0], s[-1][1]] == [8, 7], f"a moved piece walks there and stops ({len(going)} steps on the way, top pace {max(q[2] for q in s):.2f})")
    shot("moved")
    # --- a real attack: it steps in, the blow lands, then the number, flinch and HP bar
    look(9, 8, 9); fx(effect("Scimitar", "Goblin", [hero["name"]], type="slashing"))
    r = pg.evaluate("""async ([a, b]) => { const A = __v.three.pieces.get(a), B = __v.three.pieces.get(b), out = { step: 0, twist: 0, flinch: 0, first: 0, blow: 0, run: 0 }, t0 = performance.now(); out.blow = B.strikes.slice(-1)[0].t - t0;
      while (performance.now() - t0 < 1700) { await new Promise((r) => requestAnimationFrame(r)); const at = performance.now() - t0, d = Math.hypot(A.group.position.x - A.x - .5, A.group.position.z - A.y - .5), e = Math.hypot(B.group.position.x - B.x - .5, B.group.position.z - B.y - .5);
        out.step = Math.max(out.step, d); if (A.actor.by.armR) out.twist = Math.max(out.twist, Math.abs(A.actor.by.armR.rotation.x)); if (e > .02 && !out.first) out.first = at; out.flinch = Math.max(out.flinch, e); } out.rest = Math.hypot(A.group.position.x - A.x - .5, A.group.position.z - A.y - .5); return out; }""", [gob["id"], me["id"]])
    check(r["step"] > 0.25 and r["twist"] > 0.8 and r["rest"] < 0.02, f"an attacker winds up, steps in, swings and comes back ({r})")
    check(r["flinch"] > 0.05 and r["first"] >= r["blow"] - 20, f"the one it hits rocks back, but not before the blow lands ({r['first']:.0f} ms, blow at {r['blow']:.0f})")
    # each weapon has its own swing
    names = pg.evaluate("""async () => { const m = await import(document.querySelector('script[src*="mapview.js"]').src.replace(/mapview.js.*/, 'anim3d.js')); const rig = (w) => ({ kind: 'person', weapon: w }); return [['sword',''],['dagger',''],['axe',''],['staff',''],['greatsword',''],['spear','']].map(([w]) => m.moveFor(rig(w), 'slash', '', true, 0)).concat(m.moveFor({ kind: 'beast' }, 'bite', 'Bite', true, 0), m.moveFor(rig('sword'), 'arrow', 'Longbow', false, 0)); }""")
    check(len(set(names)) == 8, f"sword, dagger, axe, staff, greatsword, spear, bite and bow all move differently ({names})")
    # --- spells
    look(9, 7.5, 12)
    for name, kind, type, extra, wants, at in (("Fire Bolt", "damage", "fire", {}, "fire", 620), ("Ray of Frost", "damage", "cold", {}, "ice", 800), ("Lightning Bolt", "damage", "lightning", {}, "lightning", 520), ("Guiding Bolt", "damage", "radiant", {}, "radiant", 620), ("Laser rifle", "damage", "", {"style": "laser"}, "laser", 420), ("Cure Wounds", "heal", "", {}, "heal", 1000), ("Shield of Faith", "buff", "", {}, "ward", 1100),
                                                ("Fireball", "damage", "fire", {"area": {"kind": "circle", "squares": 4, "at": [11.5, 8.5]}}, "fireball", 1180)):
        fx(effect(name, hero["name"], ["Orc"], kind=kind, type=type, **extra)); seen = pg.evaluate("__v.three.fx.runs.map((r) => r.style)"); pg.wait_for_timeout(at)
        lit = pg.evaluate("Math.max(...__v.three.fx.flashes.map((f) => f.l.intensity))"); shot("fx_" + wants)
        check(wants in seen and lit > 0.3, f"{name}: drawn in 3D and lights the ground (light {lit:.1f})"); pg.wait_for_timeout(900)
    ends = pg.evaluate("""() => { const F = __v.three.fx, t = performance.now(); F.clear(); F.cast('laser', { from: [2, .7, 7], to: [6, .7, 7], floor: 0, start: t }); F.update(t + 60, 16, 900); const c = F.runs[0].meshes.core; const out = [c.position.y, c.scale.y]; F.clear(); return out; }""")
    check(abs(ends[0] - 0.7) < 0.01 and abs(ends[1] - 4) < 0.05, f"a beam runs unbroken from hand to target at chest height ({ends})")
    fx(effect("Longsword", hero["name"], ["Goblin"], type="slashing", how=["crit"])); check(any(f["text"] == "CRIT!" for f in pg.evaluate("__v.fx.filter((f) => f.type === 'word')")) and pg.evaluate("__v.three.shakes.length") > 0, "a critical hit says so and shakes the table a little")
    # --- hurt, healed, dead: real HP and moves through the app
    def sync(): d = state(); pg.evaluate("(d) => __v.setData(d.map, d.tokens)", {"map": d["map"], "tokens": d["tokens"]}); return d
    def hp(t, to):
        now = tok(t["display"]); diff = to - now["hp"]
        if diff: call("POST", f"/api/combatants/{t['combatant_id']}/hp", {"op": "heal" if diff > 0 else "damage", "amount": abs(diff)})
        sync()
    full = orc["max_hp"] or 15; hp(orc, full); pg.wait_for_timeout(1500); look(11.5, 8.5, 8); fx(effect("Greataxe", "Goblin", ["Orc"], type="slashing")); hp(orc, full - 9); a0 = P(orc, "p.hp"); pg.wait_for_timeout(1800); a1 = P(orc, "p.hp")
    check(a0 == full and a1 == full - 9, f"the HP bar waits for the blow, then slides down ({a0} to {a1})")
    hp(orc, full - 4); pg.wait_for_timeout(300); check(pg.evaluate("__v.three.fx.runs.some((r) => r.style === 'heal')"), "healing shows as rising light"); pg.wait_for_timeout(1500)
    fx(effect("Greataxe", "Goblin", ["Orc"], type="slashing", how=["crit"])); hp(orc, 0); pg.wait_for_function("(id) => __v.three.pieces.get(id).down", arg=orc["id"]); early = P(orc, "[p.down, p.actor.fell > performance.now()]"); pg.wait_for_timeout(1350); shot("falling"); mid_fall = P(orc, "p.fig.body.rotation.x"); pg.wait_for_timeout(1500); done = P(orc, "[p.fig.body.rotation.x, p.base.visible, p.actor.lying(performance.now()), p.fig.height]"); shot("fallen")
    check(early == [True, True] and -1.6 < mid_fall < 0 and abs(done[0] + 1.5708) < 0.01 and not done[1] and done[2], f"a killing blow lands, then it crumples and stays down ({early}, {mid_fall:.2f}, {done})")
    check(pg.evaluate("__v.three.pieces.size") == 4, "the body stays on the map"); hp(orc, 5); pg.wait_for_timeout(1000); check(abs(P(orc, "p.fig.body.rotation.x")) < 0.01, "and it can get back up")
    # --- water, lava, platform, pit
    def walk(t, x, y): call("POST", f"/api/tokens/{t['id']}/move", {"x": x, "y": y}); sync()
    walk(wolf, 10, 6); pg.wait_for_timeout(1800); pg.evaluate("window.__n = 0; const F = __v.three.fx, s = F.splash; F.splash = function (...a) { __n++; return s.apply(this, a); }; 0"); walk(wolf, 10, 3); look(10.5, 4, 9); pg.wait_for_timeout(620); shot("water"); pg.wait_for_timeout(900)
    check(pg.evaluate("__n") >= 1 and -0.4 < P(wolf, "p.floor") < -0.2, f"walking into water splashes and it stands in it ({P(wolf, 'p.floor'):.2f})")
    walk(wolf, 3, 3); pg.wait_for_timeout(2300); look(4.5, 4, 9); pg.wait_for_timeout(200); shot("platform"); check(abs(P(wolf, "p.floor") - 0.5) < 0.02, "a piece on the platform stands 5 ft up")
    walk(wolf, 15, 7); pg.wait_for_timeout(2300); look(16, 6, 10); pg.wait_for_timeout(900); shot("lava_pit"); check(P(wolf, "p.floor") < -0.7, "and one in the pit stands at the bottom")
    check(pg.evaluate("__v.three.world.children.some((o) => o.material === __v.three.lavaMat) && __v.three.lamps.filter((l) => l.hot).length") == 9 and pg.evaluate("(() => { const b = __v.three.bake.tex.image, per = b.width / 22, px = (x, z) => b.data[(Math.floor((z + 1) * per) * b.width + Math.floor((x + 1) * per)) * 4]; return [px(14.5, 3.5), px(7.5, 6.5)]; })()")[0] > 40, "lava glows onto the floor beside it")
    # --- conditions
    ids = {}
    for t, names in ((tok(hero["name"]), ["Burning"]), (gob, ["Frozen"]), (orc, ["Stunned", "Poisoned"]), (wolf, ["Blessed", "Shield of Faith"])):
        for n in names: call("POST", f"/api/combatants/{t['combatant_id']}/conditions", {"name": n})
    walk(wolf, 5, 8); look(8, 8, 11); pg.wait_for_timeout(1900); shot("conditions")
    check(pg.evaluate("[...__v.three.fx.auras.keys()].length") == 6, f"conditions keep their own look while they last ({pg.evaluate('[...__v.three.fx.auras.keys()]')})"); [call("DELETE", f"/api/combatants/{q['id']}/conditions/{c['id']}") for q in call("GET", f"/api/encounters/{state()['map']['encounter_id']}")["combatants"] for c in q["conditions"]]; sync(); pg.wait_for_timeout(500); check(pg.evaluate("__v.three.fx.auras.size") == 0, "and it goes when they end")
    ctx.close(); b.close()
finish("e2e_battle3d.py")
