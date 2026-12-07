"""E2E (2026-12-07): the player screen as map + drawers (DM setting "Player screen: map + drawers",
on by default; it replaces the phone tabs). The map fills the screen, nothing scrolls; down the
right edge Turn / Me / Bag / Notes / Party each slide their panel over the map (tap again, the X or
the map closes it); top-left a card with HP and AC (tap: your sheet); on your turn the moves are in
the bar over the map and the panel stays shut. On a phone, a phone on its side, an iPad and a laptop.
A new handout puts a count on Notes. Setting off: the one long page, as before."""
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


def set_layout(on):
    st = [c for c in call("GET", "/api/campaigns")["campaigns"] if c["id"] == camp][0]["settings"]
    st["players"]["phone_tabs"] = on
    call("PATCH", f"/api/campaigns/{camp}", {"changes": {"settings": {"to": st}}})


def shown(pg, sel):
    return pg.locator(sel).first.is_visible()


def drawer_open(pg):
    return pg.evaluate("document.body.classList.contains('drawer-open')") and pg.locator("#drawer").evaluate(
        "e => { const r = e.getBoundingClientRect(); return r.right <= innerWidth + 1 && r.left >= -1 && getComputedStyle(e).visibility === 'visible'; }")


def join(b, who, vp, touch):
    extra = dict(**engine.mobile(), has_touch=True) if touch else {}
    ctx = b.new_context(viewport=vp, **extra)
    pg = ctx.new_page(); pg.on("pageerror", lambda e: problems.append(f"{who} JS error: {e}"))
    pg.goto(LAN + "/join"); pg.fill("input[name=code]", code); pg.fill("input[name=name]", who.split()[0])
    pg.wait_for_selector("#char-field:not([hidden])"); pg.select_option("select[name=character_id]", value=str(chars[who]["id"]))
    pg.click("button[type=submit]"); pg.wait_for_url(re.compile("/play")); pg.wait_for_timeout(2500)
    pg.evaluate("document.querySelectorAll('.boss-moment').forEach(e => e.remove())")
    return ctx, pg


def tap(pg, sel, touch=True):
    loc = pg.locator(sel).first
    (loc.tap if touch else loc.click)(); pg.wait_for_timeout(450)


def overlaps(pg, a, b):
    return pg.evaluate("""([a, b]) => { const x = document.querySelector(a), y = document.querySelector(b);
      if (!x || !y || x.hidden || y.hidden || !x.offsetParent || !y.offsetParent) return false;
      const p = x.getBoundingClientRect(), q = y.getBoundingClientRect();
      return !(p.right <= q.left || q.right <= p.left || p.bottom <= q.top || q.bottom <= p.top); }""", [a, b])


def layout_checks(pg, label, touch):
    check(pg.evaluate("document.body.classList.contains('drawers')"), f"{label}: map + drawers")
    check(pg.evaluate("document.scrollingElement.scrollHeight <= innerHeight + 2"), f"{label}: the page itself doesn't scroll")
    st = pg.locator("#stage").bounding_box()
    vw = pg.viewport_size
    check(st and st["width"] >= vw["width"] - 2 and st["y"] + st["height"] >= vw["height"] - 2, f"{label}: the map fills the screen")
    check(pg.locator("#play-tabs [data-tab-btn]").count() == 5 and shown(pg, "#play-tabs"), f"{label}: five icons down the side")
    bar = pg.locator("#play-tabs").bounding_box()
    check(bar and bar["x"] + bar["width"] >= vw["width"] - 12, f"{label}: on the right edge")
    check(not drawer_open(pg), f"{label}: no panel open to start with")
    check(shown(pg, "#hud-me") and "/" in pg.locator("#hud-me").inner_text(), f"{label}: your card with HP is on the map")
    for a, b in (("#hud-me", "#play-tabs"), ("#hud-me", ".map-tools"), (".map-zoom", "#play-tabs"), ("#hotbar", "#play-tabs"), ("#hud-turn", "#hud-me"),
                 ("#hud-turn", ".map-tools"), (".map-tools", "#hotbar"), (".map-zoom", "#hotbar"), ("#hud-turn", "#play-tabs")):
        check(not overlaps(pg, a, b), f"{label}: {a} and {b} don't overlap")
    for t, sel in (("bag", "#bag"), ("me", "#me"), ("notes", "#notes"), ("party", "#party"), ("turn", "#turns")):
        tap(pg, f"[data-tab-btn={t}]", touch)
        others = [s for s in ("#turns", "#me", "#bag", "#notes", "#party") if s != sel]
        check(drawer_open(pg) and shown(pg, sel) and not any(shown(pg, o) for o in others), f"{label}: {t} slides out on its own")
    tap(pg, "[data-tab-btn=turn]", touch)
    check(not drawer_open(pg), f"{label}: tapping it again closes it")
    tap(pg, "[data-tab-btn=bag]", touch); tap(pg, "#drawer-close", touch)
    check(not drawer_open(pg), f"{label}: the X closes it")
    tap(pg, "#hud-me", touch)
    check(drawer_open(pg) and shown(pg, "#me"), f"{label}: tapping your card opens your sheet")
    d = pg.locator("#drawer").bounding_box()
    if d["x"] > 60:  # wide enough that some map shows beside the panel: a tap there closes it
        st = pg.locator("#stage").bounding_box()
        pg.mouse.click(st["x"] + 30, st["y"] + st["height"] / 2) if not touch else pg.touchscreen.tap(st["x"] + 30, st["y"] + st["height"] / 2)
        pg.wait_for_timeout(450)
        check(not drawer_open(pg), f"{label}: a tap on the map beside it closes it")
    else:
        tap(pg, "#drawer-close", touch)
        check(not drawer_open(pg), f"{label}: (a narrow screen: the panel covers the map) the X closes it")


