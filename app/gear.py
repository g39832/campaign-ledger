"""Common equipment (SRD 5.1, CC BY 4.0) to add to a sheet, and the armor class worn gear gives."""
import re

from flask import Blueprint, jsonify

from .characters import get_character
from .db import get_db
from .rules import ability_mod

bp = Blueprint("gear", __name__, url_prefix="/api")
ATTRIBUTION = "Equipment from the System Reference Document 5.1 by Wizards of the Coast LLC, CC BY 4.0."

# name: (armor class, how much Dexterity counts, weight)
ARMOR = {"Padded": (11, None, 8), "Leather armor": (11, None, 10), "Studded leather": (12, None, 13), "Hide armor": (12, 2, 12), "Chain shirt": (13, 2, 20),
         "Scale mail": (14, 2, 45), "Breastplate": (14, 2, 20), "Half plate": (15, 2, 40), "Ring mail": (14, 0, 40), "Chain mail": (16, 0, 55),
         "Splint": (17, 0, 60), "Plate": (18, 0, 65)}
# name: (damage, ability, properties, weight)
WEAPONS = {"Club": ("1d4 bludgeoning", "str", "Light", 2), "Dagger": ("1d4 piercing", "fin", "Finesse, light, thrown (20/60)", 1),
           "Greatclub": ("1d8 bludgeoning", "str", "Two-handed", 10), "Handaxe": ("1d6 slashing", "str", "Light, thrown (20/60)", 2),
           "Javelin": ("1d6 piercing", "str", "Thrown (30/120)", 2), "Light hammer": ("1d4 bludgeoning", "str", "Light, thrown (20/60)", 2),
           "Mace": ("1d6 bludgeoning", "str", "", 4), "Quarterstaff": ("1d6 bludgeoning", "str", "Versatile (1d8)", 4), "Spear": ("1d6 piercing", "str", "Thrown (20/60), versatile (1d8)", 3),
           "Light crossbow": ("1d8 piercing", "dex", "Ammunition (80/320), loading, two-handed", 5), "Shortbow": ("1d6 piercing", "dex", "Ammunition (80/320), two-handed", 2),
           "Sling": ("1d4 bludgeoning", "dex", "Ammunition (30/120)", 0), "Battleaxe": ("1d8 slashing", "str", "Versatile (1d10)", 4), "Flail": ("1d8 bludgeoning", "str", "", 2),
           "Glaive": ("1d10 slashing", "str", "Heavy, reach, two-handed", 6), "Greataxe": ("1d12 slashing", "str", "Heavy, two-handed", 7), "Greatsword": ("2d6 slashing", "str", "Heavy, two-handed", 6),
           "Halberd": ("1d10 slashing", "str", "Heavy, reach, two-handed", 6), "Longsword": ("1d8 slashing", "str", "Versatile (1d10)", 3), "Maul": ("2d6 bludgeoning", "str", "Heavy, two-handed", 10),
           "Morningstar": ("1d8 piercing", "str", "", 4), "Rapier": ("1d8 piercing", "fin", "Finesse", 2), "Scimitar": ("1d6 slashing", "fin", "Finesse, light", 3),
           "Shortsword": ("1d6 piercing", "fin", "Finesse, light", 2), "Trident": ("1d6 piercing", "str", "Thrown (20/60), versatile (1d8)", 4), "Warhammer": ("1d8 bludgeoning", "str", "Versatile (1d10)", 2),
           "Whip": ("1d4 slashing", "fin", "Finesse, reach", 3), "Hand crossbow": ("1d6 piercing", "dex", "Ammunition (30/120), light, loading", 3),
           "Heavy crossbow": ("1d10 piercing", "dex", "Ammunition (100/400), heavy, loading, two-handed", 18), "Longbow": ("1d8 piercing", "dex", "Ammunition (150/600), heavy, two-handed", 2)}
