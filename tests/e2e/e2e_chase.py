"""E2E (2026-12-19): the hallway chase before Steven (app/chase.py). On a copy of the data: the DM makes the
maze, the party stands at the hatch, two players join on phones. A hero walks into the maze: the hunter drops
out of the ceiling on the DM's screen AND on the phones (FX.hunterDrop), the chase fight starts with the robot
last; the heroes end their turns and the robot walks the halls by itself and says something (FX.hunterSays);
a player slams a shutter from their phone; screenshots of each step go to tests/e2e/shots/chase_*.png."""
import json, re, urllib.request, uuid
from common import DM_URL, LAN_URL, SHOTS_DIR  # noqa: E402
from playwright.sync_api import sync_playwright
import engine

DM, LAN, SHOTS = DM_URL, LAN_URL, SHOTS_DIR
results, problems = [], []


def call(m, path, body=None):
    data = json.dumps(dict(body or {}, op_id=uuid.uuid4().hex)).encode() if m != "GET" else None
    return json.load(urllib.request.urlopen(urllib.request.Request(DM + path, data=data, method=m, headers={"Content-Type": "application/json"})))


def check(c, msg):
    results.append((bool(c), msg)); print(("  PASS " if c else "  FAIL ") + msg, flush=True)


camp = 1
for pl in call("GET", f"/api/campaigns/{camp}/players")["players"]:
    call("DELETE", f"/api/players/{pl['id']}")
st = call("POST", f"/api/campaigns/{camp}/dungeons", {"theme": "chase"})
mid = st["map"]["id"]
call("POST", f"/api/maps/{mid}/party-to-start", {})
call("POST", f"/api/campaigns/{camp}/live-map", {"map_id": mid})
s = call("GET", f"/api/maps/{mid}")
check(s["map"]["name"] == "The halls below the stronghold" and s["map"]["chase"]["dropped"] is False, "the maze is made, the hunter is waiting")
check(sum(1 for c in s["map"]["chests"] if c["kind"] in ("shutter", "pipe", "cables", "crates")) >= 9, "with its controls on the walls")
chars = {c["name"]: c for c in call("GET", f"/api/campaigns/{camp}/characters")["characters"]}
# everyone up and well (the real data may have someone down)
for c in chars.values():
    call("PATCH", f"/api/characters/{c['id']}", {"changes": {"current_hp": {"to": c["max_hp"]}}}) if c.get("max_hp") else None
code = call("POST", f"/api/campaigns/{camp}/join-code", {"action": "new"})["join_code"]
heroes = [t for t in s["tokens"] if t["kind"] in ("pc", "npc") and t.get("character_id")]


def deep_square(s):
    terr = s["map"]["terrain"]
    for x in range(9, 14):
        for y in range(1, 22):
            if terr.get(f"{x},{y}") == "metal":
                return x, y


