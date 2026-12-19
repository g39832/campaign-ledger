"""The hallway chase before Steven (2026-12-19, Grayson's design): a maze of dark maintenance halls
under the stronghold. The party comes in at the hatch on the left; the blast door to Steven's war
room is on the far right. Somewhere in between a broken Voss hunter robot drops out of the ceiling
and chases them through the maze (app/chase.py).

    generate(seed, path_len) -> {name, level, cols, rows, terrain, rooms, start, exit, objects, drop_line}

- The maze: one-square halls carved out of steel (recursive backtracker on the odd squares), with a
  few extra holes knocked through so there are loops to double back round, and plenty of dead ends.
- "objects": the things the party can use to slow the robot down, each a control on a wall square
  beside the hall square it works on: {"kind": shutter | pipe | cables | crates, "at": [x, y] (the wall),
  "hall": [x, y]}. Spread out from the start to the blast door.
- Blocks: metal floor, bulkhead walls, red emergency lights in the walls (redlight), the blast door
  (blastdoor, walkable) into the safe room at the end. All blocks the app already has.
"""
import random

COLS, ROWS = 37, 23
START_ROOM = (1, 9, 3, 13)      # the maintenance hatch (the party comes in here)
SAFE_ROOM = (33, 9, 35, 13)     # behind the blast door: the robot can't follow
MAZE = (5, 1, 31, 21)           # the maze's squares (odd x and y are the maze's cells)
DOOR = (32, 11)                 # the blast door into the safe room
HATCH = (4, 11)                 # the way from the start room into the maze
DROP_X = 8                      # a hero going past this column sets the robot off
OBJECTS = (("shutter", 4), ("pipe", 3), ("cables", 3), ("crates", 3))


def _k(x, y):
    return f"{x},{y}"


def _fill(t, x0, y0, x1, y1, kind):
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            t[_k(x, y)] = kind


def _carve(rnd, t):
    """The maze: a recursive backtracker over the odd squares, then a few walls knocked out for loops."""
    x0, y0, x1, y1 = MAZE
    cells = [(x, y) for x in range(x0, x1 + 1, 2) for y in range(y0, y1 + 1, 2)]
    start = (x0, 11)
    seen, stack = {start}, [start]
    t[_k(*start)] = "metal"
    while stack:
        x, y = stack[-1]
        nxt = [(x + dx, y + dy) for dx, dy in ((2, 0), (-2, 0), (0, 2), (0, -2))
               if x0 <= x + dx <= x1 and y0 <= y + dy <= y1 and (x + dx, y + dy) not in seen]
        if not nxt:
            stack.pop()
            continue
        nx, ny = rnd.choice(nxt)
        t[_k((x + nx) // 2, (y + ny) // 2)] = "metal"
        t[_k(nx, ny)] = "metal"
        seen.add((nx, ny))
        stack.append((nx, ny))
    # a few loops: knock through walls between two halls (not too many: it should still feel like a maze)
    walls = [(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)
             if t.get(_k(x, y)) == "bulkhead" and (x % 2) != (y % 2)
             and ((x % 2 == 0 and t.get(_k(x - 1, y)) == "metal" and t.get(_k(x + 1, y)) == "metal")
                  or (y % 2 == 0 and t.get(_k(x, y - 1)) == "metal" and t.get(_k(x, y + 1)) == "metal"))]
    for x, y in rnd.sample(walls, min(len(walls), max(4, len(cells) // 14))):
        t[_k(x, y)] = "metal"
    return cells


def _hall_neighbours(t, x, y):
    return [(x + dx, y + dy) for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)) if t.get(_k(x + dx, y + dy)) == "metal"]


def _place_objects(rnd, t, path_len):
    """The slow-it-down controls: on a wall beside a straight bit of hall, spread from start to finish."""
    x0, y0, x1, y1 = MAZE
    spots = []
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            if t.get(_k(x, y)) != "metal":
                continue
            n = _hall_neighbours(t, x, y)
            straight = len(n) == 2 and (n[0][0] == n[1][0] or n[0][1] == n[1][1])
            if not straight:
                continue
            walls = [(x + dx, y + dy) for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))
                     if t.get(_k(x + dx, y + dy)) == "bulkhead" and x0 - 1 <= x + dx <= x1 + 1 and y0 - 1 <= y + dy <= y1 + 1]
            if walls:
                spots.append(((x, y), rnd.choice(walls)))
    rnd.shuffle(spots)
    out, used = [], set()
    kinds = [k for k, n in OBJECTS for _ in range(n)]
    rnd.shuffle(kinds)
    # spread them across the maze from left to right: one per band of columns
    bands = len(kinds)
    width = (x1 - x0 + 1) / bands
    for i, kind in enumerate(kinds):
        lo, hi = x0 + int(i * width), x0 + int((i + 1) * width) - 1
        pick = next(((hall, wall) for hall, wall in spots if lo <= hall[0] <= hi and hall not in used and wall not in used
                     and all(abs(hall[0] - u[0]) + abs(hall[1] - u[1]) > 2 for u in used)), None)
        if pick is None:
            continue
        hall, wall = pick
        used.update((hall, wall))
        out.append({"kind": kind, "at": list(wall), "hall": list(hall)})
    return out


def _chase(rnd):
    t = {}
    _fill(t, 0, 0, COLS - 1, ROWS - 1, "bulkhead")
    rooms = []
    # the maintenance hatch: where the party comes in
    _fill(t, *START_ROOM, "grate")
    t[_k(*HATCH)] = "metal"
    rooms.append({"name": "Maintenance hatch", "kind": "start", "box": list(START_ROOM)})
    _carve(rnd, t)
    # the blast door and the safe room behind it (the war room's antechamber)
    _fill(t, *SAFE_ROOM, "metal")
    t[_k(*DOOR)] = "blastdoor"
    t[_k(DOOR[0] - 1, DOOR[1])] = "metal"
    rooms.append({"name": "Behind the blast door", "kind": "boss", "box": list(SAFE_ROOM)})
    # red emergency lights here and there in the walls (only on walls that face a hall)
    x0, y0, x1, y1 = MAZE
    lights = [(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)
              if t[_k(x, y)] == "bulkhead" and _hall_neighbours(t, x, y)]
    for x, y in rnd.sample(lights, min(len(lights), 12)):
        t[_k(x, y)] = "redlight"
    return t, rooms


def generate(seed, path_len):
    for attempt in range(30):
        rnd = random.Random(seed + attempt * 7919)
        t, rooms = _chase(rnd)
        start = [2, 11]
        length = path_len(t, start, [SAFE_ROOM[0] + 1, 11], COLS, ROWS)
        if length is None or length < 34:  # too short isn't much of a chase
            continue
        objects = _place_objects(rnd, t, path_len)
        if len(objects) < 9:
            continue
        return {"name": "The halls below the stronghold", "level": 1, "cols": COLS, "rows": ROWS, "terrain": t,
                "rooms": rooms, "start": start, "exit": None, "objects": objects, "path": length}
    raise RuntimeError("Couldn't make a maze that joins up")
