"""E2E (2026-12-06): the Director's phase 2 scene (Final Graft) and Yamato's Phantom Blade as a cone again.

- Creatures page: The Director has "Watch the phase 2 animation"; it plays FX.finalGraft (mask cracks,
  shatters, grafts tear out, the words), and its stat block shows the five chimera moves and 50 ft. in phase 2.
- The Director at half HP on a map: the token gets the graft look (drawn, no errors).
- Yamato's phone, his turn: Phantom Blade has "Aim it"; tapping it puts a cone on the map out of him,
  aimed at the nearest enemy, lists who's in it (enemies only), and "Use on N" hits them (it recharges)."""
import json, re, urllib.request, uuid
from common import DM_URL, LAN_URL, SHOTS_DIR  # noqa: E402
from playwright.sync_api import sync_playwright
import engine

DM, LAN, SHOTS = DM_URL, LAN_URL, SHOTS_DIR
results, problems = [], []


def call(m, path, body=None, ok=True):
    data = json.dumps(dict(body or {}, op_id=uuid.uuid4().hex)).encode() if m != "GET" else None
    try:
        return json.load(urllib.request.urlopen(urllib.request.Request(DM + path, data=data, method=m, headers={"Content-Type": "application/json"})))
    except urllib.error.HTTPError as e:
        if ok:
            raise
        return {"status": e.code, **json.load(e)}


def check(c, msg):
    results.append((bool(c), msg)); print(("  PASS " if c else "  FAIL ") + msg, flush=True)


camp = 1
for e in call("GET", f"/api/campaigns/{camp}/encounters")["encounters"]:
    if e["status"] == "active":
        call("POST", f"/api/encounters/{e['id']}/end")
for pl in call("GET", f"/api/campaigns/{camp}/players")["players"]:
    call("DELETE", f"/api/players/{pl['id']}")
for x in call("GET", f"/api/campaigns/{camp}/handouts").get("handouts", []):
    call("DELETE", f"/api/handouts/{x['id']}")
chars = {c["name"]: c for c in call("GET", f"/api/campaigns/{camp}/characters")["characters"]}
yam = call("GET", f"/api/characters/{chars['Yamato']['id']}")["character"]
call("POST", f"/api/characters/{yam['id']}/long-rest")
lib = {c["name"]: c for c in call("GET", f"/api/creatures?campaign_id={camp}")["creatures"]}
director = lib["The Director"]
check("Serpent Tail" in director["phase2"] and "Hive Scream" in director["phase2"] and "50 ft. in phase 2" in director["speed"],
      "the Director in the library got its phase 2 (chimera moves, 50 ft.)")

# a small fight on a live map: Yamato vs two troopers, and the Director at half HP off to the side
eid = call("POST", f"/api/campaigns/{camp}/encounters", {"name": "Blade test"})["encounter"]["id"]
call("POST", f"/api/encounters/{eid}/combatants", {"characters": [yam["id"]]})
call("POST", f"/api/encounters/{eid}/combatants", {"creature_id": lib["Hazmat Trooper"]["id"], "count": 2})
st = call("POST", f"/api/encounters/{eid}/combatants", {"creature_id": lib["The Director"]["id"], "count": 1})
by = {c["name"]: c for c in st["combatants"]}
foes = [c for c in st["combatants"] if c["kind"] == "enemy" and c["name"].startswith("Hazmat")]
boss = next(c for c in st["combatants"] if c["name"].startswith("The Director"))
mp = call("POST", f"/api/campaigns/{camp}/maps", {"name": "Blade test", "cols": 14, "rows": 10, "encounter_id": eid})["map"]
call("POST", f"/api/maps/{mp['id']}/tokens/from-encounter")
call("POST", f"/api/campaigns/{camp}/live-map", {"map_id": mp["id"]})
for c, r in ((by["Yamato"], 20), (foes[0], 10), (foes[1], 8), (boss, 5)):
    call("PATCH", f"/api/combatants/{c['id']}", {"changes": {"init_roll": {"from": None, "to": r}}})
call("POST", f"/api/encounters/{eid}/start")
for f in foes:
    call("POST", f"/api/combatants/{f['id']}/hp", {"op": "temp", "amount": 300})
call("POST", f"/api/combatants/{boss['id']}/hp", {"op": "damage", "amount": 160})
call("POST", f"/api/encounters/{eid}/set-turn", {"combatant_id": by["Yamato"]["id"]})
toks = {t["display"]: t for t in call("GET", f"/api/maps/{mp['id']}")["tokens"]}
call("POST", f"/api/tokens/{toks['Yamato']['id']}/move", {"x": 4, "y": 4, "free": True})
call("POST", f"/api/tokens/{toks[foes[0]['name']]['id']}/move", {"x": 8, "y": 4, "free": True})  # 20 ft: in the cone only since 2026-12-07 (it was 15 ft)
call("POST", f"/api/tokens/{toks[foes[1]['name']]['id']}/move", {"x": 12, "y": 8, "free": True})
call("POST", f"/api/tokens/{toks[boss['name']]['id']}/move", {"x": 10, "y": 1, "free": True})