with sync_playwright() as p:
    b = engine.launch(p)
    dm = b.new_context(viewport={"width": 1400, "height": 900}).new_page()
    dm.on("pageerror", lambda e: problems.append(f"DM JS error: {e}"))
    dm.goto(DM + f"/map/{mid}"); dm.wait_for_timeout(2500)
    check(dm.locator(".chase-box").count() == 1 and "waiting in the ceiling" in dm.locator(".chase-box").inner_text(), "DM: the chase panel says it's waiting")
    dm.screenshot(path=f"{SHOTS}/chase_1_dm_before_{engine.NAME}.png")
    phones = []
    for name in ("Gnocchi", "Lux Fedelis"):
        if name not in chars:
            continue
        ctx = b.new_context(viewport={"width": 390, "height": 844}, **engine.mobile(), has_touch=True)
        ph = ctx.new_page(); ph.on("pageerror", lambda e, n=name: problems.append(f"{n} phone JS error: {e}"))
        ph.goto(LAN + "/join"); ph.fill("input[name=code]", code); ph.fill("input[name=name]", "Chase " + name)
        ph.wait_for_selector("#char-field:not([hidden])"); ph.select_option("select[name=character_id]", value=str(chars[name]["id"]))
        ph.click("button[type=submit]"); ph.wait_for_url(re.compile("/play")); ph.wait_for_timeout(2000)
        phones.append((name, ph))
    check(len(phones) == 2, "two players joined on phones")

    # a hero walks into the maze: it drops
    h = heroes[0]
    x, y = deep_square(s)
    call("POST", f"/api/tokens/{h['id']}/move", {"x": x, "y": y, "free": True})
    dm.wait_for_selector(".fx-hunter", timeout=8000)
    check(True, "DM: the drop scene plays")
    dm.wait_for_timeout(2700); dm.screenshot(path=f"{SHOTS}/chase_2_dm_drop_{engine.NAME}.png")
    for name, ph in phones:
        try:
            ph.wait_for_selector(".fx-hunter", timeout=8000)
            check(True, f"{name}'s phone: the drop scene plays too")
        except Exception:
            check(False, f"{name}'s phone: the drop scene plays too")
    dm.wait_for_timeout(2500); dm.screenshot(path=f"{SHOTS}/chase_3_dm_eye_{engine.NAME}.png")
    phones[0][1].screenshot(path=f"{SHOTS}/chase_3_phone_eye_{engine.NAME}.png")
    dm.wait_for_function("document.querySelector('.hu-sub.is-on') && document.querySelector('.hu-sub').textContent.includes(\"can't hide\")", timeout=9000)
    check(True, "the robot says it: You can run... but you can't hide.")
    dm.screenshot(path=f"{SHOTS}/chase_4_dm_words_{engine.NAME}.png")
    dm.wait_for_selector(".fx-hunter", state="detached", timeout=12000)
    for _, ph in phones:
        ph.wait_for_selector(".fx-hunter", state="detached", timeout=12000)
    s = call("GET", f"/api/maps/{mid}")
    eid = s["map"]["encounter_id"]
    enc = call("GET", f"/api/encounters/{eid}")
    order = [c["name"] for c in enc["combatants"]]
    check(enc["encounter"]["status"] == "active" and order[-1].startswith("Corridor Security Robot"), "the chase fight is on, the robot goes last")
    dm.wait_for_timeout(1500)
    check("from the nearest hero" in dm.locator(".chase-box").inner_text(), "DM: the panel shows how close it is")
    dm.screenshot(path=f"{SHOTS}/chase_5_dm_hunting_{engine.NAME}.png")
    ph0 = phones[0][1]
    ph0.wait_for_timeout(1500)
    box = ph0.locator(".chase-box")
    check(box.count() == 1 and "behind you" in box.inner_text().lower(), "phone: the chase box says how far behind you it is")
    ph0.screenshot(path=f"{SHOTS}/chase_5_phone_hunting_{engine.NAME}.png", full_page=True)

    # the heroes all end their turns: the robot walks the halls by itself and talks
    before = [t for t in s["tokens"] if t["display"].startswith("Corridor Security Robot")][0]
    heroes_in = [c for c in enc["combatants"] if not c["name"].startswith("Corridor Security Robot")]
    for _ in heroes_in:
        call("POST", f"/api/encounters/{eid}/next", {})
    s = call("GET", f"/api/maps/{mid}")
    after = [t for t in s["tokens"] if t["display"].startswith("Corridor Security Robot")][0]
    log = " ".join(x["message"] for x in call("GET", f"/api/encounters/{eid}")["log"])
    check("Malfunction roll" in log or "malfunction roll" in log, "the robot rolled its malfunction roll")
    check(s["map"]["chase"]["path"]["n"] == 1, f"it took its turn by itself (moved {before['x']},{before['y']} -> {after['x']},{after['y']})")
    try:
        dm.wait_for_selector(".fx-hunter-says", timeout=6000)
        check(True, "DM: its line shows across the screen")
        dm.wait_for_timeout(500); dm.screenshot(path=f"{SHOTS}/chase_6_dm_says_{engine.NAME}.png")
    except Exception:
        check(False, "DM: its line shows across the screen")

    # a player slams a shutter from the phone
    s = call("GET", f"/api/maps/{mid}")
    objs = s["map"]["dungeon"]["chase"]["objects"]
    shutter = next(c for c in s["map"]["chests"] if c["kind"] == "shutter" and not c["opened"])
    hall = objs[str(shutter["id"])]["hall"]
    gx, gy = hall[0] + (1 if s["map"]["terrain"].get(f"{hall[0] + 1},{hall[1]}") == "metal" else -1 if s["map"]["terrain"].get(f"{hall[0] - 1},{hall[1]}") == "metal" else 0), \
        hall[1] + (0 if s["map"]["terrain"].get(f"{hall[0] + 1},{hall[1]}") == "metal" or s["map"]["terrain"].get(f"{hall[0] - 1},{hall[1]}") == "metal" else 1)
    me = next(t for t in s["tokens"] if t.get("character_id") == chars[phones[0][0]]["id"])
    call("POST", f"/api/tokens/{me['id']}/move", {"x": gx, "y": gy, "free": True})
    cb = next(c for c in call("GET", f"/api/encounters/{eid}")["combatants"] if c.get("character_id") == chars[phones[0][0]]["id"])
    call("POST", f"/api/encounters/{eid}/set-turn", {"combatant_id": cb["id"]})
    ph0.wait_for_timeout(3000)
    btn = ph0.locator(f"#nearby [data-chest='{shutter['id']}']")
    check(btn.count() == 1 and "Slam it" in btn.inner_text(), "phone: next to the shutter, a 'Slam it' button")
    if btn.count():
        btn.scroll_into_view_if_needed(); ph0.screenshot(path=f"{SHOTS}/chase_7_phone_shutter_{engine.NAME}.png")
        btn.click(); ph0.wait_for_timeout(2000)
    s = call("GET", f"/api/maps/{mid}")
    check(s["map"]["terrain"].get(f"{hall[0]},{hall[1]}") == "sealed", "the shutter is down across the hall")
    dm.wait_for_timeout(1500); dm.screenshot(path=f"{SHOTS}/chase_8_dm_after_{engine.NAME}.png")

    # tidy: back to the start
    call("POST", f"/api/maps/{mid}/chase", {"action": "reset"})
    for pl in call("GET", f"/api/campaigns/{camp}/players")["players"]:
        call("DELETE", f"/api/players/{pl['id']}")
    b.close()

check(not problems, "no page errors" + ("" if not problems else ": " + "; ".join(problems[:3])))
print(f"e2e_chase.py [{engine.NAME}]: {sum(1 for ok, _ in results if ok)} passed, {sum(1 for ok, _ in results if not ok)} failed")
