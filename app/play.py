"""Players joining from their own devices, and everything they can see.

Every response in this module is built for a player: no DM notes, no hidden
combatants or tokens, nothing under fog of war, no other campaign's data.
"""
import json
import math
import secrets
import socket
import time

from flask import Blueprint, current_app, jsonify, render_template, request, send_file

from . import fields as F
from .auth import PLAYER_COOKIE, client_ip, current_identity, is_dm, token_hash
from .db import get_db, now_iso, tx
from .maps import _bump, blocked_path, clamp_position, map_dict, player_view, fog_image

from .combat import _ac_in, dmg_mult, extra_moves, parse_area, stance_hit, stance_mult  # noqa: E402

SPEED_ZERO = ("Grappled", "Restrained", "Paralyzed", "Petrified", "Stunned", "Unconscious")


def held_in_place(conn, char_id):
    """The condition that keeps this character from moving (speed 0), if any."""
    row = conn.execute("SELECT conditions FROM characters WHERE id = ?", (char_id,)).fetchone()
    for x in json.loads(row["conditions"] or "[]") if row else []:
        if isinstance(x, dict) and not x.get("expired") and str(x.get("name") or "").strip().capitalize() in SPEED_ZERO:
            return x["name"].strip()
    return None
from .rules import ac_bonus, cooldown_left, derived, is_healing, melee_reach, parse_cooldown, spell_does_something, spell_helps, spell_info, spell_lasts

bp = Blueprint("play", __name__)

CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def _failures(key, window=60):
    store = current_app.extensions.setdefault("join_failures", {})
    now = time.time()
    store[key] = [t for t in store.get(key, []) if now - t < window]
    return store[key]


def _limited(key, limit=10):
    """Too many wrong codes from one address in a minute: slow down guessing."""
    return len(_failures(key)) >= limit


def _record_failure(key):
    _failures(key).append(time.time())


def _campaign_by_code(code):
    code = "".join(ch for ch in str(code or "").upper() if ch.isalnum())
    if len(code) < 4:
        return None
    return get_db().execute("SELECT * FROM campaigns WHERE join_code = ? AND archived = 0", (code,)).fetchone()


def _player_required():
    ident = current_identity()
    if not ident or ident["role"] != "player":
        raise F.ApiError("Join the game first", status=401)
    return ident


# ---- joining ------------------------------------------------------------------

@bp.get("/join")
def join_page():
    ident = current_identity()
    return render_template("join.html", ident=ident, prefill=request.args.get("code", ""))


@bp.get("/api/play/events")
def api_events():
    """Instant updates for this page: "something changed" the moment it does (see app/events.py).
    Players and the DM both use it; nothing but a counter is sent."""
    from flask import Response
    from . import events
    resp = Response(events.stream(), mimetype="text/event-stream")
    resp.headers["Cache-Control"] = "no-cache"
    resp.headers["X-Accel-Buffering"] = "no"
    return resp


@bp.get("/api/join/build")
def api_build():
    """Which start of the server this is. Open pages check it now and then and reload
    themselves after an update (a restart), so nobody has to refresh by hand."""
    return jsonify({"build": current_app.config["BUILD"]})


@bp.get("/api/join/lookup")
def api_lookup():
    if _limited(client_ip()):
        raise F.ApiError("Too many tries. Wait a minute and try again.", status=429)
    camp = _campaign_by_code(request.args.get("code"))
    if camp is None:
        _record_failure(client_ip())
        raise F.NotFound("No game with that code. Check it with your DM.")
    conn = get_db()
    claimed = {r["character_id"] for r in conn.execute(
        "SELECT character_id FROM players WHERE campaign_id = ? AND revoked = 0 AND character_id IS NOT NULL AND last_seen >= ?",
        (camp["id"], _gone_since()))}
    chars = conn.execute("SELECT id, name, class_name, level FROM characters WHERE campaign_id = ? AND archived = 0 "
                         "AND kind = 'pc' ORDER BY name COLLATE NOCASE", (camp["id"],)).fetchall()
    return jsonify({"campaign": camp["name"],
                    "characters": [dict(c) | {"claimed": c["id"] in claimed} for c in chars]})


GONE_AFTER_MINUTES = 3  # a player not seen for this long has logged off: their character is free again


def _gone_since():
    from datetime import datetime, timedelta, timezone
    return (datetime.now(timezone.utc) - timedelta(minutes=GONE_AFTER_MINUTES)).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


@bp.post("/api/join")
def api_join():
    if _limited(client_ip()):
        raise F.ApiError("Too many tries. Wait a minute and try again.", status=429)
    data = request.get_json(silent=True) or {}
    camp = _campaign_by_code(data.get("code"))
    if camp is None:
        _record_failure(client_ip())
        raise F.NotFound("No game with that code. Check it with your DM.")
    name = str(data.get("name", "")).strip()[:40]
    if not name:
        raise F.ApiError("Enter your name")
    char_id = data.get("character_id")
    conn = get_db()
    if char_id:
        ch = conn.execute("SELECT id FROM characters WHERE id = ? AND campaign_id = ? AND kind = 'pc' AND archived = 0",
                          (char_id, camp["id"])).fetchone()
        if ch is None:
            raise F.ApiError("That character isn't in this game")
        if conn.execute("SELECT 1 FROM players WHERE character_id = ? AND revoked = 0 AND last_seen >= ?", (char_id, _gone_since())).fetchone():
            raise F.ApiError("Someone is playing that character right now. If it's you on another device, close it there "
                             "(or tap Leave this game) and try again in a few minutes — or ask your DM to free it up.")
    raw = secrets.token_urlsafe(32)
    ts = now_iso()
    with tx() as conn:
        if char_id:  # whoever had this character before has logged off: they're signed out
            conn.execute("UPDATE players SET revoked = 1 WHERE character_id = ? AND revoked = 0", (char_id,))
        conn.execute("INSERT INTO players (campaign_id, name, character_id, token_hash, created_at, last_seen) "
                     "VALUES (?,?,?,?,?,?)", (camp["id"], name, char_id or None, token_hash(raw), ts, ts))
    resp = jsonify({"joined": camp["name"]})
    resp.set_cookie(PLAYER_COOKIE, raw, max_age=60 * 60 * 24 * 180, httponly=True, samesite="Lax")
    return resp


@bp.post("/api/play/leave")
def api_leave():
    ident = current_identity()
    if ident and ident["role"] == "player":
        with tx() as conn:
            conn.execute("UPDATE players SET revoked = 1 WHERE id = ?", (ident["id"],))
    resp = jsonify({"left": True})
    resp.delete_cookie(PLAYER_COOKIE)
    return resp


# ---- the player's screen --------------------------------------------------------------

@bp.get("/play")
def play_page():
    ident = current_identity()
    if not ident or ident["role"] != "player":
        from flask import redirect
        return redirect("/join")
    camp = get_db().execute("SELECT name FROM campaigns WHERE id = ?", (ident["campaign_id"],)).fetchone()
    from .campaigns import get_campaign
    tabs = bool(get_campaign(ident["campaign_id"])["settings"]["players"].get("phone_tabs", True))
    return render_template("play.html", ident=ident, campaign_name=camp["name"], phone_tabs=tabs)


UNTIL_REST = 100000  # "recharging" for a once-a-long-rest item that's been used


