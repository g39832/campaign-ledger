"""A hero added from the Combat screen takes over their token on the map showing that fight
(2026-12-13: Lux's token kept pointing at an old fight, so the map showed "This token's combatant
was removed from the fight" and no HP)."""
import sqlite3

from tests.test_dice_map_players import joined  # noqa: F401  (fixture)


def test_adding_a_hero_on_the_combat_screen_relinks_their_token(api, joined, app):
    camp, b = joined["camp"], joined["b"]
    old = api.encounter(camp["id"], "Old fight")["encounter"]["id"]
    old_cb = next(c for c in api.post(f"/api/encounters/{old}/combatants", {"characters": [b["id"]]})["combatants"] if c["name"] == "Bram")
    now = api.encounter(camp["id"], "Armory")["encounter"]["id"]
    api.post(f"/api/encounters/{now}/combatants", {"quick": {"name": "Automaton", "max_hp": 52}})
    mid = api.post(f"/api/campaigns/{camp['id']}/maps", {"name": "Silo", "cols": 10, "rows": 8}, 201)["map"]["id"]
    api.post(f"/api/maps/{mid}/tokens", {"character_id": b["id"], "x": 6, "y": 6}, 201)
    db = sqlite3.connect(app.config["DATABASE"])
    tid = db.execute("SELECT id FROM map_tokens WHERE map_id = ? AND character_id = ?", (mid, b["id"])).fetchone()[0]
    # the map now shows the Armory fight, but the token still points at Bram in the old one
    db.execute("UPDATE maps SET encounter_id = ? WHERE id = ?", (now, mid))
    db.execute("UPDATE map_tokens SET combatant_id = ? WHERE id = ?", (old_cb["id"], tid)); db.commit()

    st = api.post(f"/api/encounters/{now}/combatants", {"characters": [b["id"]]})
    new_cb = next(c for c in st["combatants"] if c["name"] == "Bram")
    assert db.execute("SELECT combatant_id FROM map_tokens WHERE id = ?", (tid,)).fetchone()[0] == new_cb["id"]

    # adding them to a fight that isn't on this map leaves the token alone
    other = api.encounter(camp["id"], "Elsewhere")["encounter"]["id"]
    api.post(f"/api/encounters/{other}/combatants", {"characters": [b["id"]]})
    assert db.execute("SELECT combatant_id FROM map_tokens WHERE id = ?", (tid,)).fetchone()[0] == new_cb["id"]
