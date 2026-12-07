"""E2E (2026-12-07): Gnocchi's bear moves on the player screen, in the test battle room.
Totem Spirit: Bear is one tap: no picking who, no Cast/Cancel bar, and it doesn't use an action.
Bear Hug plays its own look on the map (the bear spirit's arms close round the target and squeeze)."""
import json, re, urllib.request, urllib.error, uuid
from common import DM_URL, LAN_URL, SHOTS_DIR  # noqa: E402
from playwright.sync_api import sync_playwright
import engine

results, problems = [], []
CATCH_VIEW = """
(() => { let real; Object.defineProperty(window, 'MapView', { configurable: true, get() { return real; },
  set(v) { real = class extends v { constructor(...a) { super(...a); window.__view = this; } }; } }); })();
"""
FX = "() => (window.__view && window.__view.fx || []).map((f) => f.type + (f.style ? ':' + f.style : ''))"
TOTEM = {"name": "Totem Spirit: Bear", "level": 0, "effect": "buff", "condition": "Bear Totem", "resist_all": True,
         "per_fight": True, "per_rest": True, "rest_uses": 2, "self_only": True, "no_action": True,
         "notes": "Totem Warrior (3rd level): the bear spirit. Resistance to all damage except psychic for the whole fight."}
HUG = {"bonus": "+7", "condition": "Restrained", "cooldown": 2, "damage": "2d10 + 5 bludgeoning", "name": "Bear Hug",
       "notes": "The bear spirit wraps around you and you squeeze."}


def call(m, path, body=None):
    data = json.dumps(dict(body or {}, op_id=uuid.uuid4().hex)).encode() if m != "GET" else None
    try:
        return _call(m, path, data)
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{m} {path}: {e.code} {e.read()[:300]}")


def _call(m, path, data):
    return json.load(urllib.request.urlopen(urllib.request.Request(DM_URL + path, data=data, method=m, headers={"Content-Type": "application/json"})))


def check(c, msg):
    results.append((bool(c), msg)); print(("  PASS " if c else "  FAIL ") + msg, flush=True)


camp = 1
call("POST", f"/api/campaigns/{camp}/test-room/end")
for pl in call("GET", f"/api/campaigns/{camp}/players")["players"]:
    call("DELETE", f"/api/players/{pl['id']}")
st = [c for c in call("GET", "/api/campaigns")["campaigns"] if c["id"] == camp][0]["settings"]
st["players"]["phone_tabs"] = True
call("PATCH", f"/api/campaigns/{camp}", {"changes": {"settings": {"to": st}}})
chars = {c["name"]: c for c in call("GET", f"/api/campaigns/{camp}/characters")["characters"]}
g = call("GET", f"/api/characters/{chars['Gnocchi']['id']}")["character"]
attacks = [a for a in g["attacks"] if a.get("name") != "Bear Hug"] + [HUG]
spells = [s for s in g["spells"] if not str(s.get("name", "")).startswith("Totem Spirit")] + [TOTEM]
call("PATCH", f"/api/characters/{g['id']}", {"changes": {"attacks": {"from": g["attacks"], "to": attacks}, "spells": {"from": g["spells"], "to": spells}}})
room = call("POST", f"/api/campaigns/{camp}/test-room")["test_room"]
enc, mid = room["encounter_id"], room["map_id"]
by = {c["name"]: c for c in call("GET", f"/api/encounters/{enc}")["combatants"]}
toks = {t["display"]: t for t in call("GET", f"/api/maps/{mid}")["tokens"]}
d1 = toks["Training Dummy 1 (AC 10)"]
gt = next(t for t in toks.values() if t["display"] == "Gnocchi")
call("POST", f"/api/encounters/{enc}/set-turn", {"combatant_id": by["Gnocchi"]["id"]})
call("POST", f"/api/tokens/{gt['id']}/move", {"x": d1["x"] - 1, "y": d1["y"]})
call("POST", f"/api/encounters/{enc}/set-turn", {"combatant_id": by["Gnocchi"]["id"]})  # fresh turn: moving spent none of her actions
code = call("POST", f"/api/campaigns/{camp}/join-code", {"action": "new"})["join_code"]

