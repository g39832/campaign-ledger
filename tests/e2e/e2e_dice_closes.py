"""E2E (2026-12-07): a roll opens the dice panel to show it, then it closes again by itself once the dice have
landed (Grayson: "the side menu keeps popping up after every attack"). Opened by hand, it stays open."""
import re
from common import DM_URL, SHOTS_DIR
from playwright.sync_api import sync_playwright
import engine

results, problems = [], []
def check(c, msg):
    results.append((bool(c), msg)); print(("  PASS " if c else "  FAIL ") + msg, flush=True)

with sync_playwright() as p:
    b = engine.launch(p)
    ctx = b.new_context(viewport={"width": 1400, "height": 900})
    pg = ctx.new_page(); pg.on("pageerror", lambda e: problems.append(str(e)))
    pg.goto(DM_URL + "/"); pg.wait_for_timeout(1200)
    is_open = lambda: pg.evaluate("Dice.isOpen()")
    pg.evaluate("Dice.roll({expression: '1d20', label: ''})"); pg.wait_for_timeout(600)
    check(is_open(), "a roll opens the dice panel")
    pg.wait_for_timeout(9000)
    check(not is_open(), "and it closes again once the dice have landed")
    pg.evaluate("Dice.toggle()"); pg.wait_for_timeout(300)
    pg.evaluate("Dice.roll({expression: '1d20', label: ''})"); pg.wait_for_timeout(9000)
    check(is_open(), "opened by hand: it stays open after a roll")
    ctx.close(); b.close()
check(not problems, "no page errors" + ("" if not problems else ": " + "; ".join(problems[:3])))
print(f"e2e_dice_closes.py [{engine.NAME}]: {sum(1 for ok, _ in results if ok)} passed, {sum(1 for ok, _ in results if not ok)} failed")
