"""E2E (2026-12-06): Gnocchi taps Reckless attack on her phone: she gets +2 to hit this turn AND
"Reckless (open)" (attacks against her have advantage) that lasts through the enemies' turns and
ends when her next turn starts. Frenzy has a one-turn cooldown: used, then recharging on her next
turn, ready the turn after. Runs on a copy of the data (run.py)."""
import json, re, urllib.request, uuid
from common import DM_URL, LAN_URL  # noqa: E402
from playwright.sync_api import sync_playwright
import engine

DM = DM_URL; LAN = LAN_URL
results, problems = [], []
ROWS = [{"bonus": "+2", "damage": "2d20 + 15", "name": "Pasta", "notes": ""},
        {"bonus": "", "cooldown": 1, "damage": "", "name": "Reckless attack", "hit_bonus": 2, "notes": "+2 to hit"},
        {"bonus": "", "damage": "", "extra_moves": 1, "cooldown": 1, "name": "Frenzy", "notes": "Add melee attack"}]


def call(m, path, body=None):
    data = json.dumps(dict(body or {}, op_id=uuid.uuid4().hex)).encode() if m != "GET" else None
    return json.load(urllib.request.urlopen(urllib.request.Request(DM + path, data=data, method=m, headers={"Content-Type": "application/json"})))


def check(c, msg):
    results.append((bool(c), msg)); print(("  PASS " if c else "  FAIL ") + msg, flush=True)


camp = 1
for e in call("GET", f"/api/campaigns/{camp}/encounters")["encounters"]:
    if e["status"] == "active":
        call("POST", f"/api/encounters/{e['id']}/end")
chars = {c["name"]: c for c in call("GET", f"/api/campaigns/{camp}/characters")["characters"]}
g = call("GET", f"/api/characters/{chars['Gnocchi']['id']}")["character"]
call("PATCH", f"/api/characters/{g['id']}", {"changes": {"attacks": {"from": g["attacks"], "to": ROWS}}})
for pl in call("GET", f"/api/campaigns/{camp}/players")["players"]:
    if not pl.get("revoked"):
        call("DELETE", f"/api/players/{pl['id']}")
eid = call("POST", f"/api/campaigns/{camp}/encounters", {"name": "Reckless test"})["encounter"]["id"]
call("POST", f"/api/encounters/{eid}/combatants", {"characters": [g["id"]], "quick": {"name": "Goblin", "max_hp": 200, "ac": 5, "count": 2}})
mid = call("POST", f"/api/encounters/{eid}/map")["map_id"]
call("POST", f"/api/campaigns/{camp}/live-map", {"map_id": mid})
call("POST", f"/api/encounters/{eid}/start")
code = call("POST", f"/api/campaigns/{camp}/join-code", {"action": "new"})["join_code"]


def me():
    return next(c for c in call("GET", f"/api/encounters/{eid}")["combatants"] if c["name"] == "Gnocchi")


def opened():
    return any(x["name"] == "Reckless (open)" and not x.get("expired") for x in me()["conditions"])


def current():
    st = call("GET", f"/api/encounters/{eid}")
    return next(c["name"] for c in st["combatants"] if c["id"] == st["encounter"]["current_id"])


def to_turn(name):
    for _ in range(8):
        if current() == name:
            return
        call("POST", f"/api/encounters/{eid}/next")


with sync_playwright() as p:
    b = engine.launch(p)
    ctx = b.new_context(viewport={"width": 390, "height": 844}, **engine.mobile(), has_touch=True)
    pg = ctx.new_page(); pg.on("pageerror", lambda e: problems.append(f"JS error: {e}"))
    pg.on("response", lambda r: r.status >= 500 and problems.append(f"HTTP {r.status} {r.url}"))
    pg.goto(LAN + "/join"); pg.fill("input[name=code]", code); pg.fill("input[name=name]", "Gnocchi's player")
    pg.wait_for_selector("#char-field:not([hidden])"); pg.select_option("select[name=character_id]", value=str(g["id"]))
    pg.click("button[type=submit]"); pg.wait_for_url(re.compile("/play"))
    dm = b.new_page(); dm.on("pageerror", lambda e: problems.append(f"DM JS error: {e}"))
    dm.goto(DM + f"/combat/{eid}"); dm.wait_for_timeout(1500)

    to_turn("Gnocchi"); pg.wait_for_timeout(3500)
    pg.get_by_role("button", name=re.compile("^ ?Reckless attack$")).click(); pg.wait_for_timeout(2500)
    check(opened(), "tapping Reckless attack leaves Gnocchi open (Reckless (open) on her)")
    check("Reckless (open)" in pg.locator("body").inner_text(), "her phone shows Reckless (open)")
    dm.wait_for_timeout(2000)
    check("Reckless (open)" in dm.locator("body").inner_text(), "the DM combat screen shows Reckless (open)")
    pg.get_by_role("button", name=re.compile("^ ?Frenzy$")).click(); pg.wait_for_timeout(2000)
    check("extra move" in json.dumps(me()["conditions"]), "Frenzy gives her the extra attack")
    call("POST", f"/api/encounters/{eid}/next"); pg.wait_for_timeout(1500)
    check(current().startswith("Goblin") and opened(), f"{current()}'s turn: she is still open")
    to_turn("Gnocchi"); pg.wait_for_timeout(3500)
    check(not opened(), "her next turn starts: no longer open")
    body = pg.locator("body").inner_text()
    check("Reckless (open)" not in body, "her phone no longer shows it")
    check(pg.get_by_role("button", name=re.compile("^ ?Frenzy$")).count() == 0 and "recharging" in body,
          "Frenzy is recharging on her next turn (no button)")
    to_turn("Goblin 1"); to_turn("Gnocchi"); pg.wait_for_timeout(3500)
    check(pg.get_by_role("button", name=re.compile("^ ?Frenzy$")).count() == 1, "the turn after, Frenzy is ready again")
    pg.screenshot(path="reckless_phone.png")
    b.close()

check(not problems, "no JS errors or server errors" + (": " + "; ".join(problems[:3]) if problems else ""))
print(f"{sum(ok for ok, _ in results)}/{len(results)} passed")
