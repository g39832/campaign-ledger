"""Casting a spell in a fight, start to finish, on the server.

One request does what the table would do: spend the slot (upcasting adds the
spell's extra dice), drop the caster's old concentration, roll the spell's dice,
then for each target roll to hit against AC or have them roll their save against
the caster's DC, deal the damage (half on a save, changed by resistances and
vulnerabilities), heal, hand out temp HP, and leave the spell's lasting effect:
a condition, AC, a bonus or penalty to rolls (Bless, Bane), advantage, extra
damage, more max HP, damage or healing every turn, and a save each turn to end it.

Every roll is saved to the dice history so the tray animates it, every change is
in the combat log, and HP changes go through apply_hp so Undo HP works.

Effects live on the combatant's conditions list with these extra keys:
    ac, roll_mod, dmg_mod, adv, max_hp     what it changes while it lasts
    ongoing {dice, kind, type, save, dc}   rolled at the start of the bearer's turn
    save {ability, dc}                     rolled at the end of the bearer's turn; success ends it
    source {cast, caster, spell, conc}     which casting put it there
and a caster who concentrates carries a "Concentrating" effect with concentration = cast id.
"""
import json
import re
import uuid

from flask import Blueprint, jsonify, request

from . import dice
from . import fields as F
from . import spell_book
from .auth import current_identity
from .db import claim_op, get_db, now_iso, tx
from .rules import (ABILITIES, ABILITY_NAMES, ability_mod, active_effects, attack_mode, attack_mods, damage_multiplier, derived, effect_mult,
                    roll_mods, save_mode, spell_expression, spell_helps, spell_info, spell_lasts, with_mods)

bp = Blueprint("spells", __name__, url_prefix="/api")

DM = {"role": "dm", "name": "DM"}
SHORT = {a: ABILITY_NAMES[a] for a in ABILITIES}
ORDINAL = {1: "1st", 2: "2nd", 3: "3rd"}


def ordinal(n):
    return ORDINAL.get(n, f"{n}th")


def _char(conn, char_id):
    row = conn.execute("SELECT * FROM characters WHERE id = ?", (char_id,)).fetchone()
    if row is None:
        raise F.NotFound("Character not found")
    return F.decode_row(row, F.CHARACTER)


# ---- dice ------------------------------------------------------------------------

TERM = re.compile(r"([+-]?)\s*(\d*)d(\d+)|([+-]?)\s*(\d+)", re.I)


def scale_dice(text, times):
    """'1d6' x 2 -> '2d6', '1d4+1' x 3 -> '3d4+3' (upcasting: extra dice per slot level)."""
    out = []
    for m in TERM.finditer(text or ""):
        if m.group(3):
            out.append(f"{m.group(1) or '+'}{int(m.group(2) or 1) * times}d{m.group(3)}")
        else:
            out.append(f"{m.group(4) or '+'}{int(m.group(5)) * times}")
    s = "".join(out)
    return s[1:] if s.startswith("+") else s


def resolve(text, mod, name):
    """'1d8+mod' -> '1d8+3'. Raises a readable error when mod is used without a spellcasting ability."""
    expr = spell_expression(text, mod)
    if expr is None:
        raise F.ApiError(f"{name} uses mod — set a spellcasting ability on the Spells tab first")
    return expr.lstrip("+")


def spell_dice(sp, text, mod, slot):
    """The dice to roll for a spell cast with a slot: its dice, plus the upcast dice for
    every level above its own ('8d6' at 5th level with '1d6' upcast -> '8d6+2d6')."""
    expr = resolve(text, mod, sp["name"])
    if sp["upcast"] and slot and slot > sp["level"] > 0:
        expr += "+" + scale_dice(resolve(sp["upcast"], mod, sp["name"]), slot - sp["level"])
    return expr.replace("+-", "-")


class Roller:
    """Rolls for one cast (or one turn's effects) and keeps each roll for the dice history."""

    def __init__(self, ctx, viewer=None):
        self.ctx, self.viewer, self.ids = ctx, viewer or getattr(ctx, "viewer", None) or DM, []

    def roll(self, expr, label, *, mode="normal", crit=False):
        if re.fullmatch(r"-?\d+", expr):  # a flat amount: Heal's 70, Heroism's modifier
            n = int(expr)
            return {"terms": [{"type": "mod", "value": n}], "modifier": n, "total": n, "natural": None,
                    "expression": str(n), "mode": "normal"}
        try:
            return dice.roll(expr, mode=mode, crit=crit)
        except dice.DiceError as e:
            raise F.ApiError(f"{label}: {e}")

    def keep(self, result, label, kind, who, outcome=""):
        from .rolls import save_roll
        if kind in ("damage", "heal"):
            result = dict(result, applied=True)  # the spell already dealt it: the dice history mustn't offer to apply it again
        ids = {"encounter_id": self.ctx.enc["id"], "combatant_id": who["id"],
               "character_id": who["character_id"] if who.get("linked") else None}
        self.ids.append(save_roll(self.ctx.conn, self.viewer, self.ctx.enc["campaign_id"], result, label=label[:120], kind=kind,
                                  subject=who["name"], ids=ids, visibility="dm" if who.get("hidden") else "public",
                                  outcome=outcome[:200]))


# ---- who is casting, and against what --------------------------------------------------

def _prof_for_cr(cr):
    try:
        n = float(eval_cr(cr))
    except (TypeError, ValueError):
        return 2
    return 2 + max(0, int(n) - 1) // 4


def eval_cr(cr):
    s = str(cr or "").strip()
    if "/" in s:
        a, b = s.split("/", 1)
        return int(a) / int(b)
    return float(s) if s else 1


def caster_numbers(ctx, c):
    """{dc, attack, mod} for whoever casts. Characters: from the sheet (None when no
    spellcasting ability is set). Monsters: 'spell save DC 13, +5 to hit' in their stat
    block, otherwise worked out from their best mental ability and CR."""
    if c["linked"]:
        d = derived(_char(ctx.conn, c["character_id"]))
        if not d["spell"]:
            return {"dc": None, "attack": None, "mod": None}
        return {"dc": d["spell"]["dc"], "attack": d["spell"]["attack"], "mod": d["mods"][d["spell"]["ability"]]}
    sb = c["statblock"] or {}
    text = " ".join(str(sb.get(k) or "") for k in ("traits", "spells", "notes", "attacks"))
    mod = max(ability_mod((sb.get("abilities") or {}).get(a, 10)) for a in ("int", "wis", "cha"))
    prof = _prof_for_cr(sb.get("cr"))
    dc = re.search(r"spell save DC\s*(\d+)", text, re.I)
    atk = re.search(r"([+-]\s*\d+)\s*to hit with spell", text, re.I) or re.search(r"spell save DC\s*\d+\s*,\s*([+-]\s*\d+)\s*to hit", text, re.I)
    return {"dc": int(dc.group(1)) if dc else 8 + prof + mod,
            "attack": int(atk.group(1).replace(" ", "")) if atk else prof + mod, "mod": mod}


def save_bonus(ctx, t, ability):
    if t["linked"]:
        return derived(_char(ctx.conn, t["character_id"]))["saves"][ability]
    sb = t["statblock"] or {}
    text = " ".join(str(sb.get(k) or "") for k in ("traits", "notes"))
    m = re.search(r"saving throws?[^\n]*?\b" + ABILITY_NAMES[ability][:3] + r"[a-z]*\.?\s*([+-]\s*\d+)", text, re.I)
    if m:
        return int(m.group(1).replace(" ", ""))
    return ability_mod((sb.get("abilities") or {}).get(ability, 10))


def _grappling(ctx, caster, t):
    """The Grappler feat: the attacker has it on their sheet and the target is Grappled by them."""
    if not caster.get("linked"):
        return False
    feats = str(_char(ctx.conn, caster["character_id"]).get("features") or "")
    if not re.search(r"\bgrappler\b", feats, re.I):
        return False
    return any(str(x.get("name") or "").strip().lower() == "grappled" and (x.get("source") or {}).get("caster") == caster["id"]
               for x in (t.get("conditions") or []) if isinstance(x, dict) and not x.get("expired"))


def _backlash(ctx, roller, sp, caster, t, dc, cast_id):
    """Holy Arsenal's price: the one it lands on saves (Constitution) or is Blinded for a round."""
    made, _total, how = roll_save(roller, t, sp["backlash"], dc, sp["name"])
    if made:
        return f"{SHORT[sp['backlash']]} save {how}: not {sp['backlash_condition'].lower()}"
    cond = {"id": uuid.uuid4().hex[:12], "name": sp["backlash_condition"], "note": sp["name"], "rounds_left": sp["backlash_rounds"],
            "tick": "start", "tick_on": t["id"], "encounter_id": ctx.enc["id"], "auto_expire": True, "expired": False,
            "applied_round": ctx.enc["round"], "source": {"cast": cast_id, "caster": caster["id"], "spell": sp["name"], "conc": False}}
    put_effect(ctx, t, cond)
    return f"{SHORT[sp['backlash']]} save {how}: {sp['backlash_condition']} for {sp['backlash_rounds']} round{'s' if sp['backlash_rounds'] != 1 else ''}"


