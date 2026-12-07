"""Test copies start with every switched-on aura (Moni's magic item) off, so speeds and HP are
the sheets' own. Only ever run against the test server (run.py starts it on a copy of the data)."""
import json, urllib.request, uuid

import os
B = "http://127.0.0.1:" + os.environ.get("PORT", "5077")


def call(m, p, b=None):
    d = json.dumps(dict(b or {}, op_id=uuid.uuid4().hex)).encode() if m != "GET" else None
    return json.load(urllib.request.urlopen(urllib.request.Request(B + p, data=d, method=m, headers={"Content-Type": "application/json"})))


for c in call("GET", "/api/campaigns/1/characters")["characters"]:
    ch = call("GET", f"/api/characters/{c['id']}")["character"]
    for i, s in enumerate(ch.get("spells") or []):
        if s.get("aura"):
            call("POST", f"/api/characters/{c['id']}/aura", {"index": i, "on": False})
            print("switched off", c["name"], s.get("name"))

# Handouts already in the real game (a boss's loot) would pop up over every new test device and
# cover the buttons: test copies start without them (e2e_handouts.py makes its own).
for x in call("GET", "/api/campaigns/1/handouts").get("handouts", []):
    call("DELETE", f"/api/handouts/{x['id']}")
    print("removed handout", x.get("title"))

# The older scripts were written for the one-long-page player screen (they tap buttons in every
# panel without switching tabs): test copies start with Phone tabs off. e2e_tabs.py switches them on.
camp = [c for c in call("GET", "/api/campaigns")["campaigns"] if c["id"] == 1][0]
st = camp["settings"]
if st["players"].get("phone_tabs", True):
    st["players"]["phone_tabs"] = False
    call("PATCH", "/api/campaigns/1", {"changes": {"settings": {"to": st}}})
    print("phone tabs off")
