/* How the pieces on the 3D map move. Every move is a short list of poses in MOVES; an Actor plays them on
   whatever body the piece has: jointed miniatures (figures3d.js gives them bones), one-piece shapes, or a
   hero's standing picture. Nothing here changes the game; map3d.js says when something happened.

   A pose is { bone: [x, y, z] turns in radians, off: [side, up, back], go: 0..1 of the way to the target,
   aim: how far the weapon is tipped forward (0 as it's held, 1.3 level) }. "hit" is when it lands, 0..1. */
import * as T from "./vendor/three-188-2.js?v=209";

const REST = {};
const M = (ms, hit, keys, o) => Object.assign({ ms, hit, keys }, o);
export const MOVES = {
  // a level cut from the right
  slash: M(1000, 0.42, [[0, REST], [0.27, { chest: [0.05, -0.75, 0], hips: [0, -0.2, 0], head: [0, 0.55, 0], armR: [-0.75, -0.4, -0.7], foreR: [0.35, 0, 0], armL: [-0.3, 0, 0.35], aim: 0.5, off: [0, -0.02, 0.09], go: 0 }],
    [0.42, { chest: [0.18, 0.4, 0], hips: [0, 0.2, 0], head: [-0.1, -0.3, 0], armR: [-1.15, 0.35, -0.1], foreR: [0.45, 0, 0], armL: [0.3, 0, 0.45], legL: [-0.5, 0, 0], legR: [0.4, 0, 0], shinL: [0.3, 0, 0], aim: 1.35, off: [0, -0.04, 0], go: 1 }],
    [0.56, { chest: [0.22, 0.95, 0.05], hips: [0, 0.3, 0], head: [-0.1, -0.6, 0], armR: [-0.95, 1.0, 0], foreR: [0.3, 0, 0], armL: [0.45, 0, 0.5], legL: [-0.5, 0, 0], legR: [0.4, 0, 0], shinL: [0.3, 0, 0], aim: 1.45, off: [0, -0.04, 0], go: 0.96 }], [1, REST]]),
  // down across the body
  slashDown: M(1000, 0.43, [[0, REST], [0.28, { chest: [-0.18, -0.5, -0.1], head: [0, 0.4, 0], armR: [-2.3, -0.1, -0.35], foreR: [-0.5, 0, 0], armL: [-0.4, 0, 0.3], aim: -0.5, off: [0, 0.01, 0.1], go: 0 }],
    [0.43, { chest: [0.35, 0.3, 0.08], head: [-0.2, -0.2, 0], armR: [-1.0, 0.35, 0.1], foreR: [0.35, 0, 0], armL: [0.4, 0, 0.35], legL: [-0.55, 0, 0], legR: [0.4, 0, 0], shinL: [0.35, 0, 0], aim: 1.4, off: [0, -0.05, 0], go: 1 }],
    [0.56, { chest: [0.5, 0.6, 0.1], head: [-0.3, -0.4, 0], armR: [-0.3, 0.6, 0.2], foreR: [0.3, 0, 0], armL: [0.5, 0, 0.35], legL: [-0.55, 0, 0], legR: [0.4, 0, 0], shinL: [0.35, 0, 0], aim: 2.1, off: [0, -0.06, 0], go: 0.95 }], [1, REST]]),
  // axes, clubs and hammers: up over the head, down hard
  overhead: M(1200, 0.5, [[0, REST], [0.36, { chest: [-0.32, -0.15, 0], head: [0.15, 0, 0], armR: [-2.75, 0, -0.1], foreR: [-0.55, 0, 0], armL: [-1.7, 0, 0.2], aim: -0.7, off: [0, 0.03, 0.1], go: 0 }],
    [0.5, { chest: [0.55, 0.1, 0], head: [-0.35, 0, 0], armR: [-0.95, 0.15, 0], foreR: [0.3, 0, 0], armL: [-0.4, 0, 0.3], legL: [-0.6, 0, 0], legR: [0.45, 0, 0], shinL: [0.5, 0, 0], aim: 1.75, off: [0, -0.08, 0], go: 1 }],
    [0.64, { chest: [0.62, 0.1, 0], head: [-0.35, 0, 0], armR: [-0.75, 0.15, 0], foreR: [0.3, 0, 0], armL: [-0.3, 0, 0.3], legL: [-0.6, 0, 0], legR: [0.45, 0, 0], shinL: [0.5, 0, 0], aim: 1.95, off: [0, -0.09, 0], go: 0.97 }], [1, REST]], { heavy: true }),
  // big two-handed swings: slow to start, a long follow-through
  heavy: M(1450, 0.5, [[0, REST], [0.37, { chest: [-0.05, -1.05, 0], hips: [0, -0.35, 0], head: [0, 0.9, 0], armR: [-1.0, -0.6, -0.6], foreR: [0.1, 0, 0], armL: [-1.0, -0.4, 0], legR: [0.25, 0, 0], aim: 0.4, off: [0, -0.04, 0.13], go: 0 }],
    [0.5, { chest: [0.25, 0.45, 0], hips: [0, 0.3, 0], head: [-0.1, -0.3, 0], armR: [-1.25, 0.4, 0], foreR: [0.3, 0, 0], armL: [-0.9, 0.3, 0], legL: [-0.6, 0, 0], legR: [0.5, 0, 0], shinL: [0.45, 0, 0], aim: 1.4, off: [0, -0.07, 0], go: 1 }],
    [0.64, { chest: [0.3, 1.3, 0.1], hips: [0, 0.5, 0], head: [-0.1, -0.8, 0], armR: [-1.0, 1.0, 0], foreR: [0.2, 0, 0], armL: [-0.4, 0.5, 0.2], legL: [-0.6, 0, 0], legR: [0.5, 0, 0], shinL: [0.45, 0, 0], aim: 1.5, off: [0, -0.07, 0], go: 0.95 }], [1, REST]], { heavy: true }),
  // daggers: in and out
  stab: M(680, 0.4, [[0, REST], [0.24, { chest: [0, -0.4, 0], head: [0, 0.3, 0], armR: [0.55, 0, -0.1], foreR: [-0.9, 0, 0], armL: [-0.7, 0, 0.1], aim: 1.2, off: [0, -0.03, 0.05], go: 0 }],
    [0.4, { chest: [0.25, 0.35, 0], head: [-0.15, -0.25, 0], armR: [-1.25, 0, 0], foreR: [0.35, 0, 0], armL: [0.4, 0, 0.2], legL: [-0.5, 0, 0], legR: [0.35, 0, 0], shinL: [0.3, 0, 0], aim: 1.45, off: [0, -0.05, 0], go: 1 }],
    [0.5, { chest: [0.25, 0.35, 0], head: [-0.15, -0.25, 0], armR: [-1.25, 0, 0], foreR: [0.35, 0, 0], armL: [0.4, 0, 0.2], legL: [-0.5, 0, 0], legR: [0.35, 0, 0], shinL: [0.3, 0, 0], aim: 1.45, off: [0, -0.05, 0], go: 0.98 }], [1, REST]]),
  // spears: a long straight push
  thrust: M(920, 0.42, [[0, REST], [0.28, { chest: [0, -0.55, 0], head: [0, 0.45, 0], armR: [0.35, 0, -0.15], foreR: [-0.3, 0, 0], armL: [-0.9, 0, -0.1], aim: 1.45, off: [0, -0.03, 0.12], go: 0 }],
    [0.42, { chest: [0.2, 0.35, 0], head: [-0.1, -0.25, 0], armR: [-1.2, 0, 0.05], foreR: [0.35, 0, 0], armL: [-0.8, 0, 0], legL: [-0.65, 0, 0], legR: [0.5, 0, 0], shinL: [0.45, 0, 0], aim: 1.5, off: [0, -0.07, 0], go: 0.75 }],
    [0.55, { chest: [0.2, 0.35, 0], head: [-0.1, -0.25, 0], armR: [-1.15, 0, 0.05], foreR: [0.35, 0, 0], armL: [-0.8, 0, 0], legL: [-0.65, 0, 0], legR: [0.5, 0, 0], shinL: [0.45, 0, 0], aim: 1.5, off: [0, -0.07, 0], go: 0.72 }], [1, REST]]),
  // staffs: a wide low sweep
  sweep: M(1050, 0.45, [[0, REST], [0.3, { chest: [0.05, -0.95, 0], hips: [0, -0.3, 0], head: [0, 0.75, 0], armR: [-0.7, -0.3, -0.5], foreR: [0.2, 0, 0], armL: [-0.8, -0.2, 0], aim: 1.25, off: [0, -0.04, 0.06], go: 0 }],
    [0.45, { chest: [0.15, 0.3, 0], hips: [0, 0.2, 0], head: [0, -0.2, 0], armR: [-1.05, 0.3, -0.1], foreR: [0.3, 0, 0], armL: [-0.7, 0.2, 0.2], legL: [-0.45, 0, 0], legR: [0.4, 0, 0], shinL: [0.35, 0, 0], aim: 1.55, off: [0, -0.06, 0], go: 0.85 }],
    [0.62, { chest: [0.15, 1.2, 0], hips: [0, 0.4, 0], head: [0, -0.8, 0], armR: [-0.9, 0.7, 0], foreR: [0.2, 0, 0], armL: [-0.3, 0.3, 0.3], legL: [-0.45, 0, 0], legR: [0.4, 0, 0], shinL: [0.35, 0, 0], aim: 1.55, off: [0, -0.06, 0], go: 0.82 }], [1, REST]]),
  punch: M(720, 0.4, [[0, REST], [0.25, { chest: [0, -0.5, 0], head: [0, 0.4, 0], armR: [0.5, 0, -0.3], foreR: [-1.1, 0, 0], armL: [-0.9, 0, 0], foreL: [-0.6, 0, 0], off: [0, -0.02, 0.06], go: 0 }],
    [0.4, { chest: [0.22, 0.55, 0], head: [-0.15, -0.4, 0], armR: [-1.45, 0.1, 0], foreR: [0.4, 0, 0], armL: [-0.3, 0, 0.2], foreL: [-0.6, 0, 0], legL: [-0.5, 0, 0], legR: [0.4, 0, 0], shinL: [0.35, 0, 0], off: [0, -0.04, 0], go: 1 }],
    [0.52, { chest: [0.2, 0.45, 0], head: [-0.15, -0.35, 0], armR: [-1.35, 0.1, 0], foreR: [0.35, 0, 0], armL: [-0.3, 0, 0.2], foreL: [-0.6, 0, 0], legL: [-0.5, 0, 0], legR: [0.4, 0, 0], shinL: [0.35, 0, 0], off: [0, -0.04, 0], go: 0.95 }], [1, REST]]),
  // claws: both arms up, then a rake down
  claw: M(860, 0.42, [[0, REST], [0.27, { chest: [-0.25, -0.35, 0], head: [-0.1, 0.25, 0], armR: [-2.2, 0, -0.6], foreR: [-0.3, 0, 0], armL: [-1.1, 0, 0.4], off: [0, 0.01, 0.07], go: 0 }],
    [0.42, { chest: [0.4, 0.35, 0], head: [-0.25, -0.2, 0], armR: [-0.9, 0.5, 0.2], foreR: [0.3, 0, 0], armL: [-2.0, 0, 0.5], legL: [-0.5, 0, 0], legR: [0.4, 0, 0], shinL: [0.35, 0, 0], off: [0, -0.04, 0], go: 1 }],
    [0.58, { chest: [0.45, -0.3, 0], head: [-0.25, 0.2, 0], armR: [0.2, 0.3, 0.1], foreR: [0, 0, 0], armL: [-0.8, -0.5, -0.2], foreL: [0.3, 0, 0], legL: [-0.5, 0, 0], legR: [0.4, 0, 0], shinL: [0.35, 0, 0], off: [0, -0.04, 0], go: 0.95 }], [1, REST]]),
  bite: M(780, 0.42, [[0, REST], [0.27, { chest: [-0.3, 0, 0], head: [-0.45, 0, 0], body: [-0.12, 0, 0], armR: [-0.6, 0, -0.5], armL: [-0.6, 0, 0.5], tail: [0.3, 0, 0], frontR: [-0.25, 0, 0], frontL: [-0.25, 0, 0], tip: -0.18, off: [0, -0.02, 0.1], go: 0 }],
    [0.42, { chest: [0.5, 0, 0], head: [0.5, 0, 0], body: [0.12, 0, 0], armR: [-0.9, 0, -0.2], armL: [-0.9, 0, 0.2], legL: [-0.45, 0, 0], legR: [0.4, 0, 0], tail: [-0.4, 0, 0], frontR: [-0.75, 0, 0], frontL: [-0.6, 0, 0], backR: [0.45, 0, 0], backL: [0.45, 0, 0], tip: 0.28, off: [0, 0, 0], go: 1 }],
    [0.55, { chest: [0.4, 0.25, 0], head: [0.3, 0.35, 0.25], body: [0.08, 0, 0], armR: [-0.7, 0, -0.2], armL: [-0.7, 0, 0.2], tail: [-0.2, 0.3, 0], frontR: [-0.4, 0, 0], frontL: [-0.3, 0, 0], backR: [0.3, 0, 0], backL: [0.3, 0, 0], tip: 0.18, off: [0, 0, 0], go: 0.93 }], [1, REST]]),
  // four-legged swipe: rears up, strikes with a paw
  paw: M(900, 0.44, [[0, REST], [0.3, { body: [-0.42, 0, 0], head: [0.2, -0.2, 0], frontR: [-1.0, 0, -0.3], frontL: [-0.3, 0, 0], backR: [0.42, 0, 0], backL: [0.42, 0, 0], tail: [0.4, 0, 0], tip: -0.15, off: [0, 0.01, 0.05], go: 0 }],
    [0.44, { body: [0.06, 0.15, 0], head: [0.15, -0.1, 0], frontR: [-0.7, 0.5, 0.3], frontL: [-0.2, 0, 0], backR: [0.2, 0, 0], backL: [0.3, 0, 0], tail: [-0.2, 0, 0], tip: 0.2, off: [0, 0, 0], go: 1 }],
    [0.56, { body: [0.06, 0.2, 0], head: [0.1, -0.15, 0], frontR: [0.1, 0.4, 0.3], frontL: [-0.1, 0, 0], tip: 0.1, off: [0, 0, 0], go: 0.92 }], [1, REST]]),
  ram: M(820, 0.42, [[0, REST], [0.27, { tip: -0.22, off: [0, 0.02, 0.14], squash: 0.1, go: 0 }], [0.42, { tip: 0.32, off: [0, 0, 0], squash: -0.1, go: 1 }], [0.54, { tip: 0.2, off: [0, 0, 0], squash: 0.06, go: 0.92 }], [1, REST]]),
  // guns and bows: steady, kick, settle
  shoot: M(760, 0.34, [[0, REST], [0.3, { chest: [0.06, 0, 0], head: [0.06, 0, 0], tip: 0.03, off: [0, -0.02, 0], go: 0 }], [0.34, { chest: [0.06, 0, 0], head: [0.06, 0, 0], tip: 0.03, off: [0, -0.02, 0], go: 0 }],
    [0.42, { chest: [-0.2, -0.08, 0], head: [-0.05, 0, 0], armR: [-0.12, 0, 0], tip: -0.12, off: [0, 0, 0.08], go: 0 }], [1, REST]], { still: true }),
  // throwing, and spells sent at someone
  cast: M(1150, 0.4, [[0, REST], [0.3, { chest: [-0.2, -0.3, 0], head: [-0.05, 0.2, 0], armR: [-1.5, 0, -0.75], foreR: [-0.3, 0, 0], armL: [-2.1, 0, 0.3], foreL: [-0.2, 0, 0], body: [-0.15, 0, 0], neck: [-0.2, 0, 0], wingR: [0, 0, -0.35], wingL: [0, 0, 0.35], tip: -0.12, off: [0, 0.03, 0.05], go: 0 }],
    [0.4, { chest: [0.22, 0.25, 0], head: [0.05, -0.15, 0], armR: [-0.7, 0, -0.2], armL: [-1.55, 0, -0.05], foreL: [0.35, 0, 0], legL: [-0.3, 0, 0], legR: [0.2, 0, 0], body: [0.1, 0, 0], wingR: [0, 0, 0.2], wingL: [0, 0, -0.2], tip: 0.14, off: [0, -0.02, -0.06], go: 0 }],
    [0.62, { chest: [0.18, 0.2, 0], armR: [-0.6, 0, -0.2], armL: [-1.45, 0, -0.05], foreL: [0.35, 0, 0], legL: [-0.3, 0, 0], legR: [0.2, 0, 0], tip: 0.08, off: [0, -0.02, -0.05], go: 0 }], [1, REST]], { still: true }),
  // blessings, wards and heals: both hands lifted
  raise: M(1500, 0.42, [[0, REST], [0.42, { chest: [-0.16, 0, 0], head: [-0.3, 0, 0], armR: [-1.0, 0, -0.95], armL: [-1.9, 0, 0.6], foreL: [-0.3, 0, 0], body: [-0.12, 0, 0], wingR: [0, 0, -0.4], wingL: [0, 0, 0.4], tip: -0.06, off: [0, 0.03, 0], go: 0 }],
    [0.66, { chest: [-0.14, 0, 0], head: [-0.28, 0, 0], armR: [-0.95, 0, -0.9], armL: [-1.85, 0, 0.6], foreL: [-0.3, 0, 0], body: [-0.1, 0, 0], tip: -0.05, off: [0, 0.03, 0], go: 0 }], [1, REST]], { still: true }),
  spin: M(1300, 0.4, [[0, REST], [0.2, { chest: [0.1, -0.7, 0], armR: [-1.0, -0.4, -0.7], armL: [-1.0, 0.4, 0.7], aim: 1.4, off: [0, -0.06, 0], spin: -0.06, go: 0 }], [0.75, { chest: [0.15, 0.3, 0], armR: [-1.1, 0.2, -0.8], armL: [-1.1, -0.2, 0.8], aim: 1.5, off: [0, -0.06, 0], spin: 2, go: 0 }], [1, { spin: 2 }]], { still: true }),
  parry: M(620, 0.3, [[0, REST], [0.3, { chest: [-0.12, 0.4, 0], head: [0, -0.3, 0], armR: [-1.5, 0.7, 0], foreR: [-0.3, 0, 0], armL: [-1.5, -0.3, 0], foreL: [-0.5, 0, 0], tip: -0.08, off: [0, -0.03, 0.06], go: 0 }], [0.55, { chest: [-0.1, 0.35, 0], armR: [-1.4, 0.7, 0], armL: [-1.4, -0.3, 0], foreL: [-0.5, 0, 0], tip: -0.06, off: [0, -0.03, 0.05], go: 0 }], [1, REST]], { still: true }),
};
/** The poses of being hit. push: how far it's knocked off its spot, in squares. */
const HURT = {
  light: { ms: 420, push: 0.09, at: 0.22, pose: { chest: [-0.28, 0.25, 0], head: [-0.35, 0.2, 0.08], armR: [0.2, 0, -0.3], armL: [0.2, 0, 0.35], body: [-0.12, 0, 0.12], tail: [0.3, 0, 0], tip: -0.14, squash: 0.06 } },
  heavy: { ms: 780, push: 0.24, at: 0.2, pose: { chest: [-0.55, 0.4, 0.1], head: [-0.6, 0.3, 0.15], armR: [-0.5, 0, -0.95], armL: [-0.6, 0, 0.95], legR: [0.35, 0, 0], legL: [-0.35, 0, 0], shinR: [0.3, 0, 0], body: [-0.25, 0, 0.25], frontR: [-0.4, 0, 0], tail: [0.6, 0, 0], tip: -0.3, squash: 0.14, off: [0, -0.05, 0] } },
};
const HOLDS_LONG = new Set(["spear", "staff"]);