def _backlash_beside(ctx, roller, sp, caster, t, dc, cast_id):
    """Holy Arsenal: the enemies standing right beside the one it lands on save (Constitution)
    or are Blinded for a round. No battle map: no one can tell who's beside them, so no one."""
    from .maps import attack_fx
    from .movement import foes_in_zone
    near = foes_in_zone(ctx.conn, ctx.enc["id"], t["id"], 1) or []
    if not near:
        return "no enemies beside them"
    bits, hows = [], []
    for fid in near:
        f = ctx.combatant(fid)
        line = _backlash(ctx, roller, sp, caster, f, dc, cast_id)
        bits.append(f"{f['name']} {line}")
        hows.append((fid, "saved" if ": not " in line else "failed"))
    attack_fx(ctx.conn, ctx.enc["id"], t["id"], hows, sp["name"] + " flash", "damage", "radiant", None, "holy")
    return "the flash beside them: " + "; ".join(bits)


def roll_save(roller, t, ability, dc, why):
    """The target rolls a saving throw. Returns (made it, total, text)."""
    mode, reason = save_mode(t["conditions"], ability)
    if mode == "auto_fail":
        return False, None, f"auto-fail, {reason}"
    mods = roll_mods(t["conditions"])
    expr = with_mods("1d20" + _signed(save_bonus(roller.ctx, t, ability)), mods)
    r = roller.roll(expr, why, mode=mode)
    made = r["total"] >= dc
    extra = "".join(f", {n}" for _m, n in mods) + (f", disadvantage: {reason}" if r["mode"] == "disadvantage" else "")
    text = f"{r['total']} vs DC {dc}{extra}"
    roller.keep(r, f"{SHORT[ability]} save — {why}", "save", t, ("Saved" if made else "Failed") + f" (DC {dc})")
    return made, r["total"], text


def _signed(n):
    return "" if not n else (f"+{n}" if n > 0 else str(n))


# ---- which spell -----------------------------------------------------------------------

def spell_from(ctx, caster, data):
    """The spell being cast, normalised: a row on the caster's sheet (spell: index), a
    monster's spell line as the browser read it (spell: {name, dice, ...}), or a spell
    from the book (book: name). A monster line that names a book spell ("Fireball",
    "Hold person DC 13") gets the book's details for anything the line doesn't say."""
    raw, extra = data.get("spell"), {}
    if isinstance(raw, int) and not isinstance(raw, bool) or (isinstance(raw, str) and raw.isdigit()):
        if not caster["linked"]:
            raise F.ApiError("That spell isn't on a character sheet")
        spells = _char(ctx.conn, caster["character_id"]).get("spells") or []
        try:
            row = spells[int(raw)]
        except IndexError:
            raise F.ApiError("That spell isn't on the sheet any more — the sheet may have changed")
        sp = spell_info(row)
        sp["row_index"] = int(raw)
        if sp["dc"]:  # its own DC (a magic item): no spellcasting ability needed
            extra["dc"] = sp["dc"]
        return sp, extra
    if isinstance(raw, dict):
        spec = {k: v for k, v in raw.items() if v not in (None, "")}
        # a drone's echo or copy is already the whole spell: the book mustn't fill its blanks back in
        base = {} if spec.get("copied") or spec.get("relayed") else dict(spell_book.find(spec.get("name")) or {})
        base.update(spec)
        if "attack_bonus" in spec:
            try:
                extra["attack"] = max(-20, min(30, int(spec["attack_bonus"])))
            except (TypeError, ValueError):
                pass
        if "dc" in spec:
            try:
                extra["dc"] = max(1, min(40, int(spec["dc"])))
            except (TypeError, ValueError):
                pass
        return spell_info(base), extra
    if data.get("book"):
        row = spell_book.find(data["book"])
        if row is None:
            raise F.ApiError("That spell isn't in the spell list")
        return spell_info(row), extra
    raise F.ApiError("Pick a spell to cast")


def spend_slot(ctx, caster, sp, slot, free):
    """Spend the spell slot (characters who track slots on their sheet). Returns the
    level it's cast at. Cantrips and free casts don't use a slot."""
    level = sp["level"]
    if not ctx.settings.get("spell_slots", False):
        return level, False  # house rule: no slots, just the spell's cooldown
    if slot not in (None, ""):
        try:
            slot = int(slot)
        except (TypeError, ValueError):
            raise F.ApiError("Slot level must be a number")
        if not level <= slot <= 9:
            raise F.ApiError(f"{sp['name']} is a level {level} spell — cast it with a slot of level {level} or higher")
    else:
        slot = level
    if level == 0:
        return 0, False
    if free or not caster["linked"]:
        return slot, False
    row = ctx.conn.execute("SELECT spell_slots FROM characters WHERE id = ?", (caster["character_id"],)).fetchone()
    slots = json.loads(row["spell_slots"] or "{}")
    if not any(isinstance(v, dict) and (v.get("max") or 0) > 0 for v in slots.values()):
        return slot, False  # this sheet doesn't track slots
    cur = slots.get(str(slot)) or {}
    if (cur.get("max") or 0) - (cur.get("used") or 0) <= 0:
        have = [int(k) for k, v in slots.items() if isinstance(v, dict) and int(k) >= level and (v.get("max") or 0) > (v.get("used") or 0)]
        hint = f" Level {', '.join(map(str, sorted(have)))} slots are left." if have else " No slots that can cast it are left."
        raise F.ApiError(f"{caster['name']} has no level {slot} slots left.{hint}", needs_free=True)
    cur["used"] = (cur.get("used") or 0) + 1
    slots[str(slot)] = cur
    ctx.conn.execute("UPDATE characters SET spell_slots = ?, updated_at = ? WHERE id = ?", (json.dumps(slots), now_iso(), caster["character_id"]))
    return slot, True


# ---- effects ------------------------------------------------------------------------

def effect_for(ctx, sp, caster, cast_id, nums, slot):
    """The lasting effect this spell leaves on whoever it lands on."""
    name = sp["condition"] or sp["name"]
    cond = {"id": uuid.uuid4().hex[:12], "name": name, "note": sp["name"] if name != sp["name"] else "",
            "rounds_left": sp["rounds"], "tick": "start", "tick_on": caster["id"], "encounter_id": ctx.enc["id"],
            "auto_expire": True, "expired": False, "applied_round": ctx.enc["round"],
            "source": {"cast": cast_id, "caster": caster["id"], "spell": sp["name"], "conc": sp["concentration"]}}
    for k in ("ac", "max_hp"):
        if sp[k]:
            cond[k] = sp[k]
    for k in ("roll_mod", "dmg_mod"):
        if sp[k]:
            cond[k] = resolve(sp[k], nums["mod"], sp["name"])
    if sp["adv"]:
        cond["adv"] = sp["adv"]
    if sp.get("resist_all"):
        cond["resist_all"] = True
        cond["note"] = (cond["note"] + " · " if cond["note"] else "") + "resistance to all damage except psychic (half damage)"
    if sp.get("death_ward"):
        cond["death_ward"] = True
        cond["note"] = (cond["note"] + " · " if cond["note"] else "") + "the first time they'd drop to 0 HP, they drop to 1 instead"
    if sp["ongoing"]:
        on = {"dice": resolve(sp["ongoing"], nums["mod"], sp["name"]), "kind": sp["ongoing_kind"],
              "type": sp["ongoing_type"] or sp["damage_type"]}
        if sp["ongoing_save"] and sp["hit"] in ABILITIES and nums["dc"]:
            on.update(save=sp["hit"], dc=nums["dc"], half=sp["save_half"])
        cond["ongoing"] = on
    if sp["repeat_save"] and sp["hit"] in ABILITIES and nums["dc"]:
        cond["save"] = {"ability": sp["hit"], "dc": nums["dc"]}
    if sp["escape"] and nums["dc"]:
        cond["save"] = {"ability": sp["escape"], "dc": nums["dc"]}
        cond["note"] = (cond["note"] + " · " if cond["note"] else "") + f"can't move; {SHORT[sp['escape']]} save DC {nums['dc']} at the end of its turn to break free"
    return cond


def put_effect(ctx, target, cond):
    """Put an effect on someone. Casting the same spell again refreshes it; a different
    source of the same condition (already Prone) is left alone. Returns 'added',
    'refreshed' or 'already'."""
    from .combat import drop_conditions
    t = ctx.combatant(target["id"])
    same = [x for x in t["conditions"] if str(x.get("name", "")).lower() == cond["name"].lower() and not x.get("expired")]
    if same and not any((x.get("source") or {}).get("spell") == cond["source"]["spell"] for x in same):
        return "already"
    how = "added"
    if same:
        drop_conditions(ctx, t, {x["id"] for x in same}, quiet=True)
        t = ctx.combatant(target["id"])
        how = "refreshed"
    v = {"conditions": t["conditions"] + [cond]}
    if cond.get("max_hp"):
        v.update(max_hp=t["max_hp"] + cond["max_hp"], hp=t["hp"] + cond["max_hp"])
    ctx.set_vitals(t, **v)
    return how


def start_concentration(ctx, caster, sp, cast_id):
    from .combat import end_concentration
    end_concentration(ctx, caster["id"], f"now concentrating on {sp['name']}")
    c = ctx.combatant(caster["id"])
    cond = {"id": uuid.uuid4().hex[:12], "name": "Concentrating", "note": sp["name"], "rounds_left": sp["rounds"],
            "tick": "start", "tick_on": caster["id"], "encounter_id": ctx.enc["id"], "auto_expire": True, "expired": False,
            "applied_round": ctx.enc["round"], "concentration": cast_id, "spell": sp["name"]}
    ctx.set_vitals(c, conditions=c["conditions"] + [cond])