with sync_playwright() as p:
    b = engine.launch(p)
    ctx = b.new_context(viewport={"width": 1400, "height": 900}); ctx.add_init_script(CATCH_VIEW)
    pg = ctx.new_page(); pg.on("pageerror", lambda e: problems.append(str(e)))
    pg.goto(LAN_URL + "/join"); pg.fill("input[name=code]", code); pg.fill("input[name=name]", "Bear")
    pg.wait_for_selector("#char-field:not([hidden])"); pg.select_option("select[name=character_id]", value=str(g["id"]))
    pg.click("button[type=submit]"); pg.wait_for_url(re.compile("/play")); pg.wait_for_timeout(3000)
    pg.evaluate("document.querySelectorAll('.boss-moment,.handout-pop').forEach(e => e.remove())")
    acts = lambda: pg.evaluate("fetch('/api/play/state').then(r => r.json())")["character"]["actions"]
    check(acts()["left"] == 2, "Gnocchi's turn: 2 actions")
    pg.locator("[data-tab-btn=turn]").click(); pg.wait_for_timeout(500)
    totem = pg.locator("#turns .fight-act", has_text="Totem Spirit")
    check(totem.count() == 1, "the Turn drawer has Totem Spirit: Bear")
    totem.first.click(); pg.wait_for_timeout(2500)
    check(pg.locator("#hotbar .btn", has_text="Cast").count() == 0, "one tap: no Cast/Cancel bar")
    check(acts()["left"] == 2, "still 2 actions left")
    me = next(c for c in call("GET", f"/api/encounters/{enc}")["combatants"] if c["name"] == "Gnocchi")
    check(any(isinstance(x, dict) and x.get("resist_all") for x in me["conditions"]), "the Bear Totem is on her")
    pg.screenshot(path=f"{SHOTS_DIR}/bear_totem_{engine.NAME}.png")

    pg.locator("[data-tab-btn=turn]").click(); pg.wait_for_timeout(500)
    hug = pg.locator("#turns .fight-act", has_text="Bear Hug")
    check(hug.count() >= 1, "the Turn drawer has Bear Hug")
    # Bear Hug at the dummy the way the phone sends it
    gidx = next(i for i, a in enumerate(attacks) if a["name"] == "Bear Hug")
    r = pg.evaluate("""([i, t]) => fetch('/api/play/me/use', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Ledger-As': 'player'},
        body: JSON.stringify({what: 'attack', index: i, targets: [t], op_id: String(Math.random())})}).then(r => r.json())""", [gidx, by["Training Dummy 1 (AC 10)"]["id"]])
    check("error" not in r, "Bear Hug goes off" + ("" if "error" not in r else ": " + r["error"]))
    seen = []
    for _ in range(60):
        pg.wait_for_timeout(100); seen = pg.evaluate(FX)
        if "attack:hug" in seen: break
    check("attack:hug" in seen, f"the map plays the bear hug look ({seen})")
    pg.wait_for_timeout(250); pg.screenshot(path=f"{SHOTS_DIR}/bear_hug_a_{engine.NAME}.png")
    pg.wait_for_timeout(450); pg.screenshot(path=f"{SHOTS_DIR}/bear_hug_b_{engine.NAME}.png")
    ctx.close(); b.close()
call("POST", f"/api/campaigns/{camp}/test-room/end")
for pl in call("GET", f"/api/campaigns/{camp}/players")["players"]:
    call("DELETE", f"/api/players/{pl['id']}")
check(not problems, "no page errors" + ("" if not problems else ": " + "; ".join(problems[:3])))
print(f"e2e_bear.py [{engine.NAME}]: {sum(1 for ok, _ in results if ok)} passed, {sum(1 for ok, _ in results if not ok)} failed")
