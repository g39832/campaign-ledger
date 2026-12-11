"""Orion Moonpetal (2026-12-11, Grayson): Zephyra and Seraphine Moonpetal's brother, the middle child.
A level 17 Druid (Circle of the Moon, 10) / Artificer (Battle Smith, 7). He can't turn into animals at all:
his Wild Shape only works on metal, so he shifts his whole body into living weapons that fight on their own
(it's called Weapon Shift on the Combat page and the battle map).

Power: stronger than Zephyra (level 15, 2 uses, forms up to 126 HP, trump 250 HP) and weaker than
Seraphine (level 20, unlimited, forms up to 546 HP, trump the Tarrasque at 676 HP). Orion: 3 uses a rest,
forms 95-170 HP, trump card The Moonforged Arsenal (400 HP, AC 21) once per long rest; no spells while
he's a weapon. Like his sisters, every attack he makes in any form is +3 to hit (Grayson's rule for these
NPCs). add() makes him, or refreshes him by name, keeping his id. Each move has its own map look.
"""
import uuid

from . import wildshape
from .db import now_iso

NAME = "Orion Moonpetal"


def _atk(name, damage, condition="", notes="", **extra):
    return dict({"name": name, "bonus": "+3", "damage": damage, "condition": condition, "notes": notes}, **extra)


# Weapon Shift: 3 uses a rest; the two big ones cost 2; the trump is free, once per long rest.
FORMS = [
    {"name": "Living Greatsword", "cr": "weapon", "hp": 110, "ac": 18, "speed": "fly 40 ft. (hover)",
     "look": "a seven-foot moonsteel greatsword hanging point-down in the air, two pink antenna-tassels on the hilt",
     "attacks": [_atk("Moonsteel Cleave", "3d12+6 slashing", notes="The blade swings itself", look="greatsword"),
                 _atk("Sweeping Arc", "2d12+6 slashing", notes="One wide swing", area="15 ft cone", cooldown=1, look="slash")]},
    {"name": "Chain Scythe", "cr": "weapon", "hp": 100, "ac": 17, "speed": "40 ft.",
     "look": "a curved scythe blade trailing thirty feet of clinking moonsteel chain",
     "attacks": [_atk("Chain Lash", "2d10+6 slashing", "Grappled", "Reach 20 ft · the chain wraps them up", look="chain"),
                 _atk("Reaping Spin", "3d8+6 slashing", notes="The chain whirls round him", area="10 ft radius, range 0", cooldown=1, look="bladestorm")]},
    {"name": "Storm Spear", "cr": "weapon", "hp": 105, "ac": 17, "speed": "fly 60 ft.",
     "look": "a silver spear crackling with pink lightning, floating level with the ground",
     "attacks": [_atk("Impaling Thrust", "3d10+6 piercing", notes="Reach 15 ft", look="spear"),
                 _atk("Thunder Javelin", "6d6 lightning", notes="It hurls itself through everything in a line",
                      area="60 ft line", cooldown=2, look="spear")]},
    {"name": "Siege Crossbow", "cr": "weapon", "hp": 95, "ac": 16, "speed": "30 ft.",
     "look": "a crossbow the size of a cart that loads itself, its string glowing pink",
     "attacks": [_atk("Ballista Bolt", "3d10+6 piercing", notes="Ranged, range 150 ft", look="arrow"),
                 _atk("Bolt Volley", "4d8+6 piercing", notes="Bolts rain down on an area", area="20 ft radius, range 120",
                      cooldown=2, look="arrow")]},
    {"name": "Titan Warhammer", "cr": "weapon (2 uses)", "hp": 140, "ac": 19, "speed": "30 ft.", "cost": 2, "size": 2,
     "look": "a warhammer with a head as big as a barrel, moon runes glowing along the haft",
     "attacks": [_atk("Crushing Blow", "4d10+6 bludgeoning", "Prone", "Flattens them", look="hammer"),
                 _atk("Shockwave Slam", "3d8+6 thunder", "Prone", "The ground ripples out round him",
                      area="20 ft radius, range 0", cooldown=2, look="hammer")]},
    {"name": "Aegis Tower Shield", "cr": "weapon (2 uses)", "hp": 170, "ac": 22, "speed": "25 ft.", "cost": 2, "size": 2,
     "look": "a walking wall of moonsteel, a tower shield taller than a door with a crescent moon on its face",
     "attacks": [_atk("Shield Bash", "2d8+6 bludgeoning", "Prone", look="hammer"),
                 {"name": "Bulwark", "bonus": "", "damage": "", "condition": "",
                  "notes": "+2 AC to target · an ally next to him hides behind the shield", "cooldown": 1}]},
    # his trump card: once per long rest; his token grows to 3x3 squares
    {"name": "The Moonforged Arsenal", "cr": "trump card", "hp": 400, "ac": 21, "speed": "fly 60 ft.", "trump": True, "size": 3,
     "look": "a storm of hundreds of moonsteel weapons — swords, spears, axes and hammers — whirling round a "
             "glowing pink core, two huge antennas of light sparking above it",
     "attacks": [_atk("Godsplitter", "6d12+8 slashing", notes="A giant sword made of all the blades at once", look="greatsword"),
                 _atk("Blade Storm", "8d8+8 slashing", notes="Every blade spins out at once",
                      area="30 ft radius, range 0", cooldown=2, look="bladestorm"),
                 _atk("Thousand Spears", "10d10 piercing", notes="A wall of spears launched in a line",
                      area="90 ft line", cooldown=3, look="spear")]},
]

