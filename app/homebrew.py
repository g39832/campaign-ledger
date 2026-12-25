"""Homebrew: the DM's own species, classes, feats, items, spells, conditions and rules, per campaign.
Kept apart from the built-in lists, and offered next to them (marked Homebrew) wherever those are used."""
import json

from flask import Blueprint, jsonify, request

from . import fields as F
from .db import claim_op, get_db, new_uid, now_iso, tx

bp = Blueprint("homebrew", __name__, url_prefix="/api")
RULESETS = ("", "2014", "2024")


def _f(key, label, kind="text", hint=""):
    return {"key": key, "label": label, "type": kind, "hint": hint}


_DESC = _f("text", "What it does")
KINDS = {
    "species": ("Species", "Species", [_f("speed", "Speed", "line", "30 ft."), _f("size", "Size", "line", "Medium"), _f("traits", "Traits"), _DESC]),
    "class": ("Class", "Classes", [_f("hit_die", "Hit die", "line", "d8"), _f("ability", "Main ability", "line"), _f("features", "Features by level", "text", "One per line, starting with the level: “3: Shadow Step. You can…” Level up shows the right ones."), _DESC]),
    "subclass": ("Subclass", "Subclasses", [_f("of", "Of the class", "line"), _f("features", "Features by level"), _DESC]),
    "background": ("Background", "Backgrounds", [_f("skills", "Skills", "line"), _f("gear", "Starting gear", "line"), _DESC]),
    "feat": ("Feat", "Feats", [_f("needs", "Prerequisite", "line"), _DESC]),
    "spell": ("Spell", "Spells", [_f("level", "Level (0 = cantrip)", "number"), _f("school", "School", "line"), _f("time", "Casting time", "line", "1 action"), _f("range", "Range", "line", "60 ft."),
                                  _f("components", "Components", "line", "V, S"), _f("duration", "Duration", "line"), _f("concentration", "Concentration", "bool"), _f("ritual", "Ritual", "bool"),
                                  _f("effect", "It", "effect"), _f("dice", "Dice", "line", "3d6, or 1d8+mod"), _f("damage_type", "Damage type", "line"), _f("hit", "How it lands", "hit"), _DESC]),
    "weapon": ("Weapon", "Weapons", [_f("damage", "Damage & type", "line", "1d8 slashing"), _f("props", "Properties", "line"), _f("weight", "Weight (lb)", "number"), _DESC]),
    "armor": ("Armor", "Armor", [_f("ac", "Armor class", "number"), _f("dex_cap", "Most Dexterity that counts (empty = all)", "number"), _f("weight", "Weight (lb)", "number"), _DESC]),
    "item": ("Item", "Items", [_f("rarity", "Rarity", "line"), _f("weight", "Weight (lb)", "number"), _DESC]),
    "condition": ("Condition", "Conditions", [_DESC]),
    "rule": ("Rule", "House rules", [_DESC]),
}


def listing(conn, cid, kind=None):
    sql, p = "SELECT * FROM homebrew WHERE campaign_id = ?", [cid]
    if kind:
        sql, p = sql + " AND kind = ?", p + [kind]
    return [{"id": r["id"], "kind": r["kind"], "name": r["name"], "ruleset": r["ruleset"], "data": json.loads(r["data"]), "updated_at": r["updated_at"]}
            for r in conn.execute(sql + " ORDER BY name COLLATE NOCASE, id", p)]


def _clean(kind, name, ruleset, data):
    if kind not in KINDS:
        raise F.ApiError("Unknown kind of homebrew")
    name = str(name or "").strip()[:200]
    if not name:
        raise F.ApiError("Give it a name")
    if ruleset not in RULESETS:
        raise F.ApiError("ruleset must be 2014, 2024 or empty")
    if not isinstance(data, dict):
        raise F.ApiError("data must be an object")
    out = {}
    for f in KINDS[kind][2]:
        v = data.get(f["key"])
        if v in (None, ""):
            continue
        if f["type"] == "number":
            try:
                v = float(v)
            except (TypeError, ValueError):
                raise F.ApiError(f"{f['label']} must be a number")
            if not -1000 <= v <= 100000:
                raise F.ApiError(f"{f['label']} is out of range")
            v = int(v) if v.is_integer() else v
        elif f["type"] == "bool":
            v = bool(v)
        else:
            v = str(v)[:20000]
        out[f["key"]] = v
    return name, ruleset, out


@bp.get("/campaigns/<int:cid>/homebrew")
def api_list(cid):
    return jsonify({"homebrew": listing(get_db(), cid, request.args.get("kind"))})


@bp.post("/campaigns/<int:cid>/homebrew")
def api_create(cid):
    d = request.get_json(silent=True) or {}
    name, rs, data = _clean(d.get("kind"), d.get("name"), d.get("ruleset", ""), d.get("data") or {})
    if get_db().execute("SELECT 1 FROM campaigns WHERE id = ?", (cid,)).fetchone() is None:
        raise F.NotFound("Campaign not found")
    with tx() as conn:
        if claim_op(conn, d.get("op_id")):
            conn.execute("INSERT INTO homebrew (uid, campaign_id, kind, name, ruleset, data, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
                         (new_uid(), cid, d["kind"], name, rs, json.dumps(data), now_iso(), now_iso()))
    items = listing(get_db(), cid)
    return jsonify({"item": max(items, key=lambda x: x["id"]), "homebrew": items}), 201


def _row(conn, hid):
    r = conn.execute("SELECT * FROM homebrew WHERE id = ?", (hid,)).fetchone()
    if r is None:
        raise F.NotFound("Not found")
    return r


@bp.put("/homebrew/<int:hid>")
def api_save(hid):
    d = request.get_json(silent=True) or {}
    with tx() as conn:
        r = _row(conn, hid)
        name, rs, data = _clean(r["kind"], d.get("name"), d.get("ruleset", ""), d.get("data") or {})
        conn.execute("UPDATE homebrew SET name = ?, ruleset = ?, data = ?, updated_at = ? WHERE id = ?", (name, rs, json.dumps(data), now_iso(), hid))
    return jsonify({"homebrew": listing(get_db(), r["campaign_id"])})


@bp.delete("/homebrew/<int:hid>")
def api_delete(hid):
    with tx() as conn:
        r = _row(conn, hid)
        conn.execute("DELETE FROM homebrew WHERE id = ?", (hid,))
    return jsonify({"homebrew": listing(get_db(), r["campaign_id"])})
