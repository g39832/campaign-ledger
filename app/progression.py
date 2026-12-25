"""Leveling up: what the next level brings, doing it in one step, and taking it back.

A level-up only ever adds: level, HP, a hit die, the ability points chosen and the features typed in.
Everything else on the sheet (house rules, custom moves, notes) is left exactly as it was. What changed
is written down, so it can be undone, and undo refuses if the sheet was edited since.
"""
import json
import re

from flask import Blueprint, jsonify, request

from . import fields as F
from .characters import _touch_encounters, get_character
from .db import claim_op, get_db, new_uid, now_iso, tx
from .rules import ABILITIES, ability_mod, parse_hit_dice, proficiency_bonus

bp = Blueprint("progression", __name__, url_prefix="/api")

XP = [0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000, 85000, 100000, 120000, 140000, 165000, 195000, 225000, 265000, 305000, 355000]
HIT_DIE = {"barbarian": 12, "fighter": 10, "paladin": 10, "ranger": 10, "bard": 8, "cleric": 8, "druid": 8, "monk": 8, "rogue": 8,
           "warlock": 8, "sorcerer": 6, "wizard": 6}
ASI = (4, 8, 12, 16, 19)
EXTRA_ASI = {"fighter": (6, 14), "rogue": (10,)}


def level_for_xp(xp):
    return max(i for i, need in enumerate(XP, 1) if xp >= need)


def _class(ch):
    text = (ch["class_name"] or "").lower()
    return next((k for k in HIT_DIE if re.search(rf"\b{k}\b", text)), None)


def _homebrew_class(conn, ch):
    r = conn.execute("SELECT data FROM homebrew WHERE campaign_id = ? AND kind = 'class' AND lower(name) = ?",
                     (ch["campaign_id"], (ch["class_name"] or "").strip().lower())).fetchone()
    return json.loads(r["data"]) if r else None


def _level_lines(text, level):
    """Lines of a homebrew class for one level: '3: Shadow Step. You can...'"""
    out = []
    for line in str(text or "").splitlines():
        m = re.match(r"\s*(?:level\s*)?(\d+)\s*[:.\-–]\s*(.+)", line, re.I)
        if m and int(m.group(1)) == level:
            out.append(m.group(2).strip())
    return "\n".join(out)