def _own_character(conn, char_id):
    if not char_id:
        return None
    row = conn.execute("SELECT * FROM characters WHERE id = ?", (char_id,)).fetchone()
    if row is None:
        return None
    c = F.decode_row(row, F.CHARACTER)
    d = derived(c)
    keep = ("id", "name", "class_name", "subclass", "level", "race", "current_hp", "max_hp", "temp_hp", "ac", "speed",
            "status", "death_successes", "death_failures", "exhaustion", "portrait", "abilities", "save_profs",
            "skill_profs", "spell_slots", "spellcasting_ability", "inspiration", "hit_dice", "hit_dice_used")
    out = {k: c[k] for k in keep}
    from .combat import slots_used
    if not slots_used(c["campaign_id"]):
        out["spell_slots"] = {}  # house rule: no slots to show or spend
    out["conditions"] = [x["name"] + (f" {int(x['ac']):+d} AC" if x.get("ac") and not x.get("expired") else "")
                         + (f" · {x['extra_moves']} extra move{'s' if x['extra_moves'] != 1 else ''} left" if x.get("extra_moves") is not None else "")
                         + (f" · damage ×{x['dmg_mult']}" if x.get("dmg_mult") and not x.get("expired") else "")
                         + (f" · speed ×{x['speed_mult']}" if x.get("speed_mult") else "")
                         + (f" · +{x['max_hp']} max HP" if x.get("max_hp") else "")
                         for x in c["conditions"]]
    from .rolls import clean_dice_style
    out["dice_style"] = clean_dice_style(c.get("dice_style"))
    out["ac_bonus"] = ac_bonus(c["conditions"])
    out["ac"] = (c["ac"] or 0) + out["ac_bonus"]
    out["attacks"] = [{"index": i, "name": a.get("name", ""), "bonus": a.get("bonus", ""), "damage": a.get("damage", ""),
                       "heal": is_healing(a), "cooldown": parse_cooldown(a), "extra_moves": extra_moves(a),
                       "dmg_mult": dmg_mult(a), "stance": stance_mult(a), "stance_hit": stance_hit(a),
                       "area": bool(parse_area(a.get("area")) or parse_area(a.get("notes"))), "reach": melee_reach(a), "ac": _ac_in(a)}
                      for i, a in enumerate(c["attacks"] or [])]
    # in a running fight: is it this character's turn? (attacks wait for it) and what's recharging there
    fight = conn.execute("SELECT e.id AS eid, e.current_id, cb.id AS cb_id FROM combatants cb JOIN encounters e ON e.id = cb.encounter_id "
                         "WHERE cb.character_id = ? AND e.status = 'active' ORDER BY e.updated_at DESC LIMIT 1", (char_id,)).fetchone()
    for a in out["attacks"]:
        a["recharging"] = cooldown_left(c["conditions"], (a["name"] or "Attack").strip() or "Attack", fight["eid"]) if fight else 0
    out["my_turn"] = None if fight is None else fight["current_id"] == fight["cb_id"]
    out["parry"] = None
    out["reaction"] = None
    out["rewind"] = None
    if fight is not None:
        from .combat import Ctx, parry_state
        from .reactions import info as reaction_info
        fctx = Ctx(conn, fight["eid"])
        me = fctx.combatant(fight["cb_id"])
        out["parry"] = parry_state(conn, me, c)
        out["reaction"] = reaction_info(fctx, me, c)  # ready or used, and what they can answer right now
        from .rewind import offer as rewind_offer
        out["rewind"] = rewind_offer(fctx, me)  # Time Reversal (a ring): the turn that just ended
    # spell rows that give extra actions (Yamato's Action surge)
    out["surges"] = [{"index": i, "name": (str(s.get("name") or "").strip() or "Action Surge"), "extra_moves": extra_moves(s),
                      "cooldown": spell_info(s)["cooldown"],
                      "recharging": cooldown_left(c["conditions"], (str(s.get("name") or "").strip() or "Action Surge"), fight["eid"]) if fight else 0}
                     for i, s in enumerate(c.get("spells") or []) if isinstance(s, dict) and extra_moves(s)]
    out["spells"] = [dict(spell_info(s), index=i) for i, s in enumerate(c.get("spells") or [])
                     if spell_does_something(spell_info(s))]
    from .aura import is_on
    for s in out["spells"]:
        s["aura_on"] = s["aura"] and is_on(c, s["name"])
        s["recharging"] = cooldown_left(c["conditions"], s["name"], fight["eid"]) if fight and (s["cooldown"] or s["per_fight"]) else 0
        if s["per_rest"] and s["used"]:
            s["recharging"] = UNTIL_REST  # used: back after a long rest
    out["derived"] = d
    out["disengaged"] = any(x.get("name") == DISENGAGED and not x.get("expired") for x in c["conditions"])
    out["move"] = None
    out["actions"] = None
    if fight is not None:
        from .movement import actions
        out["actions"] = actions(conn, fight["cb_id"])
    live = conn.execute("SELECT m.* FROM campaigns ca JOIN maps m ON m.id = ca.live_map_id WHERE ca.id = ?", (c["campaign_id"],)).fetchone()
    if live is not None:
        from .movement import fight_turn
        turn = fight_turn(conn, map_dict(live), char_id)
        out["move"] = turn and {k: turn[k] for k in ("my_turn", "speed", "used", "dash", "left", "held", "budget", "from")}
    from .movement import actions as acts_of, turn_info
    from .spells import clone_attacks, my_clones
    clones, cf = my_clones(conn, char_id)
    from .reactions import ready as reaction_ready
    out["clones"] = [{"id": k["id"], "name": k["name"], "hp": k["hp"], "max_hp": k["max_hp"], "my_turn": cf["current_id"] == k["id"],
                      "ac": k["ac"], "reaction_ready": reaction_ready(conn, k["id"]),
                      "actions": acts_of(conn, k["id"]), "move": (lambda t: t and {x: t[x] for x in ("my_turn", "speed", "used", "left", "held", "budget", "from")})(turn_info(conn, k["id"])),
                      "attacks": [dict({x: a[x] for x in ("index", "name", "damage", "reach", "area", "save", "cooldown")},
                                       recharging=cooldown_left(k["conditions"], a["name"], cf["eid"]) if a["cooldown"] else 0) for a in clone_attacks(k)]} for k in clones]
    from .yamato import state as technique_state
    out["techniques"] = technique_state(conn, fight["eid"] if fight else None, fight["cb_id"] if fight else None, c) if fight else         technique_state(conn, None, None, c)
    out["in_fight"] = conn.execute("SELECT 1 FROM combatants cb JOIN encounters e ON e.id = cb.encounter_id "
                                   "WHERE cb.character_id = ? AND e.status = 'active'", (char_id,)).fetchone() is not None
    from .campaigns import get_campaign
    from .rules import parse_hit_dice
    settings = get_campaign(c["campaign_id"])["settings"]
    out["can"] = settings["players"]
    out["roll_to_hit"] = settings["combat"]["roll_to_hit"]
    out["hit_dice_total"] = sum(n for n, _ in parse_hit_dice(c["hit_dice"]))
    out["hit_dice_sizes"] = sorted({s for _, s in parse_hit_dice(c["hit_dice"])}, reverse=True)
    out["inventory"] = _inventory(c)
    return out


def _inventory(c):
    """What the character carries, for the player screen: the sheet's equipment rows (read only),
    coins, and weight against what they can carry."""
    from .loot import RARITY_NAME, carried, carry_capacity
    names = {v.lower(): k for k, v in RARITY_NAME.items()}
    from .items import heal_info
    items = []
    for i, r in enumerate(c.get("equipment") or []):
        if not isinstance(r, dict) or not str(r.get("name") or "").strip():
            continue
        notes = str(r.get("notes") or "").strip()
        head, _, rest = notes.partition(" · ")
        rarity = names.get(head.strip().lower())  # items from chests are noted "Rare · what it does"
        try:
            qty = int(float(r.get("qty") if r.get("qty") not in (None, "") else 1))
        except (TypeError, ValueError):
            qty = 1
        try:
            weight = float(r.get("weight")) if r.get("weight") not in (None, "") else None
        except (TypeError, ValueError):
            weight = None
        items.append({"index": i, "name": str(r["name"]).strip(), "qty": qty, "weight": weight,
                      "rarity": rarity, "notes": rest.strip() if rarity else notes, "heal": heal_info(r)})
    coins = {k: int(v) for k, v in (c.get("currency") or {}).items() if str(v).lstrip("-").isdigit() and int(v)}
    return {"items": items, "coins": coins, "carried": carried(c), "capacity": carry_capacity(c)}


def _player_encounter(conn, campaign_id, live_map):
    enc = None
    if live_map and live_map["encounter_id"]:
        enc = conn.execute("SELECT * FROM encounters WHERE id = ? AND status = 'active'", (live_map["encounter_id"],)).fetchone()
    if enc is None:
        enc = conn.execute("SELECT * FROM encounters WHERE campaign_id = ? AND status = 'active' ORDER BY updated_at DESC LIMIT 1",
                           (campaign_id,)).fetchone()
    if enc is None:
        return None
    rows = conn.execute(
        """SELECT c.id, c.kind, c.hidden, c.character_id, COALESCE(ch.name, c.name) AS name,
                  COALESCE(ch.current_hp, c.current_hp) AS hp, COALESCE(ch.max_hp, c.max_hp) AS max_hp,
                  COALESCE(ch.status, c.status) AS status, c.init_roll, c.statblock, cr.boss AS cr_boss, cr.has_phase2 AS cr_has_phase2, cr.portrait AS cr_portrait, cr.tagline AS cr_tagline
           FROM combatants c LEFT JOIN characters ch ON ch.id = c.character_id LEFT JOIN creatures cr ON cr.id = c.creature_id
           WHERE c.encounter_id = ? ORDER BY c.sort_order, c.id""", (enc["id"],)).fetchall()
    order, current_name = [], None
    for r in rows:
        if r["hidden"]:
            continue
        item = {"id": r["id"], "name": r["name"], "kind": r["kind"], "is_current": r["id"] == enc["current_id"], "character_id": r["character_id"],
                "init": r["init_roll"],
                "status": r["status"] if r["status"] in ("dead", "defeated", "unconscious", "fled", "stable") else None}
        if r["character_id"]:
            item.update(hp=r["hp"], max_hp=r["max_hp"])
        elif r["max_hp"]:
            item["health"] = "down" if r["hp"] <= 0 else ("bloodied" if r["hp"] * 2 <= r["max_hp"] else "")
            try:
                sb = json.loads(r["statblock"] or "{}")
            except ValueError:
                sb = {}
            if sb.get("boss") or r["cr_boss"]:  # the boss bar: in quarters, never the HP itself
                p2 = sb["has_phase2"] if sb.get("has_phase2") is not None else r["cr_has_phase2"]
                item.update(boss=True, quarters=0 if r["hp"] <= 0 else max(1, math.ceil(r["hp"] * 4 / r["max_hp"])),
                            phase=2 if p2 and 0 < r["hp"] * 2 <= r["max_hp"] else 1, portrait=r["cr_portrait"],
                            tagline=str(sb.get("tagline") or r["cr_tagline"] or ""), fresh=r["hp"] >= r["max_hp"])
        if item["is_current"]:
            current_name = r["name"]
        order.append(item)
    return {"id": enc["id"], "name": enc["name"], "round": enc["round"], "current": current_name, "order": order}


