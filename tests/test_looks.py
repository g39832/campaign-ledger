"""What the 3D map is told about how characters look (app/looks.py)."""
import json

from app import looks

SHEET = {"id": 7, "kind": "pc", "race": "Half-Elf", "class_name": "Druid Monk", "appearance": "", "attacks": "[]", "equipment": "[]"}


def facts(**k):
    return looks.facts(dict(SHEET, **k))


def test_race_and_first_class():
    assert facts() == {"seed": 7, "race": "elf", "trade": "druid"}
    assert facts(race="Half wolf", class_name="Fighter Rouge")["race"] == "wolf"
    assert facts(race="", class_name="") == {"seed": 7, "race": "human"}


def test_gear_goes_in_their_hands():
    f = facts(equipment=json.dumps([{"name": "Longsword"}, {"name": "Shield"}, {"name": "Chain mail"}]), attacks=json.dumps([{"name": "Shortbow"}]))
    assert f["held"] == ["bow", "sword", "shield"] and f["worn"] == "mail"
    assert "held" not in facts(attacks=json.dumps([{"name": "Shield of Faith"}]))


def test_appearance_words():
    f = facts(appearance="She is tall, with long red hair, a green cloak and a scar.")
    assert f["hair"] == "long" and f["hairColor"] == "red" and f["cloak"] == "green" and set(f["marks"]) >= {"tall", "she", "scar", "cloak"}
    assert "small" not in facts(appearance="short brown hair").get("marks", [])


def test_an_npcs_secrets_stay_secret():
    npc = dict(kind="npc", class_name="Warlock", equipment=json.dumps([{"name": "Dagger"}]), attacks=json.dumps([{"name": "Dagger"}]))
    assert facts(**npc) == {"seed": 7, "race": "elf", "trade": "villager"}
    seen = facts(**npc, appearance="A wizard in blue robes with a staff.")
    assert seen["trade"] == "wizard" and seen["held"] == ["staff"] and seen["clothes"] == "blue"
    assert facts(**dict(npc, race="Ancient silver dragon"), appearance="An old human merchant.")["race"] == "human"


def test_same_sheet_same_words_and_bad_data_is_fine():
    assert facts() == facts()
    assert facts(equipment="not json", attacks=None, appearance=None)["race"] == "elf"