def spell_over(ctx, cast_id):
    """Once nobody has any effect from a concentration spell left (they all saved, or
    the effects were removed), the caster isn't concentrating on it any more."""
    if not cast_id:
        return
    everyone = ctx.combatants()
    if any((x.get("source") or {}).get("cast") == cast_id for o in everyone for x in o["conditions"]):
        return
    for o in everyone:
        mark = next((x for x in o["conditions"] if x.get("concentration") == cast_id), None)
        if mark:
            ctx.set_vitals(o, conditions=[x for x in o["conditions"] if x.get("id") != mark["id"]])
            ctx.log("spell", f"{mark.get('spell') or 'The spell'} has ended — {o['name']} is no longer concentrating")


def summon_limit(conn, caster, sp):
    """How many of this creature the caster can have out at once: every spell on their sheet that
    summons it adds its count (Yamato: Phantasmal Force and Echo Knight, one clone each, so two)."""
    from .rules import spell_info
    total, cap = 0, []
    if caster.get("character_id"):
        row = conn.execute("SELECT spells FROM characters WHERE id = ?", (caster["character_id"],)).fetchone()
        for s in json.loads((row and row["spells"]) or "[]"):
            if isinstance(s, dict) and str(s.get("summon") or "").strip().lower() == sp["summon"].strip().lower():
                info = spell_info(s)
                total += info["summon_count"]
                if info["summon_max"]:
                    cap.append(info["summon_max"])  # "at most 3 at once" on any of them wins over the sum
    if sp.get("summon_max"):
        cap.append(sp["summon_max"])
    return max(cap) if cap else max(total, sp["summon_count"])


