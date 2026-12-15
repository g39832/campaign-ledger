"""Who is making this request: the DM, a player who joined, or nobody.

* The DM is anyone using the app on this computer (a direct request to
  127.0.0.1/localhost, not relayed through a proxy or tunnel), or a device that
  opened a DM link generated on the Table page.
* Players join a campaign with its join code and get a random token in a
  cookie. Only a hash of the token is stored.
* Everything that isn't explicitly player-facing requires the DM. This is
  checked on the server for every request, not by hiding buttons.
"""
import hashlib
import ipaddress
import secrets
from urllib.parse import urlparse

from flask import Blueprint, current_app, g, jsonify, redirect, request

from .db import get_db, get_setting, now_iso, set_setting, tx

bp = Blueprint("auth", __name__)

PLAYER_COOKIE = "cl_player"
DM_COOKIE = "cl_dm"
LOOPBACK = {"127.0.0.1", "::1", "::ffff:127.0.0.1"}
LOCAL_HOSTS = {"127.0.0.1", "localhost", "[::1]", "::1"}
PROXY_HEADERS = ("X-Forwarded-For", "X-Forwarded-Host", "Forwarded", "X-Real-IP", "CF-Connecting-IP", "True-Client-IP")

# Paths a joined player may use. Each of these endpoints does its own
# per-player checks (own campaign, own character, visibility).
PLAYER_PREFIXES = ("/play", "/api/play/", "/api/rolls", "/api/uploads/", "/join", "/api/join")
PUBLIC_PREFIXES = ("/static/", "/join", "/api/join", "/dm-login", "/favicon.ico")


def token_hash(raw):
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _from_trusted_proxy():
    """True when the request came from a proxy listed in TRUSTED_PROXIES (hosted mode:
    the cluster's Cloudflare connector). Only used to find the visitor's address."""
    nets = current_app.config.get("TRUSTED_PROXIES") or []
    if not nets or not request.remote_addr:
        return False
    try:
        addr = ipaddress.ip_address(request.remote_addr)
        return any(addr in ipaddress.ip_network(n, strict=False) for n in nets)
    except ValueError:
        return False


def client_ip():
    """Who is really asking. Behind a tunnel running on this computer (cloudflared)
    every request arrives from 127.0.0.1, so use the visitor address the tunnel
    passes along. That header is only believed when the request came from this
    computer (or a trusted proxy in hosted mode), so nobody can fake it from outside."""
    if request.remote_addr in LOOPBACK or _from_trusted_proxy():
        for h in ("CF-Connecting-IP", "X-Forwarded-For"):
            v = request.headers.get(h)
            if v:
                return v.split(",")[0].strip()[:64]
    return request.remote_addr


def is_local_request():
    if not current_app.config.get("TRUST_LOCALHOST", True):
        return False
    if request.remote_addr not in LOOPBACK:
        return False
    if any(h in request.headers for h in PROXY_HEADERS):
        return False  # relayed by a tunnel/proxy: the real client is elsewhere
    host = (request.host or "").lower()
    hostname = host[:host.index("]") + 1] if host.startswith("[") and "]" in host else host.split(":")[0]
    return hostname in LOCAL_HOSTS


def current_identity():
    if "identity" in g:
        return g.identity
    ident = None
    if is_local_request():
        ident = {"role": "dm", "name": "DM"}
    else:
        if _is_dm_key(request.cookies.get(DM_COOKIE)):
            ident = {"role": "dm", "name": "DM"}
    # A browser can hold both the DM's sign-in and a player's (the DM's tablet joined as a player):
    # the player's screen then acts as that player, every other page as the DM. Before 2026-12-07
    # the DM always won, so /play bounced straight back to /join on that tablet.
    if ident is None or _as_player():
        raw = request.cookies.get(PLAYER_COOKIE)
        if raw:
            row = get_db().execute(
                "SELECT p.*, c.archived AS campaign_archived FROM players p JOIN campaigns c ON c.id = p.campaign_id "
                "WHERE p.token_hash = ? AND p.revoked = 0", (token_hash(raw),)).fetchone()
            if row and not row["campaign_archived"]:
                ident = {"role": "player", "id": row["id"], "name": row["name"],
                         "campaign_id": row["campaign_id"], "character_id": row["character_id"]}
    g.identity = ident
    return ident


