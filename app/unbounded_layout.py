"""Two maps for the arc after the Steven Voss event (2026-12-11, Grayson's plan):

1. "training": the Unbounded's training grounds. The party goes to the Unbounded (Seraphine
   Moonpetal's people) and practises before the battle with Steven: a sparring ring in the middle
   (where the DM sends in training waves, app/unbounded.py), an archery range, an obstacle course,
   the weapon racks, a healing tent, and Seraphine's platform looking over it all.

2. "stronghold": the battle with Steven, left to right. The Unbounded line (the party starts here,
   with Unbounded warriors beside them), the battlefront (a small clash between the two armies in
   no man's land: trenches, craters, barricades), the fortress gate, the execution yard (Voss's
   execution units), and Steven's war room behind a second blast door.

New blocks (app/maps.py TERRAIN, drawn in mapview.js drawCamp): banner, weaponrack, target, tent,
fence, barricade, gallows (solid); trench, crater (walkable, rough ground), dais (Steven's command platform). The rest are blocks
the app already has (grass, sand, stone, wood, rubble, concrete, metal, bulkhead, blastdoor...).
"""
import random

CAMP_SOLID = {"banner", "weaponrack", "target", "tent", "fence", "barricade", "gallows"}


def _k(x, y):
    return f"{x},{y}"


def _fill(t, x0, y0, x1, y1, kind):
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            t[_k(x, y)] = kind


def _box(t, x0, y0, x1, y1, kind):
    for x in range(x0, x1 + 1):
        t[_k(x, y0)] = t[_k(x, y1)] = kind
    for y in range(y0, y1 + 1):
        t[_k(x0, y)] = t[_k(x1, y)] = kind


# ---- 1. the training grounds -------------------------------------------------------------------

T_COLS, T_ROWS = 38, 26
GATE = (1, 10, 6, 15)
RING = (13, 6, 24, 19)          # the sand inside the fence (the fence is one square outside it)
RANGE = (28, 1, 36, 6)
COURSE = (28, 19, 36, 24)
ARMORY = (1, 1, 8, 6)
TENT = (1, 19, 8, 24)
PLATFORM = (29, 10, 36, 15)


def ring_box():
    return RING


def _training(rnd):
    t = {}
    _fill(t, 0, 0, T_COLS - 1, T_ROWS - 1, "grass")
    _box(t, 0, 0, T_COLS - 1, T_ROWS - 1, "tree")  # the woods round the camp
    # stone paths joining everything to the ring
    _fill(t, 7, 12, 11, 13, "stone")
    _fill(t, 26, 12, 28, 13, "stone")
    _fill(t, 18, 2, 19, 4, "stone")
    _fill(t, 18, 21, 19, 23, "stone")
    _fill(t, 4, 7, 5, 9, "stone")
    _fill(t, 4, 16, 5, 18, "stone")
    _fill(t, 20, 3, 27, 4, "stone")
    _fill(t, 20, 21, 27, 22, "stone")
    rooms = []
    # the camp gate: where the party comes in, banners either side
    _fill(t, *GATE, "stone")
    for x, y in ((1, 9), (6, 9), (1, 16), (6, 16)):
        t[_k(x, y)] = "banner"
    rooms.append({"name": "Unbounded camp gate", "kind": "start", "box": list(GATE)})
    # the sparring ring: sand inside a wooden fence, a gap in the middle of each side
    _fill(t, *RING, "sand")
    x0, y0, x1, y1 = RING
    _box(t, x0 - 1, y0 - 1, x1 + 1, y1 + 1, "fence")
    for x, y in ((x0 - 1, 12), (x0 - 1, 13), (x1 + 1, 12), (x1 + 1, 13), (18, y0 - 1), (19, y0 - 1), (18, y1 + 1), (19, y1 + 1)):
        t[_k(x, y)] = "sand"
    for x, y in ((x0 - 1, y0 - 1), (x1 + 1, y0 - 1), (x0 - 1, y1 + 1), (x1 + 1, y1 + 1)):
        t[_k(x, y)] = "banner"  # a banner on each corner post
    for _ in range(3):  # a few practice posts to step round
        x, y = rnd.randint(x0 + 2, x1 - 2), rnd.randint(y0 + 2, y1 - 2)
        if y not in (12, 13) and x not in (18, 19):
            t[_k(x, y)] = "rubble"
    rooms.append({"name": "Sparring ring", "kind": "room", "box": list(RING)})
    # the archery range: a shooting line on the left, targets against the trees on the right
    _fill(t, *RANGE, "grass")
    for y in range(RANGE[1], RANGE[3] + 1):
        t[_k(RANGE[0], y)] = "stone"
    for y in (2, 4, 6):
        t[_k(RANGE[2], y)] = "target"
    t[_k(RANGE[2] - 3, 3)] = "target"
    rooms.append({"name": "Archery range", "kind": "room", "box": list(RANGE)})
    # the obstacle course: rubble, rough ground and hurdles (fence) in rows to climb over and round
    _fill(t, *COURSE, "sand")
    for i, x in enumerate(range(COURSE[0] + 1, COURSE[2], 2)):
        gap = COURSE[1] + 1 + (i * 2) % (COURSE[3] - COURSE[1] - 1)
        for y in range(COURSE[1], COURSE[3] + 1):
            if y != gap:
                t[_k(x, y)] = ("fence", "rubble", "difficult")[i % 3]
    rooms.append({"name": "Obstacle course", "kind": "room", "box": list(COURSE)})
    # the weapon racks: plank floor, racks round the walls
    _fill(t, *ARMORY, "wood")
    for x in range(ARMORY[0], ARMORY[2] + 1, 2):
        t[_k(x, ARMORY[1])] = "weaponrack"
    for y in range(ARMORY[1] + 2, ARMORY[3] + 1, 2):
        t[_k(ARMORY[0], y)] = "weaponrack"
    t[_k(5, 3)] = "table"
    rooms.append({"name": "Weapon racks", "kind": "room", "box": list(ARMORY)})
    # the healing tent: canvas walls with a door at the top, cots inside
    _fill(t, *TENT, "wood")
    _box(t, *TENT, "tent")
    t[_k(4, TENT[1])] = t[_k(5, TENT[1])] = "wood"
    for x in (2, 4, 6):
        t[_k(x, TENT[3] - 1)] = "table"
    rooms.append({"name": "Healing tent", "kind": "room", "box": list(TENT)})
    # Seraphine's platform: raised planks with the Unbounded's banners, looking over the ring
    _fill(t, *PLATFORM, "wood")
    for x, y in ((PLATFORM[0], PLATFORM[1]), (PLATFORM[2], PLATFORM[1]), (PLATFORM[0], PLATFORM[3]), (PLATFORM[2], PLATFORM[3])):
        t[_k(x, y)] = "banner"
    rooms.append({"name": "Seraphine's platform", "kind": "room", "box": list(PLATFORM)})
    return t, rooms