def summon(ctx, caster, sp, at=None):
    """Bring a creature from the library into the fight on the caster's side (a clone,
    a familiar). It acts right after the caster, and its token goes where the caster picked
    on the map (at: {map_id, x, y}), or next to theirs, on any battle map of this fight.
    While one is still standing, another can't be made (up to the spell's count). Returns a line for the log."""
    from .maps import BLOCKING as _BLOCK, map_dict as _md
    spot = None
    if isinstance(at, dict) and at.get("map_id") is not None:
        try:
            spot = (int(at["map_id"]), int(at["x"]), int(at["y"]))
        except (TypeError, ValueError, KeyError):
            raise F.ApiError("Pick a square on the map for it")
        m = ctx.conn.execute("SELECT * FROM maps WHERE id = ? AND encounter_id = ?", (spot[0], ctx.enc["id"])).fetchone()
        if m is None:
            raise F.ApiError("That map isn't this fight's")
        md = _md(m)
        if not (0 <= spot[1] < md["cols"] and 0 <= spot[2] < md["rows"]):
            raise F.ApiError("That square is off the map")
        if md["terrain"].get(f"{spot[1]},{spot[2]}") in _BLOCK:
            raise F.ApiError("Nobody can stand there — pick an open square")
        from .maps import taken_by
        who = taken_by(ctx.conn, spot[0], -1, 1, spot[1], spot[2], skip_hidden=True)  # the same rule as moving: no stacking
        if who:
            raise F.ApiError(f"{who} is already standing there — pick an empty square")
    from .combat import _instance_names, _next_sort, _resort
    from .maps import BLOCKING, _bump, _open_spots, map_dict
    cr = ctx.conn.execute("SELECT * FROM creatures WHERE lower(name) = lower(?) AND (campaign_id IS NULL OR campaign_id = ?) "
                          "ORDER BY campaign_id IS NULL, id LIMIT 1", (sp["summon"], ctx.enc["campaign_id"])).fetchone()
    if cr is None:
        raise F.ApiError(f"There's no “{sp['summon']}” in the creature library — make it on the Creatures page first")
    standing = [c for c in ctx.combatants() if c.get("follows") == caster["id"] and c["statblock"].get("base_name") == cr["name"]
                and c["status"] not in ("dead", "defeated", "fled")]
    limit = summon_limit(ctx.conn, caster, sp)
    if len(standing) >= limit:
        raise F.ApiError(f"{' and '.join(c['name'] for c in standing)} {'is' if len(standing) == 1 else 'are'} still standing"
                         + (f" — {limit} at a time" if limit > 1 else ""))
    block = F.decode_row(cr, F.CREATURE)
    statblock = {k: block[k] for k in F.CREATURE if k != "name"}
    statblock.update(base_name=cr["name"], follows=caster["id"], summoned_by=caster["name"])
    # the spell can set the summoned one's AC and HP (Phantasmal Killers: AC 10, 1 HP), and a burst when it's destroyed
    ac = sp["summon_ac"] if sp.get("summon_ac") is not None else cr["ac"]
    hp = sp.get("summon_hp") or cr["max_hp"]
    if sp.get("on_death"):
        statblock["on_death"] = dict(sp["on_death"], name=sp["on_death"].get("name") or sp["name"])
    statblock.update(ac=ac, max_hp=hp, from_spell=sp["name"])
    if sp.get("leaves_when_down"):
        statblock["leaves_when_down"] = True
    if sp.get("relay"):
        statblock["relay"] = True  # Steven Voss's drones: echo his spells, copy spells cast near them (app/relay.py)
    side = "enemy" if caster["kind"] == "enemy" else "npc"  # a boss's summons fight on the boss's side
    names = _instance_names(ctx, cr["name"], min(sp["summon_count"], limit - len(standing)))
    new_ids = []
    for n in names:
        cur = ctx.conn.execute(
            """INSERT INTO combatants (uid, encounter_id, creature_id, kind, name, init_mod, init_roll, sort_order, max_hp,
               current_hp, ac, statblock, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (uuid.uuid4().hex, ctx.enc["id"], cr["id"], side, n, cr["initiative_mod"], caster["init_roll"], _next_sort(ctx),
             hp, hp, ac, json.dumps(statblock), now_iso()))
        new_ids.append(cur.lastrowid)
    _resort(ctx)
    # tokens next to the caster on every map of this fight
    for m in ctx.conn.execute("SELECT * FROM maps WHERE encounter_id = ?", (ctx.enc["id"],)).fetchall():
        md = map_dict(m)
        me = ctx.conn.execute("SELECT t.x, t.y FROM map_tokens t LEFT JOIN combatants c ON c.id = t.combatant_id "
                              "WHERE t.map_id = ? AND (t.combatant_id = ? OR (c.character_id IS NOT NULL AND c.character_id = ?) "
                              "OR (t.character_id IS NOT NULL AND t.character_id = ?)) LIMIT 1",
                              (m["id"], caster["id"], caster.get("character_id"), caster.get("character_id"))).fetchone()
        if me is None:
            continue
        taken = {(int(round(r["x"])), int(round(r["y"]))) for r in ctx.conn.execute("SELECT x, y FROM map_tokens WHERE map_id = ?", (m["id"],))}
        taken.add((int(round(me["x"])), int(round(me["y"]))))
        if spot and spot[0] == m["id"]:  # where they picked, then (for more than one) next to it
            spots = [spot[1:]] + _open_spots(md, taken | {spot[1:]}, spot[1], spot[2], len(new_ids) - 1)
        else:
            spots = _open_spots(md, taken, me["x"], me["y"], len(new_ids))
        for cid, (x, y) in zip(new_ids, spots):
            ctx.conn.execute("INSERT INTO map_tokens (uid, map_id, kind, combatant_id, x, y, size, hidden, created_at, updated_at) "
                             "VALUES (?,?,?,?,?,?,1,0,?,?)", (uuid.uuid4().hex, m["id"], side, cid, x, y, now_iso(), now_iso()))
        _bump(ctx.conn, m["id"])
    from .maps import attack_fx
    attack_fx(ctx.conn, ctx.enc["id"], None, [(i, "auto") for i in new_ids], sp["name"], "buff", "", None, "summon")
    return f"{', '.join(names)} {'appears' if len(names) == 1 else 'appear'} and will act right after {caster['name']}"


STEEL_WALLS = 2  # Metal Bend: walls standing at once; a new one pulls the oldest back into the floor (that's how he moves them)


def change_ground(ctx, sp, data, caster=None):
    """Mend Earth and the like: raise solid rock over the squares it covers (not under
    anyone standing there), or mend broken ground back to plain earth. Returns a line for the log."""
    from .maps import MENDABLE, _bump, _cells, map_dict
    row = ctx.conn.execute("SELECT * FROM maps WHERE id = ?", (int(data["map_id"]),)).fetchone()
    if row is None or row["campaign_id"] != ctx.enc["campaign_id"]:
        raise F.ApiError("That map isn't in this campaign")
    m = map_dict(row)
    cells = _cells(data, m)
    terrain, changed = m["terrain"], 0
    if sp["terrain"] == "steel":
        return steel_wall(ctx, m, cells, caster)
    if sp["terrain"] == "rock":
        taken = set()
        for t in ctx.conn.execute("SELECT x, y, size FROM map_tokens WHERE map_id = ? AND kind NOT IN ('marker', 'trap')", (m["id"],)):
            for dx in range(t["size"]):
                for dy in range(t["size"]):
                    taken.add(f"{int(round(t['x'])) + dx},{int(round(t['y'])) + dy}")
        for x, y in cells:
            k = f"{x},{y}"
            if k not in taken and terrain.get(k) != "rock":
                terrain[k] = "rock"
                changed += 1
        what = f"raises solid rock over {changed} square{'s' if changed != 1 else ''}"
    else:
        for x, y in cells:
            k = f"{x},{y}"
            if terrain.get(k) in MENDABLE:
                terrain.pop(k)
                changed += 1
        what = f"mends {changed} square{'s' if changed != 1 else ''} of ground"
    ctx.conn.execute("UPDATE maps SET terrain = ? WHERE id = ?", (json.dumps(terrain), m["id"]))
    _bump(ctx.conn, m["id"])
    return what


def steel_wall(ctx, m, cells, caster):
    """Metal Bend (Steven Voss): a straight steel wall rises over the squares (not under anyone).
    He keeps up to STEEL_WALLS standing; casting it again folds the oldest back down, so he moves
    his walls around the fight by bending new ones. The squares under a wall come back as they were."""
    from .maps import SOLID, _bump
    terrain = m["terrain"]
    taken = set()
    for t in ctx.conn.execute("SELECT x, y, size FROM map_tokens WHERE map_id = ? AND kind NOT IN ('marker', 'trap')", (m["id"],)):
        for dx in range(t["size"]):
            for dy in range(t["size"]):
                taken.add(f"{int(round(t['x'])) + dx},{int(round(t['y'])) + dy}")
    sb = dict(caster["statblock"] or {}) if caster and not caster["linked"] else {}
    walls = [w for w in (sb.get("walls") or []) if isinstance(w, dict)]
    gone = 0
    while len(walls) >= STEEL_WALLS:
        old = walls.pop(0)
        orow = ctx.conn.execute("SELECT * FROM maps WHERE id = ?", (old.get("map"),)).fetchone()
        if orow is None:
            continue
        oterr = terrain if orow["id"] == m["id"] else json.loads(orow["terrain"] or "{}")
        for k, was in (old.get("cells") or {}).items():
            if oterr.get(k) == "bulkhead":
                if was:
                    oterr[k] = was
                else:
                    oterr.pop(k, None)
                gone += 1
        if orow["id"] != m["id"]:
            ctx.conn.execute("UPDATE maps SET terrain = ? WHERE id = ?", (json.dumps(oterr), orow["id"]))
            _bump(ctx.conn, orow["id"])
    made = {}
    for x, y in cells:
        k = f"{x},{y}"
        if k in taken or terrain.get(k) in SOLID:
            continue
        made[k] = terrain.get(k) or ""
        terrain[k] = "bulkhead"
    if made:
        walls.append({"map": m["id"], "cells": made})
    if caster and not caster["linked"]:
        sb["walls"] = walls
        ctx.conn.execute("UPDATE combatants SET statblock = ? WHERE id = ?", (json.dumps(sb), caster["id"]))
    ctx.conn.execute("UPDATE maps SET terrain = ? WHERE id = ?", (json.dumps(terrain), m["id"]))
    _bump(ctx.conn, m["id"])
    n = len(made)
    return (f"bends a steel wall up out of the ground ({n} square{'s' if n != 1 else ''})"
            + (" and folds his oldest wall back down" if gone else ""))


def concentration_check(ctx, c, damage):
    """A concentrating caster took damage: Constitution save, DC 10 or half the damage.
    Dropping to 0 HP ends it outright."""
    from .combat import end_concentration
    mark = next((x for x in active_effects(c["conditions"]) if x.get("concentration")), None)
    if not mark or damage <= 0:
        return
    if c["hp"] == 0:
        end_concentration(ctx, c["id"], "dropped to 0 HP")
        return
    if not ctx.settings.get("auto_concentration", True):
        ctx.log("spell", f"{c['name']} took {damage} damage while concentrating on {mark['spell']} — Constitution save, DC {max(10, damage // 2)}")
        return
    dc = max(10, damage // 2)
    made, total, text = roll_save(Roller(ctx), c, "con", dc, f"concentration on {mark['spell']}")
    if made:
        ctx.log("spell", f"{c['name']} keeps concentrating on {mark['spell']} (Constitution save {text})")
    else:
        end_concentration(ctx, c["id"], f"failed the Constitution save, {text}")


def on_turn(ctx, cid, phase):
    """Effects that happen on the bearer's own turn: damage or healing at the start
    (Moonbeam, Heroism, Regenerate), a save at the end to shake it off (Hold Person)."""
    from .combat import apply_hp, drop_conditions
    try:
        c = ctx.combatant(cid)
    except F.NotFound:
        return
    if c["status"] in ("dead",):
        return
    roller = Roller(ctx)
    for cond in active_effects(c["conditions"]):
        src = (cond.get("source") or {}).get("spell") or cond["name"]
        if phase == "start" and isinstance(cond.get("ongoing"), dict):
            on = cond["ongoing"]
            c = ctx.combatant(cid)
            r = roller.roll(on["dice"], f"{src} on {c['name']}")
            amount, why = max(0, r["total"]), ""
            if on["kind"] == "damage":
                if on.get("save"):
                    made, _t, text = roll_save(roller, c, on["save"], on["dc"], src)
                    if made:
                        amount = amount // 2 if on.get("half", True) else 0
                        why = f" (saved, {text}: {'half' if on.get('half', True) else 'no damage'})"
                    else:
                        why = f" (failed the save, {text})"
                if not c["linked"]:
                    mult, word = damage_multiplier(c["statblock"], on.get("type"))
                    if mult != 1:
                        amount = int(amount * mult)
                        why += f" — {word} {on['type']}"
            roller.keep(r, f"{src} — start of {c['name']}'s turn", "heal" if on["kind"] != "damage" else "damage", c,
                        f"{amount} {'healing' if on['kind'] == 'heal' else 'temp HP' if on['kind'] == 'temp' else (on.get('type') or '') + ' damage'}".replace("  ", " "))
            if on["kind"] == "damage" and amount == 0 and "saved" in why:
                ctx.log("spell", f"{src}: {c['name']} saves at the start of their turn{why.replace('(saved, ', '(').replace(': no damage', '')} — no damage")
                continue
            ctx.log("spell", f"{src}: {c['name']} " + {"damage": f"takes {amount}{' ' + on['type'] if on.get('type') else ''} damage",
                                                         "heal": f"regains {amount} HP", "temp": f"gets {amount} temp HP"}[on["kind"]]
                    + why + " at the start of their turn")
            apply_hp(ctx, cid, {"op": on["kind"] if on["kind"] != "damage" else "damage", "amount": amount, "type": on.get("type") or ""}, src)
        if phase == "end" and isinstance(cond.get("save"), dict):
            c = ctx.combatant(cid)
            if not any(x.get("id") == cond["id"] for x in c["conditions"]):
                continue
            made, _t, text = roll_save(roller, c, cond["save"]["ability"], cond["save"]["dc"], f"end {cond['name']}")
            if made:
                drop_conditions(ctx, c, {cond["id"]}, quiet=True)
                ctx.log("spell", f"{c['name']} shakes off {cond['name']} ({SHORT[cond['save']['ability']]} save {text})")
                spell_over(ctx, (cond.get("source") or {}).get("cast"))
            else:
                ctx.log("spell", f"{c['name']} is still {cond['name']} ({SHORT[cond['save']['ability']]} save {text})")
    return roller.ids


# ---- casting -----------------------------------------------------------------------------

def cast(ctx, caster_id, data, viewer=None):
    """Cast one spell on the chosen targets. Returns what happened, for the screen."""
    from .combat import apply_hp, start_cooldown
    caster = ctx.combatant(int(caster_id))
    sp, extra = spell_from(ctx, caster, data)
    targets = data.get("targets")
    if not isinstance(targets, list) or len(targets) > 50 or not all(isinstance(t, int) and not isinstance(t, bool) for t in targets):
        raise F.ApiError("Choose who the spell is cast on")
    targets = list(dict.fromkeys(targets))
    if sp.get("rewind"):
        raise F.ApiError(f"{sp['name']} is used with its own button, right after a creature ends its turn")
    if sp.get("clone_swap"):
        raise F.ApiError(f"{sp['name']} is used from the player's screen (pick a clone), or drag the tokens on the map")
    if sp.get("technique"):
        raise F.ApiError(f"{sp['name']} is a technique: use it from the Techniques panel")
    if not sp["kind"]:
        raise F.ApiError(f"{sp['name']} is only notes — set what it does (damage, healing, buff or debuff) on the Spells tab")
    if sp.get("self_only"):
        targets = [caster["id"]]  # Totem Spirit: Bear: only ever on the caster
    if sp["zone"]:
        # an area around the caster (Spirit Guardians): whoever's in it now, enemies only
        from .movement import foes_in_zone, zone_half
        inside = foes_in_zone(ctx.conn, ctx.enc["id"], caster["id"], zone_half(sp["area"]))
        if inside is not None:
            targets = inside
        else:  # no battle map: the ones picked, as long as they're on the other side
            targets = [t for t in targets if (ctx.combatant(t)["kind"] == "enemy") != (caster["kind"] == "enemy")]
    elif sp["summon"]:
        if not (sp["dice"] or spell_lasts(sp) or sp["temp_hp"]):
            targets = []  # it only brings the creature in
    elif sp["terrain"]:
        if not data.get("map_id") or not isinstance(data.get("cells"), list):
            raise F.ApiError(f"Aim {sp['name']} on the battle map to choose where it goes")
        if not (sp["dice"] or spell_lasts(sp) or sp["temp_hp"]):
            targets = []  # it only changes the ground
    elif not targets and not sp["concentration"] and not sp["zone"]:
        raise F.ApiError(f"Pick who {sp['name']} is cast on")
    if sp["targets"] and len(targets) > sp["targets"]:
        raise F.ApiError(f"{sp['name']} reaches at most {sp['targets']} {'creature' if sp['targets'] == 1 else 'creatures'}")
    from . import relay
    echoing = bool(data.get("echo"))
    relay.use_copied(ctx, caster, data)  # a spell a drone copied: cast back once
    legendary = bool(data.get("legendary")) and not echoing
    if legendary:  # a boss casting it as a legendary action (Steven Voss: a spell his drones copied)
        from .combat import spend_legendary
        spend_legendary(ctx, caster, sp["name"])
    # in beast form only her real spells are off: a beast attack that leaves a condition (Bite: Prone)
    # is sent here as a move ({..., move: true}) and must still work
    beast_move = isinstance(data.get("spell"), dict) and data["spell"].get("move")
    if caster["linked"] and not data.get("force") and not beast_move:
        from .wildshape import can_cast_shifted, is_shifted, state as ws_state, words as ws_words
        if is_shifted(ctx.conn, caster["character_id"]) and not can_cast_shifted(ctx.conn, caster["character_id"]):
            w = ws_words(ws_state(ctx.conn, caster["character_id"]))
            if (ws_state(ctx.conn, caster["character_id"]).get("active") or {}).get("keep_body"):
                raise F.ApiError(f"{caster['name']} can't cast spells while {w['her']} arms are weapons — change them back first")
            raise F.ApiError(f"{caster['name']} can't cast spells in {w['form_word']} — change {w['her_obj']} back first")
    if sp["per_rest"] and sp["used"] and not data.get("force"):
        raise F.ApiError(f"{sp['name']} has been used — it's back after a long rest")
    if (sp["cooldown"] or sp["per_fight"]) and not data.get("force"):
        from .rules import cooldown_left
        left = cooldown_left(caster["conditions"], sp["name"], ctx.enc["id"])
        if left > 500:
            raise F.ApiError(f"{sp['name']} has been used this fight — it's back in the next fight")
        if left:
            raise F.ApiError(f"{sp['name']} is recharging — ready after {max(1, left - 1)} more of {caster['name']}'s turns")
    if not spell_helps(sp) and caster["id"] in targets:  # nobody attacks themselves (heals and buffs on yourself are fine)
        raise F.ApiError(f"{caster['name']} can't hit themselves with {sp['name']}")
    people = [ctx.combatant(t) for t in targets]
    nums = caster_numbers(ctx, caster)
    nums.update(extra)
    helps = spell_helps(sp)
    rule = ctx.settings.get("roll_to_hit", True)
    lands = ("auto" if helps else "attack" if sp["hit"] == "attack" or (rule and sp["hit"] in ABILITIES and not sp["force_save"])
             else "save" if sp["hit"] else "auto")
    if lands == "save" and not nums["dc"]:
        raise F.ApiError(f"Set {caster['name']}'s spellcasting ability on the Spells tab so the save DC is known")
    attack_bonus = nums["attack"] if nums["attack"] is not None else 0
    if sp["dice"]:
        resolve(sp["dice"], nums["mod"], sp["name"])  # fail early on 'mod' without an ability
    slot, spent = spend_slot(ctx, caster, sp, data.get("slot"), bool(data.get("free")))
    cast_id = uuid.uuid4().hex[:12]
    roller = Roller(ctx, viewer)
    if sp["concentration"] and not echoing:
        start_concentration(ctx, caster, sp, cast_id)

    def amount_expr(text):
        return spell_dice(sp, text, nums["mod"], slot)

    at = f" at {ordinal(slot)} level" if slot and slot > sp["level"] else ""
    by = f"{sp['name']}, {caster['name']}"
    shared = None  # one roll for everyone (area spells, heals); attack spells roll per target
    if sp["dice"] and lands != "attack":
        expr = amount_expr(sp["dice"])
        if sp["kind"] == "damage":
            expr = with_mods(expr, roll_mods(caster["conditions"], "dmg_mod"))
        shared = roller.roll(expr, sp["name"])
        word = "healing" if sp["kind"] == "heal" else ((sp["damage_type"] + " ") if sp["damage_type"] else "") + "damage"
        roller.keep(shared, f"{sp['name']}{at} — {word}", "heal" if sp["kind"] == "heal" else "damage", caster, f"{max(0, shared['total'])} {word}")
    temp = None
    if sp["temp_hp"]:
        temp = roller.roll(amount_expr(sp["temp_hp"]), sp["name"])
        roller.keep(temp, f"{sp['name']}{at} — temp HP", "heal", caster, f"{max(0, temp['total'])} temp HP")

    lines, results = [], []
    melee = bool(re.search(r"\btouch\b|\bmelee\b", sp["notes"], re.I))
    # who's hitting, with what: a reaction to the hit (Deflect Attacks) reads it
    ctx.attack = {"by": caster["id"], "name": sp["name"], "type": sp["damage_type"], "ranged": False if melee else None}
    # an area attack (Wide Slash): ONE attack roll, checked against each one's AC, and one
    # damage roll for everyone it hits (a natural 20 crits them all)
    one_roll = lands == "attack" and bool(sp["area"]) and len(people) > 1
    swing = swing_dmg = None
    if one_roll:
        mods = attack_mods(caster["conditions"])
        swing = roller.roll(with_mods("1d20" + _signed(attack_bonus), mods), sp["name"], mode=attack_mode(caster["conditions"], [], melee)[0])
        roller.keep(swing, f"{sp['name']} attack (everyone in it)", "attack", caster,
                    "Natural 20 — hits them all!" if swing["natural"] == 20 else "Natural 1 — misses them all" if swing["natural"] == 1 else f"{swing['total']} to hit")
        if sp["kind"] == "damage" and sp["dice"]:
            swing_dmg = roller.roll(with_mods(amount_expr(sp["dice"]), roll_mods(caster["conditions"], "dmg_mod")), sp["name"], crit=swing["natural"] == 20)
            word = ((sp["damage_type"] + " ") if sp["damage_type"] else "") + "damage"
            roller.keep(swing_dmg, f"{sp['name']}{at} — {word}" + (" — critical" if swing["natural"] == 20 else ""), "damage", caster,
                        f"{max(0, swing_dmg['total'])} {word} to each one it hits")
    for t in people:
        t = ctx.combatant(t["id"])
        res = {"id": t["id"], "name": t["name"], "how": "auto", "amount": None, "effect": None, "text": ""}
        landed, crit, how, half = True, False, "", False
        if lands == "attack" and one_roll:
            nat = swing["natural"]
            crit = nat == 20
            landed = crit or (nat != 1 and swing["total"] >= t["ac"])
            how = f"{swing['total']} vs AC {t['ac']}" + (", natural 20" if crit else ", natural 1" if nat == 1 else "")
            res.update(how="crit" if crit else "hit" if landed else "miss", roll=swing["total"], vs=t["ac"])
        elif lands == "attack":
            mode, why = attack_mode(caster["conditions"], t["conditions"], melee)
            if _grappling(ctx, caster, t):  # Grappler feat (Moni): advantage on whoever she's holding
                mode, why = ("normal", why + ["Grappler"]) if mode == "disadvantage" else ("advantage", (why if mode == "advantage" else []) + ["Grappler: grappled by you"])
            mods = attack_mods(caster["conditions"])
            r = roller.roll(with_mods("1d20" + _signed(attack_bonus), mods), sp["name"], mode=mode)
            nat = r["natural"]
            crit = nat == 20
            landed = crit or (nat != 1 and r["total"] >= t["ac"])
            how = f"{r['total']} vs AC {t['ac']}" + (", natural 20" if crit else ", natural 1" if nat == 1 else "") \
                + "".join(f", {n}" for _m, n in mods) + (f", {r['mode']}: {', '.join(why)}" if r["mode"] != "normal" else "")
            roller.keep(r, f"{sp['name']} attack on {t['name']}", "attack", caster,
                        "Critical hit!" if crit else "Hit" if landed else "Miss")  # no AC here: players see the dice history
            res.update(how="crit" if crit else "hit" if landed else "miss", roll=r["total"], vs=t["ac"])
        elif lands == "save":
            made, total, how = roll_save(roller, t, sp["hit"], nums["dc"], sp["name"])
            if not made:  # a boss can turn a failed save into a success
                from .combat import use_legendary_resistance
                lr = use_legendary_resistance(ctx, t)
                if lr is not None:
                    made = True
                    how += f" — Legendary Resistance: it succeeds instead ({lr} left)"
            res.update(how="saved" if made else "failed", roll=total, vs=nums["dc"])
            if made:
                landed, half = False, sp["kind"] == "damage" and sp["save_half"]
        parts = []
        if sp["kind"] == "damage" and sp["dice"] and (landed or half):
            if lands == "attack" and one_roll:
                amount = max(0, swing_dmg["total"])
            elif lands == "attack":
                expr = with_mods(amount_expr(sp["dice"]), roll_mods(caster["conditions"], "dmg_mod"))
                d = roller.roll(expr, sp["name"], crit=crit)
                amount = max(0, d["total"])
                word = ((sp["damage_type"] + " ") if sp["damage_type"] else "") + "damage"
                roller.keep(d, f"{sp['name']}{at} — {word}" + (" — critical" if crit else ""), "damage", caster, f"{amount} {word} to {t['name']}")
            else:
                amount = max(0, shared["total"])
            if half:
                amount //= 2
            note = ""
            mult = sp["dmg_mult"] * effect_mult(caster["conditions"])
            if mult > 1:
                amount *= mult
                note = f", ×{mult}" if mult != 2 else ", doubled"
            if not t["linked"]:
                mult, word = damage_multiplier(t["statblock"], sp["damage_type"])
                if mult != 1:
                    amount, note = int(amount * mult), f", {word} {sp['damage_type']}"
            apply_hp(ctx, t["id"], {"op": "damage", "amount": amount, "type": sp["damage_type"]}, by)
            res["amount"] = amount
            parts.append(f"{amount}{' ' + sp['damage_type'] if sp['damage_type'] else ''} damage" + (" (half)" if half else "") + note)
        if sp["kind"] == "heal" and shared is not None:
            amount = max(0, shared["total"])
            apply_hp(ctx, t["id"], {"op": "heal", "amount": amount}, by)
            res["amount"] = amount
            parts.append(f"heals {amount}")
        if temp is not None and landed:
            apply_hp(ctx, t["id"], {"op": "temp", "amount": max(0, temp["total"])}, by)
            parts.append(f"{max(0, temp['total'])} temp HP")
        # an area that keeps hurting (Spirit Guardians, Moonbeam: a save every turn) stays on
        # everyone caught in it, even those who made the first save
        zone = bool(sp["ongoing"] and sp["ongoing_save"])
        if spell_lasts(sp) and (landed or zone) and not sp["zone"]:
            cond = effect_for(ctx, sp, caster, cast_id, nums, slot)
            got = put_effect(ctx, t, cond)
            res["effect"], res["effect_how"] = cond["name"], got
            parts.append({"added": cond["name"], "refreshed": cond["name"] + " (renewed)", "already": f"already {cond['name']}"}[got]
                         + (f" {cond['ac']:+d} AC" if cond.get("ac") and got != "already" else ""))
            if sp.get("backlash") and got != "already" and nums.get("dc"):
                if sp["backlash_on"] == "foes_beside":
                    parts.append(_backlash_beside(ctx, roller, sp, caster, t, nums["dc"], cast_id))
                else:
                    parts.append(_backlash(ctx, roller, sp, caster, t, nums["dc"], cast_id))
        verdict = {"attack": "hit" if landed else "missed", "save": "failed the save" if res["how"] == "failed" else "saved"}.get(lands, "")
        if crit:
            verdict = "CRIT"
        res["text"] = f"{t['name']}" + (f" {verdict}" if verdict else "") + (f" ({how})" if how else "") + (" — " + ", ".join(parts) if parts else "")
        lines.append(res["text"])
        results.append(res)
    ctx.attack = None
    if lands == "attack" and not helps and results:
        from .reactions import note_attack
        note_attack(ctx, caster["id"], [r["id"] for r in results])  # Sentinel: an enemy next to Gnocchi attacked someone else
    if sp["kind"] == "damage" and any((r.get("amount") or 0) > 0 for r in results):
        spend_once(ctx, caster["id"])  # Absorb Elements: its extra dice were on this hit
    if sp["zone"]:
        lines.insert(0, raise_zone(ctx, caster, sp, cast_id, [r["id"] for r in results], nums, slot) + ("" if results else " — no enemies in it right now"))
    if sp["terrain"]:
        lines.insert(0, change_ground(ctx, sp, data, caster))
    if sp["summon"]:
        lines.insert(0, summon(ctx, caster, sp, data.get("at")))
    # relay drones: the caster's own drones cast it again; someone else's drones nearby copy it
    own = list(results)  # the caster's own hits (the map draws the drones' from the drones)
    echoes = relay.echo(ctx, caster, sp, data, nums, results, viewer)
    for e in echoes:
        lines.append(f"{e['caster']} echoes it — " + ("; ".join(t["text"] for t in e["targets"]) or "no one in reach"))
        results.extend(dict(t, text=f"{e['caster']}: {t['text']}", echo=True) for t in e["targets"])
        roller.ids.extend(e["rolls"])
    lines.extend(relay.record_copies(ctx, caster, sp, data, [r["id"] for r in results]))
    if echoing:
        from .maps import attack_fx
        attack_fx(ctx.conn, ctx.enc["id"], caster["id"], [(r["id"], r["how"]) for r in results], sp["name"],
                  "heal" if sp["kind"] == "heal" else "buff" if helps else sp["kind"], sp["damage_type"], None,
                  str(data["spell"].get("look") or "") if isinstance(data.get("spell"), dict) else "")
        ctx.log("spell", f"{caster['name']} echoes {sp['name']}: " + "; ".join(lines))
        return {"cast_id": cast_id, "spell": sp["name"], "caster": caster["name"], "targets": results, "rolls": roller.ids,
                "summary": "; ".join(lines)}
    from .combat import used_a_move
    if not legendary and not data.get("_no_action") and not sp.get("no_action"):  # a legendary action isn't one of its own actions
        used_a_move(ctx, caster["id"], sp["name"])  # (_no_action: a technique spends its one action itself)
    if sp["per_rest"] and caster["linked"] and sp.get("row_index") is not None:
        ch = _char(ctx.conn, caster["character_id"])
        rows = list(ch.get("spells") or [])
        if sp["row_index"] < len(rows) and isinstance(rows[sp["row_index"]], dict):
            spent = min(sp["rest_uses"], sp["spent"] + 1)  # 2 a day: the second use marks it used
            rows[sp["row_index"]] = dict(rows[sp["row_index"]], used=spent >= sp["rest_uses"], spent=spent)
            ctx.conn.execute("UPDATE characters SET spells = ?, updated_at = ? WHERE id = ?", (json.dumps(rows), now_iso(), caster["character_id"]))
    if sp["per_fight"]:
        from .combat import ONCE_PER_FIGHT
        start_cooldown(ctx, caster["id"], sp["name"], ONCE_PER_FIGHT)
    elif sp["cooldown"]:
        # a zone recharges after it goes down: its rounds up, then the cooldown
        start_cooldown(ctx, caster["id"], sp["name"], sp["cooldown"] + (sp["rounds"] or 0 if sp["zone"] else 0))
    slot_word = f" with a level {slot} slot" if spent else at
    move = isinstance(data.get("spell"), dict) and bool(data["spell"].get("move"))  # Grapple: a move, not a spell
    head = f"{caster['name']} {'uses' if move else 'casts'} {sp['name']}{slot_word}" + (" (concentration)" if sp["concentration"] else "")
    ctx.log("spell", head + (": " + "; ".join(lines) if lines else ""))
    from .maps import attack_fx
    attack_fx(ctx.conn, ctx.enc["id"], caster["id"], [(r["id"], r["how"]) for r in own], sp["name"],
              "heal" if sp["kind"] == "heal" else "buff" if helps else sp["kind"], sp["damage_type"],
              (dict(sp["area"], **({"at": data["aim_at"]} if data.get("aim_at") else {})) if sp["area"] else None) if not sp["zone"] else None,
              str(data["spell"].get("look") or "") if isinstance(data.get("spell"), dict) else "")
    return {"cast_id": cast_id, "spell": sp["name"], "kind": sp["kind"], "caster": caster["name"], "slot": slot if sp["level"] else 0,
            "spent": spent, "lands": lands, "targets": results, "summary": head + (": " + "; ".join(lines) if lines else ""),
            "rolls": roller.ids, "concentration": sp["concentration"], "move": move}


def spend_once(ctx, cid):
    """Extra damage that's only for the next hit (Absorb Elements) is used up."""
    from .combat import drop_conditions
    c = ctx.combatant(cid)
    gone = {x["id"] for x in c["conditions"] if isinstance(x, dict) and x.get("once") and x.get("dmg_mod") and not x.get("expired") and x.get("id")}
    if gone:
        names = ", ".join(dict.fromkeys(x["name"] for x in c["conditions"] if x.get("id") in gone))
        drop_conditions(ctx, c, gone, quiet=True)
        ctx.log("condition", f"{c['name']}'s {names} bonus went into that hit")


def raise_zone(ctx, caster, sp, cast_id, hit=(), nums=None, slot=None):
    """Put the zone on the caster: it goes where they go, for its rounds (ending on their turn)."""
    from .movement import zone_half
    c = ctx.combatant(caster["id"])
    rounds = sp["rounds"] or 3
    conds = [x for x in c["conditions"] if not (isinstance(x, dict) and x.get("zone") and x.get("name") == sp["name"])]
    cond = {"id": uuid.uuid4().hex[:12], "name": sp["name"], "zone": {"half": zone_half(sp["area"]), "speed": sp["zone_speed"]},
            "note": f"{(sp['area'] or {}).get('size', 15)} ft around {c['name']}" + (f" · enemies in it move at {'half' if sp['zone_speed'] == 0.5 else str(int(sp['zone_speed'] * 100)) + '%'} speed" if sp["zone_speed"] < 1 else ""),
            "rounds_left": rounds, "tick": "end", "tick_on": c["id"], "encounter_id": ctx.enc["id"], "auto_expire": True,
            "expired": False, "applied_round": ctx.enc["round"], "source": {"cast": cast_id, "caster": c["id"], "spell": sp["name"]}}
    # an enemy who comes into it for the first time gets the same as the ones caught when it rose
    nums = nums or {}
    cond["zone"].update(hit=list(hit), dice=spell_dice(sp, sp["dice"], nums.get("mod"), slot) if sp["dice"] else "",
                        type=sp["damage_type"], save=sp["hit"] if sp["hit"] in ABILITIES else "", dc=nums.get("dc"),
                        save_half=bool(sp["save_half"]), kind=sp["kind"])
    ctx.set_vitals(c, conditions=conds + [cond])
    return f"{sp['name']} rises around {c['name']} for {rounds} round{'s' if rounds != 1 else ''}"


def zone_entries(ctx):
    """After someone moves: any enemy now standing in a zone (Spirit Guardians) for the first
    time makes the save, and takes the damage if they fail (or half, if the spell says so).
    Returns lines for the log."""
    from .combat import apply_hp
    from .maps import attack_fx
    from .movement import _live_map, _token_of, in_zone
    m = _live_map(ctx.conn, ctx.enc["id"])
    if m is None or ctx.enc["status"] != "active":
        return []
    out = []
    for owner in ctx.combatants():
        for z in [x for x in owner["conditions"] if isinstance(x, dict) and x.get("zone") and not x.get("expired")
                  and x.get("encounter_id") in (None, ctx.enc["id"]) and x["zone"].get("kind")]:
            info, ot = z["zone"], _token_of(ctx.conn, m["id"], owner["id"])
            if ot is None:
                continue
            hit, fresh = set(info.get("hit") or []), []
            for t in ctx.combatants():
                if t["id"] == owner["id"] or t["id"] in hit or t["hidden"] or (t["kind"] == "enemy") == (owner["kind"] == "enemy") \
                        or t["status"] in ("dead", "defeated", "fled"):
                    continue
                tt = _token_of(ctx.conn, m["id"], t["id"])
                if tt and in_zone(ot, int(info.get("half", 1)), tt):
                    fresh.append(t)
            if not fresh:
                continue
            roller, hows, lines = Roller(ctx, None), [], []
            for t in fresh:
                landed, half, how = True, False, ""
                if info.get("save") and info.get("dc"):
                    made, _total, how = roll_save(roller, t, info["save"], int(info["dc"]), z["name"])
                    landed, half = not made, made and info.get("save_half")
                text = f"{t['name']} comes into {z['name']}" + (f" — {'saved' if not landed else 'failed the save'} ({how})" if how else "")
                if info.get("dice") and info.get("kind") == "damage" and (landed or half):
                    r = roller.roll(info["dice"], z["name"])
                    amount = max(0, r["total"]) // (2 if half else 1)
                    word = ((info.get("type") or "") + " damage").strip()
                    roller.keep(r, f"{z['name']} — {word}", "damage", owner, f"{amount} {word} to {t['name']}")
                    apply_hp(ctx, t["id"], {"op": "damage", "amount": amount, "type": info.get("type") or ""}, f"{z['name']}, {owner['name']}")
                    text += f", {amount} {word}" + (" (half)" if half else "")
                lines.append(text)
                hows.append((t["id"], "failed" if landed else "saved"))
                hit.add(t["id"])
            info["hit"] = sorted(hit)
            ctx.set_vitals(ctx.combatant(owner["id"]), conditions=[z if x.get("id") == z["id"] else x for x in ctx.combatant(owner["id"])["conditions"]])
            attack_fx(ctx.conn, ctx.enc["id"], owner["id"], hows, z["name"], "damage", info.get("type") or "")
            ctx.log("spell", "; ".join(lines))
            out += lines
    return out


# ---- taking a cast back (a misclick) ------------------------------------------------------
# Right after a cast, its caster (or the DM) can take it back, as long as nothing else has
# happened in the fight since. Kept in memory: it's only for the moment after a misclick.

def _undo_store():
    from flask import current_app
    return current_app.extensions.setdefault("cast_undo", {})


def snapshot(ctx):
    """Everything a cast can change in this fight, to put back."""
    conn, eid = ctx.conn, ctx.enc["id"]
    cbs = [dict(r) for r in conn.execute("SELECT id, current_hp, max_hp, temp_hp, status, conditions, moved, sort_order, character_id, boss_state, reaction, statblock "
                                         "FROM combatants WHERE encounter_id = ?", (eid,))]
    chars = [dict(r) for r in conn.execute("SELECT id, current_hp, max_hp, temp_hp, status, conditions, death_successes, death_failures, spell_slots, spells "
                                           "FROM characters WHERE id IN (SELECT character_id FROM combatants WHERE encounter_id = ? AND character_id IS NOT NULL)", (eid,))]
    maps = [dict(r) for r in conn.execute("SELECT id, terrain FROM maps WHERE encounter_id = ?", (eid,))]
    toks = [dict(r) for r in conn.execute("SELECT t.id, t.x, t.y FROM map_tokens t JOIN maps m ON m.id = t.map_id WHERE m.encounter_id = ?", (eid,))]
    enc = dict(conn.execute("SELECT round, current_id, status FROM encounters WHERE id = ?", (eid,)).fetchone())
    one = lambda sql: conn.execute(sql, (eid,)).fetchone()[0] or 0
    return {"cbs": cbs, "chars": chars, "maps": maps, "toks": toks, "enc": enc,
            "tok": one("SELECT MAX(t.id) FROM map_tokens t JOIN maps m ON m.id = t.map_id WHERE m.encounter_id = ?"),
            "hp": one("SELECT MAX(id) FROM hp_changes WHERE encounter_id = ?"),
            "log": one("SELECT MAX(id) FROM combat_log WHERE encounter_id = ?")}


def _restore_used(conn, char_id, before):
    try:
        old = json.loads(before or "[]")
    except ValueError:
        return
    row = conn.execute("SELECT spells FROM characters WHERE id = ?", (char_id,)).fetchone()
    now = json.loads(row["spells"] or "[]") if row else []
    changed = False
    for i, s in enumerate(now):
        if (isinstance(s, dict) and i < len(old) and isinstance(old[i], dict) and old[i].get("name") == s.get("name")
                and (bool(old[i].get("used")) != bool(s.get("used")) or (old[i].get("spent") or 0) != (s.get("spent") or 0))):
            now[i] = dict(s, used=bool(old[i].get("used")), spent=int(old[i].get("spent") or 0))
            changed = True
    if changed:
        conn.execute("UPDATE characters SET spells = ? WHERE id = ?", (json.dumps(now), char_id))


def remember(ctx, cast_id, snap, out, caster_id, player_id=None):
    import time
    record(ctx, snap)  # the DM's Undo last action can take it back too
    last = ctx.conn.execute("SELECT MAX(id) FROM combat_log WHERE encounter_id = ?", (ctx.enc["id"],)).fetchone()[0] or 0
    store = _undo_store()
    store[cast_id] = {"eid": ctx.enc["id"], "caster": caster_id, "player": player_id, "log": last, "snap": snap,
                      "spell": out.get("spell"), "t": time.time()}
    for k in [k for k, v in store.items() if time.time() - v["t"] > 3600]:
        store.pop(k, None)
    out["undo"] = cast_id


def my_clones(conn, char_id):
    """The summons (Yamato's clones) following this hero in their running fight, still standing:
    their player runs them on their turns. ([combatants], fight row or None)"""
    from .combat import Ctx
    fight = conn.execute("SELECT e.id AS eid, e.current_id, cb.id AS cb_id FROM combatants cb JOIN encounters e ON e.id = cb.encounter_id "
                         "WHERE cb.character_id = ? AND e.status = 'active' ORDER BY e.updated_at DESC LIMIT 1", (char_id,)).fetchone()
    if fight is None:
        return [], None
    return [c for c in Ctx(conn, fight["eid"]).combatants() if c.get("follows") == fight["cb_id"]
            and c["status"] not in ("dead", "defeated", "fled")], fight


def clone_attacks(c):
    """A clone's attacks from its stat block ("Slash 2d8", "Claw +4 to hit 1d6+2"), as the spell
    engine reads them: d20 + bonus against AC, then the damage. Melee: 5 ft unless it says reach."""
    import re
    from . import dice
    out = []
    for line in str((c.get("statblock") or {}).get("attacks") or "").splitlines():
        expr = dice.damage_expression(line)
        if not expr:
            continue
        name = re.split(r"[+\-]?\d", line, maxsplit=1)[0].strip(" :—-") or "Attack"
        hit = re.search(r"([+-]\s*\d+)\s*to\s*hit", line, re.I)
        reach = re.search(r"\breach\s*(\d+)", line, re.I)
        from .rules import DAMAGE_TYPES, parse_area
        save = re.search(r"\b(str|dex|con|int|wis|cha)[a-z]*\s+sav", line, re.I)
        area = parse_area(line) if save else None
        cool = re.search(r"(\d+)[\s-]*(?:turn|round)s?\s+cooldown", line, re.I)
        dtype = next((d for d in DAMAGE_TYPES if d and re.search(rf"\b{d}\b", line, re.I)), "")
        dc = re.search(r"\bDC\s*(\d+)", line, re.I)
        look = re.search(r"\blook\s+([a-z]+)", line, re.I)
        spec = {"name": name, "effect": "damage", "dice": expr, "level": 0, "damage_type": dtype, "hit": "attack",
                "attack_bonus": int(hit.group(1).replace(" ", "")) if hit else 0, "cooldown": int(cool.group(1)) if cool else 0,
                "dmg_mult": 1, "notes": "", "move": True}
        if look:
            spec["look"] = look.group(1).lower()
        if save:  # an area with a save (the Sun Hawk's Flame Strike): everyone in it saves for half
            spec.update(hit=save.group(1).lower(), force_save=True, save_half=True, upcast="", concentration=False)
            spec.pop("attack_bonus")
            if area:
                spec["area"] = f"{area['size']} ft {area['kind']}" + (f", range {area['range']}" if area.get("range") else "")
            if dc:
                spec["dc"] = int(dc.group(1))
        out.append({"index": len(out), "name": name, "damage": expr + (f" {dtype}" if dtype else ""), "bonus": spec.get("attack_bonus", 0),
                    "reach": (area["range"] + area["size"]) if area else int(reach.group(1)) if reach else 5,
                    "area": area and {"kind": area["kind"], "size": area["size"], "range": area.get("range") or 0},
                    "save": save.group(1).lower() if save else "", "cooldown": spec["cooldown"], "spec": spec})
    return out


def take_back(ctx, cast_id, by_name, player_id=None, char_id=None):
    """Put the fight back the way it was before this cast."""
    rec = _undo_store().get(str(cast_id))
    if rec is None or rec["eid"] != ctx.enc["id"]:
        raise F.ApiError("That can't be taken back any more")
    conn, eid = ctx.conn, ctx.enc["id"]
    if player_id is not None:
        mine = conn.execute("SELECT 1 FROM combatants WHERE id = ? AND character_id = ?", (rec["caster"], char_id)).fetchone() \
            or any(c["id"] == rec["caster"] for c in my_clones(conn, char_id)[0])
        if not mine:
            raise F.ApiError("You can only take back your own spells", status=403)
    last = conn.execute("SELECT MAX(id) FROM combat_log WHERE encounter_id = ?", (eid,)).fetchone()[0] or 0
    if last != rec["log"]:
        raise F.ApiError("Too late to take it back — something else has happened in the fight since")
    restore(ctx, rec["snap"])
    ctx.log("spell", f"{by_name} took back {rec['spell']}")
    _undo_store().pop(str(cast_id), None)
    return rec["spell"]


def restore(ctx, snap, keep_log=False):
    """Put the fight back exactly as the snapshot had it (keep_log: the log keeps what happened since)."""
    conn, eid = ctx.conn, ctx.enc["id"]
    keep = {c["id"] for c in snap["cbs"]}
    gone = [r["id"] for r in conn.execute("SELECT id FROM combatants WHERE encounter_id = ?", (eid,)) if r["id"] not in keep]
    for cid in gone:  # a summoned clone goes away again
        conn.execute("DELETE FROM map_tokens WHERE combatant_id = ?", (cid,))
        conn.execute("DELETE FROM combatants WHERE id = ?", (cid,))
    for c in snap["cbs"]:
        conn.execute("UPDATE combatants SET current_hp = ?, max_hp = ?, temp_hp = ?, status = ?, conditions = ?, moved = ?, sort_order = ? WHERE id = ?",
                     (c["current_hp"], c["max_hp"], c["temp_hp"], c["status"], c["conditions"], c["moved"], c["sort_order"], c["id"]))
        if "boss_state" in c:
            conn.execute("UPDATE combatants SET boss_state = ? WHERE id = ?", (c["boss_state"], c["id"]))
        if "reaction" in c:
            conn.execute("UPDATE combatants SET reaction = ?, statblock = ? WHERE id = ?", (c["reaction"], c["statblock"], c["id"]))
    for ch in snap["chars"]:
        conn.execute("UPDATE characters SET current_hp = ?, max_hp = ?, temp_hp = ?, status = ?, conditions = ?, death_successes = ?, "
                     "death_failures = ?, spell_slots = ?, updated_at = ? WHERE id = ?",
                     (ch["current_hp"], ch["max_hp"], ch["temp_hp"], ch["status"], ch["conditions"], ch["death_successes"],
                      ch["death_failures"], ch["spell_slots"], now_iso(), ch["id"]))
        if "spells" in ch:  # a once-a-rest item used by the cast is ready again (only its used mark goes back)
            _restore_used(conn, ch["id"], ch["spells"])
    from .maps import _bump
    for m in snap["maps"]:
        conn.execute("UPDATE maps SET terrain = ? WHERE id = ?", (m["terrain"], m["id"]))
        conn.execute("DELETE FROM map_tokens WHERE map_id = ? AND id > ?", (m["id"], snap["tok"]))
        _bump(conn, m["id"])
    for t in snap.get("toks") or []:
        conn.execute("UPDATE map_tokens SET x = ?, y = ? WHERE id = ?", (t["x"], t["y"], t["id"]))
    if snap.get("enc"):
        e = snap["enc"]
        conn.execute("UPDATE encounters SET round = ?, current_id = ?, status = ? WHERE id = ?", (e["round"], e["current_id"], e["status"], eid))
        ctx.enc.update(e)
    conn.execute("DELETE FROM hp_changes WHERE encounter_id = ? AND id > ?", (eid, snap["hp"]))
    if not keep_log:
        conn.execute("DELETE FROM combat_log WHERE encounter_id = ? AND id > ?", (eid, snap["log"]))


# ---- Undo last action (the DM): every change in a fight keeps the state from just before it

def _history(eid):
    from flask import current_app
    return current_app.extensions.setdefault("fight_undo", {}).setdefault(eid, [])


def record(ctx, snap, label=None):
    """After a change in the fight: remember how it was before, so the DM can undo it."""
    if snap is None:
        return
    row = ctx.conn.execute("SELECT message FROM combat_log WHERE encounter_id = ? AND id > ? ORDER BY id DESC LIMIT 1",
                           (ctx.enc["id"], snap["log"])).fetchone()
    label = (row["message"] if row else None) or label
    if not label:
        return  # nothing worth undoing happened
    h = _history(ctx.enc["id"])
    h.append({"snap": snap, "label": label[:140]})
    del h[:-25]


def last_action(eid):
    h = _history(eid)
    return h[-1]["label"] if h else None


@bp.post("/encounters/<int:eid>/undo-last")
def api_undo_last(eid):
    """The DM's Undo last action: back to just before the most recent change in the fight."""
    from .combat import Ctx, encounter_state
    from .maps import _bump
    h = _history(eid)
    if not h:
        raise F.ApiError("Nothing to undo")
    with tx() as conn:
        ctx = Ctx(conn, eid)
        step = h.pop()
        restore(ctx, step["snap"])
        ctx.log("system", f"The DM undid: {step['label']}")
        conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), eid))
        for m in conn.execute("SELECT id FROM maps WHERE encounter_id = ?", (eid,)).fetchall():
            _bump(conn, m["id"])
    return jsonify(encounter_state(eid) | {"undone": step["label"]})


