"""E2E (2026-12-06): the player screen's phone tabs (DM setting "Phone tabs", on by default).
On a phone the map stays on top and the rest is split into Turn / Me / Bag / Notes / Party; a new
handout puts a count on Notes; the screen jumps to Turn when the player's turn starts. A laptop
still shows every panel, and switching the setting off brings the one long page back."""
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


def set_tabs(on):
    st = [c for c in call("GET", "/api/campaigns")["campaigns"] if c["id"] == camp][0]["settings"]
    st["players"]["phone_tabs"] = on
    call("PATCH", f"/api/campaigns/{camp}", {"changes": {"settings": {"to": st}}})


def shown(pg, sel):
    return pg.locator(sel).is_visible()


def join(b, who, vp, touch):
    extra = dict(**engine.mobile(), has_touch=True) if touch else {}
    ctx = b.new_context(viewport=vp, **extra)
    pg = ctx.new_page(); pg.on("pageerror", lambda e: problems.append(f"{who} JS error: {e}"))
    pg.goto(LAN + "/join"); pg.fill("input[name=code]", code); pg.fill("input[name=name]", who.split()[0])
    pg.wait_for_selector("#char-field:not([hidden])"); pg.select_option("select[name=character_id]", value=str(chars[who]["id"]))
    pg.click("button[type=submit]"); pg.wait_for_url(re.compile("/play")); pg.wait_for_timeout(2500)
    pg.evaluate("document.querySelectorAll('.boss-moment').forEach(e => e.remove())")  # a boss intro may cover the screen
    return ctx, pg


def tap(pg, sel, touch=True):
    (pg.locator(sel).tap if touch else pg.locator(sel).click)(); pg.wait_for_timeout(350)


camp = 1
for pl in call("GET", f"/api/campaigns/{camp}/players")["players"]:
    call("DELETE", f"/api/players/{pl['id']}")
