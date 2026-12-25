"""Encounters, initiative, HP and conditions.

Player characters and character NPCs in an encounter don't keep their own
copy of HP, AC, conditions or status: those live on the character row, so the
combat screen and the character sheet always show the same numbers. Enemies
keep their own per-instance values on the combatant row, plus a frozen copy of
the creature's stat block taken when they were added.
"""
import json
import random
import re
import uuid

from flask import Blueprint, jsonify, request

from . import fields as F
from .campaigns import get_campaign
from .db import claim_op, get_db, new_uid, now_iso, tx
from .rules import ac_bonus, apply_damage, apply_heal, apply_temp, cooldown_left, derived, initiative_sort_key, knocked_prone, melee_reach, parse_area, parse_cooldown, roll_d20, is_healing, spell_does_something, spell_info

bp = Blueprint("combat", __name__, url_prefix="/api")

LINKED_FIELDS = {"ac", "status", "death_successes", "death_failures"}
AC_NOTE = re.compile(r"([+-]\s*\d+)\s*(?:to\s+)?AC\b", re.I)


def _ac_in(row):
    """A sheet row like 'Shield of faith — +2 ac to target' raises AC: 2. Rows with dice don't count."""
    if str(row.get("damage") or "").strip():
        return 0
    m = AC_NOTE.search(" ".join(str(row.get(k) or "") for k in ("name", "notes", "bonus")))
    return max(-10, min(30, int(m.group(1).replace(" ", "")))) if m else 0
VITAL_KEYS = ("hp", "max_hp", "temp_hp", "status", "death_successes", "death_failures")
ESCAPE_FROM = {"grappled": "str", "restrained": "str"}


def dmg_mult(row):
    """Damage × on a sheet row: Reckless attack doubles its damage on a hit (2). 1 = normal."""
    try:
        return max(1, min(10, int(row.get("dmg_mult") or 1)))
    except (TypeError, ValueError):
        return 1


def stance_mult(row):
    """A row with Damage × and no damage dice is a stance (Reckless): using it doubles
    your own damage for the rest of the turn. Returns the multiplier, or 1."""
    from . import dice
    return dmg_mult(row) if not dice.damage_expression(str(row.get("damage") or "")) else 1


def stance_hit(row):
    """A row with To hit + and no damage dice is a stance too (Gnocchi's Reckless attack: +2): using
    it adds that to every attack roll for the rest of the turn. Returns the bonus, or 0."""
    from . import dice
    if dice.damage_expression(str(row.get("damage") or "")):
        return 0
    try:
        return max(-10, min(10, int(row.get("hit_bonus") or 0)))
    except (TypeError, ValueError):
        return 0


RECKLESS_OPEN = "Reckless (open)"


def is_reckless(row):
    """A Reckless Attack row (by name, or ticked `reckless`): using it leaves the user open."""
    return bool(row.get("reckless")) or "reckless" in str(row.get("name") or "").lower()


def attack_cast(a, d):
    """A sheet attack that leaves a condition on a hit (Grapple: damage and Grappled) is
    used like a spell, so the hit, the damage and the condition all happen at once.
    The escape DC for a grapple is 8 + proficiency + Strength or Dexterity."""
    from . import dice
    from .rules import DAMAGE_TYPES
    cond = str(a.get("condition") or "").strip()[:60]
    mult = dmg_mult(a) if stance_mult(a) == 1 else 1
    if not cond and mult == 1:
        return None
    text = str(a.get("damage") or "")
    expr = dice.damage_expression(text) or ""
    bonus = dice.attack_bonus(str(a.get("bonus") or ""))
    escape = ESCAPE_FROM.get(cond.lower(), "")
    out = {"name": (a.get("name") or "Attack").strip() or "Attack", "effect": "damage" if expr else "debuff", "dice": expr, "dmg_mult": mult,
           "damage_type": next((t for t in DAMAGE_TYPES if re.search(rf"\b{t}\b", text, re.I)), ""), "hit": "attack",
           "attack_bonus": bonus or 0, "condition": cond, "level": 0, "notes": str(a.get("notes") or "")[:300],
           "cooldown": parse_cooldown(a), "escape": escape, "move": True}
    if escape:
        out["dc"] = 8 + d["prof"] + max(d["mods"]["str"], d["mods"]["dex"])
    return out
rng = random.SystemRandom()


# ---- reading ----------------------------------------------------------------

def _combatant_rows(conn, enc_id):
    return conn.execute(
        """SELECT c.*, ch.name AS ch_name, ch.current_hp AS ch_hp, ch.max_hp AS ch_max, ch.temp_hp AS ch_temp,
                  ch.ac AS ch_ac, ch.status AS ch_status, ch.conditions AS ch_conditions,
                  ch.death_successes AS ch_ds, ch.death_failures AS ch_df, ch.portrait AS ch_portrait,
                  ch.class_name AS ch_class, ch.level AS ch_level, ch.exhaustion AS ch_exhaustion,
                  ch.attacks AS ch_attacks, ch.abilities AS ch_abilities, ch.level AS ch_lvl, ch.prof_override AS ch_prof,
                  cr.portrait AS cr_portrait, cr.boss AS cr_boss, cr.legendary AS cr_legendary, cr.legendary_per_round AS cr_lpr,
                  cr.phase2 AS cr_phase2, cr.has_phase2 AS cr_has_phase2, cr.legendary_resistance AS cr_lr,
                  cr.tagline AS cr_tagline, cr.loot AS cr_loot
           FROM combatants c LEFT JOIN characters ch ON ch.id = c.character_id LEFT JOIN creatures cr ON cr.id = c.creature_id
           WHERE c.encounter_id = ? ORDER BY c.sort_order, c.id""",
        (enc_id,),
    ).fetchall()


def _combatant_dict(r):
    linked = r["character_id"] is not None and r["ch_name"] is not None
    d = {
        "id": r["id"], "kind": r["kind"], "character_id": r["character_id"], "creature_id": r["creature_id"],
        "linked": linked, "init_roll": r["init_roll"], "init_mod": r["init_mod"], "sort_order": r["sort_order"],
        "notes": r["notes"], "statblock": json.loads(r["statblock"] or "{}"), "hidden": bool(r["hidden"]),
    }
    d["follows"] = d["statblock"].get("follows")
    if linked:
        d.update(name=r["ch_name"], hp=r["ch_hp"], max_hp=r["ch_max"], temp_hp=r["ch_temp"], ac=r["ch_ac"],
                 status=r["ch_status"], conditions=json.loads(r["ch_conditions"]),
                 death_successes=r["ch_ds"], death_failures=r["ch_df"], portrait=r["ch_portrait"],
                 subtitle=" ".join(x for x in (r["ch_class"] or "", f"{r['ch_level']}" if r["ch_class"] else "") if x),
                 exhaustion=r["ch_exhaustion"],
                 # Attack names (in sheet order) so combat can offer the sheet's Hit / Dmg rolls.
                 attacks=[{"name": (a.get("name") or "Attack").strip() or "Attack", "has_hit": bool(str(a.get("bonus") or "").strip()),
                           "has_dmg": bool(str(a.get("damage") or "").strip()), "heal": is_healing(a),
                           "notes": str(a.get("notes") or "").strip()[:300], "ac": _ac_in(a),
                           "area": parse_area(a.get("area")) or parse_area(a.get("notes")), "cooldown": parse_cooldown(a),
                           "condition": str(a.get("condition") or "").strip()[:60], "extra_moves": extra_moves(a), "dmg_mult": dmg_mult(a), "stance": stance_mult(a), "stance_hit": stance_hit(a),
                           "reach": melee_reach(a), "look": str(a.get("look") or "")[:20],
                           "cast": attack_cast(a, derived({"abilities": json.loads(r["ch_abilities"] or "{}"), "level": r["ch_lvl"], "prof_override": r["ch_prof"]}))}
                          for a in json.loads(r["ch_attacks"] or "[]") if isinstance(a, dict)])
    else:
        d.update(name=r["name"], hp=r["current_hp"], max_hp=r["max_hp"], temp_hp=r["temp_hp"], ac=r["ac"],
                 status=r["status"], conditions=json.loads(r["conditions"]), death_successes=0,
                 death_failures=0, portrait=r["cr_portrait"], subtitle=d["statblock"].get("creature_type", ""), exhaustion=0)
    d["boss"] = None if linked else boss_info(d, r)
    # "ac" is what attacks are checked against: the saved AC plus temporary effects.
    # Editing AC changes "ac_base", the saved value.
    d["ac_base"] = d["ac"]
    d["ac_bonus"] = ac_bonus(d["conditions"])
    d["ac"] = (d["ac"] or 0) + d["ac_bonus"]
    return d


def boss_info(d, r):
    """A boss's extras in the fight, or None: its legendary actions (left this round), phase 2
    (if it has one, on from half HP) and legendary resistance (left this fight). The fight's own copy of
    the stat block wins; anything it doesn't have comes from the library creature."""
    sb = d["statblock"]
    keys = r.keys()

    def pick(k, col, dflt):
        if sb.get(k) not in (None, ""):
            return sb[k]
        return r[col] if col in keys and r[col] not in (None, "") else dflt
    if not (sb.get("boss") or ("cr_boss" in keys and r["cr_boss"])):
        return None
    try:
        moved = json.loads(r["moved"] or "{}") if r["moved"] else {}
    except ValueError:
        moved = {}
    state = json.loads(r["boss_state"] or "{}") if "boss_state" in keys and r["boss_state"] else {}
    per = int(pick("legendary_per_round", "cr_lpr", 3) or 0)
    lr = int(pick("legendary_resistance", "cr_lr", 0) or 0)
    phase2 = str(pick("phase2", "cr_phase2", "") or "")
    has_phase2 = bool(pick("has_phase2", "cr_has_phase2", False))
    hp, mx = d["hp"] or 0, d["max_hp"] or 0
    return {"legendary": str(pick("legendary", "cr_legendary", "") or ""), "per_round": per,
            "left": max(0, per - int(moved.get("legendary") or 0)), "phase2": phase2, "has_phase2": has_phase2,
            "tagline": str(pick("tagline", "cr_tagline", "") or ""), "has_loot": bool(str(pick("loot", "cr_loot", "") or "").strip()),
            "phase": 2 if has_phase2 and mx and 0 < hp * 2 <= mx else 1, "lr": lr, "lr_left": max(0, lr - int(state.get("lr_used") or 0))}


def use_legendary_resistance(ctx, t):
    """A boss failed a save: it uses legendary resistance if it has any left (and it's on).
    Returns how many are left after, or None when it couldn't."""
    b = t.get("boss")
    if not b or b["lr_left"] <= 0:
        return None
    row = ctx.conn.execute("SELECT boss_state FROM combatants WHERE id = ?", (t["id"],)).fetchone()
    state = json.loads(row["boss_state"] or "{}")
    state["lr_used"] = int(state.get("lr_used") or 0) + 1
    ctx.conn.execute("UPDATE combatants SET boss_state = ? WHERE id = ?", (json.dumps(state), t["id"]))
    left = b["lr_left"] - 1
    b["lr_left"] = left
    ctx.log("condition", f"{t['name']} uses Legendary Resistance and succeeds instead ({left} left)")
    return left


def _encounter_row(conn, enc_id):
    row = conn.execute("SELECT * FROM encounters WHERE id = ?", (enc_id,)).fetchone()
    if row is None:
        raise F.NotFound("Encounter not found")
    return row