def _handouts_for(conn, campaign_id, char_id):
    from .handouts import for_character
    return for_character(conn, campaign_id, char_id)


@bp.get("/api/play/state")
def api_state():
    ident = _player_required()
    conn = get_db()
    camp = conn.execute("SELECT id, name, live_map_id FROM campaigns WHERE id = ?", (ident["campaign_id"],)).fetchone()
    live = conn.execute("SELECT * FROM maps WHERE id = ? AND campaign_id = ?", (camp["live_map_id"], camp["id"])).fetchone() \
        if camp["live_map_id"] else None
    # recharging timers are only for the player themself, not the whole party list
    party = [dict(r) | {"conditions": [c["name"] for c in json.loads(r["conditions"]) if not c.get("cooldown")]} for r in conn.execute(
        "SELECT id, name, class_name, level, current_hp, max_hp, temp_hp, status, conditions, portrait FROM characters "
        "WHERE campaign_id = ? AND archived = 0 AND kind = 'pc' ORDER BY name COLLATE NOCASE", (camp["id"],))]
    return jsonify({
        "me": {"name": ident["name"], "character_id": ident["character_id"]},
        "campaign": camp["name"],
        "character": _own_character(conn, ident["character_id"]),
        "party": party,
        "handouts": _handouts_for(conn, camp["id"], ident["character_id"]),
        "encounter": _player_encounter(conn, camp["id"], live),
        "map": player_view(conn, live["id"], ident) if live else None,
    })


@bp.post("/api/play/tokens/<int:token_id>/move")
def api_move(token_id):
    ident = _player_required()
    data = request.get_json(silent=True) or {}
    with tx() as conn:
        t = conn.execute(
            "SELECT t.*, cb.character_id AS cb_char FROM map_tokens t LEFT JOIN combatants cb ON cb.id = t.combatant_id "
            "WHERE t.id = ?", (token_id,)).fetchone()
        if t is None:
            raise F.NotFound("Token not found")
        m = conn.execute("SELECT * FROM maps WHERE id = ?", (t["map_id"],)).fetchone()
        camp = conn.execute("SELECT live_map_id FROM campaigns WHERE id = ?", (ident["campaign_id"],)).fetchone()
        owner = t["character_id"] or t["cb_char"]
        from .spells import my_clones
        clone = t["combatant_id"] if ident["character_id"] and not owner and t["combatant_id"] in {
            k["id"] for k in my_clones(conn, ident["character_id"])[0]} else None
        if (m["campaign_id"] != ident["campaign_id"] or camp["live_map_id"] != m["id"] or not (owner or clone)
                or (not clone and owner != ident["character_id"]) or t["hidden"]):
            raise F.ApiError("You can only move your own character's token", status=403)
        if not m["players_can_move"] and not (owner and is_disengaged(conn, owner)):
            raise F.ApiError("The DM has locked token movement", status=403)
        md = map_dict(m)
        if (md.get("dungeon") or {}).get("fight"):
            raise F.ApiError("Enemies! Wait for the DM to roll initiative", status=403)
        if not clone and not roam_open(conn, md, owner, ident["campaign_id"]):
            raise F.ApiError("Hold still: the DM hasn't opened free roam", status=403, held=True)
        x = F.coerce(F.TOKEN["x"], data.get("x"), "x")
        y = F.coerce(F.TOKEN["y"], data.get("y"), "y")
        x, y = clamp_position(md, t["size"], x, y)
        if not clone and free_roam(conn, md, owner, ident["campaign_id"]) and max(abs(x - t["x"]), abs(y - t["y"])) > 1 + 1e-6:
            raise F.ApiError("Exploring: one square at a time", status=403)
        stuck = held_in_place(conn, owner) if owner else None
        if stuck:
            raise F.ApiError(f"You're {stuck} and can't move until you break free", status=403, stuck=stuck)
        if blocked_path(md, t["size"], t["x"], t["y"], x, y):
            raise F.ApiError("Solid rock is in the way — you can't move there", status=403)
        from .maps import _record_move, _snap_for_undo, taken_by
        snap, uctx = _snap_for_undo(conn, md)
        who = taken_by(conn, m["id"], token_id, t["size"], x, y)
        if who:  # no two on the same square
            raise F.ApiError(f"{who} is already standing there", status=403)
        from .movement import _check, check_move, turn_info
        turn = _check(conn, md, turn_info(conn, clone), t["x"], t["y"], x, y, None) if clone \
            else check_move(conn, md, owner, t["x"], t["y"], x, y)
        conn.execute("UPDATE map_tokens SET x = ?, y = ?, updated_at = ? WHERE id = ?", (x, y, now_iso(), token_id))
        entered = _zone_check(conn, md)
        _record_move(uctx, snap, t)
        from .dungeon_maps import after_move
        went = after_move(conn, md, t, x, y)  # a made-up map: rooms light up; the stairs lead down
        _bump(conn, m["id"])
    return jsonify({"ok": True, "x": x, "y": y, "move": turn, "zone": entered, "next_level": went})


def roam_open(conn, md, char_id, campaign_id):
    """May this hero move right now? In a fight: yes (on their turn, as always). Outside one: only while
    the DM's Free roam button is on."""
    from .campaigns import get_campaign
    from .movement import fight_turn
    if get_campaign(campaign_id)["settings"]["players"].get("roam_open", True):
        return True
    return fight_turn(conn, md, char_id) is not None


def free_roam(conn, md, char_id, campaign_id):
    """Exploring (no running fight for this hero on this map) with the DM's Free roam on:
    the hero walks one square at a time."""
    from .campaigns import get_campaign
    from .movement import fight_turn
    if not get_campaign(campaign_id)["settings"]["players"].get("free_roam"):
        return False
    return fight_turn(conn, md, char_id) is None


def _zone_check(conn, md):
    """Someone moved: an enemy who just came into a zone (Spirit Guardians) gets hit by it."""
    if not md.get("encounter_id"):
        return []
    from .combat import Ctx
    from .movement import active_zones
    from .spells import zone_entries
    enc = conn.execute("SELECT status FROM encounters WHERE id = ?", (md["encounter_id"],)).fetchone()
    if not enc or enc["status"] != "active" or not active_zones(conn, md["encounter_id"]):
        return []
    ctx = Ctx(conn, md["encounter_id"])
    lines = zone_entries(ctx)
    if lines:
        conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), md["encounter_id"]))
    return lines


PING_COOLDOWN = 5  # seconds between one player's pings


@bp.post("/api/play/ping")
def api_play_ping():
    """A player points at a spot on the shared map; everyone sees a ripple."""
    from .maps import _ping_xy, add_ping, recent_pings
    ident = _player_required()
    data = request.get_json(silent=True) or {}
    conn = get_db()
    camp = conn.execute("SELECT live_map_id FROM campaigns WHERE id = ?", (ident["campaign_id"],)).fetchone()
    if not camp or not camp["live_map_id"]:
        raise F.ApiError("There's no map shared right now")
    m = map_dict(conn.execute("SELECT * FROM maps WHERE id = ?", (camp["live_map_id"],)).fetchone())
    x, y = _ping_xy(data, m)
    last = current_app.extensions.setdefault("ping_last", {})
    wait = PING_COOLDOWN - (time.time() - last.get(ident["id"], 0))
    if wait > 0:
        raise F.ApiError(f"Wait {math.ceil(wait)} s before pinging again", status=429, wait=round(wait, 1))
    last[ident["id"]] = time.time()
    add_ping(m["id"], x, y, ident["name"], "#8fd3ff")
    return jsonify({"pings": recent_pings(m["id"])})