/** Which move fits this attack: the name and look first, then what the figure is holding. */
export function moveFor(rig, style, name, melee, n) {
  const t = String(name || "").toLowerCase(), kind = rig ? rig.kind : "card", w = rig && rig.weapon;
  if (style === "bladestorm") return "spin";
  if (style === "parry") return "parry";
  if (!melee) return ["arrow", "laser"].includes(style) || (rig && rig.gun) ? "shoot" : ["heal", "shimmer", "ward", "blur", "totem", "rewind", "cosmic", "forge", "summon", "rocks", "mendground", "quake"].includes(style) ? "raise" : "cast";
  if (kind === "beast") return /claw|paw|swipe|rake|slash|talon/.test(t) ? "paw" : "bite";
  if (kind === "blob" || kind === "drone") return "ram";
  if (style === "bite") return "bite";
  if (/claw|talon|rake/.test(t)) return "claw";
  if (style === "greatsword" || /greatsword|glaive|halberd|greataxe/.test(t)) return "heavy";
  if (style === "hammer" || /axe|hammer|maul|club|mace|smash|slam/.test(t)) return "overhead";
  if (style === "spear" || /spear|lance|pike|trident|impale/.test(t)) return "thrust";
  if (/staff|sweep|pole/.test(t)) return "sweep";
  if (/dagger|knife|shiv|stab|rapier|shank/.test(t)) return "stab";
  if (/punch|fist|kick|headbutt|grapple|shove/.test(t)) return "punch";
  if (style === "punch" || style === "slash" || !name) { // the name doesn't say: go by what it holds
    if (w === "axe" || w === "mace" || w === "club") return "overhead";
    if (w === "greatsword") return "heavy";
    if (HOLDS_LONG.has(w)) return w === "spear" ? "thrust" : "sweep";
    if (w === "dagger") return "stab";
    if (w === "claws") return "claw";
    if (style === "punch") return kind === "card" || kind === "person" || kind === "mech" ? "punch" : "ram";
  }
  if (style === "hug") return "claw";
  return n % 2 ? "slashDown" : "slash";
}

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), smooth = (k) => k * k * (3 - 2 * k);
const mix = (P, pose, w) => { // add a pose onto P, w of the way
  for (const [key, v] of Object.entries(pose)) {
    if (Array.isArray(v)) { const o = P[key] || (P[key] = [0, 0, 0]); o[0] += v[0] * w; o[1] += v[1] * w; o[2] += v[2] * w; } else P[key] = (P[key] || 0) + v * w;
  }
};
const X = new T.Vector3(), E = new T.Euler();