def _add_spells(conn, c):
    """Spells that do something (damage, healing, an effect) plus the caster's save DC
    and spell attack, so combat can offer them next to weapon attacks."""
    row = conn.execute("SELECT * FROM characters WHERE id = ?", (c["character_id"],)).fetchone()
    ch = F.decode_row(row, F.CHARACTER)
    spell = derived(ch)["spell"]
    c["spellcasting"] = {"dc": spell["dc"], "attack": spell["attack"]} if spell else None
    from .aura import is_on
    from .wildshape import info as ws_info
    c["wild_shape"] = ws_info(conn, c["character_id"])
    shifted = bool(c["wild_shape"] and c["wild_shape"]["active"])
    if shifted:  # level 18+ (Beast Spells): she casts in beast form too
        from .wildshape import can_cast_shifted
        shifted = not can_cast_shifted(conn, c["character_id"])
    c["spells"] = [] if shifted else [dict(spell_info(s), index=i) for i, s in enumerate(ch.get("spells") or [])
                                      if spell_does_something(spell_info(s))]  # no spells in beast form
    for s in c["spells"]:
        s["aura_on"] = s["aura"] and is_on(ch, s["name"])
    c["spell_slots"] = {k: v for k, v in (ch.get("spell_slots") or {}).items() if isinstance(v, dict) and (v.get("max") or 0) > 0} \
        if slots_used(ch["campaign_id"]) else {}
    c["parry"] = parry_state(conn, c, ch)
    from .yamato import state as technique_state
    c["techniques"] = technique_state(conn, c.get("encounter_id") or _enc_of_combatant(c["id"]), c["id"], ch)


def _add_turn_info(conn, enc_id, combatants):
    """Everyone's reaction (ready or used, and what they can answer right now), and for whoever's
    turn it is, the actions and movement they have left."""
    from .movement import actions, turn_info
    from .reactions import info as reaction_info
    ctx = Ctx(conn, enc_id)
    for c in combatants:
        ch = F.decode_row(conn.execute("SELECT * FROM characters WHERE id = ?", (c["character_id"],)).fetchone(), F.CHARACTER) if c["linked"] else None
        c["reaction"] = reaction_info(ctx, c, ch)
        c["actions"] = actions(conn, c["id"]) if ctx.enc["status"] == "active" and ctx.enc["current_id"] == c["id"] else None
        t = turn_info(conn, c["id"]) if c["actions"] else None
        c["move"] = {k: t[k] for k in ("speed", "left", "budget", "dash", "held")} if t else None
        if ch:
            c["surges"] = [{"index": i, "name": (str(s.get("name") or "").strip() or "Action Surge"), "extra_moves": extra_moves(s),
                            "cooldown": spell_info(s)["cooldown"]} for i, s in enumerate(ch.get("spells") or [])
                           if isinstance(s, dict) and extra_moves(s)]


def slots_used(campaign_id):
    """Whether this table uses spell slots (house rule: off, spells only have cooldowns)."""
    return bool(get_campaign(campaign_id)["settings"]["combat"].get("spell_slots", False))


def encounter_state(enc_id, conn=None, log_limit=400):
    conn = conn or get_db()
    enc = dict(_encounter_row(conn, enc_id))
    combatants = [_combatant_dict(r) for r in _combatant_rows(conn, enc_id)]
    for c in combatants:
        if c["linked"]:
            _add_spells(conn, c)
    _add_turn_info(conn, enc_id, combatants)
    if enc["status"] == "active" and any(c["linked"] for c in combatants):
        from .rewind import offer
        rctx = Ctx(conn, enc_id)
        for c in combatants:
            if c["linked"]:
                c["rewind"] = offer(rctx, c, dm=True)  # Time Reversal (Lux's ring)
    log = [dict(r) for r in conn.execute(
        "SELECT * FROM (SELECT * FROM combat_log WHERE encounter_id = ? ORDER BY id DESC LIMIT ?) ORDER BY id",
        (enc_id, log_limit),
    ).fetchall()]
    total_log = conn.execute("SELECT COUNT(*) FROM combat_log WHERE encounter_id = ?", (enc_id,)).fetchone()[0]
    undo = conn.execute(
        "SELECT id, label FROM hp_changes WHERE encounter_id = ? AND undone = 0 ORDER BY id DESC LIMIT 1",
        (enc_id,),
    ).fetchone()
    settings = get_campaign(enc["campaign_id"])["settings"]["combat"]
    return {
        "encounter": enc,
        "combatants": combatants,
        "log": log,
        "log_total": total_log,
        "undo": dict(undo) if undo else None,
        "undo_last": _last_action(enc_id),
        "settings": settings,
    }


def _last_action(enc_id):
    from .spells import last_action
    return last_action(enc_id)


def list_encounters(campaign_id):
    rows = get_db().execute(
        """SELECT e.*, (SELECT COUNT(*) FROM combatants WHERE encounter_id = e.id) AS combatant_count,
                  (SELECT COUNT(*) FROM combatants WHERE encounter_id = e.id AND kind = 'enemy') AS enemy_count
           FROM encounters e WHERE campaign_id = ?
           ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'planning' THEN 1 ELSE 2 END, e.updated_at DESC""",
        (campaign_id,),
    ).fetchall()
    return [dict(r) for r in rows]


# ---- writing helpers ----------------------------------------------------------

class Ctx:
    """Everything a mutation needs: the connection, the encounter row and
    a helper to write log lines stamped with the current round and turn."""

    def __init__(self, conn, enc_id, viewer=None):
        self.conn = conn
        self.viewer = viewer  # who rolls the dice an effect makes (None: the DM)
        self.enc = dict(_encounter_row(conn, enc_id))
        self.settings = get_campaign(self.enc["campaign_id"])["settings"]["combat"]

    def combatants(self):
        return [_combatant_dict(r) for r in _combatant_rows(self.conn, self.enc["id"])]

    def combatant(self, cid):
        for c in self.combatants():
            if c["id"] == cid:
                return c
        raise F.NotFound("That combatant isn't in this encounter")

    def current_name(self):
        if not self.enc["current_id"]:
            return ""
        row = self.conn.execute(
            "SELECT COALESCE(ch.name, c.name) FROM combatants c LEFT JOIN characters ch ON ch.id = c.character_id "
            "WHERE c.id = ?", (self.enc["current_id"],)).fetchone()
        return row[0] if row else ""

    def log(self, kind, message):
        self.conn.execute(
            "INSERT INTO combat_log (encounter_id, round, turn_name, kind, message, created_at) VALUES (?,?,?,?,?,?)",
            (self.enc["id"], self.enc["round"], self.current_name(), kind, message, now_iso()),
        )

    def save_enc(self, **fields):
        self.enc.update(fields)
        sets = ", ".join(f"{k} = ?" for k in fields)
        self.conn.execute(f"UPDATE encounters SET {sets} WHERE id = ?", list(fields.values()) + [self.enc["id"]])

    def set_vitals(self, c, **v):
        """Write vitals to the character (linked) or the combatant (enemy)."""
        if c["linked"]:
            m = {"hp": "current_hp", "max_hp": "max_hp", "temp_hp": "temp_hp", "status": "status",
                 "conditions": "conditions", "death_successes": "death_successes",
                 "death_failures": "death_failures", "ac": "ac"}
            table, key = "characters", c["character_id"]
            v = {m[k]: val for k, val in v.items()}
            v["updated_at"] = now_iso()
        else:
            m = {"hp": "current_hp", "max_hp": "max_hp", "temp_hp": "temp_hp", "status": "status",
                 "conditions": "conditions", "ac": "ac"}
            table, key = "combatants", c["id"]
            v = {m[k]: val for k, val in v.items() if k in m}
        if "conditions" in v:
            v["conditions"] = json.dumps(v["conditions"])
        if v:
            sets = ", ".join(f"{k} = ?" for k in v)
            self.conn.execute(f"UPDATE {table} SET {sets} WHERE id = ?", list(v.values()) + [key])
        if c["linked"]:
            # Other open encounters with this character should refresh too.
            self.conn.execute(
                "UPDATE encounters SET rev = rev + 1 WHERE status != 'ended' AND id != ? AND id IN "
                "(SELECT encounter_id FROM combatants WHERE character_id = ?)",
                (self.enc["id"], c["character_id"]))


def mutate(enc_id, fn, op_id=None):
    with tx() as conn:
        ctx = Ctx(conn, enc_id)
        if claim_op(conn, op_id):
            from .spells import record, snapshot
            snap = snapshot(ctx)
            fn(ctx)
            record(ctx, snap)
            conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), enc_id))
            conn.execute("UPDATE campaigns SET updated_at = ? WHERE id = ?", (now_iso(), ctx.enc["campaign_id"]))
    return jsonify(encounter_state(enc_id))


def _body():
    return request.get_json(silent=True) or {}


def _enc_of_combatant(cid):
    row = get_db().execute("SELECT encounter_id FROM combatants WHERE id = ?", (cid,)).fetchone()
    if row is None:
        raise F.NotFound("Combatant not found")
    return row["encounter_id"]


def _int(data, key, lo=None, hi=None, default=None):
    v = data.get(key, default)
    if v is None or v == "":
        if default is not None:
            return default
        raise F.ApiError(f"{key} is required")
    try:
        v = int(v)
    except (TypeError, ValueError):
        raise F.ApiError(f"{key} must be a whole number")
    if lo is not None and v < lo or hi is not None and v > hi:
        raise F.ApiError(f"{key} must be between {lo} and {hi}")
    return v


# ---- encounter lifecycle ----------------------------------------------------

@bp.get("/campaigns/<int:cid>/encounters")
def api_list(cid):
    return jsonify({"encounters": list_encounters(cid)})


@bp.post("/campaigns/<int:cid>/encounters")
def api_create(cid):
    data = _body()
    get_campaign(cid)
    values = F.validate_new(F.ENCOUNTER, {k: data[k] for k in ("name", "location", "notes") if k in data})
    if not values.get("name", "").strip():
        raise F.ApiError("Name the encounter")
    ts = now_iso()
    with tx() as conn:
        eid = F.insert(conn, "encounters", F.ENCOUNTER, values,
                       {"uid": new_uid(), "campaign_id": cid, "created_at": ts, "updated_at": ts})
        conn.execute(
            "INSERT INTO combat_log (encounter_id, round, kind, message, created_at) VALUES (?, 0, 'system', ?, ?)",
            (eid, f"Encounter “{values['name']}” created", ts))
    return jsonify(encounter_state(eid)), 201


@bp.get("/encounters/<int:eid>")
def api_get(eid):
    return jsonify(encounter_state(eid))


@bp.get("/encounters/<int:eid>/rev")
def api_rev(eid):
    row = _encounter_row(get_db(), eid)
    return jsonify({"rev": row["rev"]})


@bp.patch("/encounters/<int:eid>")
def api_patch(eid):
    changes = _body().get("changes")

    def fn(ctx):
        if isinstance(changes, dict) and "name" in changes and not str(changes["name"].get("to", "")).strip():
            raise F.ApiError("Name can't be empty")
        F.cas_patch(ctx.conn, "encounters", F.ENCOUNTER, eid, changes)
    return mutate(eid, fn)


