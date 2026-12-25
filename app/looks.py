"""What a character looks like on the 3D map, worked out from their sheet.

facts() boils a sheet down to a few plain words (a race, a trade, what they carry, what the Appearance box says);
static/js/wardrobe3d.js turns those into a figure. The same sheet always gives the same words, so the same person.
Players see these for everyone on their map, so only what can be SEEN goes in: never notes, stats or free text.
An NPC's class, attacks and bag may be a secret, so for them only the race and Appearance count ("a druid in a
green cloak with a staff"); with nothing written there they are dressed as a villager."""
import json
import re

RACES = [
    ("wolf", r"wolf|lycan|shifter|worgen"), ("starling", r"starling|alien"), ("aasimar", r"aasimar|asmerer|asimar|angel"), ("tiefling", r"tiefling|demon|devil|cambion"),
    ("dragonborn", r"dragon"), ("goblin", r"goblin|bugbear"), ("kobold", r"kobold|lizard"), ("orc", r"\borc|half-?orc"), ("dwarf", r"dwar|duergar"), ("gnome", r"gnome"),
    ("halfling", r"halfling|hobbit"), ("giant", r"goliath|firbolg|giant"), ("cat", r"tabaxi|\bcat|leonin"), ("machine", r"warforged|robot|android|autognome|cyborg"),
    ("elf", r"\belf|elven|\bdrow|eladrin|half-?elf"), ("human", r"\bhuman|person\b"),
]
TRADES = [
    ("barbarian", r"barbarian"), ("bard", r"bard"), ("cleric", r"cleric|priest"), ("druid", r"druid"), ("fighter", r"fighter|warrior|blood ?hunter"), ("monk", r"monk"),
    ("paladin", r"paladin|knight"), ("ranger", r"ranger|hunter"), ("rogue", r"rogue|rouge|thief"), ("sorcerer", r"sorcerer"), ("warlock", r"warlock"), ("wizard", r"wizard|mage"),
    ("artificer", r"artificer|engineer|inventor"),
]
DRESS = [
    ("merchant", r"merchant|trader|shopkeep"), ("noble", r"noble|lord|lady|royal|courtier"), ("guard", r"guard|watchman|soldier"), ("cleric", r"priest|monk's habit|nun\b"),
    ("smith", r"smith"), ("scholar", r"scholar|professor|librarian"), ("sailor", r"sailor|pirate"), ("villager", r"villager|farmer|peasant|commoner|servant|beggar|barkeep|innkeep|cook"),
]
HELD = [
    ("greatsword", r"greatsword|great sword|claymore|zweihander"), ("greataxe", r"great ?axe|battle ?axe"), ("axe", r"\baxe|hatchet"), ("warhammer", r"hammer|maul"), ("mace", r"\bmace|morningstar|flail"),
    ("katana", r"katana|scimitar|sabre|saber|slash\b"), ("dagger", r"dagger|knife|shiv"), ("spear", r"spear|lance|pike|trident|javelin"), ("glaive", r"glaive|halberd"), ("staff", r"staff|crook"),
    ("crossbow", r"crossbow"), ("bow", r"\b(long|short)? ?bow\b"), ("rifle", r"rifle|musket|carbine|shotgun"), ("pistol", r"pistol|revolver|handgun|blaster"), ("wand", r"\bwand|\brod\b"),
    ("sword", r"sword|blade|rapier"), ("shield", r"\bshield\b(?! of)|buckler|aegis"), ("book", r"spellbook|tome|grimoire"), ("club", r"club|cudgel"),
]
WORN = [("plate", r"plate armor|full plate|half plate|breastplate|\bplate\b"), ("mail", r"chain ?mail|chain shirt|ring mail"), ("scale", r"scale mail|splint"), ("leather", r"leather|hide armor|studded")]
COLORS = "black|white|silver|gr[ae]y|blond|blonde|golden|gold|brown|dark|red|ginger|auburn|orange|yellow|green|teal|blue|purple|violet|pink|pale|tan|olive|copper"
MARKS = {
    "tall": r"\btall|tower", "small": r"\bshort(?! (?:\w+ )?(?:hair|beard|cloak|sword|bow|robe|cape))\b|\bsmall|\btiny|petite", "broad": r"broad|muscular|burly|stocky|strong|big\b", "thin": r"\bthin|slim|slender|lean|lanky|skinny|gaunt",
    "stout": r"\bfat|stout|round belly|heavyset|chubby|plump", "old": r"\bold\b|elderly|aged|wrinkl|ancient", "she": r"\bshe\b|\bher\b|woman|female|\bgirl", "beard": r"beard(?!less)", "moustache": r"m(o)?ustache", "scar": r"\bscar",
    "goggles": r"goggles|glasses|spectacles", "hood": r"\bhood", "cloak": r"\bcloak|\bcape", "hat": r"\bhat\b", "horns": r"\bhorn", "scarf": r"scarf", "bald": r"\bbald|shaved head",
}
HAIR = [("braid", r"braid|plait"), ("tail", r"pony ?tail"), ("curls", r"curl"), ("crest", r"mohawk"), ("knot", r"top ?knot|\bbun\b"), ("messy", r"messy|wild|shaggy|untidy|tousled"), ("bob", r"\bbob\b|shoulder.length"),
        ("long", r"long[\w ,-]{0,24}hair|hair[\w ,-]{0,16}long"), ("swept", r"slicked|swept|combed back"), ("buzz", r"buzz|cropped|short[\w ,-]{0,16}hair")]