def _as_player():
    """This request comes from the player's screen: the page itself, its own API, or anything the
    page asks for (core.js api() marks it). The live-updates stream is shared, so it isn't counted."""
    path = request.path or ""
    if path in ("/play", "/join") or (path.startswith("/api/play/") and path != "/api/play/events"):
        return True
    return request.headers.get("X-Ledger-As") == "player"


def is_dm():
    ident = current_identity()
    return bool(ident and ident["role"] == "dm")


def cross_site():
    """Reject state-changing requests that come from another website open in
    the same browser (cross-site request forgery)."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return False
    if request.headers.get("Sec-Fetch-Site") == "cross-site":
        return True
    origin = request.headers.get("Origin")
    if origin and origin != "null":
        return urlparse(origin).netloc.lower() != (request.host or "").lower()
    return origin == "null"


def guard():
    path = request.path
    if cross_site():
        return jsonify({"error": "Blocked a request from another website."}), 403
    if path.startswith("/static/") or path == "/dm-login":
        # The DM-link page checks its own key, and must work on a device that
        # already joined as a player (otherwise it would bounce to /play).
        return None
    ident = current_identity()
    if ident and ident["role"] == "dm":
        return None
    if ident and ident["role"] == "player":
        if path.startswith(PLAYER_PREFIXES):
            _touch_player(ident["id"])
            return None
        if path.startswith("/api/"):
            return jsonify({"error": "Only the DM can do that."}), 403
        return redirect("/play")
    if path.startswith(PUBLIC_PREFIXES):
        return None
    if path.startswith("/api/"):
        return jsonify({"error": "Join the game first."}), 401
    return redirect("/join")


def _touch_player(pid):
    # At most one write a minute per player, to show "last seen" on the Table page.
    now = now_iso()
    conn = get_db()
    row = conn.execute("SELECT last_seen FROM players WHERE id = ?", (pid,)).fetchone()
    if row and row["last_seen"][:16] != now[:16]:
        with tx() as c:
            c.execute("UPDATE players SET last_seen = ? WHERE id = ?", (now, pid))


def _is_dm_key(raw):
    """The newest DM link's key, or the home key behind the DM's start-page tile. The home key is
    separate so that "Make DM link" (which replaces the shareable link) never breaks the tile."""
    if not raw:
        return False
    h = token_hash(raw)
    return any(stored and secrets.compare_digest(h, stored)
               for stored in (get_setting("dm_key_hash"), get_setting("dm_home_key_hash")))


@bp.post("/api/dm-home-key")
def api_dm_home_key():
    """A long-lived DM key for the DM's own start-page tile (cluster/ledger-dm-homepage.sh).
    Making it again replaces the old home key; "Cancel all DM links" cancels it too."""
    if not is_dm():
        return jsonify({"error": "Only the DM can do that."}), 403
    raw = secrets.token_urlsafe(24)
    with tx() as conn:
        set_setting(conn, "dm_home_key_hash", token_hash(raw))
    return jsonify({"key": raw})


@bp.post("/api/dm-key")
def api_dm_key():
    if not is_dm():
        return jsonify({"error": "Only the DM can do that."}), 403
    raw = secrets.token_urlsafe(24)
    with tx() as conn:
        set_setting(conn, "dm_key_hash", token_hash(raw))
    return jsonify({"key": raw})


@bp.delete("/api/dm-key")
def api_dm_key_revoke():
    if not is_dm():
        return jsonify({"error": "Only the DM can do that."}), 403
    with tx() as conn:
        conn.execute("DELETE FROM app_settings WHERE key IN ('dm_key_hash', 'dm_home_key_hash')")
    return jsonify({"revoked": True})


@bp.get("/dm-login")
def dm_login():
    raw = request.args.get("key", "")
    if not _is_dm_key(raw):
        return ("That DM link is invalid or has been replaced by a newer one. "
                "On the DM's computer, open Players and click Make DM link, then use the newest link."), 403
    resp = redirect("/")
    resp.set_cookie(DM_COOKIE, raw, max_age=60 * 60 * 24 * 365, httponly=True, samesite="Lax")
    return resp