def delete_encounter(conn, eid):
    """Remove a prepared or finished fight from the history: its combatants and log go with
    it. Its battle map stays (terrain, heroes and all) without the fight's monsters; dice rolls stay."""
    enc = _encounter_row(conn, eid)
    if enc["status"] == "active":
        raise F.ApiError("That fight is still running — end it first, then delete it")
    maps = [r["id"] for r in conn.execute("SELECT id FROM maps WHERE encounter_id = ?", (eid,))]
    # heroes stay on the map as themselves; the fight's monsters go with it
    conn.execute("UPDATE map_tokens SET character_id = (SELECT character_id FROM combatants WHERE id = map_tokens.combatant_id) "
                 "WHERE character_id IS NULL AND combatant_id IN (SELECT id FROM combatants WHERE encounter_id = ? AND character_id IS NOT NULL)", (eid,))
    conn.execute("DELETE FROM map_tokens WHERE character_id IS NULL AND combatant_id IN (SELECT id FROM combatants WHERE encounter_id = ?)", (eid,))
    conn.execute("DELETE FROM journal_links WHERE target_type = 'encounter' AND target_id = ?", (eid,))
    conn.execute("DELETE FROM encounters WHERE id = ?", (eid,))
    from .maps import _bump
    for mid in maps:
        _bump(conn, mid)
    return enc


@bp.delete("/encounters/<int:eid>")
def api_delete(eid):
    with tx() as conn:
        delete_encounter(conn, eid)
    return jsonify({"deleted": eid})


@bp.delete("/campaigns/<int:cid>/encounters/finished")
def api_delete_finished(cid):
    """Clear every finished fight out of the history at once."""
    with tx() as conn:
        ids = [r["id"] for r in conn.execute("SELECT id FROM encounters WHERE campaign_id = ? AND status = 'ended'", (cid,))]
        for eid in ids:
            delete_encounter(conn, eid)
    return jsonify({"deleted": ids})


def _first_eligible(ctx, order):
    skip = set(ctx.settings["skip_statuses"])
    for c in order:
        if c["status"] not in skip and not (c.get("statblock") or {}).get("no_turn"):
            return c
    return order[0] if order else None


def roll_missing_initiative(ctx):
    """d20 + modifier for everyone without an initiative yet, then sorted. Returns the log lines."""
    rolled = []
    for c in ctx.combatants():
        if c["init_roll"] is not None:
            continue
        d20 = roll_d20(rng)
        total = d20 + c["init_mod"]
        ctx.conn.execute("UPDATE combatants SET init_roll = ? WHERE id = ?", (total, c["id"]))
        rolled.append(f"{c['name']} {total} (d20 {d20} {'+' if c['init_mod'] >= 0 else '−'} {abs(c['init_mod'])})")
    if rolled:
        ctx.log("initiative", "Rolled initiative: " + "; ".join(rolled))
    _resort(ctx)
    return rolled


def start_fight(ctx):
    """Round 1: whoever's first in the order takes their turn."""
    if ctx.enc["status"] == "active":
        raise F.ApiError("This encounter is already running")
    order = ctx.combatants()
    if not order:
        raise F.ApiError("Add combatants before starting")
    if ctx.settings["auto_sort"]:
        _resort(ctx)
        order = ctx.combatants()
    first = _first_eligible(ctx, order)
    from .reactions import reset_all
    reset_all(ctx.conn, ctx.enc["id"])
    ctx.save_enc(status="active", round=1, current_id=first["id"], started_at=now_iso(), ended_at=None)
    ctx.log("system", "Combat begins — round 1")
    ctx.log("turn", f"{first['name']}'s turn")
    _tick(ctx, first["id"], "start")
    on_turn(ctx, first["id"], "start")
    from .rewind import forget, turn_started
    forget(ctx.enc["id"])
    turn_started(ctx, first["id"])


@bp.post("/encounters/<int:eid>/start")
def api_start(eid):
    def fn(ctx):
        if ctx.enc["status"] == "active":
            raise F.ApiError("This encounter is already running")
        order = ctx.combatants()
        if not order:
            raise F.ApiError("Add combatants before starting")
        if ctx.settings["auto_sort"]:
            _resort(ctx)
            order = ctx.combatants()
        first = _first_eligible(ctx, order)
        from .reactions import reset_all
        reset_all(ctx.conn, ctx.enc["id"])
        ctx.save_enc(status="active", round=1, current_id=first["id"], started_at=now_iso(), ended_at=None)
        ctx.log("system", "Combat begins — round 1")
        ctx.log("turn", f"{first['name']}'s turn")
        _tick(ctx, first["id"], "start")
        on_turn(ctx, first["id"], "start")
    return mutate(eid, fn, _body().get("op_id"))


@bp.post("/encounters/<int:eid>/end")
def api_end(eid):
    def fn(ctx):
        if ctx.enc["status"] == "ended":
            raise F.ApiError("This encounter has already ended")
        ctx.save_enc(status="ended", ended_at=now_iso())
        # Conditions don't drag on into the next fight: Prone, Poisoned, Grappled..., recharging
        # moves, extra moves and the fight's spell effects all clear (concentration ends too).
        # What stays: switched-on auras (Moni's magic item) and spells lasting an hour or more (Aid).
        stays = lambda x: x.get("aura") or x.get("wild_shape") or ((x.get("rounds_left") or 0) >= 600 and not x.get("expired") and not x.get("concentration") and not x.get("cooldown"))
        cleared = []
        for c in ctx.combatants():
            fresh = ctx.combatant(c["id"])  # ending one caster's concentration can change someone else's list
            ids = {x["id"] for x in fresh["conditions"] if isinstance(x, dict) and x.get("id") and not stays(x)}
            gone = [x for x in fresh["conditions"] if x.get("id") in ids and not x.get("cooldown")]
            if ids:
                drop_conditions(ctx, fresh, ids, quiet=True)
            if gone:
                cleared.append(f"{c['name']} ({', '.join(dict.fromkeys(x['name'] for x in gone))})")
        ctx.log("system", f"Encounter ended after {ctx.enc['round']} round{'s' if ctx.enc['round'] != 1 else ''}")
        if cleared:
            ctx.log("condition", "Cleared at the end of the fight: " + "; ".join(cleared))
    return mutate(eid, fn, _body().get("op_id"))


@bp.post("/encounters/<int:eid>/reopen")
def api_reopen(eid):
    def fn(ctx):
        if ctx.enc["status"] != "ended":
            raise F.ApiError("Only ended encounters can be reopened")
        if not ctx.combatants():
            ctx.save_enc(status="planning", ended_at=None)
        else:
            ctx.save_enc(status="active", ended_at=None, round=max(1, ctx.enc["round"]))
            if not ctx.enc["current_id"]:
                ctx.save_enc(current_id=_first_eligible(ctx, ctx.combatants())["id"])
        ctx.log("system", f"Encounter reopened at round {ctx.enc['round']}")
    return mutate(eid, fn, _body().get("op_id"))


# ---- turns ----------------------------------------------------------------------

def _step(ctx, direction):
    order = ctx.combatants()
    if not order:
        raise F.ApiError("No combatants")
    if ctx.enc["status"] != "active":
        raise F.ApiError("Start the encounter first")
    skip = set(ctx.settings["skip_statuses"])
    ids = [c["id"] for c in order]
    n = len(order)
    idx = ids.index(ctx.enc["current_id"]) if ctx.enc["current_id"] in ids else (-1 if direction > 0 else 0)
    chosen, wrapped = None, False
    for step in range(1, n + 1):
        raw = idx + step * direction
        j = raw % n
        if raw >= n or raw < 0:
            wrapped = True
        if order[j]["status"] not in skip and not (order[j].get("statblock") or {}).get("no_turn"):
            chosen = order[j]  # (a training dummy in the test room never takes a turn)
            break
    if chosen is None:  # everyone is skipped; just move one place
        raw = idx + direction
        wrapped = raw >= n or raw < 0
        chosen = order[raw % n]
    return chosen, wrapped


def next_turn(ctx, _auto_depth=0):
    """End the current turn and start the next one (the DM's Next, or a player's End turn).
    With "Enemies act on their own" on, an enemy whose turn comes acts and passes it on (app/ai.py)."""
    prev_id = ctx.enc["current_id"]
    chosen, wrapped = _step(ctx, 1)
    if prev_id:
        on_turn(ctx, prev_id, "end")
        _tick(ctx, prev_id, "end")
    if wrapped:
        ctx.save_enc(round=ctx.enc["round"] + 1, current_id=None)
        ctx.log("round", f"Round {ctx.enc['round']} begins")
        from .silo import round_begins
        round_begins(ctx)  # the missile silo's launch countdown
        from .space import round_begins as chase_round
        chase_round(ctx)  # the space chase: the gap, boarders, breaches
    ctx.save_enc(current_id=chosen["id"])
    ctx.log("turn", f"{chosen['name']}'s turn")
    _tick(ctx, chosen["id"], "start")
    on_turn(ctx, chosen["id"], "start")
    from .rewind import turn_started
    turn_started(ctx, chosen["id"])  # Time Reversal can take back the turn that just ended
    from .ai import auto_enemies
    auto_enemies(ctx, _auto_depth)


@bp.post("/encounters/<int:eid>/next")
def api_next(eid):
    return mutate(eid, next_turn, _body().get("op_id"))


@bp.post("/encounters/<int:eid>/prev")
def api_prev(eid):
    def fn(ctx):
        chosen, wrapped = _step(ctx, -1)
        if wrapped:
            if ctx.enc["round"] <= 1:
                raise F.ApiError("Already at the first turn of round 1")
            ctx.save_enc(round=ctx.enc["round"] - 1)
        ctx.save_enc(current_id=chosen["id"])
        ctx.log("turn", f"Turn moved back to {chosen['name']} (round {ctx.enc['round']}); effect durations were not rewound")
        from .rewind import forget, turn_started
        forget(ctx.enc["id"])
        turn_started(ctx, chosen["id"])
    return mutate(eid, fn, _body().get("op_id"))


@bp.post("/encounters/<int:eid>/set-turn")
def api_set_turn(eid):
    data = _body()

    def fn(ctx):
        if ctx.enc["status"] != "active":
            raise F.ApiError("Start the encounter first")
        c = ctx.combatant(_int(data, "combatant_id"))
        ctx.save_enc(current_id=c["id"])
        ctx.log("turn", f"DM set the turn to {c['name']}")
        from .rewind import forget, turn_started
        forget(ctx.enc["id"])
        turn_started(ctx, c["id"])
    return mutate(eid, fn, data.get("op_id"))


def _tick(ctx, owner_id, phase):
    """Count down effects tied to owner_id's turn start/end. An effect that
    runs out is removed only if it was marked auto-expire; otherwise it is
    flagged so the DM decides. Either way it is written to the log."""
    for c in ctx.combatants():
        conds = c["conditions"]
        changed = False
        gone = set()
        for cond in conds:
            if (cond.get("encounter_id") == ctx.enc["id"] and cond.get("tick_on") == owner_id
                    and cond.get("tick") == phase and cond.get("rounds_left") is not None
                    and not cond.get("expired")):
                cond["rounds_left"] -= 1
                changed = True
                if cond["rounds_left"] <= 0:
                    cond["rounds_left"] = 0
                    if cond.get("auto_expire"):
                        ctx.log("condition", f"{cond['name']} on {c['name']} expired and was removed")
                        gone.add(cond["id"])
                        continue
                    cond["expired"] = True
                    ctx.log("condition", f"{cond['name']} on {c['name']} has run its duration — DM to confirm removal")
        if changed:
            ctx.set_vitals(c, conditions=conds)
            if gone:
                drop_conditions(ctx, ctx.combatant(c["id"]), gone, quiet=True)