SPELLS = [
    {"name": "Fire Bolt", "level": 0, "effect": "damage", "hit": "attack", "dice": "3d10", "damage_type": "fire",
     "notes": "A spark from his gauntlet, up to 120 ft"},
    {"name": "Thorn Whip", "level": 0, "effect": "damage", "hit": "attack", "dice": "3d6", "damage_type": "piercing",
     "notes": "A vine whip, melee spell attack, reach 30 ft"},
    {"name": "Cure Wounds", "level": 1, "effect": "heal", "dice": "2d8+mod", "cooldown": 1, "notes": "Touch"},
    {"name": "Heat Metal", "level": 2, "effect": "damage", "hit": "con", "dice": "2d8", "damage_type": "fire",
     "concentration": True, "cooldown": 1, "notes": "Their armour or weapon glows red hot"},
    {"name": "Call Lightning", "level": 3, "effect": "damage", "hit": "dex", "dice": "3d10", "damage_type": "lightning",
     "area": "5 ft radius, range 120", "concentration": True, "save_half": True, "cooldown": 2,
     "notes": "A storm cloud over the fight"},
    {"name": "Wall of Fire", "level": 4, "effect": "damage", "hit": "dex", "dice": "5d8", "damage_type": "fire",
     "area": "60 ft line", "concentration": True, "save_half": True, "cooldown": 3, "notes": "A roaring wall of flame"},
    {"name": "Mass Cure Wounds", "level": 5, "effect": "heal", "dice": "3d8+mod", "targets": 6,
     "area": "30 ft radius, range 60", "cooldown": 3, "notes": "Up to six allies"},
]

CHARACTER = {
    "kind": "npc",
    "name": NAME,
    "race": "Starling (alien)",
    "class_name": "Druid / Artificer",
    "subclass": "Circle of the Moon / Battle Smith",
    "level": 17,
    "alignment": "Neutral good",
    "max_hp": 136, "current_hp": 136, "temp_hp": 0,
    "ac": 18,
    "speed": "30 ft.",
    "hit_dice": "17d8",
    "abilities": {"str": 14, "dex": 14, "con": 16, "int": 18, "wis": 18, "cha": 12},
    "save_profs": ["con", "int", "wis"],
    "skill_profs": {"nature": 1, "arcana": 1, "perception": 1, "athletics": 1, "investigation": 1},
    "spellcasting_ability": "wis",
    "spell_attack_override": 3,
    "attacks": [
        {"name": "Moonsteel Warhammer", "bonus": "+3", "damage": "1d10+4 bludgeoning", "condition": "",
         "notes": "The hammer he forged himself", "look": "hammer"},
        {"name": "Arcane Jolt", "bonus": "+3", "damage": "1d10+2d6+4 force", "condition": "",
         "notes": "Battle Smith: the hammer bursts with force", "cooldown": 1, "look": "arcane"},
    ],
    "spells": SPELLS,
    "features": "\n".join([
        "Druid 10 (Circle of the Moon) / Artificer 7 (Battle Smith). Middle child of the Moonpetals.",
        "Weapon Shift (his Wild Shape). He can't turn into animals: his body only takes the shape of metal, so he becomes "
        "a living weapon that moves and fights on its own. A bonus action. 3 uses, back after a rest "
        "(Titan Warhammer and Aegis Tower Shield cost 2).",
        "His weapons: Living Greatsword, Chain Scythe, Storm Spear, Siege Crossbow, Titan Warhammer, Aegis Tower Shield. "
        "Each has its own HP and AC; when a weapon drops to 0 he changes back and the leftover damage carries over.",
        "Trump card: The Moonforged Arsenal. Once per long rest, on top of his uses: a storm of hundreds of weapons "
        "(400 HP, AC 21, 3x3 squares) with Godsplitter, Blade Storm and Thousand Spears.",
        "No spells while he's a weapon.",
        "Every attack he makes, in any form, is +3 to hit. Spell save DC 18.",
    ]),
    "appearance": "Tall and broad for a Starling, with the family's pink antennas (his are tipped with little "
                  "moonsteel caps) and big shiny bug eyes. Burn marks on his hands from the forge. In every weapon "
                  "form the antennas stay on as pink tassels, chains or sparks.",
    "personality": "Gruff, practical and loyal. Talks about weapons the way Zephyra talks about plants. "
                   "Always felt stuck between his big sister the leader and his little sister the favourite.",
    "goals": "Find out what happened to Zephyra. Then make the people who did it face every weapon he can become.",
    "notes": "Important NPC: Zephyra's older brother and Seraphine's younger brother (middle child). Stronger than "
             "Zephyra, weaker than Seraphine. All attacks +3 to hit, spell save DC 18. Weapon Shift is on the Combat "
             "page and the battle map.",
}


def add(conn, campaign_id):
    """Make Orion in this campaign (or refresh him), with his weapon forms. Returns his id."""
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
    wildshape.give_forms(conn, char_id, FORMS, uses=3, label="Weapon Shift", form_word="weapon form", pronoun="he",
                         fx="forge", trump_fx=["Moonforged Arsenal", "bladestorm"])
    return char_id