GEAR = {"Arrows (20)": 1, "Crossbow bolts (20)": 1.5, "Backpack": 5, "Bedroll": 7, "Blanket": 3, "Candle": 0, "Chain (10 ft)": 10, "Climber's kit": 12, "Crowbar": 5,
        "Grappling hook": 4, "Healer's kit": 3, "Holy symbol": 1, "Ink and pen": 0, "Lamp": 1, "Lantern, hooded": 2, "Lock": 1, "Manacles": 6, "Mess kit": 1, "Mirror, steel": 0.5,
        "Oil (flask)": 1, "Pouch": 1, "Rations (1 day)": 2, "Rope, hempen (50 ft)": 10, "Rope, silk (50 ft)": 5, "Spellbook": 3, "Tent, two-person": 20, "Thieves' tools": 1,
        "Tinderbox": 1, "Torch": 1, "Waterskin": 5, "Whetstone": 1}


def catalog():
    out = [{"group": "Armor", "name": n, "weight": w, "notes": f"AC {ac}" + (" + Dex" if dex is None else f" + Dex (max {dex})" if dex else "")} for n, (ac, dex, w) in ARMOR.items()]
    out.append({"group": "Armor", "name": "Shield", "weight": 6, "notes": "+2 AC"})
    out += [{"group": "Weapons", "name": n, "weight": w, "notes": " · ".join(x for x in (dmg, props) if x), "damage": dmg, "ability": ab, "props": props} for n, (dmg, ab, props, w) in WEAPONS.items()]
    out += [{"group": "Gear", "name": n, "weight": w, "notes": ""} for n, w in GEAR.items()]
    out.append({"group": "Gear", "name": "Potion of healing", "weight": 0.5, "notes": "Action: regain 2d4 + 2 hit points."})
    return out


def worn_ac(char, homebrew=()):
    """AC from the rows ticked as worn: the best armor, plus a shield, plus any magic. Returns the
    number and where it comes from, for a button that fills it in (never changed behind their back)."""
    dex = ability_mod((char.get("abilities") or {}).get("dex", 10))
    table = {n.lower(): (n, ac, cap) for n, (ac, cap, _w) in ARMOR.items()}
    table["leather"], table["hide"] = table["leather armor"], table["hide armor"]
    for hb in homebrew:
        try:
            cap = hb["data"].get("dex_cap")
            table[hb["name"].strip().lower()] = (hb["name"], int(hb["data"].get("ac")), None if cap in (None, "") else int(cap))
        except (TypeError, ValueError):
            continue
    best = (10 + dex, [("No armor", 10), ("Dexterity", dex)])
    shield = None
    for row in char.get("equipment") or []:
        if not isinstance(row, dict) or not row.get("worn"):
            continue
        name = str(row.get("name") or "").strip()
        plus = re.search(r"\+\s*(\d)\b", name)
        bonus = int(plus.group(1)) if plus else 0
        low = re.sub(r"\s*\+\s*\d\b\s*,?", " ", name.lower()).strip(" ,")
        if re.search(r"\bshield\b", low) and low not in table:
            if shield is None or 2 + bonus > shield[1]:
                shield = (name, 2 + bonus)
            continue
        hit = table.get(low) or next((v for k, v in sorted(table.items(), key=lambda kv: -len(kv[0])) if re.search(rf"\b{re.escape(k)}\b", low)), None)
        if hit:
            _n, ac, cap = hit
            d = dex if cap is None else min(dex, cap) if cap else 0
            if ac + bonus + d > best[0] or best[1][0][0] == "No armor":
                best = (ac + bonus + d, [(name, ac + bonus)] + ([("Dexterity", d)] if d else []))
    total, parts = best
    if shield:
        total, parts = total + shield[1], parts + [shield]
    return {"ac": total, "parts": [{"what": w, "ac": n} for w, n in parts]}


@bp.get("/characters/<int:char_id>/worn-ac")
def api_worn(char_id):
    from .homebrew import listing
    ch = get_character(char_id)
    return jsonify(worn_ac(ch, listing(get_db(), ch["campaign_id"], "armor")) | {"now": ch["ac"]})
