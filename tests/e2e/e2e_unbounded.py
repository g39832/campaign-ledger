"""E2E (2026-12-11): the two maps after the Steven event, clicked through by the DM.
The training grounds: made from its card on the Maps page, the party put at the gate, training wave 1 sent
into the sparring ring from the panel, the fight started, the recruits beaten: the panel says +150 XP each
and the heroes' XP went up. Steven's stronghold: made from its card, the Unbounded warriors stand with the
party, the Voss front line is hidden; a hero walks up to no man's land and the fight with the front starts
with the warriors in it; the yard, the units and Steven's war room are where they should be."""
import json, os, re, urllib.request, urllib.error, uuid
from common import DM_URL, SHOTS_DIR
from playwright.sync_api import sync_playwright
import engine

SHOTS = os.path.join(SHOTS_DIR, "unbounded"); os.makedirs(SHOTS, exist_ok=True)
CATCH_VIEW = """
(() => { let real; Object.defineProperty(window, 'MapView', { configurable: true, get() { return real; },
  set(v) { real = class extends v { constructor(...a) { super(...a); window.__view = this; } }; } }); })();
"""
results, problems = [], []


def call(m, path, body=None):
    data = json.dumps(dict(body or {}, op_id=uuid.uuid4().hex)).encode() if m != "GET" else None
    try:
        return json.load(urllib.request.urlopen(urllib.request.Request(DM_URL + path, data=data, method=m, headers={"Content-Type": "application/json"})))
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{m} {path}: {e.code} {e.read()[:300]}")


def check(c, msg):
    results.append((bool(c), msg)); print(("  PASS " if c else "  FAIL ") + msg, flush=True)


def base(n):
    return re.sub(r" \d+$", "", n)


camp = 1
for e in call("GET", f"/api/campaigns/{camp}/encounters")["encounters"]:
    if e["status"] == "active":
        call("POST", f"/api/encounters/{e['id']}/end")
xp0 = {c["name"]: c["xp"] for c in call("GET", f"/api/campaigns/{camp}/characters")["characters"] if c["kind"] == "pc"}

