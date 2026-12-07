"""The Director's phase 2 (Final Graft, 2026-12-06): five chimera moves, 50 ft. in phase 2, the trait, and the
v25 update for the Director already in the library and in a fight (other attacks and HP left alone)."""
import json
import sqlite3
from pathlib import Path

from app import db as DB
from app.monster_book import BY_NAME
from app.movement import PHASE2_SPEED
from app.prison_monsters import DIRECTOR_PHASE2, FINAL_GRAFT


def test_the_director_has_a_real_second_phase():
    d = BY_NAME["The Director"]
    assert d["has_phase2"] and d["phase2"] == DIRECTOR_PHASE2
    moves = d["phase2"].split("\n")
    assert [m.split(":")[0] for m in moves] == ["Chimera Maw", "Serpent Tail", "Rending Pounce", "Spore Burst", "Hive Scream"]
    assert all("+8 to hit" in m and "look " in m for m in moves)
    assert PHASE2_SPEED.search(d["speed"]).group(1) == "50"
    assert FINAL_GRAFT in d["traits"] and d["traits"].rstrip().endswith("Homebrew enemy from the laboratory.")


def test_the_scene_and_the_token_look_are_hooked_up():
    js = Path(__file__).resolve().parents[1] / "app/static/js"
    assert "function finalGraft(" in (js / "effects.js").read_text(encoding="utf-8")
    assert "FX.finalGraft({ name: \"The Director\"" in (js / "core.js").read_text(encoding="utf-8")
    assert "if (grafted(t)) drawGrafts(" in (js / "mapview.js").read_text(encoding="utf-8")


def test_v25_gives_the_director_already_in_a_fight_its_phase_2(tmp_path):
    path = tmp_path / "old.sqlite3"
    DB.migrate(str(path))
    conn = sqlite3.connect(path)
    conn.execute("PRAGMA foreign_keys = OFF")
    old_traits = "Unseen Face. A mirrored mask.\nHomebrew enemy from the laboratory."
    old_p2 = "Final Graft. Chimera Maw. Melee Weapon Attack: +8 to hit, reach 10 ft. Hit: 26 (4d10 + 4) piercing damage, look bite."
    cols = {r[1] for r in conn.execute("PRAGMA table_info(creatures)")}
    base = {"uid": "c1", "campaign_id": 1, "name": "The Director", "max_hp": 300, "ac": 15, "speed": "30 ft.", "traits": old_traits,
            "phase2": old_p2, "has_phase2": 1, "attacks": "Graft Claw: +7 to hit, 3d8+4 slashing", "created_at": "x", "updated_at": "x"}
    base = {k: v for k, v in base.items() if k in cols}
    conn.execute(f"INSERT INTO creatures ({','.join(base)}) VALUES ({','.join('?' * len(base))})", tuple(base.values()))
    sb = {"base_name": "The Director", "speed": "30 ft.", "traits": old_traits, "phase2": old_p2, "has_phase2": True, "boss": True,
          "attacks": "Graft Claw: +7 to hit, 3d8+4 slashing"}
    ccols = {r[1] for r in conn.execute("PRAGMA table_info(combatants)")}
    row = {"uid": "k1", "encounter_id": 1, "kind": "enemy", "name": "The Director", "max_hp": 300, "current_hp": 222, "ac": 15,
           "statblock": json.dumps(sb), "created_at": "x", "updated_at": "x"}
    row = {k: v for k, v in row.items() if k in ccols}
    conn.execute(f"INSERT INTO combatants ({','.join(row)}) VALUES ({','.join('?' * len(row))})", tuple(row.values()))
    conn.execute("PRAGMA user_version = 24")
    conn.commit()
    conn.close()
    DB.migrate(str(path))
    conn = sqlite3.connect(path)
    p2, speed, traits, attacks = conn.execute("SELECT phase2, speed, traits, attacks FROM creatures").fetchone()
    assert p2 == DIRECTOR_PHASE2 and "50 ft. in phase 2" in speed and attacks.startswith("Graft Claw")
    assert traits.split("\n") == ["Unseen Face. A mirrored mask.", FINAL_GRAFT, "Homebrew enemy from the laboratory."]
    hp, sbj = conn.execute("SELECT current_hp, statblock FROM combatants").fetchone()
    sb = json.loads(sbj)
    assert hp == 222 and sb["phase2"] == DIRECTOR_PHASE2 and "50 ft. in phase 2" in sb["speed"] and sb["attacks"].startswith("Graft Claw")
    assert sb["traits"].count("Final Graft (phase 2)") == 1