@bp.get("/api/play/map-image/<int:map_id>")
def api_map_image(map_id):
    ident = current_identity()
    conn = get_db()
    m = conn.execute("SELECT * FROM maps WHERE id = ?", (map_id,)).fetchone()
    if m is None or not m["image"]:
        raise F.NotFound("Not found")
    if not is_dm():
        camp = conn.execute("SELECT live_map_id FROM campaigns WHERE id = ?", (ident["campaign_id"],)).fetchone()
        if camp["live_map_id"] != map_id:
            raise F.NotFound("Not found")
    path = fog_image(map_dict(m), current_app.config["UPLOAD_DIR"], current_app.config["CACHE_DIR"])
    resp = send_file(path, max_age=0)
    resp.headers["Cache-Control"] = "no-store"
    return resp


# ---- players updating their own character ---------------------------------------------

def _own(action):
    """The player's character id, if the DM allows this action."""
    from .campaigns import get_campaign
    ident = _player_required()
    if not ident["character_id"]:
        raise F.ApiError("Ask the DM to give you a character first", status=403)
    rules = get_campaign(ident["campaign_id"])["settings"]["players"]
    if action and not rules.get(action):
        raise F.ApiError("The DM has turned this off for players", status=403)
    return ident, ident["character_id"]


@bp.post("/api/play/me/hp")
def api_me_hp():
    from .rest import change_character_hp
    ident, char_id = _own("edit_hp")
    data = request.get_json(silent=True) or {}
    if data.get("op") not in ("damage", "heal", "temp", "set"):
        raise F.ApiError("op must be damage, heal, temp or set")
    body = {k: data[k] for k in ("op", "amount", "hp", "max_hp", "temp_hp") if k in data}
    if body["op"] == "set":
        body.pop("max_hp", None)  # max HP is the DM's call
    with tx() as conn:
        change_character_hp(conn, char_id, body, by=ident["name"])
    return jsonify({"character": _own_character(get_db(), char_id)})


@bp.post("/api/play/handouts/<int:hid>/read")
def api_handout_read(hid):
    """The player opened a handout (a DM letter, a paper they found): remember it on the server, so
    it isn't "new" any more on any of their devices and never pops up again by itself."""
    from .handouts import mark_read
    ident, char_id = _own(None)
    with tx() as conn:
        if not mark_read(conn, ident["campaign_id"], char_id, hid):
            raise F.NotFound("Handout not found")
    return jsonify({"read": hid})


@bp.post("/api/play/me/dice")
def api_me_dice():
    """The player picks their character's dice colors: {body, ink} as #rrggbb, or {} for the
    classic dice. Everyone sees that character's rolls in them."""
    from .rolls import HEX, clean_dice_style
    ident, char_id = _own(None)
    data = request.get_json(silent=True) or {}
    body, ink = data.get("body"), data.get("ink")
    if body in (None, ""):
        style = {}
    elif not HEX.match(str(body)) or (ink not in (None, "") and not HEX.match(str(ink))):
        raise F.ApiError("Pick colors from the color picker")
    else:
        style = {"body": str(body).lower(), "ink": str(ink or "").lower()}
    with tx() as conn:
        conn.execute("UPDATE characters SET dice_style = ?, updated_at = ? WHERE id = ?", (json.dumps(style), now_iso(), char_id))
    return jsonify({"dice_style": clean_dice_style(style), "character": _own_character(get_db(), char_id)})


@bp.post("/api/play/me/slot")
def api_me_slot():
    ident, char_id = _own("spend_slots")
    data = request.get_json(silent=True) or {}
    level = str(data.get("level"))
    with tx() as conn:
        row = conn.execute("SELECT spell_slots FROM characters WHERE id = ?", (char_id,)).fetchone()
        slots = json.loads(row["spell_slots"] or "{}")
        slot = slots.get(level)
        if not slot or not slot.get("max"):
            raise F.ApiError("No spell slots of that level")
        try:
            used = int(data.get("used"))
        except (TypeError, ValueError):
            raise F.ApiError("used must be a number")
        slot["used"] = max(0, min(slot["max"], used))
        conn.execute("UPDATE characters SET spell_slots = ?, updated_at = ? WHERE id = ?", (json.dumps(slots), now_iso(), char_id))
    return jsonify({"character": _own_character(get_db(), char_id)})


@bp.post("/api/play/me/death")
def api_me_death():
    ident, char_id = _own("edit_hp")
    data = request.get_json(silent=True) or {}
    field = data.get("field")
    if field not in ("death_successes", "death_failures"):
        raise F.ApiError("field must be death_successes or death_failures")
    try:
        value = max(0, min(3, int(data.get("value"))))
    except (TypeError, ValueError):
        raise F.ApiError("value must be 0-3")
    with tx() as conn:
        conn.execute(f"UPDATE characters SET {field} = ?, updated_at = ? WHERE id = ?", (value, now_iso(), char_id))
        from .characters import _touch_encounters
        _touch_encounters(conn, char_id)
    return jsonify({"character": _own_character(get_db(), char_id)})


@bp.post("/api/play/me/death-save")
def api_me_death_save():
    from .rest import death_save
    from .rolls import roll_dict
    ident, char_id = _own(None)  # rolling a death save isn't changing your own HP
    data = request.get_json(silent=True) or {}
    with tx() as conn:
        roll_id = death_save(conn, ident, char_id, data.get("op_id"))
    row = get_db().execute("SELECT * FROM rolls WHERE id = ?", (roll_id,)).fetchone()
    return jsonify({"roll": roll_dict(row, ident), "character": _own_character(get_db(), char_id)})


@bp.post("/api/play/me/item")
def api_me_item():
    """The player uses a healing item from their inventory on themselves. {index}"""
    from .items import use_item
    from .rolls import roll_dict
    ident, char_id = _own(None)
    data = request.get_json(silent=True) or {}
    with tx() as conn:
        roll_id = use_item(conn, ident, char_id, data.get("index"), data.get("op_id"))
        live = conn.execute("SELECT live_map_id FROM campaigns WHERE id = ?", (ident["campaign_id"],)).fetchone()["live_map_id"]
        if live:
            _bump(conn, live)
    row = get_db().execute("SELECT * FROM rolls WHERE id = ?", (roll_id,)).fetchone()
    return jsonify({"roll": roll_dict(row, ident), "character": _own_character(get_db(), char_id)})


@bp.post("/api/play/me/hit-die")
def api_me_hit_die():
    from .rest import spend_hit_die
    from .rolls import roll_dict
    ident, char_id = _own("hit_dice")
    data = request.get_json(silent=True) or {}
    with tx() as conn:
        roll_id = spend_hit_die(conn, ident, char_id, data.get("sides"), data.get("op_id"))
    row = get_db().execute("SELECT * FROM rolls WHERE id = ?", (roll_id,)).fetchone()
    return jsonify({"roll": roll_dict(row, ident), "character": _own_character(get_db(), char_id)})


DISENGAGED = "Disengaged"


def is_disengaged(conn, char_id):
    """Took the Disengage action this turn: they may move away (even when the DM
    has locked token movement) without provoking opportunity attacks."""
    row = conn.execute("SELECT conditions FROM characters WHERE id = ?", (char_id,)).fetchone() if char_id else None
    return bool(row) and any(x.get("name") == DISENGAGED and not x.get("expired") for x in json.loads(row["conditions"] or "[]"))


@bp.post("/api/play/me/aura")
def api_me_aura():
    """The player switches their own aura (a magic item) on or off. {index, on}"""
    from .aura import toggle
    ident, char_id = _own(None)
    data = request.get_json(silent=True) or {}
    with tx() as conn:
        out = toggle(conn, char_id, data.get("index"), bool(data.get("on")))
        live = conn.execute("SELECT live_map_id FROM campaigns WHERE id = ?", (ident["campaign_id"],)).fetchone()["live_map_id"]
        if live:
            _bump(conn, live)
    return jsonify({"character": _own_character(get_db(), char_id), "aura": out})


@bp.post("/api/play/me/parry")
def api_me_parry():
    """The player parries the hit they just took (a reaction: any time, not just their turn)."""
    from .combat import Ctx, parry
    from .rest import active_combatant
    ident, char_id = _own(None)
    with tx() as conn:
        cb = active_combatant(conn, char_id)
        if cb is None:
            raise F.ApiError("Parrying is for fights, and there's no fight running")
        ctx = Ctx(conn, cb["encounter_id"], viewer=ident)
        out = parry(ctx, cb["id"], ident)
        conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), cb["encounter_id"]))
    return jsonify({"character": _own_character(get_db(), char_id), "parry": out})


