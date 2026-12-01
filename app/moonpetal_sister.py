"""Seraphine Moonpetal (2026-11-30, Grayson): Zephyra Moonpetal's older sister, leader of the Unbounded.
A level 20 Circle of the Moon druid (an Archdruid): Wild Shape as often as she likes, and she can still
cast spells in beast form. Her forms are the biggest beasts and monsters there are, up to the Tarrasque,
which is her trump card (once per long rest).

Zephyra's device (silo level 4) called her just before Zephyra died; she's a day's travel from the silo.
Like Zephyra, every attack she makes in any form is +3 to hit (Grayson's rule for these NPCs); her
damage, HP and AC are the real ones. add() makes her, or refreshes her by name, keeping her id.
"""
import uuid

from . import wildshape
from .db import now_iso

NAME = "Seraphine Moonpetal"


def _atk(name, damage, condition="", notes="", **extra):
    return dict({"name": name, "bonus": "+3", "damage": damage, "condition": condition, "notes": notes}, **extra)


# Archdruid: unlimited Wild Shape. The real creatures' HP, AC, speed and damage; size = squares wide on the map.
FORMS = [
    {"name": "Giant Shark", "cr": "5", "hp": 126, "ac": 13, "speed": "swim 50 ft.", "size": 3,
     "look": "a huge shark, two pink antennas trailing from its head like fins",
     "attacks": [_atk("Bite", "3d10+6 piercing", notes="Smells blood from a mile off")]},
    {"name": "Mammoth", "cr": "6", "hp": 126, "ac": 13, "speed": "40 ft.", "size": 3,
     "look": "a shaggy mammoth with pink antennas between its tusks",
     "attacks": [_atk("Gore", "4d8+7 piercing"), _atk("Stomp", "4d10+7 bludgeoning", "Prone", "On a creature that's down")]},
    {"name": "Giant Ape", "cr": "7", "hp": 157, "ac": 12, "speed": "40 ft., climb 40 ft.", "size": 3,
     "look": "a towering ape with shiny bug eyes",
     "attacks": [_atk("Fist", "3d10+6 bludgeoning"), _atk("Rock", "7d6+6 bludgeoning", notes="Thrown, range 50/100 ft", cooldown=1)]},
    {"name": "Tyrannosaurus Rex", "cr": "8", "hp": 136, "ac": 13, "speed": "50 ft.", "size": 3,
     "look": "a tyrannosaurus with two pink antennas sprouting behind its eyes",
     "attacks": [_atk("Bite", "4d12+7 piercing", "Grappled", "Clamps down"), _atk("Tail", "3d8+7 bludgeoning")]},
    {"name": "Roc", "cr": "11", "hp": 248, "ac": 15, "speed": "20 ft., fly 120 ft.", "size": 4,
     "look": "a gargantuan bird, wings wide as a house, two long pink crest feathers",
     "attacks": [_atk("Beak", "4d8+9 piercing"), _atk("Talons", "4d6+9 slashing", "Grappled", "Carries the target off")]},
    {"name": "Purple Worm", "cr": "15", "hp": 247, "ac": 18, "speed": "50 ft., burrow 30 ft.", "size": 4,
     "look": "a gargantuan purple worm, pink antennas on its eyeless head",
     "attacks": [_atk("Bite", "3d8+9 piercing", "Restrained", "Swallows a Medium or smaller target whole", look="bite"),
                 _atk("Tail Stinger", "3d6+12d6+9 poison", notes="Piercing stinger full of poison", cooldown=1)]},
    {"name": "Kraken", "cr": "23", "hp": 472, "ac": 18, "speed": "20 ft., swim 60 ft.", "size": 4,
     "look": "a gargantuan kraken, its tentacles flickering pink at the tips",
     "attacks": [_atk("Bite", "3d8+10 piercing"), _atk("Tentacle", "3d6+10 bludgeoning", "Grappled", "Reach 30 ft"),
                 _atk("Lightning Storm", "4d10 lightning", notes="A storm crackles round her", area="30 ft radius, range 120", cooldown=2)]},
    {"name": "Ancient Red Dragon", "cr": "24", "hp": 546, "ac": 22, "speed": "40 ft., climb 40 ft., fly 80 ft.", "size": 4,
     "look": "an ancient red dragon, two pink antennas curling between its horns",
     "attacks": [_atk("Bite", "2d10+4d6+10 piercing", notes="Piercing plus fire"), _atk("Claw", "2d6+10 slashing"),
                 _atk("Tail", "2d8+10 bludgeoning", notes="Reach 20 ft"),
                 _atk("Fire Breath", "26d6 fire", notes="A river of fire", area="90 ft cone", cooldown=3)]},
    # her trump card: once per long rest
    {"name": "The Tarrasque", "cr": "30 (trump card)", "hp": 676, "ac": 25, "speed": "40 ft.", "trump": True, "size": 4,
     "look": "the Tarrasque: a mountain of armoured scales and horns, the ground shaking with every step, "
             "two enormous pink antennas crackling above its head",
     "attacks": [_atk("Bite", "4d12+10 piercing", "Grappled", "Can swallow a creature whole", look="bite"),
                 _atk("Claw", "4d8+10 slashing"), _atk("Horns", "4d10+10 piercing"),
                 _atk("Tail", "4d6+10 bludgeoning", "Prone", "Sweeps everything around her", area="20 ft radius, range 0", cooldown=1)]},
]