def preview(conn, ch):
    lv = int(ch["level"] or 1)
    cls, brew = _class(ch), _homebrew_class(conn, ch)
    dice = parse_hit_dice(ch["hit_dice"])
    die = dice[0][1] if dice else HIT_DIE.get(cls)
    if brew and str(brew.get("hit_die") or "").strip().lstrip("dD") in ("6", "8", "10", "12"):
        die = int(str(brew["hit_die"]).strip().lstrip("dD"))
    con = ability_mod((ch["abilities"] or {}).get("con", 10))
    nxt = lv + 1
    return {"level": lv, "next": nxt if lv < 20 else None, "xp": ch["xp"], "xp_needed": XP[lv] if lv < 20 else None, "ready": lv < 20 and ch["xp"] >= XP[min(lv, 19)],
            "die": die or 8, "die_known": bool(die), "con": con, "average": max(1, (die or 8) // 2 + 1 + con),
            "prof": [proficiency_bonus(lv, ch["prof_override"]), proficiency_bonus(nxt, ch["prof_override"])],
            "asi": nxt in ASI + EXTRA_ASI.get(cls, ()), "features": _level_lines((brew or {}).get("features"), nxt)}


def history(conn, char_id):
    return [{"id": r["id"], "from": r["from_level"], "to": r["to_level"], "note": r["note"], "undone": bool(r["undone"]), "created_at": r["created_at"]}
            for r in conn.execute("SELECT * FROM level_ups WHERE character_id = ? ORDER BY id DESC LIMIT 40", (char_id,))]


@bp.get("/characters/<int:char_id>/level-up")
def api_preview(char_id):
    ch = get_character(char_id)
    return jsonify({"preview": preview(get_db(), ch), "history": history(get_db(), char_id)})


def add_hit_die(text, die):
    """One more of that die: '4d10' -> '5d10', '3d8 + 2d10' -> '3d8 + 3d10', '' -> '1d8'."""
    m = re.search(rf"(\d+)(\s*d\s*{die})\b", text or "", re.I)
    if m:
        return text[:m.start()] + str(int(m.group(1)) + 1) + m.group(2) + text[m.end():]
    return f"{text.strip()} + 1d{die}" if (text or "").strip() else f"1d{die}"


@bp.post("/characters/<int:char_id>/level-up")
def api_level_up(char_id):
    """{hp, die, abilities: {str: 1}, feature} One level at a time."""
    data = request.get_json(silent=True) or {}
    hp, die = data.get("hp"), data.get("die")
    if not isinstance(hp, int) or isinstance(hp, bool) or not 0 <= hp <= 100:
        raise F.ApiError("HP gained must be a whole number from 0 to 100")
    if die not in (6, 8, 10, 12):
        raise F.ApiError("The hit die must be a d6, d8, d10 or d12")
    points = data.get("abilities") or {}
    if not isinstance(points, dict) or any(k not in ABILITIES or not isinstance(v, int) or isinstance(v, bool) or not 0 <= v <= 2 for k, v in points.items()) or sum(points.values()) > 2:
        raise F.ApiError("Spread up to 2 points over the abilities")
    feature = str(data.get("feature") or "").strip()[:8000]
    with tx() as conn:
        ch = get_character(char_id, conn)
        if (ch.get("wild_shape") if isinstance(ch.get("wild_shape"), dict) else json.loads(ch.get("wild_shape") or "{}")).get("active"):
            raise F.ApiError("Change back from Wild Shape first")
        lv = int(ch["level"] or 1)
        if lv >= 20:
            raise F.ApiError("They're already level 20")
        if claim_op(conn, data.get("op_id")):
            after = {"level": lv + 1, "max_hp": ch["max_hp"] + hp, "current_hp": ch["current_hp"] + hp, "hit_dice": add_hit_die(ch["hit_dice"], die)}
            if any(points.values()):
                ab = dict(ch["abilities"])
                for k, v in points.items():
                    if v:
                        ab[k] = int(ab.get(k, 10)) + v
                        if ab[k] > 20:
                            raise F.ApiError("A level-up can't take an ability above 20")
                after["abilities"] = ab
            if feature:
                after["features"] = (ch["features"].rstrip() + "\n\n" if ch["features"].strip() else "") + f"Level {lv + 1}\n{feature}"
                if len(after["features"]) > 20000:
                    raise F.ApiError("Features & traits is full. Shorten it first.")
            before = {k: ch[k] for k in after}
            conn.execute(f"UPDATE characters SET {', '.join(k + ' = ?' for k in after)}, updated_at = ? WHERE id = ?",
                         [F.to_db(F.CHARACTER[k], v) for k, v in after.items()] + [now_iso(), char_id])
            note = ", ".join([f"+{hp} HP"] + [f"+{v} {k.upper()}" for k, v in points.items() if v] + ([feature.splitlines()[0][:80]] if feature else []))
            conn.execute("INSERT INTO level_ups (uid, character_id, from_level, to_level, note, before, after, created_at) VALUES (?,?,?,?,?,?,?,?)",
                         (new_uid(), char_id, lv, lv + 1, note, json.dumps(before), json.dumps(after), now_iso()))
            _touch_encounters(conn, char_id)
    ch = get_character(char_id)
    return jsonify({"character": ch, "preview": preview(get_db(), ch), "history": history(get_db(), char_id)})


@bp.post("/characters/<int:char_id>/level-up/undo")
def api_undo(char_id):
    data = request.get_json(silent=True) or {}
    with tx() as conn:
        ch = get_character(char_id, conn)
        if not claim_op(conn, data.get("op_id")):  # a retry of an undo that already went through
            return jsonify({"character": ch, "preview": preview(conn, ch), "history": history(conn, char_id)})
        r = conn.execute("SELECT * FROM level_ups WHERE character_id = ? AND undone = 0 ORDER BY id DESC LIMIT 1", (char_id,)).fetchone()
        if r is None:
            raise F.ApiError("There's no level-up to undo")
        before, after = json.loads(r["before"]), json.loads(r["after"])
        changed = [k for k in after if k != "current_hp" and ch[k] != after[k]]
        if changed:
            raise F.ApiError("The sheet has been edited since that level-up (" + ", ".join(k.replace("_", " ") for k in changed) + "), so it can't be undone in one step. Change those by hand.")
        # hurt or healed since: they keep that, minus the HP the level gave
        before["current_hp"] = max(0, min(before["max_hp"], ch["current_hp"] - (after["max_hp"] - before["max_hp"])))
        conn.execute(f"UPDATE characters SET {', '.join(k + ' = ?' for k in before)}, updated_at = ? WHERE id = ?",
                     [F.to_db(F.CHARACTER[k], v) for k, v in before.items()] + [now_iso(), char_id])
        conn.execute("UPDATE level_ups SET undone = 1 WHERE id = ?", (r["id"],))
        _touch_encounters(conn, char_id)
    ch = get_character(char_id)
    return jsonify({"character": ch, "preview": preview(get_db(), ch), "history": history(get_db(), char_id)})