@bp.post("/api/play/me/surge")
def api_me_surge():
    """Action Surge (or any sheet row with extra moves), on the player's own turn. {index}"""
    from .combat import Ctx, surge
    from .rest import active_combatant
    ident, char_id = _own(None)
    data = request.get_json(silent=True) or {}
    with tx() as conn:
        cb = active_combatant(conn, char_id)
        if cb is None:
            raise F.ApiError("Action Surge is for fights, and there's no fight running")
        ctx = Ctx(conn, cb["encounter_id"])
        if data.get("spell") is not None:  # a spell row with extra actions
            surge(ctx, cb["id"], data.get("spell"), by_player=True, where="spells")
        else:
            surge(ctx, cb["id"], data.get("index"), by_player=True)
        conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), cb["encounter_id"]))
    return jsonify({"character": _own_character(get_db(), char_id)})


@bp.post("/api/play/me/react")
def api_me_react():
    """The player uses their reaction (any time, not just on their turn): {kind: deflect | absorb |
    sentinel | redirect | burn, target (redirect), what (burn), as (their clone, for burn)}."""
    from .combat import Ctx
    from .db import claim_op
    from .reactions import react
    from .rest import active_combatant
    from .rolls import AC_NOTE, roll_dict
    ident, char_id = _own(None)
    data = request.get_json(silent=True) or {}
    kind = str(data.get("kind") or "")
    if kind not in ("deflect", "absorb", "sentinel", "redirect", "burn", "prime"):
        raise F.ApiError("Which reaction?")
    out = {}
    with tx() as conn:
        cb = active_combatant(conn, char_id)
        if cb is None:
            raise F.ApiError("Reactions are for fights, and there's no fight running")
        who = cb["id"]
        if data.get("as"):  # their clone
            from .spells import my_clones
            k = next((k for k in my_clones(conn, char_id)[0] if k["id"] == data["as"]), None)
            if k is None:
                raise F.ApiError("That clone isn't in the fight any more", status=403)
            if kind != "burn":
                raise F.ApiError(f"{k['name']} can only use its reaction by hand")
            who = k["id"]
        if claim_op(conn, data.get("op_id")):
            ctx = Ctx(conn, cb["encounter_id"], viewer=ident)
            from .spells import record, snapshot
            snap = snapshot(ctx)
            out = react(ctx, who, kind, data, ident)
            record(ctx, snap)
            conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), cb["encounter_id"]))
            live = conn.execute("SELECT live_map_id FROM campaigns WHERE id = ?", (ident["campaign_id"],)).fetchone()["live_map_id"]
            if live:
                _bump(conn, live)
    if out.get("rolls"):
        conn = get_db()
        out["rolls"] = [roll_dict(r, ident) for r in conn.execute(
            f"SELECT * FROM rolls WHERE id IN ({','.join('?' * len(out['rolls']))}) ORDER BY id", out["rolls"]).fetchall()]
    if out.get("summary"):
        out["summary"] = AC_NOTE.sub("", out["summary"])  # players never see an Armor Class
    for t in out.get("targets") or []:
        t["text"] = AC_NOTE.sub("", t.get("text") or "")
        t.pop("vs", None)
    return jsonify({"character": _own_character(get_db(), char_id), "reaction": out})


@bp.post("/api/play/me/dismiss")
def api_me_dismiss():
    """The player sends one of their clones away (de-summoned: no burst). {as: clone id}"""
    from .combat import Ctx
    from .rest import active_combatant
    from .spells import my_clones
    ident, char_id = _own(None)
    data = request.get_json(silent=True) or {}
    with tx() as conn:
        cb = active_combatant(conn, char_id)
        if cb is None:
            raise F.ApiError("There's no fight running")
        k = next((k for k in my_clones(conn, char_id)[0] if k["id"] == data.get("as")), None)
        if k is None:
            raise F.ApiError("That clone isn't in the fight any more", status=403)
        ctx = Ctx(conn, cb["encounter_id"])
        from .spells import record, snapshot
        snap = snapshot(ctx)
        dismiss(ctx, k)
        ctx.log("roster", f"{ident['name']} dismissed {k['name']}")
        record(ctx, snap)
        conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), cb["encounter_id"]))
        live = conn.execute("SELECT live_map_id FROM campaigns WHERE id = ?", (ident["campaign_id"],)).fetchone()["live_map_id"]
        if live:
            _bump(conn, live)
    return jsonify({"character": _own_character(get_db(), char_id)})


def dismiss(ctx, k):
    """A summoned clone goes away: off the map and out of the fight (on its turn, the turn moves on)."""
    from .combat import next_turn
    if ctx.enc["current_id"] == k["id"]:
        next_turn(ctx)
    ctx.conn.execute("UPDATE hp_changes SET combatant_id = NULL WHERE combatant_id = ?", (k["id"],))
    for m in ctx.conn.execute("SELECT DISTINCT map_id FROM map_tokens WHERE combatant_id = ?", (k["id"],)).fetchall():
        ctx.conn.execute("DELETE FROM map_tokens WHERE map_id = ? AND combatant_id = ?", (m["map_id"], k["id"]))
        _bump(ctx.conn, m["map_id"])
    ctx.conn.execute("DELETE FROM combatants WHERE id = ?", (k["id"],))
    from .yamato import clone_gone
    clone_gone(ctx, k)


@bp.post("/api/play/me/end-turn")
def api_me_end_turn():
    """The player ends their own turn: the fight moves on to whoever is next, like the DM's Next."""
    from .combat import Ctx, next_turn
    from .db import claim_op
    from .rest import active_combatant
    ident, char_id = _own(None)
    data = request.get_json(silent=True) or {}
    with tx() as conn:
        cb = active_combatant(conn, char_id)
        if cb is None:
            raise F.ApiError("There's no fight running")
        if data.get("as"):  # their clone's turn
            from .spells import my_clones
            cb = next(({"id": k["id"], "encounter_id": cb["encounter_id"]} for k in my_clones(conn, char_id)[0] if k["id"] == data["as"]), None)
            if cb is None:
                raise F.ApiError("That clone isn't in the fight any more", status=403)
        ctx = Ctx(conn, cb["encounter_id"])
        if claim_op(conn, data.get("op_id")):
            if ctx.enc["current_id"] != cb["id"]:
                raise F.ApiError("It isn't your turn", status=403)
            from .spells import record, snapshot
            snap = snapshot(ctx)
            ctx.log("turn", f"{ident['name']} ended {ctx.combatant(cb['id'])['name']}'s turn")
            next_turn(ctx)
            record(ctx, snap)
            conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), cb["encounter_id"]))
            live = conn.execute("SELECT live_map_id FROM campaigns WHERE id = ?", (ident["campaign_id"],)).fetchone()["live_map_id"]
            if live:
                _bump(conn, live)
    return jsonify({"character": _own_character(get_db(), char_id)})


@bp.post("/api/play/me/casts/<cast_id>/undo")
def api_me_take_back(cast_id):
    """Take back your own cast or attack right after a misclick (until anything else happens)."""
    from .combat import Ctx
    from .rest import active_combatant
    from .spells import take_back
    ident, char_id = _own(None)
    with tx() as conn:
        cb = active_combatant(conn, char_id)
        if cb is None:
            raise F.ApiError("There's no fight running")
        ctx = Ctx(conn, cb["encounter_id"])
        spell = take_back(ctx, cast_id, ident["name"], ident["id"], char_id)
        conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), cb["encounter_id"]))
    return jsonify({"character": _own_character(get_db(), char_id), "taken_back": spell})


@bp.post("/api/play/me/dash")
def api_me_dash():
    """The Dash action: twice their speed to move this turn."""
    from .movement import dash
    from .rest import active_combatant
    ident, char_id = _own(None)
    with tx() as conn:
        cb = active_combatant(conn, char_id)
        if cb is None:
            raise F.ApiError("Dash is for fights, and there's no fight running")
        dash(conn, cb["id"])
        conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), cb["encounter_id"]))
        live = conn.execute("SELECT live_map_id FROM campaigns WHERE id = ?", (ident["campaign_id"],)).fetchone()["live_map_id"]
        if live:
            _bump(conn, live)
    return jsonify({"character": _own_character(get_db(), char_id)})


