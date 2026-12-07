"""E2E (2026-12-07): Grayson: "the side menu keeps popping up after every attack". On the player's turn in a
fight, attacking (again and again) must never open the side drawer by itself."""
import json, re, urllib.request, urllib.error, uuid
from common import DM_URL, LAN_URL, SHOTS_DIR
from playwright.sync_api import sync_playwright
import engine

results, problems = [], []
def call(m, path, body=None):
    data = json.dumps(dict(body or {}, op_id=uuid.uuid4().hex)).encode() if m != "GET" else None
    try:
        return json.load(urllib.request.urlopen(urllib.request.Request(DM_URL + path, data=data, method=m, headers={"Content-Type": "application/json"})))
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{m} {path}: {e.code} {e.read()[:300]}")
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
gid = chars["Gnocchi"]["id"]
room = call("POST", f"/api/campaigns/{camp}/test-room")["test_room"]
enc, mid = room["encounter_id"], room["map_id"]
by = {c["name"]: c["id"] for c in call("GET", f"/api/encounters/{enc}")["combatants"]}
toks = {t["display"]: t for t in call("GET", f"/api/maps/{mid}")["tokens"]}
d1, gt = toks["Training Dummy 1 (AC 10)"], toks["Gnocchi"]
code = call("POST", f"/api/campaigns/{camp}/join-code", {"action": "new"})["join_code"]
WATCH = """() => { window.__opens = 0; new MutationObserver(() => { const o = document.body.classList.contains('drawer-open');
  if (o && !window.__was) window.__opens++; window.__was = o; }).observe(document.body, { attributes: true, attributeFilter: ['class'] }); }"""

with sync_playwright() as p:
    b = engine.launch(p)
    for label, vp, mob in (("laptop", {"width": 1400, "height": 900}, {}), ):
        ctx = b.new_context(viewport=vp, **mob)
        pg = ctx.new_page(); pg.on("pageerror", lambda e: problems.append(str(e)))
        pg.goto(LAN_URL + "/join"); pg.fill("input[name=code]", code); pg.fill("input[name=name]", "G" + label)
        pg.wait_for_selector("#char-field:not([hidden])"); pg.select_option("select[name=character_id]", value=str(gid))
        pg.click("button[type=submit]"); pg.wait_for_url(re.compile("/play")); pg.wait_for_timeout(2500)
        pg.evaluate("document.querySelectorAll('.boss-moment,.handout-pop').forEach(e => e.remove())")
        pg.evaluate(WATCH)
        for i in range(3):
            call("POST", f"/api/encounters/{enc}/set-turn", {"combatant_id": by["Gnocchi"]})
            call("POST", f"/api/tokens/{gt['id']}/move", {"x": d1["x"] - 1, "y": d1["y"]})
            pg.wait_for_timeout(1500)
            for _ in range(2):
                r = pg.evaluate("""(t) => fetch('/api/play/me/use', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Ledger-As': 'player'},
                    body: JSON.stringify({what: 'attack', index: 0, targets: [t], op_id: String(Math.random())})}).then(r => r.json())""", by["Training Dummy 1 (AC 10)"])
                pg.wait_for_timeout(4500)
            # an enemy attacks someone next to her (Sentinel) during the round, then her turn again
            call("POST", f"/api/maps/{mid}/fx", {"by": by["Sparring Knight"], "targets": [{"id": by["Lux Fedelis"], "how": "hit"}], "name": "Longsword"})
            pg.wait_for_timeout(1500)
        opens = pg.evaluate("window.__opens")
        check(opens == 0, f"{label}: 6 attacks over 3 turns, the side drawer never opened by itself (opened {opens}x)")
        pg.screenshot(path=f"{SHOTS_DIR}/drawer_stays_{label}_{engine.NAME}.png")
        ctx.close()
    b.close()
call("POST", f"/api/campaigns/{camp}/test-room/end")
check(not problems, "no page errors" + ("" if not problems else ": " + "; ".join(problems[:3])))
print(f"e2e_drawer_stays.py [{engine.NAME}]: {sum(1 for ok, _ in results if ok)} passed, {sum(1 for ok, _ in results if not ok)} failed")
