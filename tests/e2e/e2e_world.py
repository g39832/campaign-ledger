"""E2E: every page at laptop, tablet and phone size in both themes (no page errors, nothing wider than
the screen), then the DM's workflows: a record with mentions, links and sharing, the player's view,
search, planning a fight, the GM screen, tables, homebrew, leveling up and gear.
Changes data, so only ever run it against the copy that run.py makes."""
import json, os, re, sys, time, urllib.request, uuid
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import DM_URL, SHOTS_DIR  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402
import engine  # noqa: E402

results, problems = [], []


def call(m, path, body=None):
    data = json.dumps(dict(body or {}, op_id=uuid.uuid4().hex)).encode() if m != "GET" else None
    return json.load(urllib.request.urlopen(urllib.request.Request(DM_URL + path, data=data, method=m, headers={"Content-Type": "application/json"})))


def check(ok, msg):
    results.append((bool(ok), msg)); print(("  PASS " if ok else "  FAIL ") + msg, flush=True)


camp = [c for c in call("GET", "/api/campaigns")["campaigns"]][0]
cid = camp["id"]
chars = call("GET", f"/api/campaigns/{cid}/characters")["characters"]
hero = [c for c in chars if c["kind"] == "pc" and not c["archived"]][0]
town = call("POST", f"/api/campaigns/{cid}/journal", {"kind": "location", "title": "Gull Harbor", "status": "", "body": "# The docks\nSalt, tar and **old money**.\n\n- The Tin Gull inn\n- A customs house\n\n> Nothing leaves without a stamp."})["entry"]
call("POST", f"/api/campaigns/{cid}/journal", {"kind": "session", "title": "The Tin Gull", "status": "planned"})
quest = call("POST", f"/api/campaigns/{cid}/journal", {"kind": "quest", "title": "The Missing Bell", "status": "active", "body": "It was last seen in [[Gull Harbor]]."})["entry"]
call("POST", f"/api/campaigns/{cid}/journal", {"kind": "event", "title": "The harbor froze"})
maps = call("GET", f"/api/campaigns/{cid}/maps").get("maps", [])
enc = call("GET", f"/api/campaigns/{cid}/encounters").get("encounters", [])
PAGES = ["/", "/gm", "/world", "/world/kind/quest", "/world/kind/npc", f"/world/{town['id']}", f"/world/{quest['id']}?edit=1", "/timeline", "/encounters/plan", "/tables", "/homebrew", "/combat",
         "/characters", f"/characters/{hero['id']}", "/creatures", "/journal", "/map", "/settings", "/morality", "/play/world"]
if enc:
    PAGES.append(f"/combat/{enc[0]['id']}")
SIZES = {"laptop": (1400, 900), "tablet": (820, 1180), "phone": (390, 844)}
WIDE = """() => { const w = document.documentElement.clientWidth; if (document.documentElement.scrollWidth <= w + 1) return "";
  const e = [...document.querySelectorAll("body *")].filter((x) => x.getBoundingClientRect().right > w + 1 && x.offsetParent)[0]; return document.documentElement.scrollWidth + " > " + w + " " + (e ? e.tagName + "." + e.className : ""); }"""

