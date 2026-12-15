"""Hosted mode: the app runs on the Pi cluster at a fixed public address, behind the
cluster's Cloudflare connector (LEDGER_PUBLIC_URL + LEDGER_TRUSTED_PROXIES)."""
import pytest

from app import create_app
from tests.conftest import Api

PUBLIC = "https://dnd.example.org"
PROXY_IP = "10.42.1.6"           # the Cloudflare connector's pod address
CF = {"CF-Connecting-IP": "203.0.113.9", "Host": "dnd.example.org"}


@pytest.fixture
def hosted(data_dir):
    return create_app({"DATA_DIR": data_dir, "TESTING": True, "PUBLIC_URL": PUBLIC,
                       "TRUSTED_PROXIES": ["10.42.0.0/16"]})


def via_tunnel(app, visitor="203.0.113.9"):
    """A client reaching the app the way a friend does: through the cluster's connector."""
    c = app.test_client()
    c.environ_base["REMOTE_ADDR"] = PROXY_IP
    c.environ_base["HTTP_CF_CONNECTING_IP"] = visitor
    c.environ_base["HTTP_HOST"] = "dnd.example.org"
    return c


def test_online_panel_reports_the_fixed_address(hosted):
    dm = Api(hosted.test_client())
    s = dm.get("/api/online")
    assert s["hosted"] and s["running"] and s["url"] == PUBLIC
    assert dm.post("/api/online/start")["url"] == PUBLIC      # no quick tunnel is started
    assert dm.post("/api/online/stop")["running"]             # and it can't be "stopped"


def test_players_page_gets_the_public_link(hosted):
    dm = Api(hosted.test_client())
    camp = dm.campaign()
    info = dm.get(f"/api/campaigns/{camp['id']}/players")
    assert info["public_url"] == PUBLIC
    assert info["addresses"] == []                            # container addresses mean nothing to players


def test_visitors_through_the_connector_are_never_the_dm(hosted):
    friend = via_tunnel(hosted)
    assert friend.get("/api/online").status_code == 401
    assert friend.post("/api/dm-key", json={}).status_code == 401


def test_dm_link_made_inside_the_container_works_through_the_tunnel(hosted):
    key = Api(hosted.test_client()).post("/api/dm-key")["key"]   # e.g. kubectl exec ... on 127.0.0.1
    tablet = via_tunnel(hosted)
    r = tablet.get(f"/dm-login?key={key}")
    assert r.status_code == 302
    assert Api(tablet).get("/api/online")["hosted"]


def test_code_guessing_is_limited_per_visitor_not_per_connector(hosted):
    dm = Api(hosted.test_client())
    camp = dm.campaign()
    code = dm.post(f"/api/campaigns/{camp['id']}/join-code", {"action": "new"})["join_code"]
    guesser = Api(via_tunnel(hosted, visitor="198.51.100.66"))
    for _ in range(10):
        guesser.post("/api/join", {"code": "ZZZZZZ", "name": "X"}, 404)
    guesser.post("/api/join", {"code": code, "name": "X"}, 429)    # the guesser is slowed down...
    friend = Api(via_tunnel(hosted, visitor="203.0.113.10"))
    friend.post("/api/join", {"code": code, "name": "Sam"})        # ...but a friend still gets in


def test_forwarded_address_ignored_from_untrusted_sources(hosted):
    dm = Api(hosted.test_client())
    camp = dm.campaign()
    dm.post(f"/api/campaigns/{camp['id']}/join-code", {"action": "new"})
    stranger = hosted.test_client()
    stranger.environ_base["REMOTE_ADDR"] = "192.168.1.77"   # not a trusted proxy
    s = Api(stranger)
    for i in range(10):    # rotating a fake header doesn't dodge the limit
        stranger.environ_base["HTTP_CF_CONNECTING_IP"] = f"203.0.113.{i}"
        s.post("/api/join", {"code": "ZZZZZZ", "name": "X"}, 404)
    s.post("/api/join", {"code": "ZZZZZZ", "name": "X"}, 429)


def test_not_hosted_by_default(app):
    s = Api(app.test_client()).get("/api/online")
    assert not s.get("hosted")


def test_the_dms_tablet_can_join_as_a_player_too(hosted):
    """2026-12-07: the DM's tablet (signed in with the DM link) joined as Gnocchi and was sent
    straight back to /join every time. The player's screen now acts as the player; the DM's
    pages still act as the DM."""
    local = Api(hosted.test_client())
    camp = local.campaign()
    ch = local.character(camp["id"], name="Gnocchi")
    code = local.post(f"/api/campaigns/{camp['id']}/join-code", {"action": "new"})["join_code"]
    key = local.post("/api/dm-key")["key"]
    tablet = via_tunnel(hosted)
    assert tablet.get(f"/dm-login?key={key}").status_code == 302
    t = Api(tablet)
    t.post("/api/join", {"code": code, "name": "Grayson", "character_id": ch["id"]})
    r = tablet.get("/play")
    assert r.status_code == 200, r.headers.get("Location")          # not bounced back to /join
    state = t.get("/api/play/state")
    assert state["character"]["id"] == ch["id"]
    assert tablet.get("/api/rolls?limit=5", headers={"X-Ledger-As": "player"}).status_code == 200
    assert t.get("/api/online")["hosted"]                            # every other page: still the DM
    assert b"Go back to it" in tablet.get("/join").data


def test_home_tile_key_survives_making_a_new_dm_link(hosted):
    local = Api(hosted.test_client())
    home = local.post("/api/dm-home-key")["key"]
    old = local.post("/api/dm-key")["key"]
    local.post("/api/dm-key")                                     # "Make DM link" on the Players page
    tile, stale = via_tunnel(hosted), via_tunnel(hosted)
    assert stale.get(f"/dm-login?key={old}").status_code == 403   # shared links are still replaced
    assert tile.get(f"/dm-login?key={home}").status_code == 302   # the start-page tile keeps working
    assert Api(tile).get("/api/online")["hosted"]
    assert via_tunnel(hosted).post("/api/dm-home-key", json={}).status_code == 401


def test_cancel_all_dm_links_cancels_the_home_key_too(hosted):
    local = Api(hosted.test_client())
    home = local.post("/api/dm-home-key")["key"]
    tile = via_tunnel(hosted)
    assert tile.get(f"/dm-login?key={home}").status_code == 302
    local.delete("/api/dm-key")
    assert tile.get("/api/online").status_code == 401
    assert via_tunnel(hosted).get(f"/dm-login?key={home}").status_code == 403
