"""E2E (2026-12-11): Orion Moonpetal, Zephyra's brother, in the test battle room on the DM's map.
His panel says Weapon Shift (not Wild Shape) with sword icons; clicking a weapon shifts him (the forging look
plays, his attacks change); Arm-Blade Cleave on a dummy plays the greatsword chop; each new weapon look plays
(sent the way the map sends a move: by its look, and by its name alone); the trump card plays the blade storm."""
import json, os, subprocess, urllib.request, urllib.error, uuid
from common import APP_DIR, DM_URL, PORT, SHOTS_DIR
from playwright.sync_api import sync_playwright
import engine

results, problems = [], []
CATCH_VIEW = """
(() => { let real; Object.defineProperty(window, 'MapView', { configurable: true, get() { return real; },
  set(v) { real = class extends v { constructor(...a) { super(...a); window.__view = this; } }; } }); })();
"""
FX = "() => (window.__view && window.__view.fx || []).map((f) => f.type + (f.style ? ':' + f.style : ''))"


def call(m, path, body=None):
    data = json.dumps(dict(body or {}, op_id=uuid.uuid4().hex)).encode() if m != "GET" else None
    try:
        return json.load(urllib.request.urlopen(urllib.request.Request(DM_URL + path, data=data, method=m, headers={"Content-Type": "application/json"})))
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{m} {path}: {e.code} {e.read()[:300]}")


def check(c, msg):
    results.append((bool(c), msg)); print(("  PASS " if c else "  FAIL ") + msg, flush=True)


camp = 1
# add Orion to this copy of the data, the way the live server gets him
data_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".tmp", f"data-{PORT}")
py = os.path.join(APP_DIR, ".venv", "Scripts", "python.exe") if os.name == "nt" else os.path.join(APP_DIR, ".venv", "bin", "python")
out = subprocess.run([py, "-c", "from app import create_app, moonpetal_brother as B\nfrom app.db import get_db\napp = create_app()\n"
                      f"with app.app_context():\n    c = get_db(); print(B.add(c, {camp})); c.commit()"],
                     cwd=APP_DIR, env=dict(os.environ, DND_TRACKER_DATA=data_dir), capture_output=True, text=True)
oid = int(out.stdout.strip().splitlines()[-1]) if out.returncode == 0 else None
check(oid, "Orion added" + ("" if oid else ": " + out.stderr[-300:]))

call("POST", f"/api/campaigns/{camp}/test-room/end")
room = call("POST", f"/api/campaigns/{camp}/test-room")["test_room"]
enc, mid = room["encounter_id"], room["map_id"]
check(any(c["character_id"] == oid for c in call("GET", f"/api/encounters/{enc}")["combatants"]), "Orion is in the test battle room")
try:
    call("POST", f"/api/maps/{mid}/tokens/from-encounter")
except SystemExit:
    pass
by = {c["name"]: c["id"] for c in call("GET", f"/api/encounters/{enc}")["combatants"]}
toks = {t["display"]: t for t in call("GET", f"/api/maps/{mid}")["tokens"]}
d1 = toks["Training Dummy 1 (AC 10)"]
ot = toks["Orion Moonpetal"]
call("POST", f"/api/encounters/{enc}/set-turn", {"combatant_id": by["Orion Moonpetal"]})
call("PATCH", f"/api/tokens/{ot['id']}", {"changes": {"x": {"from": ot["x"], "to": d1["x"] - 1}, "y": {"from": ot["y"], "to": d1["y"]}}})
call("POST", f"/api/encounters/{enc}/set-turn", {"combatant_id": by["Orion Moonpetal"]})  # a fresh turn
OX, OY = d1["x"] - 1 + 0.5, d1["y"] + 0.5

