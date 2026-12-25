"""The DM's Clear history button on the dice panel (2026-12-13): wipes the campaign's rolls for
everyone; players can't; open pages notice via top_id dropping below what they've seen."""
from tests.test_dice_map_players import joined  # noqa: F401  (fixture)


def test_dm_clears_history_for_everyone(api, joined):
    cid = joined["camp"]["id"]
    for _ in range(3):
        api.post("/api/rolls", {"expression": "1d20", "campaign_id": cid}, 201)
    joined["pa"].post("/api/rolls", {"expression": "1d6"}, 201)
    before = api.get(f"/api/rolls?campaign_id={cid}")
    assert len(before["rolls"]) == 4 and before["top_id"] == before["rolls"][0]["id"]
    seen = before["top_id"]

    assert joined["pa"].c.post("/api/rolls/clear", json={"campaign_id": cid}).status_code == 403
    assert len(api.get(f"/api/rolls?campaign_id={cid}")["rolls"]) == 4

    assert api.post("/api/rolls/clear", {"campaign_id": cid})["cleared"] == 4
    after = api.get(f"/api/rolls?campaign_id={cid}&after_id={seen}")
    assert after["rolls"] == [] and after["top_id"] < seen          # the page's cue to empty its history
    assert joined["pa"].get("/api/rolls")["rolls"] == []

    api.post("/api/rolls", {"expression": "1d4", "campaign_id": cid}, 201)   # rolling still works afterwards
    assert len(api.get(f"/api/rolls?campaign_id={cid}")["rolls"]) == 1