def generate_training(seed, path_len):
    for attempt in range(20):
        rnd = random.Random(seed + attempt * 7919)
        t, rooms = _training(rnd)
        start = [3, 12]
        goals = [(18, 12), (RANGE[0] + 1, 3), (COURSE[2], COURSE[3] - 1), (5, 4), (4, TENT[3] - 2), (PLATFORM[0] + 2, 12)]
        if all(path_len(t, start, g, T_COLS, T_ROWS) is not None for g in goals):
            return {"name": "The Unbounded's training grounds", "level": 1, "cols": T_COLS, "rows": T_ROWS, "terrain": t,
                    "rooms": rooms, "start": start, "exit": None}
    raise RuntimeError("Couldn't make training grounds that join up")


# ---- 2. Steven's stronghold ----------------------------------------------------------------------

S_COLS, S_ROWS = 52, 28
LINE = (1, 2, 7, 25)            # the Unbounded line (start)
FRONT = (8, 1, 25, 26)          # the battlefront: no man's land
VOSS_LINE = (21, 2, 25, 25)     # the Voss army's side of it (inside FRONT)
WALL_X = 27                     # the fortress wall (two thick: 26-27), the gate in the middle
GATE_Y = (12, 15)
YARD = (28, 3, 40, 24)          # the execution yard
INNER_X = 41                    # the war room's wall, a blast door in it
WAR = (42, 7, 50, 20)           # Steven's war room


def front_box():
    return FRONT


