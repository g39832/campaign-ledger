"""The space chase (2026-12-06, Grayson's design): one level, the party's stolen Voss courier ship
chasing Steven Voss's shuttle towards a giant planet.

The ship points right (the bow) with open space all round it:
- the cargo hold (where the party starts), with an airlock in the top hull and one in the bottom:
  that's where Voss boarding pods latch on;
- the engine room at the stern (left);
- a corridor forward, the dorsal gun above it and the ventral gun below, the crew berths and the galley;
- the bridge in the nose, with the helm by the big viewport.

All squares are new kinds of block (app/maps.py TERRAIN, drawn in mapview.js drawSpace): deck plating,
hatches, airlocks, the hull, the viewport, the helm, the gun seats, engines, cargo, berths, and the
hull breaches that open during the chase (app/space.py) and the patches put over them.
"""
import random

SPACE_LEVELS = 1

FLOOR = "deck"
# what the generator treats as solid (dungeon.SOLID gets these too)
SPACE_SOLID = {"void", "hull", "viewport", "helm", "gunseat", "engine", "cargo", "berth", "breach"}

COLS, ROWS = 40, 28
SHIP = (2, 6, 37, 21)  # the hull's outside edge
HOLD = (10, 9, 19, 18)
ENGINES = (3, 9, 8, 18)
CORRIDOR = (21, 12, 30, 15)
DORSAL = (22, 7, 26, 10)
VENTRAL = (22, 17, 26, 20)
BERTHS = (28, 7, 31, 10)
GALLEY = (28, 17, 31, 20)
BRIDGE = (32, 10, 35, 17)
HELM = (35, 13)
GUNS = [(24, 7), (24, 20)]  # the dorsal and ventral gun seats (against the hull)
AIRLOCKS = [(14, 8), (14, 19)]  # in the hold's top and bottom walls: boarding pods latch on here


def _k(x, y):
    return f"{x},{y}"


def _fill(t, x0, y0, x1, y1, kind):
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            t[_k(x, y)] = kind


def boarding_spots():
    """Where boarders come in: the deck square just inside each airlock."""
    return [(x, y + 1) if y < HOLD[1] else (x, y - 1) for x, y in AIRLOCKS]


def breach_spots(t):
    """Hull squares a breach can open in: the hold's and the engine room's outer walls (not doors or airlocks),
    where there's nothing but more hull and then space on the other side."""
    out = []
    for box in (HOLD, ENGINES):
        x0, y0, x1, y1 = box
        for x in range(x0, x1 + 1):
            for y in (y0 - 1, y1 + 1):
                if t.get(_k(x, y)) == "hull":
                    out.append((x, y))
    return out


def _ship(rnd):
    t = {}
    _fill(t, 0, 0, COLS - 1, ROWS - 1, "void")
    sx0, sy0, sx1, sy1 = SHIP
    _fill(t, sx0, sy0, sx1, sy1, "hull")
    for x in range(33, sx1 + 1):  # the nose narrows to the bridge
        for y in range(sy0, sy1 + 1):
            if y < BRIDGE[1] - 1 or y > BRIDGE[3] + 1:
                t[_k(x, y)] = "void"
    for y in range(sy0, sy1 + 1):  # and so does the stern, round the engines
        if y < ENGINES[1] - 1 or y > ENGINES[3] + 1:
            t[_k(sx0, y)] = "void"
    rooms = []
    for name, kind, box in (("Cargo hold", "start", HOLD), ("Engine room", "room", ENGINES), ("Main corridor", "room", CORRIDOR),
                            ("Dorsal gun", "room", DORSAL), ("Ventral gun", "room", VENTRAL), ("Crew berths", "room", BERTHS),
                            ("Galley", "room", GALLEY), ("The bridge", "boss", BRIDGE)):
        _fill(t, *box, FLOOR)
        rooms.append({"name": name, "kind": kind, "box": list(box)})
    # hatches between the rooms
    for x, y in ((9, 13), (9, 14), (20, 13), (20, 14), (24, 11), (24, 16), (29, 11), (29, 16), (31, 13), (31, 14)):
        t[_k(x, y)] = "hatch"
    for x, y in AIRLOCKS:
        t[_k(x, y)] = "airlock"
    for y in range(BRIDGE[1], BRIDGE[3] + 1):  # the big window in the nose
        t[_k(BRIDGE[2] + 1, y)] = "viewport"
    # the engine room: four engines against the stern, a cargo stack in the corner
    for y in (10, 11, 16, 17):
        t[_k(ENGINES[0], y)] = "engine"
    t[_k(ENGINES[2], ENGINES[1])] = "cargo"
    # the hold: cargo stacked round the walls (never in front of an airlock or hatch), a few loose ones
    x0, y0, x1, y1 = HOLD
    edge = [(x, y0) for x in range(x0, x1 + 1)] + [(x, y1) for x in range(x0, x1 + 1)]
    edge = [p for p in edge if abs(p[0] - AIRLOCKS[0][0]) > 1]
    for p in rnd.sample(edge, 6):
        t[_k(*p)] = "cargo"
    for _ in range(4):
        x, y = rnd.randint(x0 + 2, x1 - 2), rnd.randint(y0 + 2, y1 - 2)
        if y not in (13, 14):  # keep the way from the stern hatch to the bow hatch clear
            t[_k(x, y)] = "cargo"
    # the guns, the helm, the berths, the galley table
    for x, y in GUNS:
        t[_k(x, y)] = "gunseat"
    t[_k(*HELM)] = "helm"
    for x in (28, 30):
        t[_k(x, BERTHS[1])] = "berth"
        t[_k(x, BERTHS[1] + 2)] = "berth" if x == 28 else FLOOR
    t[_k(29, 19)] = t[_k(30, 19)] = "table"
    rooms[0]["start_xy"] = [11, 13]
    return t, rooms


def generate(seed, level, path_len):
    """{name, cols, rows, terrain, rooms, start, exit} for dungeon.generate."""
    for attempt in range(20):
        rnd = random.Random(seed + attempt * 7919)
        t, rooms = _ship(rnd)
        start = [11, 13]
        goals = [(HELM[0] - 1, HELM[1])] + [(x, y + 1 if y < 12 else y - 1) for x, y in GUNS] + boarding_spots()
        if all(path_len(t, start, g, COLS, ROWS) is not None for g in goals):
            for r in rooms:
                r.pop("start_xy", None)
            return {"name": "The chase — Steven's shuttle", "level": 1, "cols": COLS, "rows": ROWS, "terrain": t, "rooms": rooms,
                    "start": start, "exit": None}
    raise RuntimeError("Couldn't make a ship that joins up")