SPELLS = [
    {"name": "Produce Flame", "level": 0, "effect": "damage", "hit": "attack", "dice": "4d8", "damage_type": "fire",
     "notes": "A flame in her hand, thrown up to 30 ft"},
    {"name": "Thorn Whip", "level": 0, "effect": "damage", "hit": "attack", "dice": "4d6", "damage_type": "piercing",
     "notes": "A vine whip, melee spell attack, reach 30 ft"},
    {"name": "Cure Wounds", "level": 1, "effect": "heal", "dice": "2d8+mod", "cooldown": 1, "notes": "Touch"},
    {"name": "Moonbeam", "level": 2, "effect": "damage", "hit": "con", "dice": "2d10", "damage_type": "radiant",
     "area": "5 ft radius, range 120", "concentration": True, "save_half": True, "cooldown": 1,
     "notes": "A silver beam of moonlight"},
    {"name": "Call Lightning", "level": 3, "effect": "damage", "hit": "dex", "dice": "3d10", "damage_type": "lightning",
     "area": "5 ft radius, range 120", "concentration": True, "save_half": True, "cooldown": 2,
     "notes": "A storm cloud over the fight"},
    {"name": "Mass Cure Wounds", "level": 5, "effect": "heal", "dice": "3d8+mod", "targets": 6,
     "area": "30 ft radius, range 60", "cooldown": 3, "notes": "Up to six allies"},
    {"name": "Sunbeam", "level": 6, "effect": "damage", "hit": "con", "dice": "6d8", "damage_type": "radiant",
     "area": "60 ft line", "condition": "Blinded", "rounds": 1, "save_half": True, "cooldown": 3,
     "notes": "A beam of sunlight from her hand"},
    {"name": "Fire Storm", "level": 7, "effect": "damage", "hit": "dex", "dice": "7d10", "damage_type": "fire",
     "area": "20 ft radius, range 150", "save_half": True, "cooldown": 3, "notes": "Sheets of roaring flame"},
    {"name": "Sunburst", "level": 8, "effect": "damage", "hit": "con", "dice": "12d6", "damage_type": "radiant",
     "area": "60 ft radius, range 150", "condition": "Blinded", "rounds": 1, "save_half": True, "cooldown": 4,
     "notes": "Brilliant sunlight in a huge sphere"},
]

CHARACTER = {
    "kind": "npc",
    "name": NAME,
    "race": "Starling (alien)",
    "class_name": "Druid",
    "subclass": "Circle of the Moon",
    "level": 20,
    "alignment": "Neutral good",
    "max_hp": 163, "current_hp": 163, "temp_hp": 0,
    "ac": 17,
    "speed": "30 ft.",
    "hit_dice": "20d8",
    "abilities": {"str": 12, "dex": 14, "con": 16, "int": 14, "wis": 20, "cha": 16},
    "save_profs": ["int", "wis"],
    "skill_profs": {"nature": 1, "animal_handling": 1, "perception": 1, "insight": 1, "survival": 1},
    "spellcasting_ability": "wis",
    "spell_attack_override": 3,
    "attacks": [{"name": "Starwood Staff (Shillelagh)", "bonus": "+3", "damage": "1d8+5 bludgeoning", "notes": "Her staff of the Unbounded"}],
    "spells": SPELLS,
    "features": "\n".join([
        "Leader of the Unbounded.",
        "Archdruid. She can Wild Shape as often as she likes (a bonus action), and she can cast spells in beast form.",
        "Her forms: Giant Shark, Mammoth, Giant Ape, Tyrannosaurus Rex, Roc, Purple Worm, Kraken and an Ancient "
        "Red Dragon. Each form has its own HP; when a form drops to 0 she changes back and the leftover damage carries over.",
        "Trump card: The Tarrasque. Once per long rest (676 HP, AC 25).",
        "Every attack she makes, in any form, is +3 to hit.",
    ]),
    "appearance": "Taller than her sister, with the same two pink antennas (longer, and they glow when she's angry) "
                  "and big shiny bug eyes. The antennas stay on in every form she takes.",
    "personality": "Calm, commanding and fiercely protective of her people. Her little sister Zephyra was the one "
                   "person who could make her laugh.",
    "goals": "Lead the Unbounded. Now: find out what happened to Zephyra, and make whoever did it pay.",
    "notes": "Important NPC: Zephyra Moonpetal's sister, leader of the Unbounded. Zephyra's device called her and "
             "shared their locations just before Zephyra died in the silo; she's a day's travel away. "
             "All attacks +3 to hit, spell save DC 19. Wild Shape is on the Combat page and the battle map.",
}


def add(conn, campaign_id):
    """Make Seraphine in this campaign (or refresh her), with her forms. Returns her id."""
    from . import fields as F
    row = conn.execute("SELECT id FROM characters WHERE campaign_id = ? AND name = ?", (campaign_id, NAME)).fetchone()
    vals = {k: F.to_db(F.CHARACTER[k], v) for k, v in CHARACTER.items()}
    vals["updated_at"] = now_iso()
    if row:
        if wildshape.is_shifted(conn, row["id"]):
            wildshape.revert(conn, row["id"], why="sheet refreshed")
        conn.execute(f"UPDATE characters SET {', '.join(k + ' = ?' for k in vals)} WHERE id = ?", (*vals.values(), row["id"]))
        char_id = row["id"]
    else:
        from .characters import default_character_values
        base = {k: F.to_db(F.CHARACTER[k], v) for k, v in default_character_values().items() if k not in vals}
        vals.update(base, uid=uuid.uuid4().hex, campaign_id=campaign_id, created_at=now_iso())
        cur = conn.execute(f"INSERT INTO characters ({', '.join(vals)}) VALUES ({', '.join('?' * len(vals))})", tuple(vals.values()))
        char_id = cur.lastrowid
    wildshape.give_forms(conn, char_id, FORMS, unlimited=True, beast_spells=True)
    return char_id
