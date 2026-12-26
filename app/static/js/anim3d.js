/* How the pieces on the 3D map move. Every move is a short list of poses in MOVES; an Actor plays them on
   whatever body the piece has: jointed miniatures (figures3d.js gives them bones), one-piece shapes, or a
   hero's standing picture. Nothing here changes the game; map3d.js says when something happened.

   A pose is { bone: [x, y, z] turns in radians, off: [side, up, back], go: 0..1 of the way to the target,
   aim: how far the weapon is tipped forward (0 as it's held, 1.3 level) }. "hit" is when it lands, 0..1. */
import * as T from "./vendor/three-188-2.js?v=214";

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
  bite: M(780, 0.42, [[0, REST], [0.27, { chest: [-0.3, 0, 0], head: [-0.45, 0, 0], jaw: [0.4, 0, 0], body: [-0.12, 0, 0], armR: [-0.6, 0, -0.5], armL: [-0.6, 0, 0.5], tail: [0.3, 0, 0], frontR: [-0.25, 0, 0], frontL: [-0.25, 0, 0], tip: -0.18, off: [0, -0.02, 0.1], go: 0 }],
    [0.42, { chest: [0.5, 0, 0], head: [0.5, 0, 0], jaw: [0.05, 0, 0], body: [0.12, 0, 0], armR: [-0.9, 0, -0.2], armL: [-0.9, 0, 0.2], legL: [-0.45, 0, 0], legR: [0.4, 0, 0], tail: [-0.4, 0, 0], frontR: [-0.75, 0, 0], frontL: [-0.6, 0, 0], backR: [0.45, 0, 0], backL: [0.45, 0, 0], tip: 0.28, off: [0, 0, 0], go: 1 }],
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
  // bows: side-on, up, pulled back to the cheek, let go
  draw: M(1250, 0.56, [[0, REST], [0.22, { chest: [0, -0.7, 0], hips: [0, -0.2, 0], head: [0, 0.85, 0], armL: [-0.5, 0.75, 0], foreL: [0.2, 0, 0], handL: [0.3, 0, 0], armR: [-0.6, 0.9, 0.1], foreR: [-0.5, 0, 0], legR: [0.3, 0, 0], legL: [-0.25, 0, 0], off: [0, -0.02, 0], go: 0 }],
    [0.46, { chest: [0, -0.85, 0], hips: [0, -0.25, 0], head: [0, 1.0, 0], armL: [-0.7, 0.9, 0], foreL: [0.3, 0, 0], handL: [0.4, 0, 0], armR: [-0.95, -0.2, -0.75], foreR: [-1.0, 0, 0], legR: [0.35, 0, 0], legL: [-0.3, 0, 0], off: [0, -0.02, 0.02], go: 0 }],
    [0.56, { chest: [0, -0.85, 0], hips: [0, -0.25, 0], head: [0, 1.0, 0], armL: [-0.7, 0.9, 0], foreL: [0.3, 0, 0], handL: [0.4, 0, 0], armR: [-0.95, -0.25, -0.78], foreR: [-1.05, 0, 0], legR: [0.35, 0, 0], legL: [-0.3, 0, 0], off: [0, -0.02, 0.02], go: 0 }],
    [0.62, { chest: [0, -0.95, 0], hips: [0, -0.25, 0], head: [0, 1.0, 0], armL: [-0.75, 0.95, 0], foreL: [0.3, 0, 0], handL: [0.55, 0, 0], armR: [-0.7, -0.6, -1.15], foreR: [-0.6, 0, 0], legR: [0.35, 0, 0], legL: [-0.3, 0, 0], off: [0, -0.02, 0.03], go: 0 }], [1, REST]], { still: true }),
  // javelins, knives, flasks, grenades: back over the shoulder and away
  throw: M(1050, 0.42, [[0, REST], [0.3, { chest: [-0.2, -0.75, 0], hips: [0, -0.2, 0], head: [0.05, 0.65, 0], armR: [-1.9, -0.5, -0.7], foreR: [-0.6, 0, 0], armL: [-1.0, 0.2, 0.1], frontR: [-0.6, 0, 0], legR: [0.3, 0, 0], aim: 1.2, tip: -0.12, off: [0, 0, 0.08], go: 0 }],
    [0.42, { chest: [0.25, 0.4, 0], head: [-0.1, -0.3, 0], armR: [-1.35, 0.2, -0.1], foreR: [0.45, 0, 0], armL: [0.3, 0, 0.3], legL: [-0.55, 0, 0], legR: [0.4, 0, 0], shinL: [0.35, 0, 0], aim: 1.4, tip: 0.14, off: [0, -0.04, -0.06], go: 0 }],
    [0.58, { chest: [0.45, 0.75, 0], head: [-0.3, -0.5, 0], armR: [-0.2, 0.6, 0.15], foreR: [0.2, 0, 0], armL: [0.45, 0, 0.35], legL: [-0.55, 0, 0], legR: [0.45, 0, 0], shinL: [0.35, 0, 0], aim: 1.6, tip: 0.1, off: [0, -0.05, -0.08], go: 0 }], [1, REST]], { still: true }),
  // up from the knee to over the head
  rise: M(1000, 0.43, [[0, REST], [0.28, { chest: [0.42, -0.65, 0], hips: [0, -0.2, 0], head: [-0.3, 0.5, 0], armR: [0.35, -0.3, -0.35], foreR: [0.1, 0, 0], armL: [-0.5, 0, 0.2], legL: [-0.4, 0, 0], shinL: [0.4, 0, 0], aim: 2.3, off: [0, -0.1, 0.05], go: 0 }],
    [0.43, { chest: [-0.05, 0.25, 0], head: [-0.1, -0.2, 0], armR: [-1.35, 0.25, 0], foreR: [0.4, 0, 0], armL: [0.3, 0, 0.4], legL: [-0.45, 0, 0], legR: [0.35, 0, 0], aim: 1.1, off: [0, 0, 0], go: 1 }],
    [0.56, { chest: [-0.3, 0.6, 0], head: [-0.25, -0.35, 0], armR: [-2.7, 0.35, 0], foreR: [0.2, 0, 0], armL: [0.4, 0, 0.5], legL: [-0.4, 0, 0], legR: [0.45, 0, 0], aim: -0.35, off: [0, 0.05, 0], go: 0.97 }], [1, REST]]),
  // shoulder, shield, horns or the butt of a rifle: the whole body behind it
  bash: M(880, 0.42, [[0, REST], [0.27, { chest: [0.05, 0.55, 0], hips: [0, 0.15, 0], head: [0, -0.4, 0], armL: [-0.55, -0.45, 0], foreL: [-0.5, 0, 0], armR: [0.25, 0, -0.2], legL: [0.2, 0, 0], tip: -0.1, off: [0, -0.05, 0.13], go: 0 }],
    [0.42, { chest: [0.32, -0.6, 0], hips: [0, -0.2, 0], head: [0.05, 0.5, 0], armL: [-0.75, 0.35, 0.1], foreL: [-0.55, 0, 0], armR: [-0.35, 0, -0.25], legL: [-0.65, 0, 0], legR: [0.5, 0, 0], shinL: [0.45, 0, 0], tip: 0.2, off: [0, -0.06, 0], go: 1.1 }],
    [0.55, { chest: [0.26, -0.5, 0], head: [0.05, 0.4, 0], armL: [-0.95, 0.3, 0.1], foreL: [-0.3, 0, 0], armR: [-0.35, 0, -0.25], legL: [-0.65, 0, 0], legR: [0.5, 0, 0], shinL: [0.45, 0, 0], tip: 0.1, off: [0, -0.05, 0], go: 1 }], [1, REST]], { heavy: true }),
  // whips and chains: back over the shoulder, then a crack
  lash: M(980, 0.44, [[0, REST], [0.3, { chest: [-0.2, -0.6, 0], head: [0, 0.5, 0], armR: [-2.4, -0.3, -0.5], foreR: [-0.7, 0, 0], armL: [-0.5, 0, 0.3], tail: [0, 0.9, 0], body: [0, 0.2, 0], aim: -0.6, tip: -0.12, off: [0, 0.01, 0.08], go: 0 }],
    [0.44, { chest: [0.25, 0.35, 0], head: [-0.1, -0.25, 0], armR: [-1.25, 0.25, 0], foreR: [0.45, 0, 0], armL: [0.3, 0, 0.35], legL: [-0.5, 0, 0], legR: [0.4, 0, 0], shinL: [0.3, 0, 0], tail: [0, -1.0, 0], body: [0, -0.2, 0], aim: 1.4, tip: 0.12, off: [0, -0.04, 0], go: 0.25 }],
    [0.52, { chest: [0.05, 0.1, 0], head: [-0.05, -0.05, 0], armR: [-1.0, 0.0, -0.3], foreR: [-0.35, 0, 0], armL: [0.2, 0, 0.35], legL: [-0.5, 0, 0], legR: [0.4, 0, 0], shinL: [0.3, 0, 0], aim: 0.8, off: [0, -0.03, 0.03], go: 0.2 }], [1, REST]]),
  // both arms out, then shut
  grab: M(1250, 0.4, [[0, REST], [0.26, { chest: [-0.12, 0, 0], head: [0.05, 0, 0], armR: [-1.15, 0, -1.1], armL: [-1.15, 0, 1.1], foreR: [0.3, 0, 0], foreL: [0.3, 0, 0], tip: -0.12, squash: 0.1, off: [0, 0.01, 0.07], go: 0 }],
    [0.4, { chest: [0.28, 0, 0], head: [-0.1, 0, 0], armR: [-1.1, 0.5, 0.1], armL: [-1.1, -0.5, -0.1], foreR: [-0.1, 0, 0], foreL: [-0.1, 0, 0], legL: [-0.5, 0, 0], legR: [0.4, 0, 0], shinL: [0.35, 0, 0], tip: 0.2, squash: -0.1, off: [0, -0.04, 0], go: 1.15 }],
    [0.52, { chest: [0.2, 0.08, 0], head: [-0.1, 0, 0.1], armR: [-0.95, 0.75, 0.1], armL: [-0.95, -0.75, -0.1], foreR: [-0.5, 0, 0], foreL: [-0.5, 0, 0], legL: [-0.5, 0, 0], legR: [0.4, 0, 0], shinL: [0.35, 0, 0], tip: 0.15, squash: 0.08, off: [0, -0.05, 0], go: 1.1 }],
    [0.7, { chest: [0.1, -0.08, 0], head: [-0.05, 0, -0.1], armR: [-1.0, 0.85, 0.1], armL: [-1.0, -0.85, -0.1], foreR: [-0.6, 0, 0], foreL: [-0.6, 0, 0], legL: [-0.5, 0, 0], legR: [0.4, 0, 0], shinL: [0.35, 0, 0], tip: 0.12, squash: 0, off: [0, -0.02, 0], go: 1.1 }], [1, REST]]),
  // a hand laid on them
  reach: M(950, 0.42, [[0, REST], [0.26, { chest: [-0.08, 0.4, 0], head: [0, -0.3, 0], armL: [-0.2, 0, 0.3], foreL: [-0.8, 0, 0], armR: [0.1, 0, -0.15], off: [0, 0, 0.06], go: 0 }],
    [0.42, { chest: [0.2, -0.4, 0], head: [-0.05, 0.3, 0], armL: [-1.15, 0.2, 0], foreL: [0.4, 0, 0], armR: [0.15, 0, -0.2], legL: [-0.5, 0, 0], legR: [0.4, 0, 0], shinL: [0.35, 0, 0], off: [0, -0.04, 0], go: 1 }],
    [0.66, { chest: [0.2, -0.4, 0], head: [-0.05, 0.3, 0], armL: [-1.15, 0.2, 0], foreL: [0.4, 0, 0], armR: [0.15, 0, -0.2], legL: [-0.5, 0, 0], legR: [0.4, 0, 0], shinL: [0.35, 0, 0], off: [0, -0.04, 0], go: 1 }], [1, REST]]),
  kick: M(820, 0.42, [[0, REST], [0.27, { chest: [-0.05, 0.3, 0], armR: [-0.3, 0, -0.4], armL: [-0.5, 0, 0.4], legR: [0.4, 0, 0], off: [0, -0.02, 0.05], go: 0 }],
    [0.42, { chest: [-0.35, -0.2, 0], head: [0.25, 0.1, 0], armR: [0.3, 0, -0.5], armL: [-0.7, 0, 0.5], legR: [-1.3, 0, 0], kick: 0.42, off: [0, 0, 0], go: 1 }],
    [0.52, { chest: [-0.3, -0.2, 0], head: [0.2, 0.1, 0], armR: [0.3, 0, -0.5], armL: [-0.7, 0, 0.5], legR: [-1.2, 0, 0], kick: 0.38, off: [0, 0, 0], go: 0.95 }], [1, REST]]),
  // one foot up and down hard: the ground does the rest
  stomp: M(1150, 0.46, [[0, REST], [0.34, { chest: [-0.2, 0, 0.08], head: [0.1, 0, 0], armR: [-0.7, 0, -0.7], armL: [-0.7, 0, 0.7], legR: [-0.7, 0, 0], shinR: [0.5, 0, 0], kick: 0.3, off: [0.02, 0.03, 0.02], go: 0 }],
    [0.46, { chest: [0.4, 0, 0], head: [-0.2, 0, 0], armR: [0.2, 0, -0.5], armL: [0.2, 0, 0.5], legR: [-0.35, 0, 0], shinR: [0.4, 0, 0], off: [0, -0.1, 0], squash: 0.05, go: 0 }],
    [0.64, { chest: [0.34, 0, 0], head: [-0.2, 0, 0], armR: [0.1, 0, -0.45], armL: [0.1, 0, 0.45], legR: [-0.35, 0, 0], shinR: [0.4, 0, 0], off: [0, -0.09, 0], go: 0 }], [1, REST]], { heavy: true, still: true }),
  // all the way round with the tail out
  tailspin: M(1150, 0.45, [[0, REST], [0.24, { chest: [0.1, -0.4, 0], tail: [0.1, -0.7, 0], armR: [-0.3, 0, -0.5], armL: [-0.3, 0, 0.5], off: [0, -0.05, 0], spin: -0.07, go: 0 }],
    [0.45, { chest: [0.25, 0.3, 0], tail: [0.15, 0.7, 0], body: [0.05, 0, 0], armR: [-0.5, 0, -0.9], armL: [-0.5, 0, 0.9], off: [0, -0.06, 0], spin: 0.5, go: 0.8 }],
    [0.68, { chest: [0.15, 0.3, 0], tail: [0.05, 0.9, 0], armR: [-0.4, 0, -0.6], armL: [-0.4, 0, 0.6], off: [0, -0.04, 0], spin: 0.95, go: 0.5 }], [1, { spin: 1 }]]),
  // off the ground and onto them
  pounce: M(1050, 0.46, [[0, REST], [0.24, { chest: [0.35, 0, 0], body: [0.1, 0, 0], head: [-0.25, 0, 0], armR: [0.4, 0, -0.4], armL: [0.4, 0, 0.4], frontR: [0.3, 0, 0], frontL: [0.3, 0, 0], tip: 0.05, off: [0, -0.11, 0.08], go: 0 }],
    [0.36, { chest: [0.1, 0, 0], body: [-0.35, 0, 0], head: [0.1, 0, 0], armR: [-2.2, 0, -0.5], armL: [-2.2, 0, 0.5], frontR: [-1.1, 0, -0.2], frontL: [-1.1, 0, 0.2], backR: [0.7, 0, 0], backL: [0.7, 0, 0], legR: [0.5, 0, 0], legL: [0.3, 0, 0], jaw: [0.35, 0, 0], jump: 0.42, off: [0, 0.02, 0], go: 0.55 }],
    [0.46, { chest: [0.5, 0, 0], body: [0.15, 0, 0], head: [-0.15, 0, 0], armR: [-0.9, 0.3, 0], armL: [-0.9, -0.3, 0], frontR: [-0.4, 0, 0], frontL: [-0.4, 0, 0], legL: [-0.5, 0, 0], legR: [0.4, 0, 0], jaw: [0.35, 0, 0], jump: 0, off: [0, -0.07, 0], go: 1.1 }],
    [0.6, { chest: [0.4, 0.15, 0], body: [0.08, 0, 0], head: [-0.1, 0, 0], armR: [-0.4, 0.3, 0], armL: [-0.5, -0.3, 0], legL: [-0.5, 0, 0], legR: [0.4, 0, 0], jump: 0, off: [0, -0.05, 0], go: 1 }], [1, REST]], { heavy: true }),
  // breath, screams and spit: a deep breath in, then the head goes forward and the mouth stays open
  breathe: M(1700, 0.36, [[0, REST], [0.3, { chest: [-0.3, 0, 0], head: [-0.35, 0, 0], jaw: [0.05, 0, 0], body: [-0.24, 0, 0], armR: [0.25, 0, -0.35], armL: [0.25, 0, 0.35], frontR: [0.2, 0, 0], frontL: [0.2, 0, 0], wingR: [0, 0, -0.45], wingL: [0, 0, 0.45], tail: [0.25, 0, 0], tip: -0.15, off: [0, 0.01, 0.09], go: 0 }],
    [0.38, { chest: [0.35, 0, 0], head: [-0.15, 0, 0], jaw: [0.4, 0, 0], body: [0.06, 0, 0], armR: [0.35, 0, -0.55], armL: [0.35, 0, 0.55], frontR: [-0.15, 0, 0], frontL: [-0.15, 0, 0], wingR: [0, 0, 0.15], wingL: [0, 0, -0.15], legL: [-0.35, 0, 0], legR: [0.25, 0, 0], tip: 0.12, off: [0, -0.03, -0.06], go: 0 }],
    [0.6, { chest: [0.36, 0.06, 0], head: [-0.13, 0.12, 0], jaw: [0.4, 0, 0], body: [0.06, 0.04, 0], armR: [0.35, 0, -0.55], armL: [0.35, 0, 0.55], frontR: [-0.15, 0, 0], frontL: [-0.15, 0, 0], wingR: [0, 0, 0.2], wingL: [0, 0, -0.2], legL: [-0.35, 0, 0], legR: [0.25, 0, 0], tip: 0.13, off: [0, -0.03, -0.06], go: 0 }],
    [0.8, { chest: [0.33, -0.06, 0], head: [-0.13, -0.12, 0], jaw: [0.36, 0, 0], body: [0.05, -0.04, 0], armR: [0.3, 0, -0.5], armL: [0.3, 0, 0.5], frontR: [-0.12, 0, 0], frontL: [-0.12, 0, 0], legL: [-0.35, 0, 0], legR: [0.25, 0, 0], tip: 0.11, off: [0, -0.03, -0.05], go: 0 }], [1, REST]], { still: true }),
  // rays and beams: both hands out, held there while it burns
  beam: M(1350, 0.32, [[0, REST], [0.24, { chest: [-0.12, 0, 0], head: [-0.05, 0, 0], armR: [0.1, 0, -0.3], foreR: [-0.7, 0, 0], armL: [0.1, 0, 0.3], foreL: [-0.7, 0, 0], tip: -0.08, off: [0, -0.02, 0.05], go: 0 }],
    [0.32, { chest: [0.16, -0.25, 0], head: [-0.05, 0.2, 0], armR: [-0.55, 0.15, -0.1], foreR: [0.1, 0, 0], armL: [-1.5, 0.15, 0], foreL: [0.5, 0, 0], legL: [-0.4, 0, 0], legR: [0.35, 0, 0], shinL: [0.2, 0, 0], tip: 0.05, off: [0, -0.03, -0.03], go: 0 }],
    [0.7, { chest: [0.12, -0.28, 0], head: [-0.03, 0.22, 0], armR: [-0.5, 0.15, -0.1], foreR: [0.1, 0, 0], armL: [-1.52, 0.18, 0], foreL: [0.5, 0, 0], legL: [-0.4, 0, 0], legR: [0.35, 0, 0], shinL: [0.2, 0, 0], tip: 0.03, off: [0, -0.03, 0], go: 0 }], [1, REST]], { still: true }),
  // called down from above: an arm to the sky, then it falls with the arm
  call: M(1500, 0.5, [[0, REST], [0.3, { chest: [-0.28, 0, 0], head: [-0.45, 0, 0], armL: [-2.05, 0, 0.12], foreL: [0.2, 0, 0], armR: [-0.4, 0, -0.6], wingR: [0, 0, -0.4], wingL: [0, 0, 0.4], body: [-0.2, 0, 0], off: [0, 0.03, 0.02], go: 0 }],
    [0.42, { chest: [-0.3, 0, 0], head: [-0.48, 0, 0], armL: [-2.15, 0, 0.1], foreL: [0.25, 0, 0], armR: [-0.45, 0, -0.65], wingR: [0, 0, -0.45], wingL: [0, 0, 0.45], body: [-0.22, 0, 0], off: [0, 0.035, 0.02], go: 0 }],
    [0.5, { chest: [0.3, 0, 0], head: [-0.05, 0, 0], armL: [-1.3, 0, 0.05], foreL: [0.45, 0, 0], armR: [-0.1, 0, -0.35], legL: [-0.35, 0, 0], legR: [0.3, 0, 0], body: [0.08, 0, 0], off: [0, -0.04, -0.04], go: 0 }],
    [0.7, { chest: [0.24, 0, 0], head: [-0.05, 0, 0], armL: [-1.25, 0, 0.05], foreL: [0.4, 0, 0], armR: [-0.1, 0, -0.35], legL: [-0.35, 0, 0], legR: [0.3, 0, 0], body: [0.05, 0, 0], off: [0, -0.03, -0.03], go: 0 }], [1, REST]], { still: true }),
  // three quick kicks from the shoulder
  burst: M(980, 0.3, [[0, REST], [0.24, { chest: [0.08, -0.16, 0], head: [0.06, 0.12, 0], armR: [-0.16, 0, 0], handR: [0.1, 0, 0], legR: [0.25, 0, 0], legL: [-0.25, 0, 0], tip: 0.03, off: [0, -0.03, 0], go: 0 }], [0.3, { chest: [0.08, -0.16, 0], head: [0.06, 0.12, 0], armR: [-0.16, 0, 0], handR: [0.1, 0, 0], legR: [0.25, 0, 0], legL: [-0.25, 0, 0], tip: 0.03, off: [0, -0.03, 0], go: 0 }],
    ...[0.34, 0.44, 0.54].flatMap((t) => [[t, { chest: [-0.02, -0.2, 0], head: [0.02, 0.14, 0], armR: [-0.2, 0, 0], handR: [0.08, 0, 0], legR: [0.25, 0, 0], legL: [-0.25, 0, 0], tip: -0.05, off: [0, -0.02, 0.045], go: 0 }], [t + 0.05, { chest: [0.06, -0.16, 0], head: [0.05, 0.12, 0], armR: [-0.16, 0, 0], handR: [0.1, 0, 0], legR: [0.25, 0, 0], legL: [-0.25, 0, 0], tip: 0.02, off: [0, -0.03, 0.01], go: 0 }]]), [1, REST]], { still: true }),
  // a pistol at arm's length
  aim: M(900, 0.4, [[0, REST], [0.26, { chest: [0, 0.35, 0], head: [0.03, -0.3, 0], armR: [-0.85, -0.25, 0], foreR: [0.35, 0, 0], aim: 0.02, armL: [0.1, 0, 0.15], legR: [-0.2, 0, 0], legL: [0.25, 0, 0], off: [0, -0.01, 0], go: 0 }], [0.4, { chest: [0, 0.35, 0], head: [0.03, -0.3, 0], armR: [-0.85, -0.25, 0], foreR: [0.35, 0, 0], aim: 0.02, armL: [0.1, 0, 0.15], legR: [-0.2, 0, 0], legL: [0.25, 0, 0], off: [0, -0.01, 0], go: 0 }],
    [0.48, { chest: [-0.06, 0.32, 0], head: [0, -0.28, 0], armR: [-1.15, -0.25, 0], foreR: [0.1, 0, 0], armL: [0.1, 0, 0.15], aim: -0.45, legR: [-0.2, 0, 0], legL: [0.25, 0, 0], off: [0, 0, 0.04], go: 0 }], [0.62, { chest: [0, 0.34, 0], head: [0.02, -0.3, 0], armR: [-0.85, -0.25, 0], foreR: [0.3, 0, 0], aim: 0.02, armL: [0.1, 0, 0.15], legR: [-0.2, 0, 0], legL: [0.25, 0, 0], off: [0, -0.01, 0], go: 0 }], [1, REST]], { still: true }),
  // a gun built into the arm
  armgun: M(1050, 0.36, [[0, REST], [0.26, { chest: [0.05, 0.3, 0], head: [0, -0.25, 0], armR: [-0.95, -0.15, 0], foreR: [0.35, 0, 0], armL: [0.1, 0, 0.2], legR: [0.2, 0, 0], legL: [-0.3, 0, 0], off: [0, -0.03, 0], go: 0 }], [0.36, { chest: [0.05, 0.3, 0], head: [0, -0.25, 0], armR: [-0.95, -0.15, 0], foreR: [0.35, 0, 0], armL: [0.1, 0, 0.2], legR: [0.2, 0, 0], legL: [-0.3, 0, 0], off: [0, -0.03, 0], go: 0 }],
    [0.42, { chest: [-0.14, 0.12, 0], head: [-0.05, -0.12, 0], armR: [-1.15, -0.1, 0], foreR: [0.1, 0, 0], armL: [0.1, 0, 0.25], legR: [0.25, 0, 0], legL: [-0.3, 0, 0], off: [0, -0.02, 0.08], go: 0 }], [0.66, { chest: [0.02, 0.26, 0], head: [0, -0.2, 0], armR: [-0.95, -0.15, 0], foreR: [0.3, 0, 0], armL: [0.1, 0, 0.2], legR: [0.2, 0, 0], legL: [-0.3, 0, 0], off: [0, -0.03, 0.02], go: 0 }], [1, REST]], { still: true }),
  // a gun on the shoulder or in the chest: feet planted, leaning into it
  brace: M(1250, 0.36, [[0, REST], [0.28, { chest: [0.2, 0, 0], head: [-0.05, 0, 0], armR: [0.15, 0, -0.35], armL: [0.15, 0, 0.35], legR: [0.35, 0, 0], legL: [-0.4, 0, 0], shinL: [0.3, 0, 0], off: [0, -0.08, 0], go: 0 }], [0.36, { chest: [0.2, 0, 0], head: [-0.05, 0, 0], armR: [0.15, 0, -0.35], armL: [0.15, 0, 0.35], legR: [0.35, 0, 0], legL: [-0.4, 0, 0], shinL: [0.3, 0, 0], off: [0, -0.08, 0], go: 0 }],
    [0.42, { chest: [-0.1, 0.05, 0], head: [-0.08, 0, 0], armR: [0.25, 0, -0.45], armL: [0.25, 0, 0.45], legR: [0.35, 0, 0], legL: [-0.4, 0, 0], shinL: [0.3, 0, 0], off: [0, -0.06, 0.09], go: 0 }], [0.7, { chest: [0.1, 0, 0], head: [-0.05, 0, 0], armR: [0.15, 0, -0.3], armL: [0.15, 0, 0.3], legR: [0.3, 0, 0], legL: [-0.35, 0, 0], off: [0, -0.06, 0.03], go: 0 }], [1, REST]], { still: true }),
  // drones, turrets and crawlers: nose down on the target, then knocked back by the shot
  kickback: M(820, 0.36, [[0, REST], [0.28, { tip: 0.12, off: [0, 0, 0], shove: -0.05, go: 0 }], [0.36, { tip: 0.12, shove: -0.05, go: 0 }], [0.42, { tip: -0.2, shove: 0.13, squash: 0.04, go: 0 }], [0.56, { tip: 0.04, shove: 0.03, go: 0 }], [1, REST]], { still: true }),
  // slime: gathers itself, then goes over them
  surge: M(1200, 0.44, [[0, REST], [0.28, { tip: -0.15, squash: 0.3, off: [0, 0, 0], go: -0.15 }], [0.44, { tip: 0.45, squash: -0.28, go: 1.25 }], [0.6, { tip: 0.2, squash: 0.28, go: 1.25 }], [1, REST]], { heavy: true }),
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

/** How each sort of character stands. look: seconds between glances, wide: how far, shift: how much they change legs,
    habits: things they do now and then. manner.idle in cast3d.js picks one. */
const h = (pose, o) => Object.assign({ pose }, o);
const IDLE = {
  calm: { habits: [h({ chest: [-0.06, 0, 0], head: [-0.12, 0, 0] }, { s: 2 }), h({ head: [0.1, 0.4, 0.06] })] },
  maker: { look: 2.1, habits: [h({ armR: [-0.28, 0.1, 0], foreR: [-0.3, 0, 0], head: [0.24, -0.3, 0.08], brow: [0.06, 0, 0] }, { s: 3.4, beat: { handR: [0, 0, 0.18] }, n: 2 }), h({ armL: [-0.35, 0, 0], foreL: [-0.4, 0, 0], head: [0.2, 0.3, 0] }, { s: 2.6, beat: { handL: [0.12, 0, 0] }, n: 4 }), h({ chest: [-0.08, 0.1, 0], head: [-0.1, -0.2, 0.1] })], often: 7 },
  faithful: { look: 3.6, wide: 0.22, habits: [h({ head: [0.3, 0, 0], armL: [-0.3, -0.35, 0], foreL: [-0.35, 0, 0], lids: [0.9, 0, 0] }, { s: 3.6 }), h({ chest: [-0.07, 0, 0], head: [-0.2, 0, 0] })] },
  brawler: { look: 1.8, bounce: 1, breath: 1.2, pose: { chest: [0.06, 0, 0], brow: [0.04, 0, 0] }, habits: [h({ head: [0, 0.1, 0.32] }, { s: 1.3, beat: { head: [0, 0, 0.2] }, n: 1 }), h({ armR: [-0.3, 0, 0], armL: [-0.3, 0, 0], foreR: [-0.35, 0, 0], foreL: [-0.35, 0, 0] }, { s: 1.6, beat: { armR: [-0.1, 0.12, 0], armL: [-0.1, -0.12, 0] }, n: 3 })], often: 6 },
  cheerful: { look: 1.7, wide: 0.5, tempo: 1.5, bounce: 0.5, tail: 1.8, habits: [h({ head: [-0.05, 0.1, 0.24], brow: [-0.1, 0, 0] }, { s: 1.8 }), h({ chest: [-0.05, 0, 0.08], armL: [-0.45, 0, 0.3], foreL: [-0.3, 0, 0] }, { s: 1.6, beat: { armL: [0, 0, 0.18] }, n: 3 })], often: 6 },
  duelist: { look: 4.2, wide: 0.18, breathe: 0.7, shift: 0.5, habits: [h({ armR: [-0.12, 0, -0.1] }, { s: 2.2, beat: { handR: [0, 0.35, 0] }, n: 1 }), h({ head: [0.06, 0.45, 0], lids: [0.3, 0, 0] }, { s: 2.6 })] },
  curious: { look: 1.4, wide: 0.6, tempo: 1.3, bounce: 0.35, habits: [h({ head: [0.05, 0.25, 0.32], brow: [-0.1, 0, 0] }, { s: 2 }), h({ chest: [0.16, -0.2, 0], head: [0.05, -0.3, -0.2] }, { s: 2.2 })], often: 5 },
  regal: { look: 4.6, wide: 0.24, breathe: 0.7, shift: 0.5, pose: { head: [-0.05, 0, 0], chest: [-0.03, 0, 0] }, habits: [h({ armL: [-0.3, 0, 0.2], foreL: [-0.2, 0, 0], head: [-0.06, 0.2, 0] }, { s: 3 })] },
  brute: { look: 3, breath: 0.8, breathe: 1.7, tempo: 0.8, shift: 1.5, habits: [h({ chest: [-0.1, 0, 0.05], armR: [0.12, 0, -0.16], armL: [0.1, 0, 0.16], head: [-0.08, 0, 0.2] }, { s: 2.4, beat: { chest: [0, 0.1, 0] }, n: 1 }), h({ head: [0.05, 0, -0.34] }, { s: 1.4 }), h({ armR: [-0.14, 0, 0], jaw: [0.12, 0, 0] }, { s: 1.8, beat: { armR: [0.08, 0, 0] }, n: 2 })] },
  nervous: { look: 0.9, wide: 0.65, breath: 1.7, tempo: 1.9, pose: { chest: [0.07, 0, 0], brow: [-0.07, 0, 0] }, habits: [h({ chest: [0.05, 0.4, 0], head: [0, 0.6, 0], brow: [-0.08, 0, 0] }, { s: 1.1 }), h({ armL: [-0.25, -0.1, 0] }, { s: 1.5, beat: { handL: [0.2, 0, 0] }, n: 5 })], often: 4.5 },
  guard: { look: 3.4, wide: 0.55, shift: 0.6, breathe: 0.8, habits: [h({ chest: [-0.05, 0, 0], off: [0, 0.006, 0] }, { s: 1.6 }), h({ chest: [0, 0.22, 0], head: [0, 0.45, 0] }, { s: 3 }), h({ armL: [-0.1, 0, 0.05], head: [0.16, 0.2, 0] }, { s: 1.8 })] },
  mage: { look: 3, wide: 0.28, breathe: 0.9, habits: [h({ armR: [-0.14, 0, 0], head: [-0.16, -0.3, 0] }, { s: 3 }), h({ armL: [-0.35, 0, 0.05], foreL: [-0.15, 0, 0], head: [0.12, 0.25, 0], lids: [0.2, 0, 0] }, { s: 3.2, beat: { handL: [0, 0.35, 0.2] }, n: 2 })] },
  feral: { look: 1.2, wide: 0.5, breath: 1.5, breathe: 1.6, shift: 1.4, tail: 1.5, pose: { chest: [0.05, 0, 0] }, habits: [h({ head: [0.22, 0.2, 0.2], chest: [0.12, 0, 0], jaw: [0.25, 0, 0] }, { s: 1.8, beat: { head: [0.05, 0, 0.1] }, n: 4 }), h({ armR: [-0.25, 0, -0.1], armL: [-0.1, 0, 0.1] }, { s: 1.4, beat: { handR: [0.25, 0, 0] }, n: 3 })], often: 5 },
  alert: { look: 1.5, wide: 0.7, shift: 0.7, pose: { chest: [0.05, 0, 0], off: [0, -0.008, 0] }, habits: [h({ chest: [0.05, -0.35, 0], head: [0, -0.6, 0], lids: [0.2, 0, 0] }, { s: 1.6 }), h({ armR: [-0.08, 0, 0], head: [0.2, -0.15, 0] }, { s: 1.4, beat: { handR: [0, 0.3, 0.2] }, n: 2 })], often: 6.5 },
  proud: { look: 3.8, wide: 0.3, shift: 0.7, pose: { chest: [-0.045, 0, 0], head: [-0.02, 0, 0] }, habits: [h({ chest: [-0.1, 0, 0], head: [-0.12, 0.3, 0] }, { s: 2.6 }), h({ armR: [-0.14, 0, -0.08], head: [0.1, -0.25, 0] }, { s: 2.2 })] },
  machine: { look: 2.8, wide: 0.6, breathe: 0, shift: 0.15, stiff: true, habits: [h({ chest: [0, 0.3, 0] }, { s: 1.6 })] },
  scholar: { look: 2.8, wide: 0.2, breathe: 0.8, pose: { head: [0.1, 0.1, 0] }, habits: [h({ head: [0.16, 0.15, 0], armR: [-0.3, 0.3, 0], foreR: [-0.3, 0, 0] }, { s: 2 }), h({ head: [-0.3, -0.2, 0.08], brow: [-0.08, 0, 0] }, { s: 2.8 })] },
  undead: { look: 5, wide: 0.3, breathe: 0, shift: 1.3, tempo: 0.7, sway: 1, habits: [h({ head: [0.1, 0.4, 0.4], jaw: [0.25, 0, 0] }, { s: 1.2, beat: { head: [0, 0, 0.12] }, n: 3 })] },
};
/** How each sort walks. long: stride, low: crouch, sway: roll of the hips, knees: how high the feet come. */
const WALK = {
  easy: {}, light: { long: 0.38, bob: 0.7, sway: 0.7, knees: 1.1 }, heavy: { long: 0.35, bob: 1.6, sway: 1.7, lean: 0.07, twist: 1.3, knees: 0.9 }, bouncy: { long: 0.34, bob: 1.9, knees: 1.5, arms: 1.25 }, prowl: { long: 0.4, low: 0.028, bob: 0.4, lean: 0.14, arms: 0.55, sway: 0.7 },
  glide: { long: 0.32, bob: 0.25, sway: 0.3, twist: 0.5, arms: 0.45, knees: 0.5 }, march: { long: 0.38, bob: 0.9, sway: 0.6, lean: 0.02, twist: 0.7, knees: 1.25 }, lumber: { long: 0.34, bob: 1.8, sway: 2.5, lean: 0.12, twist: 1.7, arms: 1.1, knees: 0.8 },
  limp: { long: 0.27, limp: true, sway: 1.4, lean: 0.12, arms: 0.5, knees: 0.6 }, scurry: { long: 0.27, low: 0.02, bob: 0.8, lean: 0.16, arms: 0.7, knees: 1.1 }, swagger: { long: 0.36, sway: 2, twist: 1.5, lean: 0, arms: 1.1 },
};

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), smooth = (k) => k * k * (3 - 2 * k);
const mix = (P, pose, w) => { // add a pose onto P, w of the way
  for (const [key, v] of Object.entries(pose)) {
    if (Array.isArray(v)) { const o = P[key] || (P[key] = [0, 0, 0]); o[0] += v[0] * w; o[1] += v[1] * w; o[2] += v[2] * w; } else P[key] = (P[key] || 0) + v * w;
  }
};
const X = new T.Vector3(), E = new T.Euler();

/** One piece's body. rig: from figures3d.sculpt (null for a hero's picture); bones: its T.Bone list. */
export class Actor {
  constructor(seed, size) { this.seed = (seed * 2.399) % 6.283; this.size = size; this.acts = []; this.hurts = []; this.stride = 0; this.pace = 0; this.fell = null; this.n = 0; this.rig = null; this.bones = null; this.rise = null; this.phase = 0; this.fresh = 0; this.speed = 0; this.flow = { x: 0, vx: 0, y: 0, vy: 0, x2: 0, y2: 0, at: 0 }; }
  /** It covered this much ground in this long. */
  moved(far, dt) { this.stride += far; this.fresh += far; this.speed += (Math.min(6, far / Math.max(1, dt) * 1000) - this.speed) * Math.min(1, dt / 70); if (this.speed < 0.01) this.speed = 0; }
  wear(rig, bones) { this.rig = rig; this.bones = bones; this.by = {}; if (rig) rig.bones.forEach((b, i) => { this.by[b.name] = bones[i]; }); }
  /** Start a move. dir: [x, z] toward the target; dist: how far to step in. Returns when it lands. */
  play(name, start, dir, dist) { const m = MOVES[name] || MOVES.slash; this.n++; this.acts = this.acts.filter((a) => start - a.start < a.m.ms * 0.6).slice(-2); this.acts.push({ m, name, start, dir: dir || [0, 1], dist: m.still ? 0 : dist || 0 }); return start + m.ms * m.hit; }
  hurt(start, dir, heavy) { this.hurts = this.hurts.slice(-2); this.hurts.push({ h: heavy ? HURT.heavy : HURT.light, start, dir: dir || [0, 0] }); }
  fall(start, dir) { if (this.fell === null) { this.fell = start; this.fellDir = dir; } }
  lying(now) { return this.fell !== null && now - this.fell > DEATH_MS; }
  stand(now) { if (this.fell !== null) { this.fell = null; this.rise = now; } }
  /** Is it doing something that needs every frame? */
  busy(now) { return this.acts.some((a) => now < a.start + a.m.ms) || this.hurts.some((h) => now < h.start + h.h.ms) || (this.fell !== null && now < this.fell + DEATH_MS + 60) || this.pace > 0.02 || Math.abs(this.flow.vx) + Math.abs(this.flow.vy) > 0.12 || (this.rise !== null && now < this.rise + 700); }

  /** Work out the pose for this moment. Returns { P, x, y, z (world shift), tip, roll, spin, squash }. */
  pose(now, o) {
    const P = {}, kind = this.rig ? this.rig.kind : "card", t = now / 1000 + this.seed, out = { P, x: 0, y: 0, z: 0, tip: 0, roll: 0, spin: 0, squash: 0, fall: 0, lift: { R: 0, L: 0 }, feet: { R: null, L: null }, plant: 1, step: this.rig && this.rig.robe ? 0.4 : 1 }, s = this.size;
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
      mix(P, { lids: [0.9, 0, 0], jaw: [0.22, 0, 0], brow: [-0.08, 0, 0], cape: [0.3 * jolt, 0, 0] }, clamp(k * 3));
      out.fall = clamp(over + bounce); out.buckle = b; out.plant = 1 - clamp(over * 1.6); out.step = 0; return out;
    }
    if (this.rise !== null) { const k = clamp((now - this.rise) / 700); out.fall = 1 - smooth(k); if (k >= 1) this.rise = null; }

    const man = (this.rig && this.rig.manner) || {}, person = kind === "person" && !!(this.rig && this.rig.feet), sore = person && !!o.hurt;
    if (person) this.live(P, out, now, o, man, sore);
    else if (o.idle) { // breathing, small shifts of weight, looking about, cloth
      const b = Math.sin(t * 1.7), slow = Math.sin(t * 0.43), look = Math.sin(t * 0.31) * Math.sin(t * 0.17 + 1.3);
      mix(P, { chest: [b * 0.022, slow * 0.035, 0], head: [-b * 0.012, look * 0.4, slow * 0.03], armR: [b * 0.03, 0, -0.012 - b * 0.012], armL: [-b * 0.025, 0, 0.012 + b * 0.012], hips: [0, 0, slow * 0.014], cape: [0.05 + Math.sin(t * 1.1) * 0.05, 0, Math.sin(t * 0.8) * 0.03], tail: [Math.sin(t * 0.9) * 0.08, Math.sin(t * 1.3) * 0.28, 0], body: [b * 0.008, 0, 0], wingR: [0, 0, Math.sin(t * 1.4) * 0.05], wingL: [0, 0, -Math.sin(t * 1.4) * 0.05], off: [slow * 0.004, b * 0.004, 0] }, 1);
      if (kind === "blob") out.squash += b * 0.018;
      if (kind === "drone") { out.y += Math.sin(t * 1.6) * 0.035 * s; out.roll += Math.sin(t * 1.1) * 0.04; out.tip += Math.cos(t * 0.9) * 0.03; }
      if (P.wingR && kind === "blob") { P.wingR[2] += Math.sin(t * 7) * 0.4; P.wingL[2] -= Math.sin(t * 7) * 0.4; out.y += Math.sin(t * 7 + 1.2) * 0.02 * s; } // birds and bats keep flapping
    }
    if (this.pace > 0.01) { // walking: feet follow the ground covered, arms swing against them
      const a = this.stride * 6.0 / Math.sqrt(s), q = Math.sin(a), c = Math.cos(a), w = Math.min(1, this.pace * 1.2), arm = this.rig && (this.rig.two || this.rig.weapon) ? 0.35 : 1;
      if (kind === "beast") mix(P, { frontR: [q * 0.6, 0, 0], backL: [q * 0.6, 0, 0], frontL: [-q * 0.6, 0, 0], backR: [-q * 0.6, 0, 0], body: [c * 0.035, 0, q * 0.03], head: [-c * 0.05, 0, 0], tail: [0, q * 0.3, 0], off: [0, Math.abs(c) * 0.02, 0] }, w);
      else if (person) this.walk(P, out, man, sore, w);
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
      const e = t1 === a.m.hit && (!a.m.still || a.name === "throw" || a.name === "stomp") ? u * u : i === a.m.keys.length - 2 ? smooth(u) : 1 - (1 - u) * (1 - u); // the strike speeds up, the rest eases
      mix(P, A, 1 - e); mix(P, B, e);
      const go = ((A.go || 0) * (1 - e) + (B.go || 0) * e) * a.dist;
      out.x += a.dir[0] * go; out.z += a.dir[1] * go;
      if (person) { // the face goes with it: eyes narrow and brow drops on the way in, mouth opens on the blow or the words
        const w = Math.min(1, k * 6, (1 - k) * 3), hit = a.m.hit, burst = Math.max(0, 1 - Math.abs(k - hit) / 0.16), talk = ["cast", "raise", "beam", "call", "reach"].includes(a.name);
        mix(P, { brow: [0.1, 0, 0], lids: [talk ? 0.12 : 0.25, 0, 0] }, w); mix(P, { jaw: [talk ? 0.16 + 0.1 * Math.sin(k * 40) : 0.3, 0, 0] }, talk ? w * clamp((hit + 0.2 - k) * 5) : burst);
        if (a.dist > 0.2 && (B.go || 0) !== (A.go || 0)) { const f = (B.go || 0) > (A.go || 0) ? "R" : "L"; out.lift[f] = Math.max(out.lift[f], Math.sin(e * Math.PI) * 0.06); } // a real step in, and one back
      }
    }
    for (const h of this.hurts) {
      const k = (now - h.start) / h.h.ms; if (k < 0) continue;
      const w = k < h.h.at ? 1 - Math.pow(1 - k / h.h.at, 2) : 1 - smooth((k - h.h.at) / (1 - h.h.at));
      mix(P, h.h.pose, w); out.x += h.dir[0] * h.h.push * w * s; out.z += h.dir[1] * h.h.push * w * s;
      if (person) mix(P, { lids: [0.85, 0, 0], brow: [-0.12, 0, 0], jaw: [0.28, 0, 0] }, w);
    }
    if (person) this.cloth(P, now, o);
    if (P.kick) out.lift.R += P.kick; // a foot off the ground
    if (P.jump) out.y += P.jump * s; if (P.shove) { const a = this.acts[this.acts.length - 1]; if (a) { out.x -= a.dir[0] * P.shove * s; out.z -= a.dir[1] * P.shove * s; } }
    if (P.tip) out.tip += P.tip; if (P.squash) out.squash += P.squash; if (P.spin) out.spin += P.spin * Math.PI * 2;
    return out;
  }
  /** Standing about, the way this one does: breath, weight on one leg then the other, eyes, and now and then a habit. */
  live(P, out, now, o, man, sore) {
    const t = now / 1000 + this.seed, I = IDLE[man.idle] || IDLE.calm, still = 1 - Math.min(1, this.pace), rnd = (n) => { const v = Math.sin(n * 12.9898 + this.seed * 78.233) * 43758.5453; return v - Math.floor(v); };
    if (o.idle) {
      const br = Math.sin(t * (sore ? 2.7 : 1.55) * (I.breath || 1)), deep = (I.breathe == null ? 1 : I.breathe) * (sore ? 1.8 : 1);
      const sway = Math.tanh(2.6 * Math.sin(t * 0.36 * (I.tempo || 1) + 1)) * still * (I.shift == null ? 1 : I.shift) * (sore ? 0.4 : 1); // rests on one leg, then the other
      mix(P, { off: [sway * 0.02, br * 0.0025 * deep - Math.abs(sway) * 0.003, 0], hips: [0, sway * 0.05, sway * 0.045], chest: [br * 0.02 * deep, -sway * 0.03, -sway * 0.055], head: [-br * 0.012 * deep, 0, sway * 0.02], armR: [-br * 0.012 * deep, 0, -br * 0.012 * deep], armL: [-br * 0.012 * deep, 0, br * 0.012 * deep], wingR: [0, 0, Math.sin(t * 1.4) * 0.05], wingL: [0, 0, -Math.sin(t * 1.4) * 0.05], tail: [Math.sin(t * 0.9) * 0.06, Math.sin(t * 1.3) * 0.22 * (I.tail || 1), 0] }, 1);
      if (I.sway) mix(P, { chest: [Math.sin(t * 0.7) * 0.05, 0, Math.sin(t * 0.9) * 0.06], head: [0.08 + Math.sin(t * 0.6) * 0.1, 0, 0.14 * Math.sin(t * 0.5)] }, I.sway);
      if (I.bounce) { const q = Math.abs(Math.sin(t * 2.6)); mix(P, { off: [0, q * 0.012 - 0.012, 0], armR: [q * 0.05, 0, 0], armL: [-q * 0.05, 0, 0] }, I.bounce * still); }
      // looking about: the eyes jump first and the head follows
      const every = (I.look || 2.6), n = Math.floor(t / every), u = t / every - n, from = rnd(n), to = rnd(n + 1), wide = I.wide == null ? 0.35 : I.wide, turn = I.stiff ? Math.min(1, u * 8) : smooth(clamp(u * every / 0.55)), hx = ((from + (to - from) * turn) - 0.5) * 2 * wide, eye = ((from + (to - from) * clamp(u * every / 0.09)) - 0.5) * 2 * wide;
      mix(P, { head: [(rnd(n + 9) - 0.5) * 0.1 * turn, hx, I.stiff ? 0 : hx * 0.12], eyeR: [0, clamp(eye - hx * 0.6, -0.4, 0.4), 0], eyeL: [0, clamp(eye - hx * 0.6, -0.4, 0.4), 0] }, still * 0.9 + 0.1);
      if (!I.stiff) { const m = Math.floor(t / 3.1), at = (0.25 + 0.6 * rnd(m + 40)) * 3.1, z = Math.abs(t - m * 3.1 - at) / 0.085; if (z < 1) mix(P, { lids: [1 - z * z, 0, 0] }, 1); if (rnd(m + 70) > 0.75) { const z2 = Math.abs(t - m * 3.1 - at - 0.26) / 0.085; if (z2 < 1) mix(P, { lids: [1 - z2 * z2, 0, 0] }, 1); } }
      // a habit of theirs, every so often
      const H = I.habits; if (H && still > 0.6 && !this.acts.length) { const p = I.often || 9, m = Math.floor(t / p), h = H[Math.floor(rnd(m + 5) * H.length) % H.length], k = (t - m * p - 1) / (h.s || 2.4); if (k > 0 && k < 1) { const w = smooth(clamp(Math.min(k * 4, (1 - k) * 3.2))); mix(P, h.pose, w); if (h.beat) mix(P, h.beat, w * Math.sin(k * Math.PI * 2 * (h.n || 2))); } }
    }
    if (I.pose) mix(P, I.pose, 1);
    if (sore) mix(P, { chest: [0.12, 0.05, 0.075], head: [-0.04, 0, -0.06], armL: this.rig.two || (this.rig.weapon && this.rig.gun) ? REST0 : [0.08, 0.1, -0.1], off: [-0.014, -0.014, 0], lids: [0.18, 0, 0], brow: [-0.05, 0, 0], jaw: [0.07, 0, 0] }, 1); // bent over the side that hurts, breathing hard
    if (o.turning) { // turning on the spot: the head leads, and the feet take little steps round
      const d = clamp(o.turning, -1.2, 1.2); mix(P, { head: [0, d * 0.35, 0], chest: [0, d * 0.15, 0], eyeR: [0, d * 0.2, 0], eyeL: [0, d * 0.2, 0] }, 1);
      if (Math.abs(d) > 0.08 && still > 0.5) { const q = Math.sin(d * 7); out.lift.R = Math.max(0, q) * 0.045; out.lift.L = Math.max(0, -q) * 0.045; }
    }
  }
  /** Walking and running. A foot on the ground moves back exactly as fast as the body moves on, so it never slides. */
  walk(P, out, man, sore, w) {
    const G = WALK[sore ? "limp" : man.walk] || WALK.easy, v = this.speed / this.size, run = clamp((v - 1.1) / 2.4), duty = (0.62 - 0.32 * run) * (G.duty || 1), L = (G.long || 0.36) * (1 + 0.22 * run) * (this.rig.robe ? 0.62 : 1), C = L / duty;
    this.phase = (this.phase + this.fresh / this.size / C) % 1; this.fresh = 0;
    const a = this.phase * Math.PI * 2, arm = (this.rig.two ? 0.18 : this.rig.weapon ? 0.55 : 1) * (G.arms == null ? 1 : G.arms), up = 0.055 * (G.knees || 1) * (1 + 0.9 * run);
    for (const [S, shift, long] of [["R", 0, 1], ["L", 0.5, G.limp ? 0.72 : 1]]) {
      const p = (this.phase + shift) % 1, k = p < duty ? p / duty : (p - duty) / (1 - duty); let z, y = 0, pitch;
      if (p < duty) { z = L * (0.5 - k); pitch = k < 0.16 ? -0.28 * (1 - k / 0.16) : k > 0.6 ? 0.75 * Math.pow((k - 0.6) / 0.4, 1.6) : 0; } // on the ground: heel, flat, toe
      else { const e = smooth(k); z = L * (e - 0.5); y = Math.sin(Math.PI * Math.pow(k, 0.8)) * up * long; pitch = 0.75 * (1 - smooth(clamp(k * 1.7))) - 0.28 * smooth(clamp(k * 2 - 1)); }
      out.feet[S] = { z, y, pitch, w };
    }
    const q = Math.sin(a), c = Math.cos(a), dip = Math.cos(a * 2 - 0.7), lean = (G.lean || 0.05) + 0.16 * run, roll = G.sway || 1, hop = G.limp ? Math.max(0, Math.sin(a + 2.6)) : 0;
    mix(P, { off: [q * 0.012 * roll, -0.018 - (G.low || 0) + dip * 0.009 * (G.bob || 1) * (1 + run) - hop * 0.03, 0], hips: [0, -c * 0.09, q * 0.045 * roll], chest: [lean + (G.chest || 0), c * 0.13 * (G.twist || 1), -q * 0.045 * roll + hop * 0.08], head: [-lean * 0.7 - dip * 0.012, -c * 0.05, q * 0.012], armR: [c * (0.38 + 0.3 * run) * arm, 0, 0], armL: [-c * (0.38 + 0.3 * run) * (this.rig.two ? 0.18 : 1) * (G.arms == null ? 1 : G.arms), 0, 0], foreR: [-0.15 * run * arm - Math.max(0, -c) * 0.12 * arm, 0, 0], foreL: [-0.35 * run - Math.max(0, c) * 0.15, 0, 0], tail: [0, q * 0.25, 0] }, w);
  }
  /** Cloaks, tails and wings trail behind what the body does, and swing on after it stops. */
  cloth(P, now, o) {
    const c = this.flow, dt = Math.min(0.05, Math.max(0, (now - (c.at || now)) / 1000)); c.at = now;
    const ch = P.chest || NONE, hp = P.hips || NONE, t = now / 1000 + this.seed, wantX = Math.min(0.5, this.speed / this.size * 0.115) - ch[0] * 0.8 + (o.idle ? Math.sin(t * 1.1) * 0.02 : 0), wantY = -(ch[1] + hp[1]) * 0.55 - clamp(o.turning || 0, -1, 1) * 0.35;
    for (const [k, want, stiff, slow] of [["x", wantX, 55, 8], ["y", wantY, 40, 6.5]]) { c["v" + k] += ((want - c[k]) * stiff - c["v" + k] * slow) * dt; c[k] += c["v" + k] * dt; }
    c.x2 += (c.x - c.x2) * Math.min(1, dt * 6); c.y2 += (c.y - c.y2) * Math.min(1, dt * 5);
    mix(P, { cape: [Math.max(-0.06, c.x), c.y * 0.5, 0], cape2: [clamp((c.x2 - c.x) * 0.9 - c.x * 0.3, -0.35, 0.5), (c.y2 - c.y) * 0.6, 0], tail: [0, c.y * 0.5, 0] }, 1);
  }
  /** Bend the legs so each foot is where it should be: planted, or on its way there. */
  legs(out) {
    const rig = this.rig, at = (n) => rig.bones[rig.bones.findIndex((b) => b.name === n)].at, P = out.P, hips = this.by.hips, H = at("hips"), legs = [];
    for (const S of ["R", "L"]) {
      const A = at("leg" + S), K = at("shin" + S), F = rig.feet[S], p = P["leg" + S] || NONE, sh = P["shin" + S] || NONE, g = out.feet[S], to = [F[0], F[1], F[2]]; let pitch = 0;
      to[0] += Math.sin(p[2]) * 0.4 * out.step; to[2] += -Math.sin(p[0]) * 0.36 * out.step; to[1] += Math.max(0, sh[0] - 0.5) * 0.05 * out.step + out.lift[S];
      if (p[0] > 0.2) { pitch += Math.min(0.6, p[0]) * out.step; to[1] += pitch * 0.045; } // the back foot comes up on its toes
      if (g) { const mid = (rig.feet.R[2] + rig.feet.L[2]) / 2; to[2] += (mid + g.z - to[2]) * g.w; to[1] += (g.y + Math.max(0, Math.sin(g.pitch)) * 0.07) * g.w; pitch = g.pitch * g.w; to[0] *= 1 - 0.18 * g.w; }
      legs.push({ S, A, K, F, to, pitch, a: Math.hypot(K[0] - A[0], K[1] - A[1], K[2] - A[2]), b: Math.hypot(F[0] - K[0], F[1] - K[1], F[2] - K[2]) });
    }
    // if a leg can't reach, the body comes down rather than the foot coming up
    let drop = 0; for (const l of legs) { V1.set(l.A[0] - H[0], l.A[1] - H[1], l.A[2] - H[2]).applyQuaternion(hips.quaternion).add(hips.position); const far = Math.hypot(l.to[0] - V1.x, l.to[2] - V1.z), reach = (l.a + l.b) * 0.996, high = Math.sqrt(Math.max(0.01, reach * reach - far * far)); drop = Math.max(drop, V1.y - l.to[1] - high); }
    hips.position.y -= Math.min(0.14, drop) * out.plant;
    for (const l of legs) {
      const { S, A, K, F, a, b } = l; V1.set(A[0] - H[0], A[1] - H[1], A[2] - H[2]).applyQuaternion(hips.quaternion).add(hips.position);
      V2.set(F[0] - A[0], F[1] - A[1], F[2] - A[2]); const d0 = V2.length(); V2.divideScalar(d0); V3.set(l.to[0] - V1.x, l.to[1] - V1.y, l.to[2] - V1.z); const d1 = clamp(V3.length(), Math.abs(a - b) + 0.02, (a + b) * 0.999); V3.normalize();
      V4.set(K[0] - A[0], K[1] - A[1], K[2] - A[2]).cross(V2).negate(); if (V4.lengthSq() < 1e-7) V4.set(-1, 0, 0); else V4.normalize(); // the way the knee bends
      const tri = (d) => [Math.acos(clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1)), Math.acos(clamp((b * b + d * d - a * a) / (2 * b * d), -1, 1))], [h0, k0] = tri(d0), [h1, k1] = tri(d1);
      Q1.setFromUnitVectors(V2, V3).multiply(Q2.setFromAxisAngle(V4, h1 - h0)); Q3.setFromAxisAngle(V4, -(h1 + k1 - h0 - k0)); // hip and knee, before the hips' own turn is taken out
      const leg = this.by["leg" + S], shin = this.by["shin" + S], foot = this.by["foot" + S], w = out.plant; Q4.copy(Q1).multiply(Q3).invert().multiply(Q5.setFromAxisAngle(AX, l.pitch));
      Q1.premultiply(Q5.copy(hips.quaternion).invert());
      leg.quaternion.slerp(Q1, w); shin.quaternion.slerp(Q3, w); if (foot) foot.quaternion.slerp(Q4, w);
    }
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
      else if (b.name === "handR" && rig.feet && !rig.two && HOLDS_LONG.has(rig.weapon)) { const sum = (n) => (P[n] ? P[n][0] : 0); r = [r[0] - (sum("chest") + sum("armR") + sum("foreR")) * 0.85, r[1], r[2]]; } // a staff or spear stays upright
      if (b.name === "lids") r = [clamp(r[0]) * rig.blink, 0, 0]; else if (b.name === "jaw") r = [clamp(r[0], 0, 0.4), 0, 0];
      if (b.name === (rig.bones[1] || {}).name && P.off) { X.y += P.off[1]; if (rig.kind !== "blob") X.z -= P.off[2]; X.x += P.off[0]; }
      bone.position.copy(X); bone.quaternion.setFromEuler(E.set(r[0], r[1], r[2], "YXZ"));
    });
    if (rig.feet && out.plant > 0.01) this.legs(out);
  }
}
const V1 = new T.Vector3(), V2 = new T.Vector3(), V3 = new T.Vector3(), V4 = new T.Vector3(), AX = new T.Vector3(1, 0, 0), Q1 = new T.Quaternion(), Q2 = new T.Quaternion(), Q3 = new T.Quaternion(), Q4 = new T.Quaternion(), Q5 = new T.Quaternion(), REST0 = [0, 0, 0];
const NONE = [0, 0, 0], E2 = new T.Vector3();
export const DEATH_MS = 1500;