chars = {c["name"]: c for c in call("GET", f"/api/campaigns/{camp}/characters")["characters"]}
code = call("POST", f"/api/campaigns/{camp}/join-code", {"action": "new"})["join_code"]
set_tabs(True)
with sync_playwright() as p:
    b = engine.launch(p)
    who = "Lux Fedelis"
    ctx, ph = join(b, who, {"width": 390, "height": 844}, True)
    print(f"== [{engine.NAME}] {who} on a phone")
    check(shown(ph, "#play-tabs"), "the tab bar shows on a phone")
    check(ph.locator("[data-tab-btn]").count() == 5, "with five tabs")
    bar = ph.locator("#play-tabs").bounding_box()
    check(bar and bar["y"] + bar["height"] >= 844 - 2, f"pinned to the bottom of the screen (y={bar and int(bar['y'])})")
    check(shown(ph, "#stage"), "the map shows")
    for t, sel in (("me", "#me"), ("bag", "#bag"), ("notes", "#notes"), ("party", "#party"), ("turn", "#turns")):
        tap(ph, f"[data-tab-btn={t}]")
        others = [s for s in ("#turns", "#me", "#bag", "#notes", "#party") if s != sel]
        check(shown(ph, sel) and not any(shown(ph, o) for o in others), f"{t}: only its own panel shows")
        check(ph.locator(f"[data-tab-btn={t}]").get_attribute("aria-selected") == "true", f"{t}: its tab is marked on")
        check(shown(ph, "#stage"), f"{t}: the map stays on screen")
    tap(ph, "[data-tab-btn=bag]")
    check(ph.locator("#bag .inv-fold").count() == 1, "Bag holds the inventory")
    check(ph.locator("#me .inv-fold").count() == 0, "and it's no longer in the Me panel")
    tap(ph, "[data-tab-btn=me]")
    check(ph.locator("#me .stats .stat").count() == 6, "Me has the six ability rolls")
    h_me = ph.evaluate("document.body.scrollHeight")
    check(h_me < 3000, f"the page is much shorter than the old one long page ({h_me} px)")

    # a handout: the Notes tab gets a count, reading it clears it
    before = ph.locator("[data-tab-btn=notes] .tab-count").inner_text() if shown(ph, "[data-tab-btn=notes] .tab-count") else "0"
    call("POST", f"/api/campaigns/{camp}/handouts", {"title": "Tab test note", "body": "Hello from the DM", "to": str(chars[who]["id"])})
    ph.wait_for_timeout(3500)
    pop = ph.locator(".handout-pop")
    cnt = ph.locator("[data-tab-btn=notes] .tab-count")
    if pop.count():  # it arrived while the screen was open: it pops up (and so counts as read)
        check(True, "a new handout pops up")
        tap(ph, ".handout-pop .btn-primary"); ph.wait_for_timeout(600)
        check(not shown(ph, "[data-tab-btn=notes] .tab-count") or int(cnt.inner_text() or 0) <= int(before or 0), "read in the pop-up: no new count on Notes")
    else:
        check(shown(ph, "[data-tab-btn=notes] .tab-count") and int(cnt.inner_text() or 0) > int(before or 0), f"Notes shows a count for the new handout ({cnt.inner_text() if cnt.count() else '-'})")
    tap(ph, "[data-tab-btn=notes]")
    check(ph.locator("#notes").get_by_text("Tab test note").count() >= 1, "the handout is listed under Notes")

    # my turn: the screen jumps to Turn and the Turn tab gets a dot
    tap(ph, "[data-tab-btn=party]")
    st = ph.evaluate("fetch('/api/play/state').then(r => r.json())")
    enc = (st.get("encounter") or {}).get("id")
    if enc:
        for _ in range(14):
            st = ph.evaluate("fetch('/api/play/state').then(r => r.json())")
            if (st.get("character") or {}).get("my_turn"): break
            call("POST", f"/api/encounters/{enc}/next", {})
        ph.wait_for_timeout(4000)
        check((st.get("character") or {}).get("my_turn"), "it's the player's turn (DM pressed Next)")
        check(ph.locator("[data-tab-btn=turn]").get_attribute("aria-selected") == "true", "the screen jumped to the Turn tab")
        check(shown(ph, "[data-tab-btn=turn] .tab-dot"), "the Turn tab shows a dot")
        # less to dig through: your moves first, End turn under them, the turn order folded below
        check(shown(ph, "#turns .whose-turn.is-mine"), "Turn starts with \"It's your turn!\"")
        order = ph.evaluate("""() => { const kids = [...document.querySelector('#turns').children];
          const i = (sel) => kids.findIndex((k) => k.matches(sel) || k.querySelector(sel));
          return [i('.your-moves'), i('.end-turn-bar'), i('.order-fold')]; }""")
        check(order[0] >= 0 and order[0] < order[1] < order[2], f"moves, then End turn, then the turn order ({order})")
        check(ph.locator("#turns .order-fold").get_attribute("open") is None, "the turn order is folded on your turn")
        tap(ph, "#turns .order-fold > summary")
        check(shown(ph, "#turns .order-fold .mini-order"), "and opens with a tap")
        tap(ph, "[data-tab-btn=me]")
        check(ph.locator("#me .fight-fold").count() == 1 and ph.locator("#me .fight-fold").get_attribute("open") is None,
              "Me: attacks & spells are folded in a fight (they're on the Turn tab)")
        check(ph.locator("#me .end-turn-btn:visible").count() == 0, "Me has no second End turn button")
        tap(ph, "[data-tab-btn=turn]")
        ph.screenshot(path=f"{SHOTS}/tabs_my_turn_{engine.NAME}.png")
    else:
        check(True, "(no fight on the live map: turn jump not checked)")
    ph.screenshot(path=f"{SHOTS}/tabs_phone_{engine.NAME}.png")

    # an iPad on its side (1180 x 820, touch): the tabs too, beside the map
    ph.set_viewport_size({"width": 1180, "height": 820}); ph.wait_for_timeout(800)
    check(shown(ph, "#play-tabs"), "iPad on its side: the tab bar shows")
    tap(ph, "[data-tab-btn=bag]")
    check(shown(ph, "#bag") and not shown(ph, "#me") and not shown(ph, "#turns"), "iPad on its side: one panel at a time")
    bar, stage = ph.locator("#play-tabs").bounding_box(), ph.locator("#stage").bounding_box()
    check(bar and stage and bar["x"] > stage["x"] + stage["width"] - 2, "iPad on its side: tabs sit beside the map")
    ph.screenshot(path=f"{SHOTS}/tabs_ipad_landscape_{engine.NAME}.png")
    tap(ph, "[data-tab-btn=turn]")
    ph.set_viewport_size({"width": 390, "height": 844}); ph.wait_for_timeout(500)

    # a laptop: no tabs, every panel
    lctx, lap = join(b, "Moni Easter", {"width": 1400, "height": 900}, False)
    print(f"== [{engine.NAME}] Moni on a laptop")
    check(not shown(lap, "#play-tabs"), "a laptop has no tab bar")
    check(all(shown(lap, s) for s in ("#turns", "#me", "#bag", "#notes", "#party")), "and shows every panel")
    lctx.close()

    # the setting off: the one long page is back on the phone
    set_tabs(False)
    ph.reload(); ph.wait_for_timeout(2500)
    ph.evaluate("document.querySelectorAll('.boss-moment').forEach(e => e.remove())")
    check(not shown(ph, "#play-tabs"), "Phone tabs off: no tab bar")
    check(all(ph.locator(s).count() and ph.locator(s).evaluate("e => getComputedStyle(e).display !== 'none'") for s in ("#turns", "#me", "#bag", "#notes", "#party")), "and every panel is on the page")
    set_tabs(True)
    ctx.close()
    b.close()

for pl in call("GET", f"/api/campaigns/{camp}/players")["players"]:
    call("DELETE", f"/api/players/{pl['id']}")
check(not problems, "no page errors" + ("" if not problems else ": " + "; ".join(problems[:3])))
print(f"e2e_tabs.py [{engine.NAME}]: {sum(1 for ok, _ in results if ok)} passed, {sum(1 for ok, _ in results if not ok)} failed")