with sync_playwright() as p:
    b = engine.launch(p)
    ctx = b.new_context(viewport={"width": 1400, "height": 1000}); ctx.add_init_script(CATCH_VIEW)
    pg = ctx.new_page(); pg.on("pageerror", lambda e: problems.append(str(e)))
    pg.goto(DM_URL + f"/map/{mid}"); pg.wait_for_timeout(2500)

    def screen(gx, gy):
        return pg.evaluate("""([gx, gy]) => { const v = window.__view, r = v.canvas.getBoundingClientRect(), m = v.map;
            return [r.left + v.view.tx + v.view.s * (m.offset_x + gx * m.cell_px), r.top + v.view.ty + v.view.s * (m.offset_y + gy * m.cell_px)]; }""", [gx, gy])

    def wait_fx(want):
        seen = []
        for _ in range(60):
            pg.wait_for_timeout(100); seen = pg.evaluate(FX)
            if want in seen:
                break
        return seen

    x, y = screen(OX, OY); pg.mouse.click(x, y); pg.wait_for_timeout(1200)
    acts = pg.locator(".fight-act")
    names = [acts.nth(i).inner_text() for i in range(acts.count())]
    check(any("Weapon Shift: Blade Arms" in n for n in names), f"his panel: Weapon Shift: Blade Arms ({len(names)} buttons)")
    check(not any("Wild Shape" in n for n in names), "no 'Wild Shape' wording for him")
    check(any("Trump card: The Moonforged Arsenal" in n for n in names), "his trump card is offered")
    check(any("Moonsteel Warhammer" in n for n in names) and any("Fire Bolt" in n for n in names), "his own attacks and spells")
    pg.screenshot(path=f"{SHOTS_DIR}/orion_panel_{engine.NAME}.png")

    pg.locator(".fight-act", has_text="Weapon Shift: Blade Arms").first.click()
    seen = wait_fx("attack:forge")
    check("attack:forge" in seen, f"shifting plays the forging look ({seen})")
    pg.wait_for_timeout(500); pg.screenshot(path=f"{SHOTS_DIR}/orion_forge_{engine.NAME}.png")
    me = next(c for c in call("GET", f"/api/encounters/{enc}")["combatants"] if c["name"] == "Orion Moonpetal")
    check(me["wild_shape"]["active"]["name"] == "Blade Arms" and me["max_hp"] == 150 and me["hp"] == 150, "his arms are blades; still his own 150 HP")
    pg.wait_for_timeout(2500)

    x, y = screen(OX, OY); pg.mouse.click(x, y); pg.wait_for_timeout(1500)
    names = [pg.locator(".fight-act").nth(i).inner_text() for i in range(pg.locator(".fight-act").count())]
    check(any("Arm-Blade Cleave" in n for n in names) and any("Blade Toss" in n for n in names) and any("Change back" in n for n in names),
          "the blade arms' melee (Arm-Blade Cleave) and ranged (Blade Toss) moves + Change back")
    check(not any("Fire Bolt" in n for n in names), "no spells while he's a weapon")
    pg.locator(".fight-act", has_text="Arm-Blade Cleave").first.click(); pg.wait_for_timeout(600)
    x, y = screen(d1["x"] + 0.5, d1["y"] + 0.5); pg.mouse.click(x, y)
    seen = []
    for _ in range(150):  # the d20 lands, then the damage, then the map shows it
        pg.wait_for_timeout(100); seen = pg.evaluate(FX)
        if "attack:greatsword" in seen:
            break
    check("attack:greatsword" in seen, f"Arm-Blade Cleave on the dummy: the greatsword chop plays ({seen})")
    pg.wait_for_timeout(300); pg.screenshot(path=f"{SHOTS_DIR}/orion_cleave_{engine.NAME}.png")
    pg.wait_for_timeout(3000)

    shows = [  # (map look wanted, what the map sends)
        ("attack:hammer", {"name": "Crushing Blow", "style": "hammer", "targets": [{"id": by["Training Dummy 1 (AC 10)"], "how": "hit"}]}),
        ("attack:chain", {"name": "Chain Lash", "style": "chain", "targets": [{"id": by["Training Dummy 1 (AC 10)"], "how": "hit"}]}),
        ("attack:spear", {"name": "Impaling Thrust", "style": "spear", "targets": [{"id": by["Training Dummy 1 (AC 10)"], "how": "hit"}]}),
        ("attack:bladestorm", {"name": "Blade Storm", "style": "bladestorm", "area": {"kind": "circle", "size": 30},
                               "targets": [{"id": by["Training Dummy 1 (AC 10)"], "how": "hit"}]}),
        ("attack:hammer", {"name": "Shockwave Slam", "area": {"kind": "circle", "size": 20}, "targets": [{"id": by["Training Dummy 1 (AC 10)"], "how": "hit"}]}),
        ("attack:spear", {"name": "Thousand Spears", "targets": [{"id": by["Training Dummy 1 (AC 10)"], "how": "miss"}]}),
        ("attack:greatsword", {"name": "Godsplitter", "targets": [{"id": by["Training Dummy 1 (AC 10)"], "how": "crit"}]}),
    ]
    for want, body in shows:
        call("POST", f"/api/maps/{mid}/fx", dict(body, by=by["Orion Moonpetal"], kind="damage"))
        seen = wait_fx(want)
        check(want in seen, f"{body['name']}{' (look ' + body['style'] + ')' if body.get('style') else ' (by its name)'}: plays {want}")
        pg.wait_for_timeout(450); pg.screenshot(path=f"{SHOTS_DIR}/orion_{body['name'].replace(' ', '_').lower()}_{engine.NAME}.png")
        pg.wait_for_timeout(2600)

    # change back, then the trump card: the blade storm round him
    me = next(c for c in call("GET", f"/api/encounters/{enc}")["combatants"] if c["name"] == "Orion Moonpetal")
    def fresh():  # round goes on until it's his turn again (his bonus action is per turn)
        for _ in range(30):
            st = call("POST", f"/api/encounters/{enc}/next", {})
            if st["encounter"]["current_id"] == by["Orion Moonpetal"]:
                return
    fresh(); call("POST", f"/api/characters/{oid}/wild-shape", {"back": True}); fresh()
    pg.wait_for_timeout(2500)
    x, y = screen(OX, OY); pg.mouse.click(x, y); pg.wait_for_timeout(1500)
    pg.locator(".fight-act", has_text="Trump card: The Moonforged Arsenal").first.click()
    seen = wait_fx("attack:bladestorm")
    check("attack:bladestorm" in seen, f"the trump card plays the blade storm ({seen})")
    pg.wait_for_timeout(600); pg.screenshot(path=f"{SHOTS_DIR}/orion_trump_{engine.NAME}.png")
    me = next(c for c in call("GET", f"/api/encounters/{enc}")["combatants"] if c["name"] == "Orion Moonpetal")
    check(me["wild_shape"]["active"]["name"] == "The Moonforged Arsenal" and me["max_hp"] == 150 and me["ac"] == 20,
          f"trump card: still his own 150 HP, +2 AC ({me['max_hp']} HP, AC {me['ac']})")
    tok = next(t for t in call("GET", f"/api/maps/{mid}")["tokens"] if t["display"] == "Orion Moonpetal")
    check(tok["size"] == 1, "his token stays his own size")

    # the Combat page says Weapon Shift too
    pg.goto(DM_URL + f"/combat/{enc}"); pg.wait_for_timeout(2500)
    body = pg.inner_text("body")
    check("Weapon Shift: The Moonforged Arsenal" in body, "Combat page: Weapon Shift: The Moonforged Arsenal")
    pg.screenshot(path=f"{SHOTS_DIR}/orion_combat_{engine.NAME}.png", full_page=False)
    ctx.close(); b.close()
call("POST", f"/api/campaigns/{camp}/test-room/end")
check(not problems, "no page errors" + ("" if not problems else ": " + "; ".join(problems[:3])))
print(f"e2e_orion.py [{engine.NAME}]: {sum(1 for ok, _ in results if ok)} passed, {sum(1 for ok, _ in results if not ok)} failed")
