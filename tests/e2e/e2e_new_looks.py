"""E2E (2026-12-07): the new map looks: Bear Totem's spirit bear, Time Reversal's clock, Mend Earth's rocks and
mending, the Fateweaver cape's stars, Thorn Whip's vine, Parry's clang. Each is sent the way a cast sends it
(by its name) and must play on the DM's map; a screenshot of each mid-way."""
import json, urllib.request, uuid, re
from common import DM_URL, SHOTS_DIR
from playwright.sync_api import sync_playwright
import engine

results, problems = [], []
CATCH_VIEW = """
(() => { let real; Object.defineProperty(window, 'MapView', { configurable: true, get() { return real; },
  set(v) { real = class extends v { constructor(...a) { super(...a); window.__view = this; } }; } }); })();
"""
FX = """() => { const v = window.__view; if (!v) return []; const t = v.three; // on the 3D table most of them play in 3D
  return (v.fx || []).map((f) => f.type + (f.style ? ':' + f.style : '')).concat(t && t.fx ? t.fx.runs.filter((r) => r.style).map((r) => 'attack:' + r.style) : []); }"""
def call(m, path, body=None):
    data = json.dumps(dict(body or {}, op_id=uuid.uuid4().hex)).encode() if m != "GET" else None
    return json.load(urllib.request.urlopen(urllib.request.Request(DM_URL + path, data=data, method=m, headers={"Content-Type": "application/json"})))
def check(c, msg):
    results.append((bool(c), msg)); print(("  PASS " if c else "  FAIL ") + msg, flush=True)

camp = 1
call("POST", f"/api/campaigns/{camp}/test-room/end")
room = call("POST", f"/api/campaigns/{camp}/test-room")["test_room"]
enc, mid = room["encounter_id"], room["map_id"]
by = {c["name"]: c["id"] for c in call("GET", f"/api/encounters/{enc}")["combatants"]}
toks = {t["display"]: t for t in call("GET", f"/api/maps/{mid}")["tokens"]}
d1 = toks["Training Dummy 1 (AC 10)"]
dummy = by["Training Dummy 1 (AC 10)"]
shows = [
    ("totem", "attack:totem", {"by": by["Gnocchi"], "targets": [{"id": by["Gnocchi"], "how": "auto"}], "name": "Totem Spirit: Bear", "kind": "buff"}, 900),
    ("rewind", "attack:rewind", {"by": by["Lux Fedelis"], "targets": [{"id": dummy, "how": "auto"}], "name": "Time Reversal (Worldheart Fate Ring)", "kind": "buff"}, 700),
    ("rocks", "attack:rocks", {"by": by["Moni Easter"], "targets": [], "name": "Mend Earth: Raise Rocks", "kind": "buff",
                               "area": {"kind": "square", "size": 20, "at": [d1["x"] - 2, d1["y"] + 2]}}, 900),
    ("mend", "attack:mendground", {"by": by["Moni Easter"], "targets": [], "name": "Mend Earth: Mend", "kind": "buff",
                                   "area": {"kind": "square", "size": 20, "at": [d1["x"] - 2, d1["y"] + 2]}}, 700),
    ("cosmic", "attack:cosmic", {"by": by["Moni Easter"], "targets": [{"id": by["Moni Easter"], "how": "auto"}], "name": "Fateweaver cosmic cape", "kind": "buff"}, 800),
    ("vine", "attack:vine", {"by": by["Moni Easter"], "targets": [{"id": dummy, "how": "hit"}], "name": "Thorn Whip", "damage_type": "piercing"}, 600),
    ("parry", "attack:parry", {"by": by["Yamato"], "targets": [{"id": by["Yamato"], "how": "saved"}], "name": "Parry", "kind": "buff", "style": "parry"}, 600),
]
with sync_playwright() as p:
    b = engine.launch(p)
    ctx = b.new_context(viewport={"width": 1400, "height": 900}); ctx.add_init_script(CATCH_VIEW)
    pg = ctx.new_page(); pg.on("pageerror", lambda e: problems.append(str(e)))
    pg.goto(DM_URL + f"/map/{mid}"); pg.wait_for_timeout(2000)
    for key, want, body, wait in shows:
        call("POST", f"/api/maps/{mid}/fx", body)
        seen = []
        for _ in range(60):
            pg.wait_for_timeout(100); seen = pg.evaluate(FX)
            if want in seen: break
        check(want in seen, f"{body['name']}: plays {want} ({seen})")
        pg.wait_for_timeout(wait); pg.screenshot(path=f"{SHOTS_DIR}/look_{key}_{engine.NAME}.png")
        pg.wait_for_timeout(2500)
    ctx.close(); b.close()
call("POST", f"/api/campaigns/{camp}/test-room/end")
check(not problems, "no page errors" + ("" if not problems else ": " + "; ".join(problems[:3])))
print(f"e2e_new_looks.py [{engine.NAME}]: {sum(1 for ok, _ in results if ok)} passed, {sum(1 for ok, _ in results if not ok)} failed")
