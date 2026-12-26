"""E2E: every attack looks like what it is on the 3D map: bows are drawn, javelins thrown, breath comes out of a mouth,
shock weapons crackle on the target instead of calling lightning down, and borrowed weapons are put away afterwards.
Changes data: run it on a copy (run.py)."""
import os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.sync_api import sync_playwright  # noqa: E402
from common import APP_DIR  # noqa: E402
from table3d import call, check, finish, launch, mid, open_table, tok  # noqa: E402

V = re.search(r"attacks3d\.js\?v=(\d+)", open(os.path.join(APP_DIR, "app/static/js/map3d.js"), encoding="utf-8").read())[1]
# figure, attack, damage type, area, in reach -> the move, what flies / pours / bursts (None: nothing does), what they hold for it
WANT = [
    ("Goblin", "Shortbow", "piercing", "", 0, "draw", "arrow", "bow"), ("Hobgoblin", "Longbow", "piercing", "", 0, "draw", "arrow", "bow"),
    ("Orc", "Javelin", "piercing", "", 0, "throw", "javelin", "javelin"), ("Orc", "Javelin", "piercing", "", 1, "thrust", None, "javelin"),
    ("Orc", "Greataxe", "slashing", "", 1, "heavy", None, None), ("Guard", "Spear", "piercing", "", 1, "thrust", None, None),
    ("Young Red Dragon", "Fire Breath (Recharge 5-6)", "fire", "cone", 0, "breathe", "pour-fire", None),
    ("White Dragon Wyrmling", "Cold Breath", "cold", "cone", 0, "breathe", "pour-cold", None),
    ("Riot Suppressor", "Stun Baton", "lightning", "", 1, "slash", "touch-lightning", None), ("Riot Suppressor", "Shield Bash", "bludgeoning", "", 1, "bash", None, None),
    ("Stealth Infiltrator", "Needle Pistol", "piercing", "", 0, "aim", "knifelet", "pistol"), ("Cybernetic Prison Guard", "Pulse Rifle", "radiant", "", 0, "burst", "pulse-radiant", None),
    ("Prison Warden", "Lockdown Grenade", "force", "circle", 0, "throw", "boom-force", "grenade"), ("Ironclad Walker", "Missile Pod", "fire", "circle", 0, "brace", "rocket", None),
    ("The Director", "Mind Splice", "psychic", "", 0, "cast", None, None), ("The Director", "Rending Pounce", "slashing", "", 1, "pounce", None, None),
    ("The Director", "Serpent Tail", "poison", "", 1, "tailspin", "touch-poison", None), ("Steven Voss", "Titan Arm", "bludgeoning", "", 0, "punch", "steelarm", None),
    ("Mage", "Ray of Frost", "cold", "", 0, "beam", "frostray", None), ("Mage", "Magic Missile", "force", "", 0, "cast", "missile", None),
    ("Yamato", "Upper Slash", "slashing", "", 1, "rise", None, None), ("Unbounded Beastwarden", "Thorn Whip", "piercing", "", 0, "lash", None, None),
]
PLAN = """async ([v, want]) => { const [A, F, M, X] = await Promise.all(["attacks3d", "figures3d", "anim3d", "effects3d"].map((n) => import(`/static/js/${n}.js?v=${v}`))), rigs = {};
  return want.map(([who, name, type, area, near]) => { const m = F.modelFor({ name: who, display: who, kind: "enemy", body: /dragon/i.test(who) ? "beast" : "humanoid" }, false); if (!(m in rigs)) rigs[m] = F.sculpt(m, true).rig;
    const p = A.planAttack({ name, type, style: MapView.fxStyle(name, "damage", type), picked: false, area, near: !!near, friendly: false, rig: rigs[m], n: 0 }), missing = ["fly", "cone", "boom", "touch"].filter((k) => p[k] && !X.SPELLS[p[k]]);
    return { move: p.move, known: !!M.MOVES[p.move], fx: p.cone || p.boom || (p.melee ? p.touch : p.fly) || null, hold: p.hold || null, sky: !!p.sky, missing }; }); }"""