def on_turn(ctx, cid, phase):
    from .spells import on_turn as spell_turn
    if phase == "start":  # a fresh turn: full movement and actions again, and their reaction is back
        ctx.conn.execute("UPDATE combatants SET moved = '' WHERE id = ?", (cid,))
        from .reactions import reset as reaction_back
        reaction_back(ctx.conn, cid)
        # "this turn only" effects (Action Surge, Reckless, Disengage) left over from an earlier
        # turn that ended without Next (the DM set the turn): they're over now
        c = ctx.combatant(cid)
        stale = {x["id"] for x in c["conditions"] if isinstance(x, dict) and x.get("id") and not x.get("cooldown")
                 and x.get("encounter_id") in (None, ctx.enc["id"])
                 and (x.get("this_turn") or x.get("extra_moves") is not None or x.get("name") == "Disengaged")}
        if stale:
            drop_conditions(ctx, c, stale, quiet=True)
    spell_turn(ctx, cid, phase)


def drop_conditions(ctx, c, ids, quiet=False, why=""):
    """Take effects off a combatant: a spell's extra max HP goes again, and ending a
    caster's Concentrating ends what that spell put on everyone. Returns the removed ones."""
    gone = [x for x in c["conditions"] if x.get("id") in ids]
    if not gone:
        return []
    v = {"conditions": [x for x in c["conditions"] if x.get("id") not in ids]}
    extra = sum(int(x.get("max_hp") or 0) for x in gone)
    if extra:
        v["max_hp"] = max(0, c["max_hp"] - extra)
        v["hp"] = min(c["hp"], v["max_hp"]) if v["max_hp"] else c["hp"]
    ctx.set_vitals(c, **v)
    if not quiet:
        for x in gone:
            ctx.log("condition", f"{x['name']} removed from {c['name']}" + (f" ({why})" if why else ""))
    for x in gone:
        if x.get("concentration"):
            _end_cast(ctx, c, x, "stopped concentrating")
    return gone


def _end_cast(ctx, caster, mark, why):
    ended = []
    for o in ctx.combatants():
        ids = {x["id"] for x in o["conditions"] if (x.get("source") or {}).get("cast") == mark["concentration"]}
        if ids:
            drop_conditions(ctx, o, ids, quiet=True)
            ended.append(o["name"])
    ctx.log("spell", f"{caster['name']} loses concentration on {mark.get('spell') or mark.get('note') or 'their spell'} ({why})"
            + (f" — it ends on {', '.join(ended)}" if ended else ""))


def end_concentration(ctx, cid, why):
    """The caster stops concentrating (a new concentration spell, failed save, 0 HP)."""
    c = ctx.combatant(cid)
    marks = [x for x in c["conditions"] if x.get("concentration")]
    if not marks:
        return False
    ctx.set_vitals(c, conditions=[x for x in c["conditions"] if not x.get("concentration")])
    for m in marks:
        _end_cast(ctx, ctx.combatant(cid), m, why)
    return True


# ---- combatants -----------------------------------------------------------

def _next_sort(ctx):
    row = ctx.conn.execute("SELECT COALESCE(MAX(sort_order), -1) + 1 FROM combatants WHERE encounter_id = ?",
                           (ctx.enc["id"],)).fetchone()
    return row[0]


def one_boss(ctx, block, base, count, creature_id):
    """A boss is in a fight only once: adding it again is refused, and asking for several adds one."""
    if not block.get("boss"):
        return count
    if any(c["creature_id"] == creature_id and not c["linked"] for c in ctx.combatants()):
        raise F.ApiError(f"{base} is already in this fight — a boss can only be in it once")
    return 1


def _instance_names(ctx, base, count):
    existing = [c for c in ctx.combatants() if c["statblock"].get("base_name") == base and not c["linked"]]
    nums = []
    for c in existing:
        tail = c["name"][len(base):].strip()
        nums.append(int(tail) if tail.isdigit() else 1)
    start = max(nums) + 1 if nums else 1
    if count == 1 and not existing:
        return [base]
    if len(existing) == 1 and existing[0]["name"] == base:
        # The lone unnumbered one becomes "1" so instances stay distinguishable.
        ctx.conn.execute("UPDATE combatants SET name = ? WHERE id = ?", (f"{base} 1", existing[0]["id"]))
        start = 2
    return [f"{base} {start + i}" for i in range(count)]


def _insert_enemy(ctx, name, statblock, max_hp, ac, init_mod, creature_id=None):
    ctx.conn.execute(
        """INSERT INTO combatants (uid, encounter_id, creature_id, kind, name, init_mod, sort_order, max_hp,
           current_hp, ac, statblock, created_at) VALUES (?, ?, ?, 'enemy', ?, ?, ?, ?, ?, ?, ?, ?)""",
        (new_uid(), ctx.enc["id"], creature_id, name, init_mod, _next_sort(ctx), max_hp, max_hp, ac,
         json.dumps(statblock), now_iso()))