code = call("POST", f"/api/campaigns/{camp}/join-code", {"action": "new"})["join_code"]
with sync_playwright() as p:
    b = engine.launch(p)
    print(f"== [{engine.NAME}] Creatures page: the Director's Final Graft")
    dm = b.new_context(viewport={"width": 1366, "height": 900}).new_page()
    dm.on("pageerror", lambda e: None if "ResizeObserver loop" in str(e) else problems.append(f"DM JS error: {e}"))
    dm.goto(DM + f"/creatures?id={lib['The Director']['id']}"); dm.wait_for_timeout(1500)
    if dm.locator("#phase2-preview").count() == 0:
        dm.locator("text=The Director").first.click(); dm.wait_for_timeout(1000)
    check(dm.locator("#phase2-preview").count() == 1, "the Director has a Watch the phase 2 animation button")
    dm.evaluate("FX.set && FX.set('effects', true)")
    dm.locator("#phase2-preview").click()
    dm.wait_for_timeout(1700)
    check(dm.locator(".fx-graft.is-cracked").count() == 1, "the mask cracks")
    dm.screenshot(path=f"{SHOTS}/director_graft_1_cracks_{engine.NAME}.png")
    dm.wait_for_timeout(1500)
    check(dm.locator(".fx-graft.is-broken").count() == 1, "it shatters")
    dm.wait_for_timeout(2900)
    check(dm.locator(".fx-graft.is-grafted.is-words").count() == 1 and "Final Graft" in dm.locator(".fg-title").inner_text(), "the grafts tear out and it says Final Graft")
    dm.screenshot(path=f"{SHOTS}/director_graft_2_grafted_{engine.NAME}.png")
    dm.locator(".fx-graft").click(); dm.wait_for_timeout(900)
    check(dm.locator(".fx-graft").count() == 0, "a tap closes it")
    dm.goto(DM + f"/map/{mp['id']}"); dm.wait_for_timeout(2500)
    dm.screenshot(path=f"{SHOTS}/director_graft_3_token_{engine.NAME}.png")

    print(f"== [{engine.NAME}] Yamato's phone: Phantom Blade as a cone")
    ctx = b.new_context(viewport={"width": 390, "height": 844}, **engine.mobile(), has_touch=True)
    ph = ctx.new_page(); ph.on("pageerror", lambda e: problems.append(f"phone JS error: {e}"))
    ph.goto(LAN + "/join"); ph.fill("input[name=code]", code); ph.fill("input[name=name]", "Yamato player")
    ph.wait_for_selector("#char-field:not([hidden])"); ph.select_option("select[name=character_id]", value=str(yam["id"]))
    ph.click("button[type=submit]"); ph.wait_for_url(re.compile("/play")); ph.wait_for_timeout(2500)
    aim = ph.locator('[data-tech="phone"] [data-aim="phantom_blade"]')
    check(aim.count() == 1, "Phantom Blade says Aim it")
    hb = ph.locator("#hotbar .hb-move", has_text="Phantom Blade")
    check(ph.locator("#hotbar").is_visible() and hb.count() == 1, "Phantom Blade is on the bar over the map")
    hb.first.click(); ph.wait_for_timeout(800)  # aimed from the bar (the Aim it button does the same)
    check("drag on the map to point it" in ph.locator("#hotbar").inner_text(), "the bar says drag on the map to point it")
    ub = ph.locator("#use-box")
    check(ub.count() == 1 and "Every enemy in it is hit" in ub.inner_text(), "the cone is up and says every enemy in it is hit")
    check(foes[0]["name"] in ub.inner_text() and foes[1]["name"] not in ub.inner_text(), "the trooper 20 ft away is in the cone, the far one isn't")
    ph.screenshot(path=f"{SHOTS}/phantom_cone_1_aim_{engine.NAME}.png", full_page=True)
    ph.locator("#hotbar .btn-primary", has_text="Use on").click(); ph.wait_for_timeout(2500)  # Use from the bar
    log = " ".join(x["message"] for x in call("GET", f"/api/encounters/{eid}")["log"])
    check("Phantom Blade" in log, "Phantom Blade from the cone hits the log")
    check("recharging" in ph.locator('[data-tech="phone"] [data-key="phantom_blade"]').inner_text(), "then it's recharging")
    ph.screenshot(path=f"{SHOTS}/phantom_cone_2_done_{engine.NAME}.png", full_page=True)
    ctx.close()
    b.close()

for x in problems:
    check(False, x)
bad = [m for ok, m in results if not ok]
print(f"e2e_director_blade.py [{engine.NAME}]: {len(results) - len(bad)} passed, {len(bad)} failed")
raise SystemExit(1 if bad else 0)