@bp.post("/api/play/me/disengage")
def api_me_disengage():
    """The Disengage action: Disengaged until the end of their own turn, then it
    drops off by itself."""
    from .combat import Ctx, add_conditions
    from .rest import active_combatant
    ident, char_id = _own(None)
    with tx() as conn:
        cb = active_combatant(conn, char_id)
        if cb is None:
            raise F.ApiError("Disengage is for fights, and there's no fight running")
        from .movement import check_action, spend_action
        ctx = Ctx(conn, cb["encounter_id"])
        if ctx.enc["status"] == "active" and ctx.enc["current_id"] != cb["id"]:
            raise F.ApiError("Disengage is for your own turn", status=403)
        check_action(conn, cb["id"], "Disengage")
        spend_action(conn, cb["id"])
        add_conditions(ctx, [cb["id"]], DISENGAGED, rounds=1, note="No opportunity attacks while moving this turn", auto_expire=True)
        conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), cb["encounter_id"]))
        live = conn.execute("SELECT live_map_id FROM campaigns WHERE id = ?", (ident["campaign_id"],)).fetchone()["live_map_id"]
        if live:
            _bump(conn, live)
    return jsonify({"character": _own_character(get_db(), char_id)})


@bp.post("/api/play/cast")
def api_me_cast():
    """A player casts one of their healing or buff spells on people in the party
    (themselves included). {spell: index on the sheet, targets: [character ids], slot}.
    In a running fight it goes through the spell engine, like the DM's casts: the slot,
    concentration, temp HP and effects that count down on the caster's turn. Outside a
    fight the healing, temp HP and effect go straight onto the sheets."""
    from .combat import Ctx
    from .rest import active_combatant
    from .rolls import roll_dict
    from .spells import cast as engine_cast
    ident, char_id = _own("cast_spells")
    data = request.get_json(silent=True) or {}
    targets = data.get("targets")
    conn = get_db()
    me = F.decode_row(conn.execute("SELECT * FROM characters WHERE id = ?", (char_id,)).fetchone(), F.CHARACTER)
    try:
        index = int(data.get("spell"))
        spell = spell_info((me.get("spells") or [])[index])
    except (TypeError, ValueError, IndexError):
        raise F.ApiError("That spell isn't on your sheet any more")
    if spell["summon"] and not targets:
        return _summon_from_phone(ident, char_id, index, data)
    if spell["self_only"]:
        targets = [char_id]  # Totem Spirit: Bear: only ever on the one casting it
    if not isinstance(targets, list) or not targets or len(targets) > 12 or not all(isinstance(t, int) and not isinstance(t, bool) for t in targets):
        raise F.ApiError("Pick who the spell is for")
    targets = list(dict.fromkeys(targets))
    op_id = str(data.get("op_id") or "")[:80] or None
    if not spell_helps(spell):
        raise F.ApiError(f"{spell['name']} doesn't heal or boost anyone. Ask the DM to apply it.")
    marks = ",".join("?" * len(targets))
    rows = conn.execute(f"SELECT id, name FROM characters WHERE id IN ({marks}) AND campaign_id = ? AND archived = 0 AND kind = 'pc'",
                        (*targets, ident["campaign_id"])).fetchall()
    if len(rows) != len(targets):
        raise F.ApiError("You can only cast this on people in your party", status=403)
    names = {r["id"]: r["name"] for r in rows}
    effect = (spell["condition"] or spell["name"]) if spell_lasts(spell) else ""
    with tx() as conn:
        from .db import claim_op
        if not claim_op(conn, op_id):
            return jsonify({"character": _own_character(conn, char_id), "repeat": True})
        mine = active_combatant(conn, char_id)
        cbs = {}
        if mine:
            for t in targets:
                row = conn.execute("SELECT id FROM combatants WHERE encounter_id = ? AND character_id = ?", (mine["encounter_id"], t)).fetchone()
                if row:
                    cbs[t] = row["id"]
        if mine and len(cbs) == len(targets):
            ctx = Ctx(conn, mine["encounter_id"], viewer=ident)
            from .movement import check_action
            if not spell["no_action"]:
                check_action(conn, mine["id"], "spells")
            from .spells import remember, snapshot as undo_snapshot
            snap = undo_snapshot(ctx)
            result = engine_cast(ctx, mine["id"], {"spell": index, "targets": [cbs[t] for t in targets], "slot": data.get("slot")}, ident)
            remember(ctx, result["cast_id"], snap, result, mine["id"], ident["id"])
            conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), ctx.enc["id"]))
        else:
            result = _cast_outside_a_fight(conn, ident, me, spell, targets, names, data.get("slot"))
    conn = get_db()
    rolls = [roll_dict(r, ident) for r in conn.execute(
        f"SELECT * FROM rolls WHERE id IN ({','.join('?' * len(result['rolls'])) or 'NULL'}) ORDER BY id", result["rolls"]).fetchall()]
    result["rolls"] = rolls
    by_name = {t["name"]: t for t in result["targets"]}
    out = {"character": _own_character(conn, char_id), "spell": spell["name"], "effect": effect, "cast": result,
           "targets": [names[t] for t in targets],
           "added": [n for n in (names[t] for t in targets) if by_name.get(n, {}).get("effect_how") in ("added", "refreshed")],
           "skipped": [n for n in (names[t] for t in targets) if by_name.get(n, {}).get("effect_how") == "already"]}
    heal = next((r for r in rolls if r["kind"] == "heal"), None)
    if heal:
        out["roll"] = heal
    return jsonify(out)


def _attack_spec(row, c):
    """A sheet attack as the spell engine reads it: rolls to hit (house rule: d20 + bonus vs AC),
    then the damage, any condition it leaves and its cooldown. Built here from the sheet,
    never from what the phone sends."""
    import re
    from . import dice
    from .combat import attack_cast
    from .rules import DAMAGE_TYPES
    spec = attack_cast(row, derived(c))
    if spec:
        return spec
    text = str(row.get("damage") or "")
    expr = dice.damage_expression(text)
    if not expr:
        raise F.ApiError(f"{(row.get('name') or 'That attack').strip()} has no damage dice to roll — ask the DM")
    return {"name": (row.get("name") or "Attack").strip() or "Attack", "effect": "damage", "dice": expr, "level": 0,
            "damage_type": next((t for t in DAMAGE_TYPES if re.search(rf"\b{t}\b", text, re.I)), ""), "hit": "attack",
            "attack_bonus": dice.attack_bonus(str(row.get("bonus") or "")) or 0, "cooldown": parse_cooldown(row),
            "dmg_mult": dmg_mult(row) if stance_mult(row) == 1 else 1, "notes": str(row.get("notes") or "")[:300], "move": True}


def _help_spec(row):
    """A sheet row that helps the party, used from the phone like the DM's map does: healing
    (Lux's Mend: 1d8) or a boost to AC (Sheild of faith: +2 AC). Built from the sheet."""
    from . import dice
    name = (row.get("name") or "Attack").strip() or "Attack"
    if is_healing(row):
        expr = dice.damage_expression(str(row.get("damage") or ""))
        if not expr:
            raise F.ApiError(f"{name} has no healing dice to roll — ask the DM")
        return {"name": name, "effect": "heal", "dice": expr, "level": 0, "cooldown": parse_cooldown(row), "notes": "", "move": True}
    return {"name": name, "effect": "buff", "condition": name, "ac": _ac_in(row), "level": 0, "cooldown": parse_cooldown(row),
            "notes": str(row.get("notes") or "")[:300], "move": True}