def _first(table, text):
    """The word whose match comes earliest ("Druid Monk" is a druid)."""
    hits = [(m.start(), i, word) for i, (word, pattern) in enumerate(table) if (m := re.search(pattern, text))]
    return min(hits)[2] if hits else ""


def _list(value):
    if isinstance(value, str):
        try:
            value = json.loads(value or "[]")
        except ValueError:
            return []
    return [str(v.get("name") or "") if isinstance(v, dict) else str(v) for v in value] if isinstance(value, list) else []


def _color(text, thing):
    m = re.search(rf"\b({COLORS})(?:[ -]\w+){{0,2}}? {thing}", text) or re.search(rf"{thing} (?:is|are) (?:\w+ )?({COLORS})\b", text)
    return m.group(1).replace("grey", "gray").replace("blonde", "blond") if m else ""


def facts(row):
    """The words for one character. row: anything with the sheet's columns (missing ones are fine)."""
    get = lambda k: (row[k] if k in row.keys() else None) or ""  # noqa: E731
    words, things = str(get("appearance")).lower(), " | ".join(_list(get("attacks")) + _list(get("equipment"))).lower()
    npc = get("kind") == "npc"
    if npc:
        things = words
    out = {"seed": int(get("id") or 1), "race": (npc and _first(RACES, words)) or _first(RACES, str(get("race")).lower()) or "human"}
    dress = _first(DRESS, words)
    trade = dress or _first(TRADES, words if npc else str(get("class_name")).lower()) or ("villager" if npc else "")
    if trade:
        out["trade"] = trade
    if not dress:
        held = [w for w, p in HELD if re.search(p, things)]
        worn = _first(WORN, things)
        if held:
            out["held"] = held[:3]
        if worn:
            out["worn"] = worn
    marks = [w for w, p in MARKS.items() if re.search(p, words)]
    if marks:
        out["marks"] = marks
    for key, value in {"hair": _first(HAIR, words), "hairColor": _color(words, "(?:hair|braids?|curls|mane|fur)"), "skin": _color(words, "(?:skin|scales)"),
                       "cloak": _color(words, "(?:cloak|cape)"), "clothes": _color(words, "(?:robes?|coat|tunic|clothes|clothing|armou?r|dress|shirt)"), "eyes": _color(words, "eyes?")}.items():
        if value:
            out[key] = value
    return out