camp = 1
call("POST", f"/api/campaigns/{camp}/test-room/end")
for pl in call("GET", f"/api/campaigns/{camp}/players")["players"]:
    call("DELETE", f"/api/players/{pl['id']}")
chars = {c["name"]: c for c in call("GET", f"/api/campaigns/{camp}/characters")["characters"]}
code = call("POST", f"/api/campaigns/{camp}/join-code", {"action": "new"})["join_code"]
set_layout(True)
room = call("POST", f"/api/campaigns/{camp}/test-room")["test_room"]  # a fight on a map, to try it in
with sync_playwright() as p:
    b = engine.launch(p)
    who = "Lux Fedelis"
    ctx, ph = join(b, who, {"width": 390, "height": 844}, True)
    print(f"== [{engine.NAME}] {who} on a phone")
    layout_checks(ph, "phone", True)
    # a handout: Notes gets a count
    call("POST", f"/api/campaigns/{camp}/handouts", {"title": "Drawer test note", "body": "Hello", "to": str(chars[who]["id"])})
    ph.wait_for_timeout(3500)
    if ph.locator(".handout-pop").count():
        check(True, "a new handout pops up"); tap(ph, ".handout-pop .btn-primary")
    else:
        check(shown(ph, "[data-tab-btn=notes] .tab-count"), "Notes shows a count for the new handout")
    # Lux's turn: the moves are on the map, the panel stays shut
    enc = room["encounter_id"]; lux = next(c for c in call("GET", f"/api/encounters/{enc}")["combatants"] if c["name"] == who)
    call("POST", f"/api/encounters/{enc}/set-turn", {"combatant_id": lux["id"]}); ph.wait_for_timeout(3500)
    check(not shown(ph, "#hotbar") and not shown(ph, "#hint"), "his turn: no moves strip or hint line over the map (Grayson, 2026-12-07)")
    check(not drawer_open(ph), "and no panel pops over the map")
    check(shown(ph, "[data-tab-btn=turn] .tab-dot"), "the Turn icon shows a dot")
    check("Your turn" in ph.locator("#hud-turn").inner_text(), "the turn card says it's his turn")
    for a, bb in (("#hotbar", "#play-tabs"), ("#hud-turn", "#hud-me"), (".map-tools", "#hotbar"), ("#hud-turn", ".map-tools")):
        check(not overlaps(ph, a, bb), f"his turn: {a} and {bb} don't overlap")
    ph.screenshot(path=f"{SHOTS}/drawers_phone_turn_{engine.NAME}.png")
    tap(ph, "[data-tab-btn=bag]"); ph.screenshot(path=f"{SHOTS}/drawers_phone_bag_{engine.NAME}.png"); tap(ph, "#drawer-close")
    # a move from the Turn drawer: a heal or boost on a teammate (the drawer gets out of the way, the bar asks who)
    tap(ph, "[data-tab-btn=turn]")
    hb = ph.locator("#turns .fight-act.is-heal")
    if hb.count():
        name = hb.first.inner_text().strip().splitlines()[0]
        hb.first.tap(); ph.wait_for_timeout(500)
        check(name in ph.locator("#hotbar").inner_text() and "Cancel" in ph.locator("#hotbar").inner_text() and not drawer_open(ph),
              f"tapping {name}: the bar asks who, the map stays clear")
        tap(ph, "#hotbar .btn:has-text('Cancel')")
    else:
        check(False, "a heal or boost is in the Turn drawer")
    # sideways and on an iPad and a laptop
    ph.set_viewport_size({"width": 844, "height": 390}); ph.wait_for_timeout(800)
    layout_checks(ph, "phone on its side", True); ph.screenshot(path=f"{SHOTS}/drawers_phone_side_{engine.NAME}.png")
    ph.set_viewport_size({"width": 1180, "height": 820}); ph.wait_for_timeout(800)
    layout_checks(ph, "iPad on its side", True)
    tap(ph, "[data-tab-btn=me]"); ph.screenshot(path=f"{SHOTS}/drawers_ipad_me_{engine.NAME}.png"); tap(ph, "#drawer-close")
    ph.set_viewport_size({"width": 820, "height": 1180}); ph.wait_for_timeout(800)
    layout_checks(ph, "iPad upright", True)
    lctx, lap = join(b, "Moni Easter", {"width": 1440, "height": 900}, False)
    layout_checks(lap, "laptop", False)
    lap.screenshot(path=f"{SHOTS}/drawers_laptop_{engine.NAME}.png")
    lctx.close()
    # the setting off: the one long page
    set_layout(False)
    ph.reload(); ph.wait_for_timeout(2500)
    check(not ph.evaluate("document.body.classList.contains('drawers')") and not shown(ph, "#play-tabs"), "setting off: no drawers")
    check(all(ph.locator(s).evaluate("e => getComputedStyle(e).display !== 'none'") for s in ("#turns", "#me", "#bag", "#notes", "#party")), "and every panel is on the page")
    set_layout(True)
    ctx.close(); b.close()

call("POST", f"/api/campaigns/{camp}/test-room/end")
for pl in call("GET", f"/api/campaigns/{camp}/players")["players"]:
    call("DELETE", f"/api/players/{pl['id']}")
check(not problems, "no page errors" + ("" if not problems else ": " + "; ".join(problems[:3])))
print(f"e2e_drawers.py [{engine.NAME}]: {sum(1 for ok, _ in results if ok)} passed, {sum(1 for ok, _ in results if not ok)} failed")