@bp.post("/api/play/me/use")
def api_me_use():
    """A player uses one of their attacks or harmful spells, the way the DM does on the map:
    {what: "attack" | "spell", index, targets: [combatant ids], slot}. Only on their own turn,
    within their actions; at anyone else in the fight, teammates too (friendly fire), never themselves.
    The server rolls to hit against AC (which the player never sees), the damage and effects."""
    from .combat import Ctx
    from .db import claim_op
    from .movement import check_action
    from .rest import active_combatant
    from .rolls import AC_NOTE, roll_dict
    from .spells import cast as engine_cast
    ident, char_id = _own(None)
    data = request.get_json(silent=True) or {}
    what, targets = data.get("what"), data.get("targets")
    if what not in ("attack", "spell"):
        raise F.ApiError("what must be attack or spell")
    if not isinstance(targets, list) or len(targets) > 12 or not all(isinstance(t, int) and not isinstance(t, bool) for t in targets):
        raise F.ApiError("Pick who it's aimed at")
    targets = list(dict.fromkeys(targets))
    conn = get_db()
    c = F.decode_row(conn.execute("SELECT * FROM characters WHERE id = ?", (char_id,)).fetchone(), F.CHARACTER)
    rows = c["attacks"] if what == "attack" else c["spells"]
    clone = None
    if data.get("as"):  # their clone attacks, on its turn, with its own attacks (Slash)
        from .spells import clone_attacks, my_clones
        clone = next((k for k in my_clones(conn, char_id)[0] if k["id"] == data["as"]), None)
        if clone is None:
            raise F.ApiError("That clone isn't in the fight any more", status=403)
        if what != "attack":
            raise F.ApiError(f"{clone['name']} can only use its attacks")
        rows = clone_attacks(clone)
    try:
        row = (rows or [])[int(data.get("index"))]
    except (TypeError, ValueError, IndexError):
        raise F.ApiError("That isn't on your sheet any more")
    helping = False  # healing or a boost: on their own side (themselves too), never enemies
    if clone:
        spell = row["spec"]
    elif what == "attack" and (is_healing(row) or _ac_in(row) > 0):
        spell, helping = _help_spec(row), True
    elif what == "attack":
        spell = _attack_spec(row, c)
    else:
        spell = int(data.get("index"))
        sp = spell_info(row)
        if (spell_helps(sp) and not sp["terrain"]) or sp["aura"] or sp["summon"]:
            raise F.ApiError(f"{sp['name']} isn't aimed at enemies")
    ground = what == "spell" and bool(sp["terrain"])  # Mend Earth: the squares it covers on the map
    if not targets and not (what == "spell" and (sp["zone"] or ground)):  # a zone finds who's in it by itself
        raise F.ApiError("Pick who it's aimed at")
    with tx() as conn:
        if not claim_op(conn, data.get("op_id")):
            return jsonify({"character": _own_character(conn, char_id), "repeat": True})
        mine = active_combatant(conn, char_id)
        if mine is None:
            raise F.ApiError("Attacks on enemies are for fights, and there's no fight running")
        if clone:
            mine = {"id": clone["id"], "encounter_id": mine["encounter_id"]}
        ctx = Ctx(conn, mine["encounter_id"], viewer=ident)
        if ctx.enc["current_id"] != mine["id"]:
            raise F.ApiError("It's not your turn yet — you can attack when your turn comes round", status=403)
        live = conn.execute("SELECT live_map_id FROM campaigns WHERE id = ?", (ident["campaign_id"],)).fetchone()["live_map_id"]
        if helping:  # healing and boosts go on their side: teammates, allies like the clone, themselves
            side = {r["id"] for r in conn.execute(
                "SELECT c.id FROM combatants c LEFT JOIN characters ch ON ch.id = c.character_id WHERE c.encounter_id = ? AND c.hidden = 0 "
                "AND c.kind != 'enemy' AND COALESCE(ch.status, c.status) NOT IN ('dead', 'defeated', 'fled')", (mine["encounter_id"],))}
            if not set(targets) <= side:
                raise F.ApiError(f"{spell['name']} is for your side — pick a teammate (or yourself)", status=403)
        else:
            # anyone else in the fight can be hit, teammates too (friendly fire: be careful), never yourself
            if mine["id"] in targets:
                raise F.ApiError("You can't attack yourself", status=403)
            fair = {r["id"] for r in conn.execute(
                "SELECT c.id FROM combatants c LEFT JOIN characters ch ON ch.id = c.character_id WHERE c.encounter_id = ? AND c.hidden = 0 "
                "AND COALESCE(ch.status, c.status) NOT IN ('dead', 'defeated', 'fled')", (mine["encounter_id"],))}
            if not set(targets) <= fair:
                raise F.ApiError("They aren't in this fight", status=403)
        check_action(conn, mine["id"], row.get("name") or "that")
        extra = {}
        if ground:
            extra = _ground_cells(conn, live, mine, sp, data.get("cells"))
        if what == "attack" and not helping:  # physical moves: only at enemies right next to you (or within their reach)
            from .movement import check_reach
            from .rules import melee_reach
            check_reach(conn, mine["encounter_id"], mine["id"], targets, row["reach"] if clone else melee_reach(row), (row.get("name") or "That attack").strip())
        from .spells import remember, snapshot as undo_snapshot
        snap = undo_snapshot(ctx)
        aim = data.get("aim_at")  # where an area was aimed (the map draws the blast there)
        if isinstance(aim, list) and len(aim) == 2 and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in aim):
            extra["aim_at"] = [round(float(aim[0]), 2), round(float(aim[1]), 2)]
        result = engine_cast(ctx, mine["id"], dict({"spell": spell, "targets": targets, "slot": data.get("slot")}, **extra), ident)
        remember(ctx, result["cast_id"], snap, result, mine["id"], ident["id"])
        conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), ctx.enc["id"]))
        if live:
            _bump(conn, live)
    conn = get_db()
    result["rolls"] = [roll_dict(r, ident) for r in conn.execute(
        f"SELECT * FROM rolls WHERE id IN ({','.join('?' * len(result['rolls'])) or 'NULL'}) ORDER BY id", result["rolls"]).fetchall()]
    # what the player reads: no Armor Class
    result["summary"] = AC_NOTE.sub("", result["summary"])
    for t in result["targets"]:
        t["text"] = AC_NOTE.sub("", t.get("text") or "")
        t.pop("ac", None)
    return jsonify({"character": _own_character(conn, char_id), "cast": result})


def _ground_cells(conn, live, mine, sp, cells):
    """Moni's Mend Earth from the phone: the squares she aimed it at, on the map everyone sees,
    no farther from her than its range (plus its own size)."""
    from .maps import ft_per_square_of
    if not live:
        raise F.ApiError("The DM needs to share the map first")
    if not isinstance(cells, list) or not cells or len(cells) > 400:
        raise F.ApiError("Aim it on the map first")
    md = map_dict(conn.execute("SELECT * FROM maps WHERE id = ?", (live,)).fetchone())
    me = conn.execute("SELECT t.x, t.y, t.size FROM map_tokens t LEFT JOIN combatants cb ON cb.id = t.combatant_id WHERE t.map_id = ? "
                      "AND (t.combatant_id = ? OR (cb.character_id IS NOT NULL AND cb.character_id = (SELECT character_id FROM combatants WHERE id = ?)) "
                      "OR (t.character_id IS NOT NULL AND t.character_id = (SELECT character_id FROM combatants WHERE id = ?))) LIMIT 1",
                      (live, mine["id"], mine["id"], mine["id"])).fetchone()
    area = sp["area"] if isinstance(sp.get("area"), dict) else parse_area(sp.get("area")) or parse_area(sp.get("notes"))
    if me is not None and area:
        per = ft_per_square_of(md)
        reach = (area["range"] + area["size"]) / per + (me["size"] or 1)
        for cell in cells:
            try:
                x, y = int(cell[0]), int(cell[1])
            except (TypeError, ValueError, IndexError):
                raise F.ApiError("Aim it on the map first")
            if max(abs(x - me["x"]), abs(y - me["y"])) > reach:
                raise F.ApiError(f"That's out of range — {sp['name']} reaches {area['range']} ft")
    return {"map_id": live, "cells": cells}


def _summon_from_phone(ident, char_id, index, data):
    """A player casts their own summoning spell (Yamato's clone) on their turn in a fight."""
    from .combat import Ctx
    from .db import claim_op
    from .rest import active_combatant
    from .rolls import roll_dict
    from .spells import cast as engine_cast
    with tx() as conn:
        if not claim_op(conn, str(data.get("op_id") or "")[:80] or None):
            return jsonify({"character": _own_character(conn, char_id), "repeat": True})
        mine = active_combatant(conn, char_id)
        if mine is None:
            raise F.ApiError("You can only summon in a fight")
        ctx = Ctx(conn, mine["encounter_id"], viewer=ident)
        if ctx.enc["current_id"] != mine["id"]:
            raise F.ApiError("You can cast it on your own turn", status=403)
        from .movement import check_action
        check_action(conn, mine["id"], "spells")
        from .spells import remember, snapshot as undo_snapshot
        snap = undo_snapshot(ctx)
        live = conn.execute("SELECT live_map_id FROM campaigns WHERE id = ?", (ident["campaign_id"],)).fetchone()["live_map_id"]
        at = data.get("at")  # the square they tapped, on the map they can see
        if isinstance(at, dict):
            if not live or at.get("map_id") != live:
                raise F.ApiError("Pick the square on the map you can see")
            from .maps import fog_get
            md = map_dict(conn.execute("SELECT * FROM maps WHERE id = ?", (live,)).fetchone())
            try:
                hidden = md["fog_enabled"] and not fog_get(md, int(at.get("x")), int(at.get("y")))
            except (TypeError, ValueError):
                raise F.ApiError("Pick a square on the map for it")
            if hidden:
                raise F.ApiError("You can't see that square — pick one you can see")
        result = engine_cast(ctx, mine["id"], {"spell": index, "targets": [], "slot": data.get("slot"), "at": at if isinstance(at, dict) else None}, ident)
        remember(ctx, result["cast_id"], snap, result, mine["id"], ident["id"])
        conn.execute("UPDATE encounters SET rev = rev + 1, updated_at = ? WHERE id = ?", (now_iso(), ctx.enc["id"]))
        if live:
            _bump(conn, live)
    conn = get_db()
    result["rolls"] = [roll_dict(r, ident) for r in conn.execute(
        f"SELECT * FROM rolls WHERE id IN ({','.join('?' * len(result['rolls'])) or 'NULL'}) ORDER BY id", result["rolls"]).fetchall()]
    return jsonify({"character": _own_character(conn, char_id), "spell": result["spell"], "cast": result, "targets": [], "added": [], "skipped": []})