with sync_playwright() as p:
    b = engine.launch(p)
    ctx = b.new_context(viewport={"width": 1500, "height": 1000}); ctx.add_init_script(CATCH_VIEW)
    dm = ctx.new_page()
    dm.on("pageerror", lambda e: problems.append(f"JS error: {e}"))
    dm.on("response", lambda r: r.status >= 500 and problems.append(f"HTTP {r.status} {r.url}"))

    def make(theme):
        dm.goto(f"{DM_URL}/map"); dm.wait_for_selector("[data-dungeon]")
        card = dm.locator(f"[data-dungeon={theme}]")
        check(card.count() == 1, f"{theme}: has a card on the Maps page ({card.inner_text().splitlines()[0] if card.count() else '-'})")
        card.click(); dm.wait_for_url(re.compile(r"/map/\d+"), timeout=15000); dm.wait_for_selector("#dungeon-panel:not([hidden])")
        mid = int(re.search(r"/map/(\d+)", dm.url).group(1))
        dm.locator("#dungeon-panel .dg-step").nth(0).get_by_role("button").click(); dm.wait_for_timeout(1200)  # party to the start
        return mid

    def fog_off(mid):  # so the screenshot shows the whole map
        call("PATCH", f"/api/maps/{mid}", {"changes": {"fog_enabled": {"from": True, "to": False}}})

    # ---------------- the training grounds ----------------
    print("== the Unbounded's training grounds")
    dm.goto(f"{DM_URL}/map"); dm.wait_for_selector("[data-dungeon]")
    check(dm.evaluate("(() => { const c = document.querySelector('[data-dthumb=training]'); return c && c.getContext('2d').getImageData(75, 50, 1, 1).data[3] > 0; })()"),
          "its card has a picture")
    dm.locator("#dungeon-makers").screenshot(path=os.path.join(SHOTS, "cards.png"))
    tid = make("training")
    head = dm.locator("#dungeon-panel h3").inner_text()
    check("training" in head.lower(), f"panel heading: {head!r}")
    heroes = [t for t in call("GET", f"/api/maps/{tid}")["tokens"] if t["kind"] == "pc"]
    check(len(heroes) >= 3, f"the party is at the camp gate ({len(heroes)} heroes)")
    waves = dm.locator(".arena-waves li")
    check(waves.count() == 6, f"6 training waves listed ({waves.count()})")
    check("Zephyra and Orion" in waves.nth(5).inner_text(), f"wave 6 is the Moonpetal siblings ({waves.nth(5).inner_text().splitlines()[0]})")
    check("Recruits" in waves.nth(0).inner_text() and "+150 XP" in waves.nth(0).inner_text(), "wave 1: Recruits, +150 XP each")
    fog_off(tid); dm.reload(); dm.wait_for_selector("#dungeon-panel:not([hidden])"); dm.wait_for_timeout(2500)
    dm.screenshot(path=os.path.join(SHOTS, "training_map.png"))

    waves.nth(0).get_by_role("button", name="Send in").click(); dm.wait_for_timeout(1500)
    st = call("GET", f"/api/maps/{tid}")
    f = st["map"]["dungeon"].get("fight")
    check(f and f["room"] == "Sparring ring" and len(f["foes"]) == 3, f"Send in: a fight in the sparring ring ({f and f['foes']})")
    check(dm.locator("#dungeon-panel .room-fight:not(.arena-box)").filter(has_text="Enemies in Sparring ring").count() == 1, "the fight box shows on the panel")
    check(dm.locator(".arena-box").filter(has_text="3 still standing").count() == 1, "the wave panel: 3 still standing")
    check(dm.locator(".arena-waves button:disabled").count() == 6, "can't send another wave while one is in the ring")
    dm.screenshot(path=os.path.join(SHOTS, "training_wave1.png"))
    dm.locator("#dungeon-panel").get_by_role("button", name=re.compile("Roll initiative & start")).click(); dm.wait_for_timeout(1500)
    enc = call("GET", f"/api/encounters/{f['eid']}")
    check(enc["encounter"]["status"] == "active", "Roll initiative & start: the fight is on")
    for c in enc["combatants"]:
        if base(c["name"]) == "Unbounded Recruit":
            call("POST", f"/api/combatants/{c['id']}/hp", {"op": "damage", "amount": c["hp"] + 20})
    dm.wait_for_timeout(2500)
    box = dm.locator(".arena-box")
    txt = box.inner_text() if box.count() else ""
    check("Wave 1 (Recruits) beaten: +150 XP each" in txt, f"the panel says the wave is beaten ({txt[:120]!r})")
    check(dm.locator(".arena-waves li.is-done").count() == 1, "wave 1 is ticked off")
    in_fight = [c["name"] for c in enc["combatants"] if c.get("character_id")]
    xp1 = {c["name"]: c["xp"] for c in call("GET", f"/api/campaigns/{camp}/characters")["characters"] if c["kind"] == "pc"}
    check(in_fight and all(xp1[n] == xp0[n] + 150 for n in in_fight), f"+150 XP on each hero's sheet ({', '.join(in_fight)})")
    dm.screenshot(path=os.path.join(SHOTS, "training_beaten.png"))
    call("POST", f"/api/encounters/{f['eid']}/end")
    dm.reload(); dm.wait_for_selector(".arena-waves li"); dm.wait_for_timeout(2000)
    dm.locator(".arena-waves li").nth(5).get_by_role("button", name="Send in").click(); dm.wait_for_timeout(2000)
    f6 = call("GET", f"/api/maps/{tid}")["map"]["dungeon"].get("fight") or {}
    check(sorted(f6.get("foes") or []) == ["Orion Moonpetal (sparring)", "Zephyra Moonpetal (sparring)"], f"wave 6: Zephyra and Orion come into the ring ({f6.get('foes')})")
    dm.screenshot(path=os.path.join(SHOTS, "training_wave6.png"))
    dm.locator(".arena-box").get_by_role("button", name="Call it off").click(); dm.wait_for_timeout(300)
    dm.locator(".arena-box button.is-armed").click(); dm.wait_for_timeout(1500)
    check(call("GET", f"/api/maps/{tid}")["map"]["arena"]["wave"] == 0, "Call it off (tap twice): the siblings leave the ring")
    if f6.get("eid"):
        call("POST", f"/api/encounters/{f6['eid']}/end")

    # ---------------- Steven's stronghold ----------------
    print("== Steven's stronghold")
    sid = make("stronghold")
    st = call("GET", f"/api/maps/{sid}")
    by = {}
    for t in st["tokens"]:
        by.setdefault(base(t["display"]), []).append(t)
    check(len(by.get("Unbounded Warrior", [])) == 3 and all(t["kind"] == "npc" for t in by["Unbounded Warrior"]), "three Unbounded warriors with the party")
    check(len(by.get("Voss Front Trooper", [])) == 4 and all(t["combatant_hidden"] for t in by["Voss Front Trooper"]), "the Voss front line waits hidden")
    check(len(by.get("Voss Execution Unit", [])) == 3 and len(by.get("Steven Voss", [])) == 1, "3 execution units and Steven Voss are placed")
    rooms = dm.locator("#dungeon-panel .dg-room .linkish").all_inner_texts()
    check(rooms[:4] == ["The Unbounded line", "The battlefront", "Execution yard", "Steven's war room"], f"rooms on the panel: {rooms}")
    check(dm.locator("#dungeon-panel .dg-room.is-boss").count() == 1, "Steven's war room is the boss room")
    fog_off(sid); dm.reload(); dm.wait_for_selector("#dungeon-panel:not([hidden])"); dm.wait_for_timeout(2500)
    dm.screenshot(path=os.path.join(SHOTS, "stronghold_map.png"))
    call("PATCH", f"/api/maps/{sid}", {"changes": {"fog_enabled": {"from": False, "to": True}}})

    # a hero walks out into no man's land until they see the Voss line
    hero = next(t for t in call("GET", f"/api/maps/{sid}")["tokens"] if t["kind"] == "pc")
    fight = None
    for x in range(int(hero["x"]) + 2, 22, 2):
        try:
            call("POST", f"/api/tokens/{hero['id']}/move", {"x": x, "y": 13, "free": True})
        except SystemExit:
            continue
        fight = call("GET", f"/api/maps/{sid}")["map"]["dungeon"].get("fight")
        if fight:
            break
    check(fight is not None, f"walking into no man's land starts a fight ({fight and fight['what']})")
    if fight:
        names = [c["name"] for c in call("GET", f"/api/encounters/{fight['eid']}")["combatants"]]
        check(sum(base(n) == "Unbounded Warrior" for n in names) == 3, "the Unbounded warriors are in the fight")
        check(any(base(n) in ("Voss Front Trooper", "Voss War Drone") for n in names), "against the Voss front line")
        check(not any(base(n) in ("Voss Execution Unit", "Steven Voss") for n in names), "the execution units and Steven aren't in it yet")
        dm.reload(); dm.wait_for_selector("#dungeon-panel:not([hidden])"); dm.wait_for_timeout(2500)
        check(dm.locator("#dungeon-panel .room-fight:not(.arena-box)").count() == 1, "the fight box shows on the DM's panel")
        dm.screenshot(path=os.path.join(SHOTS, "stronghold_front_fight.png"))
        call("POST", f"/api/encounters/{fight['eid']}/end")
    b.close()

for pr in problems:
    check(False, pr)
bad = [m for ok, m in results if not ok]
print(f"\n{len(results) - len(bad)}/{len(results)} passed")
raise SystemExit(1 if bad else 0)