/** One piece's body. rig: from figures3d.sculpt (null for a hero's picture); bones: its T.Bone list. */
export class Actor {
  constructor(seed, size) { this.seed = (seed * 2.399) % 6.283; this.size = size; this.acts = []; this.hurts = []; this.stride = 0; this.pace = 0; this.fell = null; this.n = 0; this.rig = null; this.bones = null; this.rise = null; }
  wear(rig, bones) { this.rig = rig; this.bones = bones; this.by = {}; if (rig) rig.bones.forEach((b, i) => { this.by[b.name] = bones[i]; }); }
  /** Start a move. dir: [x, z] toward the target; dist: how far to step in. Returns when it lands. */
  play(name, start, dir, dist) { const m = MOVES[name] || MOVES.slash; this.n++; this.acts = this.acts.filter((a) => start - a.start < a.m.ms * 0.6).slice(-2); this.acts.push({ m, name, start, dir: dir || [0, 1], dist: m.still ? 0 : dist || 0 }); return start + m.ms * m.hit; }
  hurt(start, dir, heavy) { this.hurts = this.hurts.slice(-2); this.hurts.push({ h: heavy ? HURT.heavy : HURT.light, start, dir: dir || [0, 0] }); }
  fall(start, dir) { if (this.fell === null) { this.fell = start; this.fellDir = dir; } }
  lying(now) { return this.fell !== null && now - this.fell > DEATH_MS; }
  stand(now) { if (this.fell !== null) { this.fell = null; this.rise = now; } }
  /** Is it doing something that needs every frame? */
  busy(now) { return this.acts.some((a) => now < a.start + a.m.ms) || this.hurts.some((h) => now < h.start + h.h.ms) || (this.fell !== null && now < this.fell + DEATH_MS + 60) || this.pace > 0.02 || (this.rise !== null && now < this.rise + 700); }