def _cast_outside_a_fight(conn, ident, me, sp, targets, names, slot):
    """Healing, temp HP and the effect, straight onto the party's sheets."""
    from . import dice
    from .rest import change_character_hp, put_effect
    from .rolls import save_roll
    from .spells import spell_dice
    d = derived(me)
    mod = d["mods"][d["spell"]["ability"]] if d["spell"] else None
    level = sp["level"]
    try:
        slot = int(slot) if slot not in (None, "") else level
    except (TypeError, ValueError):
        raise F.ApiError("Slot level must be a number")
    if level and not level <= slot <= 9:
        raise F.ApiError(f"{sp['name']} is a level {level} spell — cast it with a slot of level {level} or higher")
    from .combat import slots_used
    slots = (me.get("spell_slots") or {}) if slots_used(me["campaign_id"]) else {}
    spent = False
    if level and any(isinstance(v, dict) and (v.get("max") or 0) > 0 for v in slots.values()):
        cur = dict(slots.get(str(slot)) or {})
        if (cur.get("max") or 0) - (cur.get("used") or 0) <= 0:
            raise F.ApiError(f"You have no level {slot} slots left")
        cur["used"] = (cur.get("used") or 0) + 1
        slots = dict(slots, **{str(slot): cur})
        conn.execute("UPDATE characters SET spell_slots = ?, updated_at = ? WHERE id = ?", (json.dumps(slots), now_iso(), me["id"]))
        spent = True
    who = ", ".join(names[t] for t in targets)
    ids = {"character_id": me["id"]}
    roll_ids, results = [], {t: [] for t in targets}

    def roll(text, label, kind, outcome):
        try:
            r = dice.roll(spell_dice(sp, text, mod, slot)) if not spell_dice(sp, text, mod, slot).lstrip("-").isdigit() else None
        except dice.DiceError as e:
            raise F.ApiError(f"{sp['name']}: {e}")
        if r is None:
            n = int(spell_dice(sp, text, mod, slot))
            r = {"terms": [{"type": "mod", "value": n}], "modifier": n, "total": n, "natural": None, "expression": str(n), "mode": "normal"}
        r = dict(r, applied=True)
        roll_ids.append(save_roll(conn, ident, ident["campaign_id"], r, label=label, kind=kind, subject=me["name"], ids=ids,
                                  outcome=outcome(max(0, r["total"]))))
        return max(0, r["total"])

    by = f"{sp['name']}, {me['name']}"
    if sp["kind"] == "heal" and sp["dice"]:
        amount = roll(sp["dice"], f"{sp['name']} healing", "heal", lambda n: f"Heals {who} for {n}")
        for t in targets:
            change_character_hp(conn, t, {"op": "heal", "amount": amount}, by=by)
            results[t].append(f"heals {amount}")
    if sp["temp_hp"]:
        amount = roll(sp["temp_hp"], f"{sp['name']} temp HP", "heal", lambda n: f"{n} temp HP for {who}")
        for t in targets:
            change_character_hp(conn, t, {"op": "temp", "amount": amount}, by=by)
            results[t].append(f"{amount} temp HP")
    how = {}
    if spell_lasts(sp):
        name = sp["condition"] or sp["name"]
        extra = {k: sp[k] for k in ("roll_mod", "dmg_mod", "adv", "max_hp") if sp[k]}
        for t in targets:
            done = put_effect(conn, t, name, sp["rounds"], sp["ac"], sp["name"] if sp["condition"] else "", me["id"], extra=extra)
            how[t] = "added" if done else "already"
            results[t].append(name if done else f"already {name}")
    lines = [{"name": names[t], "how": "auto", "amount": None, "effect_how": how.get(t),
              "text": names[t] + (" — " + ", ".join(results[t]) if results[t] else "")} for t in targets]
    summary = f"{me['name']} casts {sp['name']}" + (f" with a level {slot} slot" if spent else "") + ": " + "; ".join(x["text"] for x in lines)
    return {"spell": sp["name"], "kind": sp["kind"], "caster": me["name"], "slot": slot if level else 0, "spent": spent,
            "lands": "auto", "targets": lines, "summary": summary, "rolls": roll_ids, "concentration": False}


# ---- DM: managing who's at the table ---------------------------------------------------

def _dm_required():
    if not is_dm():
        raise F.ApiError("Only the DM can do that.", status=403)


@bp.get("/api/campaigns/<int:cid>/players")
def api_players(cid):
    _dm_required()
    conn = get_db()
    camp = conn.execute("SELECT join_code, live_map_id FROM campaigns WHERE id = ?", (cid,)).fetchone()
    if camp is None:
        raise F.NotFound("Campaign not found")
    rows = conn.execute(
        "SELECT p.id, p.name, p.character_id, p.created_at, p.last_seen, ch.name AS character_name FROM players p "
        "LEFT JOIN characters ch ON ch.id = p.character_id WHERE p.campaign_id = ? AND p.revoked = 0 ORDER BY p.created_at",
        (cid,)).fetchall()
    return jsonify({"join_code": camp["join_code"], "live_map_id": camp["live_map_id"],
                    "players": [dict(r) for r in rows],
                    # hosted mode: the container's own network addresses mean nothing to players
                    "addresses": [] if current_app.config.get("PUBLIC_URL") else lan_addresses(),
                    "public_url": current_app.config.get("PUBLIC_URL") or None,
                    "port": request.host.rsplit(":", 1)[-1] if ":" in request.host else "80"})


@bp.get("/api/join-qr")
def api_join_qr():
    """The QR code (PNG) for a join link, for the Players page: players point their camera at it."""
    from flask import Response
    from .qr import png
    _dm_required()
    url = str(request.args.get("url") or "")
    if not url.startswith(("http://", "https://")) or len(url) > 200:
        raise F.ApiError("That isn't a join link")
    resp = Response(png(url, scale=int(request.args.get("scale") or 8) if str(request.args.get("scale") or "8").isdigit() else 8), mimetype="image/png")
    resp.headers["Cache-Control"] = "no-store"
    return resp


@bp.post("/api/campaigns/<int:cid>/join-code")
def api_join_code(cid):
    _dm_required()
    action = (request.get_json(silent=True) or {}).get("action", "new")
    code = None
    with tx() as conn:
        if action == "new":
            while True:
                code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(6))
                if not conn.execute("SELECT 1 FROM campaigns WHERE join_code = ?", (code,)).fetchone():
                    break
        conn.execute("UPDATE campaigns SET join_code = ? WHERE id = ?", (code, cid))
    return jsonify({"join_code": code})


@bp.patch("/api/players/<int:pid>")
def api_player_patch(pid):
    _dm_required()
    data = request.get_json(silent=True) or {}
    with tx() as conn:
        p = conn.execute("SELECT * FROM players WHERE id = ?", (pid,)).fetchone()
        if p is None:
            raise F.NotFound("Player not found")
        char_id = data.get("character_id")
        if char_id:
            ok = conn.execute("SELECT 1 FROM characters WHERE id = ? AND campaign_id = ?", (char_id, p["campaign_id"])).fetchone()
            if not ok:
                raise F.ApiError("That character isn't in this campaign")
            conn.execute("UPDATE players SET character_id = NULL WHERE character_id = ? AND id != ?", (char_id, pid))
        conn.execute("UPDATE players SET character_id = ? WHERE id = ?", (char_id or None, pid))
    return jsonify({"ok": True})


@bp.delete("/api/players/<int:pid>")
def api_player_kick(pid):
    _dm_required()
    with tx() as conn:
        conn.execute("UPDATE players SET revoked = 1 WHERE id = ?", (pid,))
    return jsonify({"ok": True})


def _primary_ip():
    """The address this computer uses on its home network (the one with the default route)."""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return None


def lan_addresses():
    """Addresses other devices can use, most useful first: the home-network
    address, then Tailscale (only reachable from your Tailscale devices).
    Virtual adapters (WSL, Hyper-V, Docker) are left out: nothing else can reach them."""
    primary = _primary_ip()
    found = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            found.add(info[4][0])
    except OSError:
        pass
    if primary:
        found.add(primary)
    out = []
    if primary and not primary.startswith("127."):
        out.append({"ip": primary, "label": "Home network (same Wi-Fi)"})
    for ip in sorted(found):
        if ip == primary or ip.startswith(("127.", "169.254.")):
            continue
        a, b = (int(x) for x in ip.split(".")[:2])
        if a == 100 and 64 <= b <= 127:
            out.append({"ip": ip, "label": "Tailscale (only from your Tailscale devices)"})
    return out