@bp.post("/encounters/<int:eid>/casts/<cast_id>/undo")
def api_take_back(eid, cast_id):
    from .combat import Ctx, encounter_state
    with tx() as conn:
        ctx = Ctx(conn, eid)
        spell = take_back(ctx, cast_id, "The DM")
        conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), eid))
    return jsonify(encounter_state(eid) | {"taken_back": spell})


def _rolls_for(ids, viewer):
    from .rolls import roll_dict
    if not ids:
        return []
    conn = get_db()
    rows = conn.execute(f"SELECT * FROM rolls WHERE id IN ({','.join('?' * len(ids))}) ORDER BY id", ids).fetchall()
    return [roll_dict(r, viewer) for r in rows]


@bp.post("/encounters/<int:eid>/cast")
def api_cast(eid):
    """The DM casts a spell for a combatant. {caster_id, spell: sheet index | spell line,
    book: name, targets: [combatant ids], slot, free}"""
    from .combat import Ctx, encounter_state
    viewer = current_identity()
    data = request.get_json(silent=True) or {}
    data.pop("_no_action", None)  # only the server's own techniques skip the action
    if data.get("caster_id") is None:
        raise F.ApiError("Who is casting?")
    out = {}
    with tx() as conn:
        ctx = Ctx(conn, eid)
        if claim_op(conn, data.get("op_id")):
            from .movement import check_hero_action
            try:
                caster_id = int(data["caster_id"])
            except (TypeError, ValueError):
                raise F.ApiError("Who is casting?")
            if not spell_from(ctx, ctx.combatant(caster_id), data)[0].get("no_action"):
                check_hero_action(conn, caster_id, "spells")
            snap = snapshot(ctx)
            out = cast(ctx, caster_id, data, viewer)
            remember(ctx, out.get("cast_id") or uuid.uuid4().hex[:12], snap, out, caster_id)
            conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), eid))
            conn.execute("UPDATE campaigns SET updated_at = ? WHERE id = ?", (now_iso(), ctx.enc["campaign_id"]))
    if out:
        out["rolls"] = _rolls_for(out["rolls"], viewer)
    return jsonify(encounter_state(eid) | {"cast": out or None})


@bp.get("/spell-book")
def api_book():
    return jsonify(spell_book.book())