with sync_playwright() as p:
    b = launch(p); ctx, pg, P, shot, fx, look = open_table(b)
    got = pg.evaluate(PLAN, [V, [w[:5] for w in WANT]])
    for w, g in zip(WANT, got):
        ok = g["move"] == w[5] and (g["hold"] or None) == w[7] and (w[6] is None or g["fx"] == w[6]) and g["known"] and not g["missing"]
        check(ok, f"{w[0]}'s {w[1]}{' up close' if w[4] else ''} is a {w[5]}{' with a ' + w[7] if w[7] else ''}{', ' + w[6] if w[6] else ''} ({g})")
    check(not got[8]["sky"], "a stun baton doesn't call lightning out of the sky")
    styles = pg.evaluate("[['Longbow','piercing'],['Mind Splice','psychic'],['Feather Storm','piercing'],['Ice Storm','cold'],['Call Lightning','lightning'],['Ray of Frost','cold']].map(([n,t]) => MapView.fxStyle(n,'damage',t))")
    check(styles[0] == "arrow" and styles[1] != "ice" and styles[2] != "lightning" and styles[3:] == ["ice", "lightning", "ice"], f"names are read as whole words ({styles})")
    book, who = [], ""
    for line in "".join(open(os.path.join(APP_DIR, "app", f), encoding="utf-8").read() for f in ("monster_book.py", "prison_monsters.py")).split("\n"):
        m = re.search(r'_m\("([^"]+)", "', line); who = m[1] if m else who
        for name, rest in re.findall(r'"([A-Z][^".]{2,45})\. ([^"]*(?:to hit|saving throw)[^"]*)"', line):
            t = re.search(r"(\w+) damage", rest); area = re.search(r"\d+-(?:foot|ft\.?)[- ](cone|line|radius)", rest)
            book += [[who, name, t[1].lower() if t else "", {"radius": "circle"}.get(area[1], area[1]) if area else "", near] for near in (0, 1)]
    bad = [(q[:2], g) for q, g in zip(book, pg.evaluate(PLAN, [V, book])) if not g["known"] or g["missing"]]
    check(len(book) > 150 and not bad, f"every attack in the Monster Book has a real move and a real effect, near and far ({len(book)} tried; {bad[:3]})")

    # --- for real, on the map
    call("POST", f"/api/maps/{mid}/monsters", {"book": "Young Red Dragon", "count": 1, "x": 2, "y": 10})
    pg.wait_for_function("__v.tokens.some((t) => /Dragon/.test(t.label || t.name || t.display || ''))", timeout=15000); pg.wait_for_timeout(800)
    PLAY = """async ([a, b, name, type, dist, area]) => { const A = __v.tokens.find((t) => t.id === a), B = __v.tokens.find((t) => t.id === b), three = __v.three; for (const t of __v.tokens) if (t !== A && t !== B) t.x = -30;
      A.x = 8 - dist / 2 - (A.size - 1); A.y = 8; B.x = 8 + dist / 2; B.y = 8; three.invalidate(); await new Promise((r) => setTimeout(r, 600)); const P = three.pieces.get(a), own = P.fig.name, seen = new Set(), from = [], to = [B.x + B.size / 2, B.y + B.size / 2];
      const e = { name, type, kind: "damage", from: [A.x + A.size / 2, A.y + A.size / 2], to: [to], how: ["hit"], area }; __v.attackFx(e, 0); const m = P.actor.acts.map((q) => q.name), styles = [...new Set(three.fx.runs.map((r) => r.style))], runs = three.fx.runs.slice(), t0 = performance.now(); let wide = 0;
      while (performance.now() - t0 < 2600) { await new Promise((r) => requestAnimationFrame(r)); seen.add(P.fig.name.split("\\n")[1] || ""); for (const r of runs) if (r.left && r.from && !r.noted) { r.noted = 1; from.push(r.from.slice()); } for (const r of runs) if (r.meshes.wide) wide = Math.max(wide, r.meshes.wide.scale.x); }
      return { moves: m, styles, held: [...seen], back: P.fig.name === own, start: from[0] || null, body: [A.x + A.size / 2, A.y + A.size / 2], size: A.size, wide }; }"""
    gob, orc, drg = tok("Goblin"), tok("Orc"), tok("Young Red Dragon")
    r = pg.evaluate(PLAY, [gob["id"], orc["id"], "Shortbow", "piercing", 4, None])
    check(r["moves"] == ["draw"] and r["styles"] == ["arrow"] and "bow" in r["held"] and r["back"], f"a goblin gets its bow out, shoots, and puts it away ({r})")
    r = pg.evaluate(PLAY, [orc["id"], gob["id"], "Javelin", "piercing", 4, None])
    check("javelin" in r["held"] and "none" in r["held"] and r["back"], f"the javelin leaves the orc's hand ({r})")
    call("POST", f"/api/tokens/{drg['id']}/move", {"x": 5, "y": 8}); call("POST", f"/api/tokens/{gob['id']}/move", {"x": 10, "y": 8}); pg.wait_for_timeout(4000)  # really there, or the next update walks it home mid-breath
    r = pg.evaluate(PLAY, [drg["id"], gob["id"], "Fire Breath", "fire", 4, {"kind": "cone", "squares": 6}])
    ahead = r["start"] and r["start"][0] - r["body"][0]; check("pour-fire" in r["styles"] and ahead and ahead > 0.3, f"the dragon's fire starts at its mouth, not its middle ({ahead}, {r['styles']})")
    r = pg.evaluate(PLAY, [orc["id"], gob["id"], "Moonbeam", "radiant", 4, {"kind": "circle", "squares": 2, "at": [10.5, 8.5]}])
    check("moonbeam" in r["styles"] and r["wide"] > 0.6, f"moonbeam is a wide column of light ({r['wide']:.2f}, {r['styles']})")
    b.close()
finish("attacks")