  /** Work out the pose for this moment. Returns { P, x, y, z (world shift), tip, roll, spin, squash }. */
  pose(now, o) {
    const P = {}, kind = this.rig ? this.rig.kind : "card", t = now / 1000 + this.seed, out = { P, x: 0, y: 0, z: 0, tip: 0, roll: 0, spin: 0, squash: 0, fall: 0 }, s = this.size;
    this.acts = this.acts.filter((a) => now < a.start + a.m.ms); this.hurts = this.hurts.filter((h) => now < h.start + h.h.ms);
    // dying: thrown off balance, the knees go, then it topples and settles
    if (this.fell !== null && now >= this.fell) {
      const k = clamp((now - this.fell) / DEATH_MS), buckle = smooth(clamp((k - 0.12) / 0.3)), drop = clamp((k - 0.34) / 0.42), over = drop * drop, bounce = k > 0.76 ? Math.sin(clamp((k - 0.76) / 0.24) * Math.PI) * 0.05 * (1 - k) * 4 : 0;
      const jolt = Math.sin(clamp(k / 0.3) * Math.PI);
      mix(P, { chest: [-0.35, 0.3, 0.1], head: [-0.4, 0.2, 0], armR: [-0.3, 0, -0.6], armL: [-0.3, 0, 0.6], body: [-0.1, 0, 0.1] }, jolt);
      const b = buckle * (1 - over * 0.75);
      mix(P, { legR: [-0.95, 0, 0], legL: [-0.8, 0, 0], shinR: [1.75, 0, 0], shinL: [1.5, 0, 0], chest: [0.35, 0, 0], head: [0.45, 0, 0], frontR: [0.5, 0, 0], frontL: [0.6, 0, 0], backR: [-0.5, 0, 0], backL: [-0.4, 0, 0], off: [0, -0.17, 0] }, b);
      const v = Math.sin(this.seed * 7); // no two lie the same way
      mix(P, { armR: [-0.4 - v * 0.3, 0.2, -1.1 - v * 0.3], armL: [-0.2 + v * 0.4, 0, 0.9 - v * 0.3], foreR: [-0.3, 0, 0], foreL: [-0.5 + v * 0.3, 0, 0], legR: [0.05, 0, -0.18 - v * 0.08], legL: [-0.12 - v * 0.1, 0, 0.2], shinL: [0.35 + v * 0.2, 0, 0], head: [0.1, 0.7 * (v > 0 ? 1 : -1), 0], aim: 0.5, frontR: [-0.35, 0, 0], frontL: [0.3, 0, 0], backR: [0.4, 0, 0], tail: [0, 0.4, 0], wingR: [0, 0, 0.5], wingL: [0, 0, -0.5] }, over);
      out.fall = clamp(over + bounce); out.buckle = b; return out;
    }
    if (this.rise !== null) { const k = clamp((now - this.rise) / 700); out.fall = 1 - smooth(k); if (k >= 1) this.rise = null; }

    if (o.idle) { // breathing, small shifts of weight, looking about, cloth
      const b = Math.sin(t * 1.7), slow = Math.sin(t * 0.43), look = Math.sin(t * 0.31) * Math.sin(t * 0.17 + 1.3);
      mix(P, { chest: [b * 0.022, slow * 0.035, 0], head: [-b * 0.012, look * 0.4, slow * 0.03], armR: [b * 0.03, 0, -0.012 - b * 0.012], armL: [-b * 0.025, 0, 0.012 + b * 0.012], hips: [0, 0, slow * 0.014], cape: [0.05 + Math.sin(t * 1.1) * 0.05, 0, Math.sin(t * 0.8) * 0.03], tail: [Math.sin(t * 0.9) * 0.08, Math.sin(t * 1.3) * 0.28, 0], body: [b * 0.008, 0, 0], wingR: [0, 0, Math.sin(t * 1.4) * 0.05], wingL: [0, 0, -Math.sin(t * 1.4) * 0.05], off: [slow * 0.004, b * 0.004, 0] }, 1);
      if (kind === "blob") out.squash += b * 0.018;
      if (kind === "drone") { out.y += Math.sin(t * 1.6) * 0.035 * s; out.roll += Math.sin(t * 1.1) * 0.04; out.tip += Math.cos(t * 0.9) * 0.03; }
      if (P.wingR && kind === "blob") { P.wingR[2] += Math.sin(t * 7) * 0.4; P.wingL[2] -= Math.sin(t * 7) * 0.4; out.y += Math.sin(t * 7 + 1.2) * 0.02 * s; } // birds and bats keep flapping
    }
    if (this.pace > 0.01) { // walking: feet follow the ground covered, arms swing against them
      const a = this.stride * 6.0 / Math.sqrt(s), q = Math.sin(a), c = Math.cos(a), w = Math.min(1, this.pace), arm = this.rig && (this.rig.two || this.rig.weapon) ? 0.35 : 1;
      if (kind === "beast") mix(P, { frontR: [q * 0.6, 0, 0], backL: [q * 0.6, 0, 0], frontL: [-q * 0.6, 0, 0], backR: [-q * 0.6, 0, 0], body: [c * 0.035, 0, q * 0.03], head: [-c * 0.05, 0, 0], tail: [0, q * 0.3, 0], off: [0, Math.abs(c) * 0.02, 0] }, w);
      else if (kind === "person" || kind === "mech") {
        const slow = kind === "mech" ? 0.75 : 1;
        mix(P, { legR: [-q * 0.55 * slow, 0, 0], legL: [q * 0.55 * slow, 0, 0], shinR: [Math.max(0, -c) * 0.8 * slow, 0, 0], shinL: [Math.max(0, c) * 0.8 * slow, 0, 0], armR: [q * 0.4 * arm, 0, 0], armL: [-q * 0.4, 0, 0], chest: [0.09, q * 0.1, 0], hips: [0, -q * 0.06, c * 0.025], cape: [0.35 + q * 0.08, 0, 0], off: [0, -0.012 - Math.abs(q) * 0.022, 0] }, w);
      } else if (kind === "card") { out.roll += q * 0.055 * w; out.y += Math.abs(c) * 0.035 * w * s; out.tip += 0.05 * w; }
      else if (kind === "drone") out.tip += 0.2 * w;
      else { out.squash += Math.abs(q) * 0.08 * w; out.y += Math.abs(c) * 0.02 * w * s; out.roll += q * 0.04 * w; }
    }
    for (const a of this.acts) {
      const k = (now - a.start) / a.m.ms; if (k < 0) continue;
      let i = 0; while (i < a.m.keys.length - 2 && k > a.m.keys[i + 1][0]) i++;
      const [t0, A] = a.m.keys[i], [t1, B] = a.m.keys[i + 1], u = clamp((k - t0) / (t1 - t0));
      const e = t1 === a.m.hit && !a.m.still ? u * u : i === a.m.keys.length - 2 ? smooth(u) : 1 - (1 - u) * (1 - u); // the strike speeds up, the rest eases
      mix(P, A, 1 - e); mix(P, B, e);
      const go = ((A.go || 0) * (1 - e) + (B.go || 0) * e) * a.dist;
      out.x += a.dir[0] * go; out.z += a.dir[1] * go;
    }
    for (const h of this.hurts) {
      const k = (now - h.start) / h.h.ms; if (k < 0) continue;
      const w = k < h.h.at ? 1 - Math.pow(1 - k / h.h.at, 2) : 1 - smooth((k - h.h.at) / (1 - h.h.at));
      mix(P, h.h.pose, w); out.x += h.dir[0] * h.h.push * w * s; out.z += h.dir[1] * h.h.push * w * s;
    }
    if (P.tip) out.tip += P.tip; if (P.squash) out.squash += P.squash; if (P.spin) out.spin += P.spin * Math.PI * 2;
    return out;
  }
  /** Put the pose on the bones. */
  apply(out) {
    if (!this.bones) return;
    const P = out.P, rig = this.rig, aim = P.aim || 0;
    rig.bones.forEach((b, i) => {
      const bone = this.bones[i], up = b.parent < 0 ? null : rig.bones[b.parent];
      X.set(...b.at); if (up) X.sub(E2.set(...up.at));
      let r = P[b.name] || NONE;
      if (b.name === "handR" && aim) { const sum = (n) => (P[n] ? P[n][0] : 0), blend = Math.min(1, Math.abs(aim)); r = [aim - (sum("chest") + sum("armR") + (rig.two ? 0 : sum("foreR"))) * blend, 0, 0]; }
      if (b.name === (rig.bones[1] || {}).name && P.off) { X.y += P.off[1]; if (rig.kind !== "blob") X.z -= P.off[2]; X.x += P.off[0]; }
      bone.position.copy(X); bone.quaternion.setFromEuler(E.set(r[0], r[1], r[2], "YXZ"));
    });
  }
}
const NONE = [0, 0, 0], E2 = new T.Vector3();
export const DEATH_MS = 1500;