def _stronghold(rnd):
    t = {}
    _fill(t, 0, 0, S_COLS - 1, S_ROWS - 1, "grass")
    _box(t, 0, 0, S_COLS - 1, S_ROWS - 1, "tree")
    rooms = []
    # the Unbounded line: tents and banners, the party in the middle of it
    for y in range(LINE[1], LINE[3] + 1, 4):
        t[_k(2, y)] = "tent"
        t[_k(2, y + 1)] = "tent"
    for y in range(LINE[1] + 2, LINE[3], 6):
        t[_k(7, y)] = "banner"
    rooms.append({"name": "The Unbounded line", "kind": "start", "box": list(LINE)})
    # the battlefront: churned mud, craters, two zig-zag trenches, barricades for cover
    _fill(t, *FRONT, "grass")
    for _ in range(70):
        x, y = rnd.randint(FRONT[0], FRONT[2]), rnd.randint(FRONT[1], FRONT[3])
        t[_k(x, y)] = "sand"
    for tx in (12, 19):
        for y in range(FRONT[1] + 1, FRONT[3]):
            if y % 7 in (3, 4):  # gaps to cross at
                continue
            t[_k(tx + (1 if (y // 4) % 2 else 0), y)] = "trench"
    for _ in range(14):
        x, y = rnd.randint(FRONT[0] + 1, FRONT[2] - 1), rnd.randint(FRONT[1] + 1, FRONT[3] - 1)
        if t.get(_k(x, y)) != "trench":
            t[_k(x, y)] = "crater"
    for _ in range(10):  # barricades, never in a trench gap row
        x, y = rnd.randint(FRONT[0] + 2, FRONT[2] - 1), rnd.randint(FRONT[1] + 1, FRONT[3] - 1)
        if t.get(_k(x, y)) != "trench" and y not in GATE_Y and y % 7 not in (3, 4):
            t[_k(x, y)] = "barricade"
            if rnd.random() < 0.5 and y + 1 < FRONT[3]:
                t[_k(x, y + 1)] = "barricade"
    for y in range(VOSS_LINE[1], VOSS_LINE[3] + 1, 5):  # the Voss side: their own barricade line
        t[_k(VOSS_LINE[0] + 2, y)] = "barricade"
    rooms.append({"name": "The battlefront", "kind": "room", "box": list(FRONT)})
    # the fortress: solid steel from the wall to the back (the yard and the war room are carved out of it),
    # with the gate (a blast door, open for the army) in the middle of the wall
    _fill(t, WALL_X - 1, 0, S_COLS - 1, S_ROWS - 1, "bulkhead")
    for y in range(GATE_Y[0], GATE_Y[1] + 1):
        t[_k(WALL_X - 1, y)] = t[_k(WALL_X, y)] = "blastdoor"
    # the execution yard: concrete, the gallows in a row, crates, hazard paint where the units stand
    _fill(t, *YARD, "concrete")
    _box(t, YARD[0] - 1, YARD[1] - 1, INNER_X, YARD[3] + 1, "bulkhead")
    for y in range(GATE_Y[0], GATE_Y[1] + 1):
        t[_k(YARD[0] - 1, y)] = "blastdoor"
    for x in (31, 34, 37):
        t[_k(x, YARD[1] + 1)] = t[_k(x, YARD[3] - 1)] = "gallows"
    for _ in range(5):
        x, y = rnd.randint(YARD[0] + 1, YARD[2] - 1), rnd.randint(YARD[1] + 3, YARD[3] - 3)
        if y not in range(GATE_Y[0] - 1, GATE_Y[1] + 2):
            t[_k(x, y)] = "crate"
    _fill(t, 36, GATE_Y[0] - 2, 39, GATE_Y[1] + 2, "hazard")
    rooms.append({"name": "Execution yard", "kind": "room", "box": list(YARD)})
    # Steven's war room: metal floor, steel walls, a blast door in, consoles round a command dais
    _box(t, INNER_X, WAR[1] - 1, WAR[2] + 1, WAR[3] + 1, "bulkhead")
    _fill(t, *WAR, "metal")
    for y in range(GATE_Y[0], GATE_Y[1] + 1):
        t[_k(INNER_X, y)] = "blastdoor"
    for x in (44, 46, 48):
        t[_k(x, WAR[1])] = t[_k(x, WAR[3])] = "console"
    _fill(t, 47, 12, 49, 15, "dais")  # the command dais Steven stands on
    t[_k(50, 9)] = t[_k(50, 18)] = "banner"
    rooms.append({"name": "Steven's war room", "kind": "boss", "box": list(WAR)})
    return t, rooms


def generate_stronghold(seed, path_len):
    for attempt in range(30):
        rnd = random.Random(seed + attempt * 7919)
        t, rooms = _stronghold(rnd)
        start = [4, 13]
        goals = [(VOSS_LINE[0], 13), (YARD[0] + 2, 13), (47, 13)] + [(FRONT[2], y) for y in (4, 22)]
        if all(path_len(t, start, g, S_COLS, S_ROWS) is not None for g in goals):
            return {"name": "The battle for Steven's stronghold", "level": 1, "cols": S_COLS, "rows": S_ROWS, "terrain": t,
                    "rooms": rooms, "start": start, "exit": None}
    raise RuntimeError("Couldn't make a stronghold that joins up")
