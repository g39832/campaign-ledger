"""Orion Moonpetal (2026-12-11, Grayson): Zephyra and Seraphine Moonpetal's brother, the middle child.
A level 17 Druid (Circle of the Moon, 10) / Artificer (Battle Smith, 7). He can't turn into animals at all:
his Wild Shape only works on metal, and only on his arms: he stays himself (his own HP, AC and speed) and his
arms shift into weapons, which gives him that weapon's attacks, melee and ranged (Weapon Shift on the Combat
page and the battle map). His own HP is high (150) since he never gets a beast's HP on top.

Power: stronger than Zephyra (level 15, 108 HP, 2 uses) and weaker than Seraphine (level 20, 163 HP,
unlimited, the Tarrasque). Orion: 3 uses a rest, trump card The Moonforged Arsenal once per long rest;
no spells while his arms are weapons. Like his sisters, every attack he makes in any form is +3 to hit (Grayson's rule for these
NPCs). add() makes him, or refreshes him by name, keeping his id. Each move has its own map look.
"""
import uuid

from . import wildshape
from .db import now_iso

NAME = "Orion Moonpetal"


def _atk(name, damage, condition="", notes="", **extra):
    return dict({"name": name, "bonus": "+3", "damage": damage, "condition": condition, "notes": notes}, **extra)


# Weapon Shift (2026-12-11 Grayson): he stays himself (his own HP, AC and speed); only his arms shift into
# weapons, which swaps in that weapon's attacks: melee and ranged in every shift. 3 uses a rest (the hammer
# and shield arms cost 2); the trump card is on top, once per long rest. ac_bonus: the shield arm raises his AC.
FORMS = [
    {"name": "Blade Arms", "cr": "melee + ranged",
     "look": "both forearms stretch into long moonsteel blades, pink antenna-tassels at the elbows",
     "attacks": [_atk("Arm-Blade Cleave", "3d12+6 slashing", notes="Melee", look="greatsword"),
                 _atk("Sweeping Arc", "2d12+6 slashing", notes="One wide swing with both blades", area="15 ft cone", cooldown=1, look="slash"),
                 _atk("Blade Toss", "2d10+6 slashing", notes="Ranged, range 60 ft · a blade flies off his arm and grows back", look="spear")]},
    {"name": "Chain Arms", "cr": "melee + ranged",
     "look": "his arms unspool into thirty feet of clinking moonsteel chain, a scythe blade on each end",
     "attacks": [_atk("Chain Lash", "2d10+6 slashing", "Grappled", "Reach 20 ft · the chain wraps them up", look="chain"),
                 _atk("Reaping Spin", "3d8+6 slashing", notes="The chains whirl round him", area="10 ft radius, range 0", cooldown=1, look="bladestorm"),
                 _atk("Hook Shot", "2d8+6 piercing", "Prone", "Ranged, range 60 ft · the hook bites and yanks them down", look="chain")]},
    {"name": "Spear Arm", "cr": "melee + ranged",
     "look": "one arm becomes a silver spear crackling with pink lightning",
     "attacks": [_atk("Impaling Thrust", "3d10+6 piercing", notes="Reach 15 ft", look="spear"),
                 _atk("Javelin Throw", "3d8+6 piercing", notes="Ranged, range 120 ft · he throws the spear tip and it grows back", look="spear"),
                 _atk("Thunder Javelin", "6d6 lightning", notes="It hurls itself through everything in a line",
                      area="60 ft line", cooldown=2, look="spear")]},
    {"name": "Crossbow Arm", "cr": "ranged + melee",
     "look": "his forearm folds open into a heavy crossbow that loads itself, the string glowing pink",
     "attacks": [_atk("Ballista Bolt", "3d10+6 piercing", notes="Ranged, range 150 ft", look="arrow"),
                 _atk("Bolt Volley", "4d8+6 piercing", notes="Bolts rain down on an area", area="20 ft radius, range 120",
                      cooldown=2, look="arrow"),
                 _atk("Bayonet Jab", "2d8+6 piercing", notes="Melee · the blade under the crossbow", look="slash")]},
    {"name": "Hammer Arms", "cr": "melee + ranged (2 uses)", "cost": 2,
     "look": "his fists swell into two warhammer heads as big as barrels, moon runes glowing along his arms",
     "attacks": [_atk("Crushing Blow", "4d12+6 bludgeoning", "Prone", "Melee · flattens them", look="hammer"),
                 _atk("Shockwave Slam", "3d8+6 thunder", "Prone", "Both hammers hit the ground and it ripples out round him",
                      area="20 ft radius, range 0", cooldown=2, look="hammer"),
                 _atk("Hurled Hammer", "3d10+6 bludgeoning", notes="Ranged, range 60 ft · the hammer head flies and snaps back", look="hammer")]},
    {"name": "Shield Arm", "cr": "+4 AC, melee + ranged (2 uses)", "cost": 2, "ac_bonus": 4,
     "look": "one arm spreads into a moonsteel tower shield with a crescent moon on its face",
     "attacks": [_atk("Shield Bash", "2d8+6 bludgeoning", "Prone", "Melee", look="hammer"),
                 _atk("Shield Throw", "2d10+6 bludgeoning", notes="Ranged, range 60 ft · it bounces back to his arm", look="hammer"),
                 {"name": "Bulwark", "bonus": "", "damage": "", "condition": "",
                  "notes": "+2 AC to target · an ally next to him hides behind the shield", "cooldown": 1}]},
    # his trump card: once per long rest, on top of his uses. His arms become every weapon at once.
    {"name": "The Moonforged Arsenal", "cr": "trump card, +2 AC", "trump": True, "ac_bonus": 2,
     "look": "hundreds of moonsteel weapons sprout from his arms and back and whirl round him, two antennas of light sparking above",
     "attacks": [_atk("Godsplitter", "6d12+8 slashing", notes="Melee · a giant sword made of all his blades at once", look="greatsword"),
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
    "max_hp": 150, "current_hp": 150, "temp_hp": 0,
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
        "Weapon Shift (his Wild Shape). He can't turn into animals: only his arms change, into weapons. He keeps his own "
        "HP, AC and speed; the weapon gives him its attacks, melee and ranged. A bonus action. 3 uses, back after a rest "
        "(Hammer Arms and Shield Arm cost 2). Changing back is a bonus action too.",
        "His arms: Blade Arms, Chain Arms, Spear Arm, Crossbow Arm, Hammer Arms, Shield Arm (+4 AC while it's out).",
        "Trump card: The Moonforged Arsenal. Once per long rest, on top of his uses: hundreds of weapons sprout from his "
        "arms and whirl round him (+2 AC): Godsplitter, Blade Storm and Thousand Spears.",
        "No spells while his arms are weapons.",
        "Every attack he makes, in any form, is +3 to hit. Spell save DC 18.",
    ]),
    "appearance": "Tall and broad for a Starling, with the family's pink antennas (his are tipped with little "
                  "moonsteel caps) and big shiny bug eyes. Burn marks on his hands from the forge. When his arms "
                  "shift, his antennas spark pink.",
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
    wildshape.give_forms(conn, char_id, FORMS, uses=3, label="Weapon Shift", form_word="weapon arms", pronoun="he",
                         fx="forge", trump_fx=["Moonforged Arsenal", "bladestorm"], keep_body=True)
    return char_id