@bp.post("/encounters/<int:eid>/combatants")
def api_add(eid):
    data = _body()

    def fn(ctx):
        added = []
        for char_id in data.get("characters") or []:
            ch = ctx.conn.execute("SELECT * FROM characters WHERE id = ? AND campaign_id = ?",
                                  (int(char_id), ctx.enc["campaign_id"])).fetchone()
            if ch is None:
                raise F.ApiError("Character not found in this campaign")
            if ctx.conn.execute("SELECT 1 FROM combatants WHERE encounter_id = ? AND character_id = ?",
                                (eid, ch["id"])).fetchone():
                continue
            chd = F.decode_row(ch, F.CHARACTER)
            ctx.conn.execute(
                """INSERT INTO combatants (uid, encounter_id, character_id, kind, name, init_mod, init_roll,
                   sort_order, max_hp, current_hp, ac, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
                (new_uid(), eid, ch["id"], ch["kind"], ch["name"], derived(chd)["initiative"], ch["initiative_roll"],
                 _next_sort(ctx), ch["max_hp"], ch["current_hp"], ch["ac"], now_iso()))
            added.append(ch["name"])
            # their token on a map showing this fight now stands for them in it (2026-12-13: Lux, added
            # from the Combat screen, kept pointing at an old fight: "This token's combatant was removed")
            new_cb = ctx.conn.execute("SELECT last_insert_rowid()").fetchone()[0]
            for (map_id,) in ctx.conn.execute("SELECT id FROM maps WHERE encounter_id = ?", (eid,)).fetchall():
                if ctx.conn.execute("UPDATE map_tokens SET combatant_id = ?, updated_at = ? WHERE map_id = ? AND character_id = ?",
                                    (new_cb, now_iso(), map_id, ch["id"])).rowcount:
                    ctx.conn.execute("UPDATE maps SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), map_id))

        if data.get("creature_id"):
            cr = ctx.conn.execute("SELECT * FROM creatures WHERE id = ?", (int(data["creature_id"]),)).fetchone()
            if cr is None:
                raise F.ApiError("Creature not found")
            count = _int(data, "count", 1, 50, default=1)
            block = F.decode_row(cr, F.CREATURE)
            statblock = {k: block[k] for k in F.CREATURE if k not in ("name",)}
            statblock["base_name"] = cr["name"]
            count = one_boss(ctx, block, cr["name"], count, cr["id"])
            for name in _instance_names(ctx, cr["name"], count):
                _insert_enemy(ctx, name, statblock, cr["max_hp"], cr["ac"], cr["initiative_mod"], cr["id"])
                added.append(name)

        quick = data.get("quick")
        if quick:
            name = str(quick.get("name", "")).strip()[:200]
            if not name:
                raise F.ApiError("Give the enemy a name")
            max_hp = _int(quick, "max_hp", 1, 99999)
            ac = _int(quick, "ac", 0, 99, default=10)
            init_mod = _int(quick, "init_mod", -50, 50, default=0)
            count = _int(quick, "count", 1, 50, default=1)
            creature_id = None
            if quick.get("save_to_library"):
                ts = now_iso()
                creature_id = F.insert(ctx.conn, "creatures", F.CREATURE,
                                       {"name": name, "max_hp": max_hp, "ac": ac, "initiative_mod": init_mod,
                                        "creature_type": str(quick.get("creature_type", ""))[:200]},
                                       {"uid": new_uid(), "campaign_id": None, "created_at": ts, "updated_at": ts})
            statblock = {"base_name": name, "creature_type": str(quick.get("creature_type", ""))[:200],
                         "initiative_mod": init_mod, "max_hp": max_hp, "ac": ac}
            for n in _instance_names(ctx, name, count):
                _insert_enemy(ctx, n, statblock, max_hp, ac, init_mod, creature_id)
                added.append(n)

        if not added:
            raise F.ApiError("Nothing new to add")
        ctx.log("roster", f"Added {', '.join(added)}")
        if ctx.settings["auto_sort"]:
            _resort(ctx)
    return mutate(eid, fn, data.get("op_id"))


@bp.delete("/combatants/<int:cid>")
def api_remove(cid):
    eid = _enc_of_combatant(cid)

    def fn(ctx):
        c = ctx.combatant(cid)
        if ctx.enc["current_id"] == cid:
            order = ctx.combatants()
            if len(order) > 1:
                chosen, _ = _step(ctx, 1) if ctx.enc["status"] == "active" else (None, False)
                if chosen and chosen["id"] == cid:
                    chosen = next(o for o in order if o["id"] != cid)
                ctx.save_enc(current_id=chosen["id"] if chosen else None)
            else:
                ctx.save_enc(current_id=None)
        ctx.conn.execute("UPDATE hp_changes SET combatant_id = NULL WHERE combatant_id = ?", (cid,))
        ctx.conn.execute("DELETE FROM combatants WHERE id = ?", (cid,))
        ctx.log("roster", f"Removed {c['name']} from the encounter")
    return mutate(eid, fn, _body().get("op_id"))


SURGE = "Action Surge"


def extra_moves(row):
    """How many extra moves a sheet row gives when it's used (Action Surge: 2). 0 = it's not that kind of row."""
    try:
        return max(0, min(10, int(row.get("extra_moves") or 0)))
    except (TypeError, ValueError):
        return 0


def surge(ctx, cid, index, by_player=False, where="attacks"):
    """Use a row like Action Surge: extra moves for the rest of this turn, then the
    row's cooldown starts. Kept as an effect that counts down as moves are made and
    goes away at the end of their turn. where: "attacks" (the usual) or "spells" (a spell
    row with Extra actions, like Yamato's Action surge)."""
    c = ctx.combatant(cid)
    if not c["linked"]:
        raise F.ApiError("Extra moves come from a character sheet")
    col = "spells" if where == "spells" else "attacks"
    rows = json.loads(ctx.conn.execute(f"SELECT {col} FROM characters WHERE id = ?", (c["character_id"],)).fetchone()[col] or "[]")
    try:
        row = rows[int(index)]
    except (TypeError, ValueError, IndexError):
        raise F.ApiError("That move isn't on the sheet any more")
    n, mult = extra_moves(row), stance_mult(row) if col == "attacks" else 1
    hit = stance_hit(row) if col == "attacks" else 0
    name = (row.get("name") or SURGE).strip() or SURGE
    if not n and mult == 1 and not hit:
        raise F.ApiError(f"{name} isn't used on yourself — set Extra moves (or Damage × with no dice) on the sheet")
    if ctx.enc["status"] != "active":
        raise F.ApiError(f"{name} is for a running fight")
    if by_player and ctx.enc["current_id"] != cid:
        raise F.ApiError(f"You can use {name} on your own turn", status=403)
    left = cooldown_left(c["conditions"], name, ctx.enc["id"])
    if left:
        raise F.ApiError(f"{name} is recharging — ready after {max(1, left - 1)} more of {c['name']}'s turns")
    if n and any(x.get("extra_moves") is not None and not x.get("expired") for x in c["conditions"]):
        raise F.ApiError(f"{c['name']} already has extra moves this turn")
    if any(x.get("name") == name and not x.get("expired") and not x.get("cooldown") for x in c["conditions"]):
        raise F.ApiError(f"{c['name']} is already {name}")
    what = [f"{n} extra move{'s' if n != 1 else ''}" if n else "", f"damage {'doubled' if mult == 2 else '×' + str(mult)}" if mult > 1 else "",
            f"{hit:+d} to hit" if hit else ""]
    what = " and ".join(w for w in what if w) + " this turn"
    cond = {"id": uuid.uuid4().hex[:12], "name": name, "note": what[0].upper() + what[1:],
            "rounds_left": 1, "tick": "end", "tick_on": cid, "encounter_id": ctx.enc["id"], "auto_expire": True,
            "expired": False, "applied_round": ctx.enc["round"], "this_turn": True}
    if n:
        cond.update(extra_moves=n, extra_total=n)
    if mult > 1:
        cond["dmg_mult"] = mult
    if hit:
        cond["hit_mod"] = f"{hit:+d}"  # added to attack rolls only (not saves), rules.attack_mods
    added = [cond]
    if is_reckless(row):
        # the price of Reckless Attack: attacks against them have advantage until their next turn
        # starts, so every enemy turn in the rest of the round (2026-12-06, Grayson)
        added.append({"id": uuid.uuid4().hex[:12], "name": RECKLESS_OPEN, "adv": "attacked_adv",
                      "note": "Attacks against them have advantage until their next turn",
                      "rounds_left": 1, "tick": "start", "tick_on": cid, "encounter_id": ctx.enc["id"],
                      "auto_expire": True, "expired": False, "applied_round": ctx.enc["round"]})
        what += "; attacks against them have advantage until their next turn"
    keep = [x for x in c["conditions"] if not (len(added) > 1 and x.get("name") == RECKLESS_OPEN)]  # a fresh opening replaces an old one
    ctx.set_vitals(c, conditions=keep + added)
    ctx.log("condition", f"{c['name']} uses {name}: {what}")
    turns = parse_cooldown(row)
    if turns:
        start_cooldown(ctx, cid, name, turns)
    from .maps import attack_fx
    attack_fx(ctx.conn, ctx.enc["id"], cid, [(cid, "auto")], name, "buff", "", None, "sparks")


def used_a_move(ctx, cid, what):
    """A move was made on their own turn: one of their actions is used, and once the usual
    two are gone, one of Action Surge's extra moves."""
    from .movement import ACTIONS_PER_TURN, spend_action
    try:
        c = ctx.combatant(cid)
    except F.NotFound:
        return
    n = spend_action(ctx.conn, cid)
    if n is None or n <= ACTIONS_PER_TURN:
        return
    conds = c["conditions"]
    x = next((k for k in conds if k.get("extra_moves") is not None and not k.get("expired")
              and k.get("encounter_id") in (None, ctx.enc["id"])), None)  # extra moves count only in the fight they're from
    if x is None or x["extra_moves"] <= 0:
        return
    x["extra_moves"] -= 1
    x["note"] = f"{x['extra_moves']} extra move{'s' if x['extra_moves'] != 1 else ''} left this turn" if x["extra_moves"] else "extra moves used up"
    ctx.set_vitals(c, conditions=conds)
    ctx.log("condition", f"{c['name']} uses an extra move ({what}) — {x['extra_moves']} left")


def parry_row(ch):
    """The row on a character's sheet marked as a parry (spells or attacks), with where it is."""
    from .rules import spell_info
    for kind in ("spells", "attacks"):
        for i, r in enumerate(ch.get(kind) or []):
            if isinstance(r, dict) and r.get("parry"):
                return {"name": (r.get("name") or "Parry").strip() or "Parry", "cooldown": spell_info(r)["cooldown"] if kind == "spells" else parse_cooldown(r)}
    return None


def parry_state(conn, c, ch):
    """{name, ready, pending: {change, amount}} for a character who can parry, else None."""
    row = parry_row(ch)
    if row is None:
        return None
    from .reactions import load as reaction_state
    enc_id = conn.execute("SELECT encounter_id FROM combatants WHERE id = ?", (c["id"],)).fetchone()["encounter_id"]
    left = cooldown_left(c["conditions"], row["name"], enc_id)
    st = reaction_state(conn, c["id"])
    out = {"name": row["name"], "ready": not left, "pending": None}
    hit = conn.execute("SELECT * FROM hp_changes WHERE encounter_id = ? AND combatant_id = ? AND undone = 0 ORDER BY id DESC LIMIT 1",
                       (enc_id, c["id"])).fetchone()
    rec = st.get("hit") or {}
    enc = conn.execute("SELECT round, current_id FROM encounters WHERE id = ?", (enc_id,)).fetchone()
    stale = rec.get("change") == (hit["id"] if hit else None) and (rec.get("round"), rec.get("turn")) != (enc["round"], enc["current_id"])
    if hit and not left and not st.get("used") and not stale and not any(hit["label"].endswith(m) for m in ("(parried)", "(deflected)", "(absorbed)")):
        before, after = json.loads(hit["before"]), json.loads(hit["after"])
        m = re.search(r"takes (\d+) damage", hit["label"])
        now = {k: c[k] for k in VITAL_KEYS}
        if m and before["hp"] + before["temp_hp"] > after["hp"] + after["temp_hp"] and now == after:
            out["pending"] = {"change": hit["id"], "amount": int(m.group(1))}
    return out


def parry(ctx, cid, viewer=None):
    """Roll off: a d20 for them, a d20 for the DM, ties roll again. If they win, the last
    hit does half its damage (rounded down) instead. Either way the parry recharges."""
    from . import dice
    from .rolls import save_roll
    c = ctx.combatant(cid)
    if not c["linked"]:
        raise F.ApiError("Parrying is on a character's sheet")
    ch = F.decode_row(ctx.conn.execute("SELECT * FROM characters WHERE id = ?", (c["character_id"],)).fetchone(), F.CHARACTER)
    st = parry_state(ctx.conn, c, ch)
    if st is None:
        raise F.ApiError(f"{c['name']} has no parry — tick Parry on a move on their sheet")
    if not st["ready"]:
        raise F.ApiError(f"{st['name']} is recharging")
    from .reactions import ready as reaction_ready
    if not reaction_ready(ctx.conn, cid):
        raise F.ApiError(f"{c['name']} has already used their reaction this round — it comes back at the start of their turn", status=409)
    if not st["pending"]:
        raise F.ApiError(f"There's no hit on {c['name']} to parry right now")
    from .reactions import spend as spend_reaction
    if ctx.enc["status"] == "active":
        spend_reaction(ctx, cid, st["name"], quiet=True)  # a parry is their reaction for the round
    hit = ctx.conn.execute("SELECT * FROM hp_changes WHERE id = ?", (st["pending"]["change"],)).fetchone()
    amount = st["pending"]["amount"]
    viewer = viewer or ctx.viewer or {"role": "dm", "name": "DM"}
    ids = {"encounter_id": ctx.enc["id"], "combatant_id": cid, "character_id": c["character_id"]}
    for _ in range(20):
        mine, dms = dice.roll("1d20"), dice.roll("1d20")
        if mine["total"] != dms["total"]:
            break
        ctx.log("hp", f"{st['name']} roll-off tied at {mine['total']} — rolling again")
    won = mine["total"] > dms["total"]
    save_roll(ctx.conn, viewer, ctx.enc["campaign_id"], mine, label=f"{st['name']} roll-off", kind="custom", subject=c["name"],
              ids=ids, outcome="Wins the roll-off" if won else "Loses the roll-off")
    save_roll(ctx.conn, {"role": "dm", "name": "DM"} if viewer.get("role") != "dm" else viewer, ctx.enc["campaign_id"], dms,
              label=f"{st['name']} roll-off", kind="custom", subject="DM", ids={"encounter_id": ctx.enc["id"]},
              outcome="DM loses" if won else "DM wins")
    ctx.conn.execute("UPDATE hp_changes SET label = label || ' (parried)' WHERE id = ?", (hit["id"],))
    taken = amount
    if won:
        before, after = json.loads(hit["before"]), json.loads(hit["after"])
        taken = amount // 2
        v, _label, _note = compute_hp(before, "damage", {"amount": taken}, name=c["name"], linked=True, max_hp=before["max_hp"],
                                      temp_stacking=ctx.settings["temp_hp_stacking"])
        if after["hp"] == 0 and v["hp"] > 0:
            v["status"] = before["status"]
            c2 = ctx.combatant(cid)
            ctx.set_vitals(c2, conditions=[x for x in c2["conditions"] if not (x.get("name") == "Prone" and x.get("note") == "Knocked down at 0 HP")])
        ctx.set_vitals(ctx.combatant(cid), **v)
        label = f"{c['name']} parries: takes {taken} instead of {amount}"
        ctx.conn.execute("INSERT INTO hp_changes (encounter_id, combatant_id, character_id, label, before, after, created_at) VALUES (?,?,?,?,?,?,?)",
                         (ctx.enc["id"], cid, c["character_id"], label, json.dumps(after), json.dumps(v), now_iso()))
        ctx.log("hp", f"{label} ({st['name']} roll-off: {c['name']} {mine['total']} vs DM {dms['total']}) — {v['hp']}/{v['max_hp']} HP")
    else:
        ctx.log("hp", f"{c['name']}'s {st['name']} fails (roll-off: {c['name']} {mine['total']} vs DM {dms['total']}) — takes the full {amount}")
    if st.get("name") and parry_row(ch)["cooldown"]:
        start_cooldown(ctx, cid, st["name"], parry_row(ch)["cooldown"])
    from .maps import attack_fx
    attack_fx(ctx.conn, ctx.enc["id"], cid, [(cid, "saved" if won else "hit")], st.get("name") or "Parry", "buff", "", None, "parry")
    return {"won": won, "me": mine["total"], "dm": dms["total"], "amount": amount, "taken": taken, "name": st["name"]}


@bp.post("/combatants/<int:cid>/parry")
def api_parry(cid):
    """The DM rolls a character's parry against the last hit on them."""
    eid = _enc_of_combatant(cid)
    data = _body()
    out = {}
    def fn(ctx):
        out.update(parry(ctx, cid))
    resp = mutate(eid, fn, data.get("op_id"))
    return jsonify(resp.get_json() | {"parry": out or None})


@bp.post("/combatants/<int:cid>/surge")
def api_surge(cid):
    """The DM uses a character's Action Surge (or any row with extra moves). {index} for an
    attack row, {spell: index} for a spell row."""
    eid = _enc_of_combatant(cid)
    data = _body()
    if data.get("spell") is not None:
        return mutate(eid, lambda ctx: surge(ctx, cid, data.get("spell"), where="spells"), data.get("op_id"))
    return mutate(eid, lambda ctx: surge(ctx, cid, data.get("index")), data.get("op_id"))


@bp.post("/combatants/<int:cid>/react")
def api_react(cid):
    """Someone's reaction, used by the DM: {kind: deflect | absorb | sentinel | redirect | burn,
    target (redirect), what (burn)}. The response says what happened."""
    from .reactions import react
    eid = _enc_of_combatant(cid)
    data = _body()
    out = {}

    def fn(ctx):
        out.update(react(ctx, cid, str(data.get("kind") or ""), data))
    resp = mutate(eid, fn, data.get("op_id"))
    if out.get("rolls"):
        from .spells import _rolls_for
        out["rolls"] = _rolls_for(out["rolls"], {"role": "dm", "name": "DM"})
    return jsonify(resp.get_json() | {"reaction": out or None})


@bp.post("/combatants/<int:cid>/reaction-back")
def api_reaction_back(cid):
    """The DM gives someone their reaction back (a misclick)."""
    from .reactions import give_back
    eid = _enc_of_combatant(cid)
    return mutate(eid, lambda ctx: give_back(ctx, cid), _body().get("op_id"))


ONCE_PER_FIGHT = 999  # a "cooldown" this long is once per fight; ending the fight clears it


def start_cooldown(ctx, cid, name, turns):
    """A move was used: it can't be used again during the user's next `turns`
    turns. Kept as an effect on them that counts down at the end of each of their
    own turns and removes itself, so it shows on the sheet and the player screen."""
    if ctx.enc["status"] != "active" or not turns:
        return
    c = ctx.combatant(cid)
    once = int(turns) >= ONCE_PER_FIGHT
    turns = ONCE_PER_FIGHT if once else max(1, min(20, int(turns)))
    keep = [x for x in c["conditions"] if x.get("cooldown") != name]
    cond = {"id": uuid.uuid4().hex[:12], "name": f"{name} used this fight" if once else f"{name} recharging",
            "note": "Once per fight: ready again in the next fight" if once else f"Ready again after {turns} of {c['name']}'s turns",
            "rounds_left": turns + 1, "tick": "end", "tick_on": cid, "encounter_id": ctx.enc["id"], "auto_expire": True,
            "expired": False, "applied_round": ctx.enc["round"], "cooldown": name}
    ctx.set_vitals(c, conditions=keep + [cond])
    ctx.log("condition", f"{c['name']} used {name} — " + ("once per fight: ready again in the next fight" if once else f"recharging for {turns} turn{'s' if turns != 1 else ''}"))


@bp.post("/combatants/<int:cid>/cooldown")
def api_cooldown(cid):
    """The DM used a move with a cooldown for this combatant. {name, turns}"""
    eid = _enc_of_combatant(cid)
    data = _body()
    name = str(data.get("name") or "").strip()[:80]
    if not name:
        raise F.ApiError("Which move?")
    turns = _int(data, "turns", 1, 20)

    def fn(ctx):
        if cooldown_left(ctx.combatant(cid)["conditions"], name, ctx.enc["id"]) and not data.get("force"):
            raise F.ApiError(f"{name} is still recharging")
        start_cooldown(ctx, cid, name, turns)
    return mutate(eid, fn, data.get("op_id"))


@bp.post("/combatants/<int:cid>/statblock")
def api_statblock(cid):
    """Change an enemy's attacks and spells. {attacks, spells, all_like_it: bool}.
    With all_like_it, every enemy of the same kind in this fight changes too, and
    so does the creature in the library, so the next ones added match."""
    eid = _enc_of_combatant(cid)
    data = _body()
    fields = {k: str(data[k])[:20000] for k in ("attacks", "spells") if k in data and data[k] is not None}
    if not fields:
        raise F.ApiError("Nothing to change")

    def fn(ctx):
        c = ctx.combatant(cid)
        if c["linked"]:
            raise F.ApiError("Characters' attacks and spells are on their character sheet")
        base = c["statblock"].get("base_name")
        same = [x for x in ctx.combatants() if not x["linked"] and (x["id"] == cid or (data.get("all_like_it") and base and x["statblock"].get("base_name") == base))]
        for x in same:
            ctx.conn.execute("UPDATE combatants SET statblock = ? WHERE id = ?", (json.dumps(x["statblock"] | fields), x["id"]))
        if data.get("all_like_it") and c["creature_id"]:
            ctx.conn.execute(f"UPDATE creatures SET {', '.join(k + ' = ?' for k in fields)}, updated_at = ? WHERE id = ?",
                             (*fields.values(), now_iso(), c["creature_id"]))
        what = " and ".join("attacks" if k == "attacks" else "spells" for k in fields)
        ctx.log("edit", f"Changed {what} for {', '.join(x['name'] for x in same)}")
    return mutate(eid, fn, data.get("op_id"))


@bp.patch("/combatants/<int:cid>")
def api_patch_combatant(cid):
    eid = _enc_of_combatant(cid)
    changes = _body().get("changes")

    def fn(ctx):
        if not isinstance(changes, dict) or not changes:
            raise F.ApiError("No changes supplied")
        c = ctx.combatant(cid)
        for f in changes:
            if f not in F.COMBATANT:
                raise F.ApiError(f"Unknown field: {f}")
        if c["linked"]:
            char_changes = {k: v for k, v in changes.items() if k in LINKED_FIELDS or k == "name"}
            own = {k: v for k, v in changes.items() if k not in char_changes}
            if char_changes:
                F.cas_patch(ctx.conn, "characters", F.CHARACTER, c["character_id"], char_changes)
        else:
            if any(k in ("death_successes", "death_failures") for k in changes):
                raise F.ApiError("Death saves are tracked for characters only")
            own = changes
        updates = {}
        if own:
            spec = {k: v for k, v in F.COMBATANT.items() if k not in ("death_successes", "death_failures")}
            _, updates = F.cas_patch(ctx.conn, "combatants", spec, cid, own, touch=False)
        for k, change in changes.items():
            to = change.get("to")
            if k == "init_roll" and "init_roll" in updates:
                ctx.log("initiative", f"{c['name']}'s initiative set to {to if to not in (None, '') else '—'}")
            elif k == "status" and to != c["status"]:
                ctx.log("status", f"{c['name']} marked {to}")
            elif k == "ac" and str(to) != str(c["ac_base"]):
                ctx.log("edit", f"{c['name']}'s AC set to {to}")
            elif k == "name" and to != c["name"]:
                ctx.log("edit", f"{c['name']} renamed to {to}")
            elif k == "hidden" and bool(to) != c["hidden"]:
                ctx.log("edit", f"{c['name']} is now {'hidden from' if to else 'visible to'} players")
        if "init_roll" in updates and ctx.settings["auto_sort"]:
            _resort(ctx)
    return mutate(eid, fn, _body().get("op_id"))


# ---- initiative ------------------------------------------------------------

def _resort(ctx):
    order = ctx.combatants()
    tb = ctx.settings["tie_break"]
    order.sort(key=lambda c: initiative_sort_key(c, tb))
    order = follow_leaders(order)
    for i, c in enumerate(order):
        ctx.conn.execute("UPDATE combatants SET sort_order = ? WHERE id = ?", (i, c["id"]))


def follow_leaders(order):
    """A summoned clone acts right after whoever summoned it, whatever its initiative."""
    ids = {c["id"] for c in order}
    followers = [c for c in order if c.get("follows") in ids]
    if not followers:
        return order
    rest = [c for c in order if c not in followers]
    out = []
    def place(c):
        out.append(c)
        for f in followers:
            if f["follows"] == c["id"]:
                place(f)
    for c in rest:
        place(c)
    return out + [f for f in followers if f not in out]


@bp.post("/encounters/<int:eid>/roll")
def api_roll(eid):
    data = _body()
    scope = data.get("scope", "missing")

    def fn(ctx):
        rolled = []
        for c in ctx.combatants():
            if scope == "enemies" and c["kind"] != "enemy":
                continue
            if scope == "missing" and c["init_roll"] is not None:
                continue
            if scope == "ids" and c["id"] not in (data.get("ids") or []):
                continue
            d20 = roll_d20(rng)
            total = d20 + c["init_mod"]
            ctx.conn.execute("UPDATE combatants SET init_roll = ? WHERE id = ?", (total, c["id"]))
            rolled.append(f"{c['name']} {total} (d20 {d20} {'+' if c['init_mod'] >= 0 else '−'} {abs(c['init_mod'])})")
        if not rolled:
            raise F.ApiError("Nobody needed a roll")
        ctx.log("initiative", "Rolled initiative: " + "; ".join(rolled))
        _resort(ctx)
    return mutate(eid, fn, data.get("op_id"))


@bp.post("/encounters/<int:eid>/sort")
def api_sort(eid):
    def fn(ctx):
        _resort(ctx)
        ctx.log("initiative", "Turn order sorted by initiative")
    return mutate(eid, fn, _body().get("op_id"))


@bp.post("/encounters/<int:eid>/reorder")
def api_reorder(eid):
    data = _body()

    def fn(ctx):
        ids = [int(i) for i in data.get("ids") or []]
        current = [c["id"] for c in ctx.combatants()]
        if sorted(ids) != sorted(current):
            raise F.Conflict("The turn order changed elsewhere. The screen has been refreshed.")
        for i, cid in enumerate(ids):
            ctx.conn.execute("UPDATE combatants SET sort_order = ? WHERE id = ?", (i, cid))
        moved = data.get("moved_name")
        ctx.log("initiative", f"DM moved {moved} in the turn order" if moved else "DM changed the turn order")
    return mutate(eid, fn, data.get("op_id"))


# ---- HP -------------------------------------------------------------------------

def _vitals(c):
    return {k: c[k] for k in VITAL_KEYS}


def compute_hp(v, op, data, *, name, linked, max_hp, temp_stacking):
    """Apply one HP operation to a vitals dict (hp, max_hp, temp_hp, status,
    death saves). Pure: returns (new_vitals, label, note). Shared by the combat
    screen, rests and players updating their own character."""
    before = v
    v = dict(v)
    note = ""
    if op == "damage":
        amount = _int(data, "amount", 0, 99999)
        was = v["hp"]
        v["hp"], v["temp_hp"], absorbed, overflow = apply_damage(v["hp"], v["temp_hp"], amount)
        label = f"{name} takes {amount} damage"
        if absorbed:
            note = f" ({absorbed} absorbed by temp HP)"
        if was > 0 and v["hp"] == 0:
            if linked:
                if v["status"] == "ok":
                    v["status"] = "unconscious"
                note += " — drops to 0 HP and falls unconscious"
                if max_hp and overflow >= max_hp:
                    note += f"; {overflow} damage past 0 meets massive-damage rules (instant death) — DM's call"
            else:
                if v["status"] == "ok":
                    v["status"] = "defeated"
                note += " — defeated"
        elif was == 0 and amount > 0 and linked and v["status"] in ("unconscious", "stable"):
            note += " while at 0 HP — mark a failed death save (two on a crit)"
    elif op == "heal":
        amount = _int(data, "amount", 0, 99999)
        was = v["hp"]
        v["hp"] = apply_heal(v["hp"], v["max_hp"], amount)
        label = f"{name} heals {v['hp'] - was}" + (f" (of {amount})" if v["hp"] - was != amount else "")
        if was == 0 and v["hp"] > 0 and v["status"] in ("unconscious", "stable", "defeated"):
            v["status"] = "ok"
            v["death_successes"] = v["death_failures"] = 0
            note = " — back on their feet"
    elif op == "temp":
        amount = _int(data, "amount", 0, 99999)
        was = v["temp_hp"]
        v["temp_hp"] = apply_temp(v["temp_hp"], amount, temp_stacking)
        label = f"{name} gains temp HP: {was} → {v['temp_hp']}"
        if not temp_stacking and amount <= was:
            note = " (kept the higher value; temp HP doesn't stack)"
    elif op == "set":
        parts = []
        if "max_hp" in data:
            v["max_hp"] = _int(data, "max_hp", 0, 99999)
            parts.append(f"max {before['max_hp']} → {v['max_hp']}")
        if "hp" in data:
            v["hp"] = _int(data, "hp", 0, 99999)
            parts.append(f"HP {before['hp']} → {v['hp']}")
        if "temp_hp" in data:
            v["temp_hp"] = _int(data, "temp_hp", 0, 99999)
            parts.append(f"temp {before['temp_hp']} → {v['temp_hp']}")
        if not parts:
            raise F.ApiError("Nothing to set")
        if v["max_hp"] and v["hp"] > v["max_hp"]:
            v["hp"] = v["max_hp"]
        label = f"{name}: " + ", ".join(parts)
    else:
        raise F.ApiError("op must be damage, heal, temp or set")
    return v, label, note


def last_stand_row(ctx, c):
    """The name of a ready last_stand row on this hero's sheet (Goblin's Rage), or None."""
    row = ctx.conn.execute("SELECT spells FROM characters WHERE id = ?", (c["character_id"],)).fetchone()
    for s in json.loads(row["spells"] or "[]") if row else []:
        if isinstance(s, dict) and s.get("last_stand"):
            name = str(s.get("name") or "").strip() or "Last stand"
            if not cooldown_left(c["conditions"], name, ctx.enc["id"]):
                return name
    return None


def apply_hp(ctx, cid, data, by=None):
    """HP change on a combatant inside an encounter: logged, and recorded so
    the DM's Undo HP can reverse it. `by` names who did it (e.g. a player)."""
    c = ctx.combatant(cid)
    if data.get("op") == "damage":
        # damage reduction while an effect gives it (Yamato's Storm Wave guard: 3 less per hit)
        dr = sum(int(x.get("dr") or 0) for x in c["conditions"] if isinstance(x, dict) and not x.get("expired"))
        amount = _int(data, "amount", 0, 99999)
        if dr and amount:
            data = dict(data, amount=max(0, amount - dr))
            by = (by + ", " if by else "") + f"{dr} less from {next(x['name'] for x in c['conditions'] if x.get('dr'))}"
        # resistance to everything but psychic (Totem Spirit: Bear): half, rounded down
        bear = next((x for x in c["conditions"] if isinstance(x, dict) and x.get("resist_all") and not x.get("expired")), None)
        kind = str(data.get("type") or ((getattr(ctx, "attack", None) or {}).get("type")) or "").lower()
        if bear and kind != "psychic":
            amount = _int(data, "amount", 0, 99999)
            if amount:
                data = dict(data, amount=amount // 2)
                by = (by + ", " if by else "") + f"halved by {bear['name']}"
    if data.get("op") == "damage" and c["linked"]:
        # Wild Shape: the beast's HP takes it first; past 0 she changes back and the rest carries over
        from .wildshape import take_damage
        amount = _int(data, "amount", 0, 99999)
        left = take_damage(ctx, c, amount)
        if left != amount:
            if left <= 0:
                return _vitals(ctx.combatant(cid))
            data = dict(data, amount=left)
            c = ctx.combatant(cid)
    before = _vitals(c)
    v, label, note = compute_hp(before, data.get("op"), data, name=c["name"], linked=c["linked"],
                                max_hp=c["max_hp"], temp_stacking=ctx.settings["temp_hp_stacking"])
    if by:
        label = f"{label} ({by})"
    ward = None
    if data.get("op") == "damage" and before["hp"] > 0 and v["hp"] == 0:
        # Death Ward: they drop to 1 HP instead, and the ward is gone
        ward = next((x for x in c["conditions"] if isinstance(x, dict) and x.get("death_ward") and not x.get("expired")), None)
        if ward:
            v = dict(v, hp=1, status=before["status"])
            note = f" — {ward['name']}: drops to 1 HP instead of 0, and the ward ends"
    stand = None
    if data.get("op") == "damage" and c["linked"] and before["hp"] > 0 and v["hp"] == 0 and not ward:
        # Goblin's Rage (a sheet row with last_stand): once a fight, they drop to 1 HP instead of 0
        stand = last_stand_row(ctx, c)
        if stand:
            v = dict(v, hp=1, status=before["status"])
            note = f" — {stand}: refuses to fall and drops to 1 HP instead of 0 (once this fight)"
    if v == before:
        ctx.log("hp", label + note + " (no change)")
        return v
    ctx.set_vitals(c, **v)
    if stand:
        start_cooldown(ctx, cid, stand, ONCE_PER_FIGHT)
        from .maps import attack_fx
        attack_fx(ctx.conn, ctx.enc["id"], None, [(cid, "saved")], stand, "buff", "", None, "flames")
    if ward:
        drop_conditions(ctx, ctx.combatant(cid), {ward["id"]}, quiet=True)
        from .maps import attack_fx
        attack_fx(ctx.conn, ctx.enc["id"], None, [(cid, "saved")], ward["name"], "heal", "", None, "holy")
    if c["linked"] and before["hp"] > 0 and v["hp"] == 0:
        # a summon bound to its summoner's life (Lux's Sun Hawk) is gone when they drop to death saves
        from .play import dismiss
        for k in [k for k in ctx.combatants() if k.get("follows") == cid and (k["statblock"] or {}).get("leaves_when_down")]:
            dismiss(ctx, k)
            note += f"; {k['name']} vanishes"
        prone = knocked_prone(c["conditions"])
        if prone is not None:
            ctx.set_vitals(c, conditions=prone)
            note += " and is knocked prone"
    hp_line = f" — {v['hp']}/{v['max_hp']} HP" + (f" +{v['temp_hp']} temp" if v["temp_hp"] else "")
    ctx.log("hp", label + note + hp_line)
    cur = ctx.conn.execute(
        "INSERT INTO hp_changes (encounter_id, combatant_id, character_id, label, before, after, created_at) "
        "VALUES (?,?,?,?,?,?,?)",
        (ctx.enc["id"], cid, c["character_id"] if c["linked"] else None, label, json.dumps(before), json.dumps(v), now_iso()))
    if data.get("op") == "damage" and (before["hp"] + before["temp_hp"]) > (v["hp"] + v["temp_hp"]):
        from .reactions import death_burst, note_hit
        note_hit(ctx, cid, cur.lastrowid, int(data.get("amount") or 0))  # a reaction (Deflect, Parry...) can answer it
        from .spells import concentration_check
        concentration_check(ctx, ctx.combatant(cid), int(data.get("amount") or 0))
        if not c["linked"] and before["hp"] > 0 and v["hp"] == 0 and (c["statblock"] or {}).get("on_death"):
            death_burst(ctx, ctx.combatant(cid))  # Yamato's Phantasmal Killers clone bursts
        if not c["linked"] and before["hp"] > 0 and v["hp"] == 0 and c.get("follows"):
            from .yamato import clone_gone
            clone_gone(ctx, c)  # his last clone down: Mirage ends
    if not c["linked"] and before["hp"] > 0 and v["hp"] == 0 and c["kind"] == "enemy":
        from .chests import enemy_down
        enemy_down(ctx, ctx.combatant(cid))  # a prison enemy drops its gear on its square
        from .unbounded import enemy_down as wave_down
        wave_down(ctx, ctx.combatant(cid))  # the last of a training wave: XP for the party
        from .chase import enemy_down as hunter_down
        hunter_down(ctx, ctx.combatant(cid))  # the hallway chase's hunter can't be destroyed: it reboots
    return v


@bp.post("/combatants/<int:cid>/loot")
def api_loot(cid):
    """The boss is down: send its loot to everyone as a handout. Only once a fight, even if a
    kill is undone and it goes down again (an earlier loot handout from this fight counts)."""
    eid = _enc_of_combatant(cid)
    with tx() as conn:
        ctx = Ctx(conn, eid)
        c = ctx.combatant(cid)
        b = c.get("boss")
        if not b:
            raise F.ApiError(f"{c['name']} isn't a boss")
        if c["hp"] > 0 and c["status"] not in ("dead", "defeated"):
            raise F.ApiError(f"{c['name']} isn't defeated yet")
        row = conn.execute("SELECT loot FROM creatures WHERE id = ?", (c["creature_id"],)).fetchone() if c["creature_id"] else None
        loot = str(c["statblock"].get("loot") or (row["loot"] if row else "") or "").strip()
        if not loot:
            return jsonify({"sent": False})
        title = f"{c['name']}'s loot"
        since = ctx.enc["started_at"] or ctx.enc["created_at"]
        if conn.execute("SELECT 1 FROM handouts WHERE campaign_id = ? AND title = ? AND created_at >= ?",
                        (ctx.enc["campaign_id"], title, since)).fetchone():
            return jsonify({"sent": False})
        ts = now_iso()
        conn.execute("INSERT INTO handouts (uid, campaign_id, title, body, image, to_characters, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
                     (new_uid(), ctx.enc["campaign_id"], title, loot, None, None, ts, ts))
        conn.execute("INSERT INTO combat_log (encounter_id, round, kind, message, created_at) VALUES (?, ?, 'system', ?, ?)",
                     (eid, ctx.enc["round"], f"{c['name']} is defeated — the loot was sent to everyone", ts))
    return jsonify({"sent": True})


@bp.post("/combatants/<int:cid>/legendary")
def api_legendary(cid):
    """The boss uses one of its legendary actions (at the end of another creature's turn). The
    count comes back at the start of its own turn."""
    eid = _enc_of_combatant(cid)
    data = _body()

    def fn(ctx):
        c = ctx.combatant(cid)
        b = c.get("boss")
        if not b or not b["legendary"].strip():
            raise F.ApiError(f"{c['name']} has no legendary actions")
        spend_legendary(ctx, c, data.get("name"))
    return mutate(eid, fn, data.get("op_id"))


def spend_legendary(ctx, c, what=""):
    """Use one of a boss's legendary actions (not on its own turn; they come back at the start of it)."""
    cid = c["id"]
    b = c.get("boss")
    if not b or not b["per_round"]:
        raise F.ApiError(f"{c['name']} has no legendary actions")
    if ctx.enc["status"] != "active":
        raise F.ApiError("Start the fight first")
    if ctx.enc["current_id"] == cid:
        raise F.ApiError("Legendary actions are for the end of other creatures' turns, not its own")
    if b["left"] <= 0:
        raise F.ApiError(f"{c['name']} has used all {b['per_round']} legendary actions — they come back at the start of its turn")
    row = ctx.conn.execute("SELECT moved FROM combatants WHERE id = ?", (cid,)).fetchone()
    try:
        moved = json.loads(row["moved"] or "{}") if row["moved"] else {}
    except ValueError:
        moved = {}
    moved["legendary"] = int(moved.get("legendary") or 0) + 1
    ctx.conn.execute("UPDATE combatants SET moved = ? WHERE id = ?", (json.dumps(moved), cid))
    what = str(what or "").strip()[:60]
    ctx.log("action", f"{c['name']} uses a legendary action{(': ' + what) if what else ''} ({b['left'] - 1} left this round)")


@bp.post("/combatants/<int:cid>/hp")
def api_hp(cid):
    eid = _enc_of_combatant(cid)
    data = _body()
    return mutate(eid, lambda ctx: apply_hp(ctx, cid, data), data.get("op_id"))


@bp.post("/encounters/<int:eid>/damage")
def api_damage_targets(eid):
    """Deal damage to (or heal) one or more combatants at once: one attack, an area
    spell, or a healing ability. {targets: [combatant ids], amount, op: damage|heal,
    half: bool, attacker_id}. `half` is for targets that made their save; it rounds
    down. All targets change together or none do."""
    data = _body()
    op = data.get("op", "damage")
    if op not in ("damage", "heal"):
        raise F.ApiError("op must be damage or heal")
    targets = data.get("targets")
    if not isinstance(targets, list) or not targets or len(targets) > 100 or not all(isinstance(t, int) and not isinstance(t, bool) for t in targets):
        raise F.ApiError("Choose who takes the damage")
    amount = data.get("amount")
    if isinstance(amount, bool) or not isinstance(amount, int) or amount < 0 or amount > 100000:
        raise F.ApiError("Damage must be a whole number, 0 or more")
    if data.get("half") and op == "damage":
        amount //= 2

    def fn(ctx):
        by = None
        if data.get("attacker_id") is not None:
            by = ("from " if op == "damage" else "by ") + ctx.combatant(int(data["attacker_id"]))["name"]
            # for a reaction to the hit: who made it, with what (Deflect sends a projectile farther)
            ctx.attack = {"by": int(data["attacker_id"]), "name": str(data.get("move") or "")[:60],
                          "type": str(data.get("damage_type") or "")[:20], "ranged": data.get("ranged") if isinstance(data.get("ranged"), bool) else None}
        for cid in dict.fromkeys(targets):
            apply_hp(ctx, cid, {"op": op, "amount": amount}, by)
        ctx.attack = None
        if op == "damage" and data.get("attacker_id") is not None:
            from .reactions import note_attack
            note_attack(ctx, int(data["attacker_id"]), targets)  # Sentinel: an enemy next to Gnocchi hit someone else
    return mutate(eid, fn, data.get("op_id"))


@bp.post("/encounters/<int:eid>/undo")
def api_undo(eid):
    data = _body()

    def fn(ctx):
        ch = ctx.conn.execute(
            "SELECT * FROM hp_changes WHERE encounter_id = ? AND undone = 0 ORDER BY id DESC LIMIT 1", (eid,)
        ).fetchone()
        if ch is None:
            raise F.ApiError("Nothing to undo")
        if ch["combatant_id"] is None:
            ctx.conn.execute("UPDATE hp_changes SET undone = 1 WHERE id = ?", (ch["id"],))
            raise F.ApiError("That combatant was removed; their change can't be undone")
        c = ctx.combatant(ch["combatant_id"])
        after, before = json.loads(ch["after"]), json.loads(ch["before"])
        if _vitals(c) != after and not data.get("force"):
            raise F.Conflict(
                f"{c['name']}'s HP changed again after “{ch['label']}”. Undoing would also discard that later change.",
                needs_force=True)
        ctx.set_vitals(c, **before)
        ctx.conn.execute("UPDATE hp_changes SET undone = 1 WHERE id = ?", (ch["id"],))
        ctx.log("hp", f"Undid: {ch['label']} — {before['hp']}/{before['max_hp']} HP")
    return mutate(eid, fn, data.get("op_id"))


# ---- conditions ----------------------------------------------------------------

@bp.post("/encounters/<int:eid>/conditions")
def api_condition_targets(eid):
    """Put one condition on several combatants at once (an effect spell like Fear or
    Hold Person). {targets, name, rounds, caster_id, note}. With a caster, the rounds
    count down at the start of the caster's turn, like a spell's duration. Anyone who
    already has it is skipped."""
    data = _body()
    targets = data.get("targets")
    if not isinstance(targets, list) or not targets or len(targets) > 100 or not all(isinstance(t, int) and not isinstance(t, bool) for t in targets):
        raise F.ApiError("Choose who it affects")
    name = str(data.get("name", "")).strip()[:60]
    if not name:
        raise F.ApiError("Name the condition or effect")

    def fn(ctx):
        rounds = _int(data, "rounds", 1, 1000) if data.get("rounds") not in (None, "") else None
        ac = _int(data, "ac", -10, 30) if data.get("ac") not in (None, "", 0) else 0
        caster = ctx.combatant(int(data["caster_id"])) if data.get("caster_id") is not None else None
        if name.lower() != "knocked back":  # a shove with no condition of its own only moves them
            add_conditions(ctx, targets, name, rounds, ac, caster, str(data.get("note", ""))[:500])
        if caster and data.get("push"):  # Steven Voss's phase 2: shoved away (or pulled in, negative) on a hit
            from .movement import shove
            feet = _int(data, "push", -999, 120)  # -999: pulled all the way to the attacker
            lines = [x for x in (shove(ctx, caster, t, feet) for t in targets) if x]
            if lines:
                ctx.log("action", "; ".join(lines))
    return mutate(eid, fn, data.get("op_id"))


def add_conditions(ctx, targets, name, rounds=None, ac=0, caster=None, note="", auto_expire=False):
    """Put one effect on several combatants. With a caster, the rounds count down
    at the start of the caster's turn, like a spell's duration. Anyone who already
    has it is skipped. Returns (added names, skipped names)."""
    added, skipped = [], []
    for cid in dict.fromkeys(targets):
        c = ctx.combatant(cid)
        if any(x["name"].lower() == name.lower() and not x.get("expired") for x in c["conditions"]):
            skipped.append(c["name"])
            continue
        cond = {"id": uuid.uuid4().hex[:12], "name": name, "note": note,
                "rounds_left": rounds, "tick": "start" if caster else "end", "tick_on": caster["id"] if caster else cid,
                "encounter_id": ctx.enc["id"], "auto_expire": auto_expire, "expired": False, "applied_round": ctx.enc["round"]}
        if ac:
            cond["ac"] = ac
        if name.lower() == "shocked":  # Steven Voss: the shock costs them one action on their next turn
            now = ctx.enc["current_id"] == cid
            cond.update(lose_actions=1, skip_turn=f"{ctx.enc['round']}:{cid}" if now else "",
                        rounds_left=2 if now else 1, tick="end", tick_on=cid, auto_expire=True,
                        note=(note + " — " if note else "") + "loses one action on its next turn")
        ctx.set_vitals(c, conditions=c["conditions"] + [cond])
        added.append(c["name"])
    if added:
        rds = f" for {rounds} round{'s' if rounds != 1 else ''}" if rounds else ""
        ctx.log("condition", ", ".join(added) + (" has " if len(added) == 1 else " have ") + name
                + (f" ({ac:+d} AC)" if ac else "") + rds
                + (f" ({caster['name']})" if caster else "") + (f" — {note}" if note else ""))
    if skipped:
        ctx.log("condition", ", ".join(skipped) + (" was" if len(skipped) == 1 else " were") + f" already {name}")
    return added, skipped


@bp.post("/combatants/<int:cid>/conditions")
def api_add_condition(cid):
    eid = _enc_of_combatant(cid)
    data = _body()

    def fn(ctx):
        c = ctx.combatant(cid)
        name = str(data.get("name", "")).strip()[:60]
        if not name:
            raise F.ApiError("Name the condition")
        rounds = data.get("rounds")
        rounds = _int(data, "rounds", 1, 1000) if rounds not in (None, "") else None
        tick = data.get("tick", "end")
        if tick not in ("start", "end"):
            raise F.ApiError("tick must be start or end")
        tick_on = _int(data, "tick_on", default=cid) if data.get("tick_on") else cid
        ctx.combatant(tick_on)
        cond = {"id": uuid.uuid4().hex[:12], "name": name, "note": str(data.get("note", ""))[:500],
                "rounds_left": rounds, "tick": tick, "tick_on": tick_on, "encounter_id": eid,
                "auto_expire": bool(data.get("auto_expire")), "expired": False, "applied_round": ctx.enc["round"]}
        ac = _int(data, "ac", -10, 30) if data.get("ac") not in (None, "", 0) else 0
        if ac:
            cond["ac"] = ac
        if any(x["name"].lower() == name.lower() and not x.get("expired") for x in c["conditions"]):
            raise F.ApiError(f"{c['name']} is already {name}")
        ctx.set_vitals(c, conditions=c["conditions"] + [cond])
        desc = ""
        if rounds:
            whose = "their" if tick_on == cid else f"{ctx.combatant(tick_on)['name']}'s"
            desc = f" for {rounds} round{'s' if rounds != 1 else ''} (counts at the {tick} of {whose} turn)"
        ctx.log("condition", f"{c['name']} is {name}" + (f" ({ac:+d} AC)" if ac else "") + desc + (f" — {cond['note']}" if cond["note"] else ""))
    return mutate(eid, fn, data.get("op_id"))


@bp.delete("/combatants/<int:cid>/conditions/<cond_id>")
def api_remove_condition(cid, cond_id):
    eid = _enc_of_combatant(cid)

    def fn(ctx):
        c = ctx.combatant(cid)
        if not any(x.get("id") == cond_id for x in c["conditions"]):
            raise F.Conflict("That condition was already removed")
        drop_conditions(ctx, c, {cond_id})
    return mutate(eid, fn, _body().get("op_id"))


@bp.patch("/combatants/<int:cid>/conditions/<cond_id>")
def api_update_condition(cid, cond_id):
    eid = _enc_of_combatant(cid)
    data = _body()

    def fn(ctx):
        c = ctx.combatant(cid)
        conds = c["conditions"]
        target = next((x for x in conds if x.get("id") == cond_id), None)
        if target is None:
            raise F.Conflict("That condition was removed")
        if "rounds_left" in data:
            r = data["rounds_left"]
            target["rounds_left"] = _int(data, "rounds_left", 0, 1000) if r not in (None, "") else None
            target["expired"] = False
            ctx.log("condition", f"{target['name']} on {c['name']}: "
                    + (f"{target['rounds_left']} round(s) left" if target["rounds_left"] is not None else "no fixed duration"))
        if "note" in data:
            target["note"] = str(data["note"])[:500]
        ctx.set_vitals(c, conditions=conds)
    return mutate(eid, fn, data.get("op_id"))


# ---- log --------------------------------------------------------------------

@bp.post("/encounters/<int:eid>/log")
def api_note(eid):
    data = _body()

    def fn(ctx):
        msg = str(data.get("message", "")).strip()
        if not msg:
            raise F.ApiError("Write a note first")
        ctx.log("note", msg[:2000])
    return mutate(eid, fn, data.get("op_id"))


@bp.get("/encounters/<int:eid>/log")
def api_full_log(eid):
    rows = get_db().execute("SELECT * FROM combat_log WHERE encounter_id = ? ORDER BY id", (eid,)).fetchall()
    return jsonify({"log": [dict(r) for r in rows]})