with sync_playwright() as p:
    b = engine.launch(p)

    def page(size, theme="dark"):
        ctx = b.new_context(viewport={"width": SIZES[size][0], "height": SIZES[size][1]}, color_scheme=theme)
        ctx.add_init_script(f"addEventListener('DOMContentLoaded', () => {{ document.documentElement.dataset.theme = '{theme}'; }})")
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: problems.append(f"{pg.url}: {e}"))
        pg.on("console", lambda m: problems.append(f"{pg.url}: {m.text}") if m.type == "error" else None)
        return ctx, pg

    for theme in ("dark", "light"):
        for size in SIZES:
            ctx, pg = page(size, theme); wide = []
            if size == "tablet":
                pg.goto(DM_URL + f"/characters/{hero['id']}"); pg.wait_for_timeout(400)
                check(pg.evaluate("(() => { const b = document.querySelector('.hpbox'); return b.scrollWidth <= b.clientWidth + 1; })()"), "tablet: the HP buttons stay inside their box")
                check(pg.evaluate("document.querySelector('.mainnav').offsetHeight") < 60, "tablet: the menu is one row")
            for u in PAGES:
                pg.goto(DM_URL + u); pg.wait_for_timeout(450)
                w = pg.evaluate(WIDE)
                if w: wide.append(f"{u} {w}")
                name = re.sub(r"[^a-z0-9]+", "_", u.lower()).strip("_") or "home"
                pg.screenshot(path=f"{SHOTS_DIR}/world_{size}_{theme}_{name}.png")
            check(not wide, f"{size} {theme}: nothing wider than the screen {wide}")
            ctx.close()

    ctx, pg = page("laptop")
    pg.goto(DM_URL + "/world"); pg.click("[data-make=npc]"); pg.wait_for_url(re.compile(r"/world/\d+\?edit"))
    npc = int(re.search(r"/world/(\d+)", pg.url).group(1))
    pg.fill(".w-title", "Oda Brack"); pg.keyboard.press("Tab")
    box = pg.locator("#w-body"); box.click(); box.type("Keeps the inn at [[Gull"); pg.wait_for_selector(".mention-pop button")
    pg.keyboard.press("Enter"); box.type(" and hates rain."); pg.wait_for_timeout(1500)
    body = call("GET", f"/api/journal/{npc}")["entry"]["body"]
    check(body == "Keeps the inn at [[Gull Harbor]] and hates rain.", f"a mention picked from the list is saved ({body})")
    pg.fill("[aria-label=\"How they're related\"]", "wants"); pg.fill("[aria-label='Link to']", "The Missing Bell"); pg.click(".w-addlink button")
    pg.wait_for_selector(".w-links >> text=The Missing Bell")
    check(True, "linked to a quest")
    pg.click(".w-share input[type=checkbox]"); pg.fill("[aria-label='Text for the players']", "A cheerful innkeeper from [[Gull Harbor]]."); pg.wait_for_timeout(1300)
    pg.click("text=Done"); pg.wait_for_selector(".rich a.mention"); pg.screenshot(path=f"{SHOTS_DIR}/world_npc.png", full_page=True)
    pg.click(".w-main .rich a.mention"); pg.wait_for_selector("text=Mentioned in")
    check(pg.locator(".w-links a", has_text="Oda Brack").count() == 1, "the town lists who mentions it")
    pg.goto(DM_URL + "/play/world"); pg.click(".w-card >> text=Oda Brack"); pg.wait_for_selector("#one:not([hidden])"); t = pg.inner_text("#one")
    check("cheerful innkeeper" in t and "hates rain" not in t, "players read the player text and not the notes")
    pg.goto(DM_URL + "/world"); pg.keyboard.press("Control+k"); pg.keyboard.type("oda"); pg.wait_for_selector(".pal-list a"); pg.keyboard.press("Enter")
    pg.wait_for_url(re.compile(f"/world/{npc}")); check(True, "Ctrl+K finds it and Enter opens it")

    # a quest line ticked off stays ticked
    pg.goto(DM_URL + f"/world/{quest['id']}?edit=1"); part = pg.locator(".w-part", has_text="Objectives")
    part.locator("text=Add a line").click(); part.locator("input[type=text]").first.type("Ask at the docks"); part.locator("input[type=checkbox]").first.click(); pg.wait_for_timeout(1300)
    o = call("GET", f"/api/journal/{quest['id']}")["entry"]["details"].get("objectives")
    check(o and o[0]["text"] == "Ask at the docks" and o[0]["done"], f"objective saved and ticked ({o})")

    pg.goto(DM_URL + "/encounters/plan"); pg.fill("[name=name]", "Dock brawl"); pg.locator("#lib button").first.click(); pg.wait_for_selector(".hard-top"); pg.wait_for_timeout(400)
    pg.screenshot(path=f"{SHOTS_DIR}/world_plan.png"); pg.click("#save-open"); pg.wait_for_url(re.compile(r"/combat/\d+"))
    check(pg.locator("#init-list li").count() >= 2, "the planned fight opens with its fighters")
    pg.click("#fight-hard summary"); pg.wait_for_selector("#fight-hard .hard"); check(True, "the fight says how hard it is")
    pg.click("#start"); pg.wait_for_timeout(700)

    pg.goto(DM_URL + "/gm"); pg.wait_for_selector(".gm-order li"); pg.click("[data-gen]"); pg.wait_for_selector(".gm-card"); pg.fill("#gm-rq", "prone"); pg.wait_for_selector(".gm-rules dt")
    pg.fill("#gm-note", "Oda lied"); pg.click("#gm-note-save"); pg.wait_for_selector("#gm-note-said a"); pg.wait_for_timeout(300)
    pg.screenshot(path=f"{SHOTS_DIR}/world_gm.png", full_page=True); check(True, "GM screen: the fight, a generator, a rule and a note")
    rnd = pg.inner_text("#gm-fight .is-turn"); pg.click("text=Next turn"); pg.wait_for_timeout(800); check(pg.inner_text("#gm-fight .is-turn") != rnd, "next turn from the GM screen")

    pg.goto(DM_URL + "/tables"); pg.click("#new"); pg.wait_for_selector(".tb-edit"); pg.fill(".tb-edit input >> nth=0", "Pockets"); pg.fill(".tb-edit textarea", "{2d6} coins"); pg.click(".tb-edit >> text=Save"); pg.wait_for_selector("text=Pockets")
    pg.click(".tb-row >> text=Roll"); pg.wait_for_selector("#made:not([hidden])"); check(re.search(r"\d+ coins", pg.inner_text("#made")), "a table rolls its dice")
    pg.goto(DM_URL + "/homebrew"); pg.select_option("#new", "weapon"); pg.wait_for_selector(".hb-edit"); pg.fill(".hb-edit input >> nth=0", "Harbor hook"); pg.locator(".hb-edit label", has_text="Damage").first.locator("input").fill("1d6 piercing")
    pg.click(".hb-edit >> text=Save"); pg.wait_for_selector(".tb-row >> text=Harbor hook"); pg.screenshot(path=f"{SHOTS_DIR}/world_homebrew.png"); check(True, "homebrew weapon saved")

    url = f"/api/characters/{hero['id']}"; was = call("GET", url)["character"]
    pg.goto(DM_URL + f"/characters/{hero['id']}"); pg.click("#level-up-btn"); pg.wait_for_selector(".lv"); pg.screenshot(path=f"{SHOTS_DIR}/world_levelup.png")
    if was["level"] < 20:
        pg.click(".lv >> text=Go to level"); pg.wait_for_selector(".lv-past"); now = call("GET", url)["character"]
        check(now["level"] == was["level"] + 1 and pg.input_value("[data-f=level]") == str(now["level"]), "level up saves and shows on the sheet")
        pg.click(".lv-past summary"); u = pg.locator(".lv-past button"); u.click(); u.click(); pg.wait_for_timeout(900); back = call("GET", url)["character"]
        diff = [k for k in was if was[k] != back[k] and k != "updated_at"]
        check(not diff, f"undo puts the sheet back exactly {diff}")
    if not pg.locator("#gear-toggle").is_visible():
        pg.click("[data-fold=equipment]")
    n = len(was["equipment"]); pg.click("#gear-toggle"); pg.fill("#gear-q", "harbor"); pg.click("#gear-list >> text=Add"); pg.wait_for_timeout(1200)
    eq = call("GET", url)["character"]["equipment"]
    check(len(eq) == n + 1 and eq[-1]["name"] == "Harbor hook" and eq[:n] == was["equipment"], "homebrew gear added; the rest of the bag is as it was")
    ctx.close(); b.close()
bad = [m for ok, m in results if not ok]
print("PROBLEMS:", problems[:12])
print(f"e2e_world.py: {len(results) - len(bad)} passed, {len(bad)} failed")
sys.exit(1 if bad or problems else 0)
