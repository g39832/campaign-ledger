/* Building a character. person(f, look) makes a body from its measurements, then a face, hair, clothes and armor on
   top of it, in that order. A look is plain data (see cast3d.js), so any head goes with any body, and the same look
   always gives the same person.

   One square is 1 unit; an ordinary person is about 1.07 tall; "R" is their right hand (x below 0), and they face +z.
   Everything worn is made from the rings of the body under it, so it fits broad, thin and hunched people alike.

   look = { body: { tall, w, chest, waist, belly, hip, arm, leg, neck, head, hunch, soft }, skin, face: {...}, hair: {...}, beard: {...},
     ears, top, legs, boots, gloves, belt, armor, cloak, hood, scarf, helm, pack..., R: { at, dir, item }, L: {...}, feet, manner, extra } */
import { add, along, blend, clamp, cross, curve, dice, dot, ease, len, lerp, norm, rgb, shade, sub } from "./clay3d.js?v=216";
import { GEAR } from "./gear3d.js?v=216";

const PI = Math.PI, SIDES = [["R", -1], ["L", 1]];
const g = (x, s) => Math.exp(-x * x / (2 * s * s));
/** where the middle joint goes: a to c with bones la and lb, bending toward pole */
function joint(a, c, la, lb, pole) { const d = sub(c, a), L = len(d) || 0.001, k = Math.min(L, (la + lb) * 0.998), u = norm(d), x = (la * la - lb * lb + k * k) / (2 * k), h = Math.sqrt(Math.max(0, la * la - x * x)); return add(add(a, u, x * L / k), norm(add(pole, u, -dot(pole, u))), h); }
const bezier = (a, b, c, k) => lerp(lerp(a, b, k), lerp(b, c, k), k);
/** a point on a limb with two bones: u 0 at the top, 1 at the middle joint, 2 at the end */
const onLimb = (p, u) => { const [a, b, c] = p; if (u < 0) return lerp(p.root || a, a, 1 + u * 4); if (u < 0.86) return lerp(a, b, u); if (u > 1.14) return lerp(b, c, u - 1); return bezier(lerp(a, b, 0.86), b, lerp(b, c, 0.14), (u - 0.86) / 0.28); };

/* ---- the body ----------------------------------------------------------------------------------- */

const TORSO = [[0.435, 0.07, 0.058, 0.064], [0.47, 0.098, 0.07, 0.08], [0.515, 0.103, 0.073, 0.082], [0.59, 0.087, 0.067, 0.064], [0.67, 0.104, 0.08, 0.072], [0.74, 0.121, 0.09, 0.08], [0.79, 0.119, 0.078, 0.078], [0.825, 0.085, 0.056, 0.062], [0.85, 0.05, 0.043, 0.048]];
const ARM = [[-0.25, 0.04], [0, 0.0445], [0.3, 0.041], [0.6, 0.0365], [0.92, 0.032], [1.1, 0.0335], [1.35, 0.0355], [1.7, 0.029], [2, 0.0245]];
const LEG = [[-0.25, 0.068], [0, 0.072], [0.35, 0.065], [0.7, 0.053], [1, 0.0455], [1.3, 0.047], [1.6, 0.0385], [1.9, 0.0315], [2, 0.031]];
const HEAD = 0.232;

/** The bones and measurements of a person, and helpers that give the ring of the body at any height. */
function build(f, L) {
  const b = Object.assign({ tall: 1, w: 1, chest: 1, waist: 1, belly: 0, hip: 1, arm: 1, leg: 1, neck: 1, head: 1, hunch: 0, soft: 0, hand: 1, foot: 1 }, L.body);
  f.kind = "person"; f.k *= b.tall; f.legs = true;
  const lean = (y) => b.hunch * ease(0.5, 0.84, y), P = { b, f, L, lean };
  P.torso = (y, out = 0) => { const [x, zf, zb] = along(TORSO, y), up = ease(0.62, 0.74, y) * (1 - ease(0.82, 0.85, y)), mid = g(y - 0.585, 0.055), low = ease(0.58, 0.5, y), nk = ease(0.82, 0.85, y), kx = 1 + (b.w - 1) * up + (b.waist - 1) * mid + (b.hip - 1) * low + (b.neck - 1) * nk, belly = b.belly * g(y - 0.585, 0.07), bust = b.soft * g(y - 0.725, 0.03);
    return { at: [0, y, lean(y)], rx: x * kx + belly * 0.55 + out, rz: zf * (1 + (b.chest - 1) * up) * (1 + (b.waist - 1) * mid * 0.8) + belly + bust + out, zb: zb * (1 + (b.chest - 1) * up * 0.8) * (1 + (b.waist - 1) * mid * 0.8) * (1 + (b.hip - 1) * low * 0.6) + belly * 0.2 + out, n: 2.25 }; };
  P.torsoW = (y) => (y < 0.5 ? "hips" : y > 0.68 ? "chest" : ["hips", "chest", ease(0.5, 0.68, y)]);
  const hipY = 0.475 - (L.crouch || 0);
  f.bone("hips", "root", [0, 0.5, 0]).bone("chest", "hips", [0, 0.6, lean(0.6)]).bone("head", "chest", [0, 0.872, b.hunch * 1.12 + 0.004]);
  // arms: from the shoulder to the grip, elbows out and back
  P.arms = {}; P.hands = {}; const chosen = {};
  for (const [S, s] of SIDES) {
    const spec = L[S] || {}, at = spec.at || [s * (0.2 * b.w + 0.025), 0.475, 0.045 + b.hunch], sh = [s * 0.136 * b.w, 0.787, lean(0.79) - 0.004], pole = spec.elbow || [s * 0.55, -0.45, -0.6];
    const el = joint(sh, at, 0.165, 0.2, pole), d = norm(sub(at, el)), wrist = add(at, d, -0.05), path = [sh, el, wrist]; path.root = [s * 0.085 * b.w, 0.8, lean(0.8)];
    P.arms[S] = path; P.hands[S] = { at, d, s, spec }; chosen[S] = at;
  }
  const near = len(sub(chosen.R, chosen.L)); f.hands = { R: chosen.R, L: chosen.L }; f.two = !!(L.two != null ? L.two : near < 0.24); f.gun = !!L.gun;
  if (f.two) f.bone("armR", "chest", [0, 0.77, lean(0.79)]).bone("handR", "armR", chosen.R);
  else for (const [S] of SIDES) f.bone("arm" + S, "chest", P.arms[S][0]).bone("fore" + S, "arm" + S, P.arms[S][1]).bone("hand" + S, "fore" + S, P.arms[S][2]);
  const B2 = (n, S) => (f.two ? n === "hand" ? "handR" : "armR" : n + S);
  P.hand = (S) => (f.two && S === "L" ? "armR" : B2("hand", S)); // (with both hands on one thing the left one only follows the arms)
  P.arm = (S, u, out = 0) => { const r = along(ARM, u)[0] * (1 + (b.arm - 1) * (u < 1.75 ? 1 : 0.6)); return { at: onLimb(P.arms[S], u), rx: r + out, rz: r * (u > -0.1 && u < 0.5 ? 1.06 : 1) + out }; };
  P.armW = (S) => (u) => (u < 0.12 ? ["chest", B2("arm", S), ease(-0.25, 0.12, u)] : u < 0.8 ? B2("arm", S) : u < 1.2 ? [B2("arm", S), B2("fore", S), ease(0.8, 1.2, u)] : u < 1.8 ? B2("fore", S) : [B2("fore", S), P.hand(S), ease(1.8, 2.05, u) * 0.9]);
  P.outer = (S) => (S === "R" ? PI / 2 : -PI / 2);
  // legs: feet where the stance puts them, knees forward
  const feet = L.feet || [[-0.088, -0.035, 0.3], [0.1, 0.05, 0.42]]; P.legs = {}; P.feet = {}; f.feet = {};
  for (const [S, s] of SIDES) {
    const [fx, fz, yaw] = feet[S === "R" ? 0 : 1], top = [s * 0.057 * b.hip, hipY, 0], ank = [fx * (0.7 + b.hip * 0.3), 0.068, fz], knee = joint(top, ank, 0.212, 0.205, [s * 0.3, 0, 1]), path = [top, knee, ank]; path.root = [s * 0.045 * b.hip, 0.52, 0];
    P.legs[S] = path; P.feet[S] = { at: ank, dir: [Math.sin(s * yaw), 0, Math.cos(yaw)] }; f.feet[S] = ank.map((v) => v * f.k);
    f.bone("leg" + S, "hips", top).bone("shin" + S, "leg" + S, knee).bone("foot" + S, "shin" + S, ank);
  }
  P.leg = (S, u, out = 0) => { const r = along(LEG, u)[0] * (1 + (b.leg - 1) * (u < 1.7 ? 1 : 0.6)); return { at: add(onLimb(P.legs[S], u), [0, 0, u > 1 && u < 1.8 ? -0.007 * g(u - 1.3, 0.2) : 0]), rx: r + out, rz: r * 1.03 + out }; };
  P.legW = (S) => (u) => (u < 0.3 ? ["hips", "leg" + S, ease(-0.25, 0.3, u)] : u < 0.8 ? "leg" + S : u < 1.2 ? ["leg" + S, "shin" + S, ease(0.8, 1.2, u)] : u < 1.85 ? "shin" + S : ["shin" + S, "foot" + S, ease(1.85, 2.1, u)]);
  // head: P.H(x, y, z) in heads, from the chin
  const HH = HEAD * b.head / Math.pow(b.tall, 0.35), chin = [0, 0.878, b.hunch * 1.3 + 0.014]; P.HH = HH; P.chin = chin;
  P.H = (x, y, z) => [x * HH, chin[1] + y * HH, chin[2] + z * HH];
  f.bone("jaw", "head", P.H(0, 0.34, -0.12)).bone("brow", "head", P.H(0, 0.6, 0.3));
  return P;
}

/** rings of the torso, arm or leg between two places, pushed out: what clothes and armor are cut from */
const span = (a, b, n) => [...Array(n + 1).keys()].map((i) => a + (b - a) * i / n);
function trunk(P, y0, y1, o = {}) { const ys = span(y0, y1, o.rows || Math.max(3, Math.round(Math.abs(y1 - y0) / 0.032))); P.f.tube(ys.map((y) => P.torso(y, o.flare ? o.flare(y) : 0)), Object.assign({ w: (i) => P.torsoW(ys[i]), seg: P.f.small ? 14 : 22 }, o)); }
function sleeve(P, S, u0, u1, o = {}) { const us = span(u0, u1, o.rows || Math.max(3, Math.round((u1 - u0) / 0.15))), W = P.armW(S); P.f.tube(us.map((u) => P.arm(S, u, o.flare ? o.flare(u) : 0)), Object.assign({ w: (i) => W(us[i]), seg: P.f.small ? 8 : 12 }, o)); }
function legging(P, S, u0, u1, o = {}) { const us = span(u0, u1, o.rows || Math.max(3, Math.round((u1 - u0) / 0.15))), W = P.legW(S); P.f.tube(us.map((u) => P.leg(S, u, o.flare ? o.flare(u) : 0)), Object.assign({ w: (i) => W(us[i]), seg: P.f.small ? 8 : 12 }, o)); }
/** soft creases: n ridges round, turning a little as they go down */
const crease = (size, n, seed = 0) => (a, i, t) => size * (Math.sin(a * n + i * 1.7 + seed) * 0.6 + Math.sin(a * (n + 1) - i * 2.3 + seed * 2) * 0.4);

function hand(P, S) {
  const { at: G, d, s, spec } = P.hands[S], f = P.f, L = P.L, gl = L.gloves && (!L.gloves.only || L.gloves.only === S) ? L.gloves : null, c = gl ? gl.c : spec.skin || L.skin, mat = gl ? gl.mat || "leather" : L.furry ? "fur" : "skin", k = 1.14 * P.b.hand * (1 + (P.b.arm - 1) * 0.6);
  const open = spec.open || (!spec.item && !spec.fist ? "rest" : null), axis = norm(spec.dir || [0, 0.25, 1]);
  let n = cross(axis, d); if (len(n) < 0.15) n = cross([1, 0, 0.2], d); n = norm(n); const want = spec.palm || [-s, -0.3, open === "cast" ? 0.6 : 0]; if (dot(n, want) < 0) n = n.map((v) => -v);
  let a = norm(cross(d, n)); if (dot(a, axis) < 0) a = a.map((v) => -v); const thumbUp = dot(a, [0, 1, 0.8]) >= 0 ? 1 : -1;
  const q = (x, y, z) => add(add(add(G, a, x * k), n, y * k), d, z * k); // across the knuckles, out of the palm, along the arm
  if (!spec.hidden) f.in(P.hand(S), () => {
    f.tube([[-0.05, 0.019, 0.0185], [-0.034, 0.0215, 0.0165], [-0.012, 0.0265, 0.0145], [0.01, 0.028, 0.013], [0.019, 0.026, 0.0105]].map(([z, x, t]) => ({ at: q(0, open ? -0.004 : -0.017, z), rx: x * k, rz: t * k, up: n, n: 2.6 })), { c, mat, caps: [0, 0.4], seg: 10 });
    for (let i = 0; i < 4; i++) {
      const x = (i - 1.5) * 0.0142, l = [0.86, 1, 0.97, 0.78][thumbUp > 0 ? 3 - i : i], y = open ? -0.004 : -0.017, spread = open === "cast" ? (i - 1.5) * 0.006 : 0;
      const pts = open === "cast" ? [q(x, y, 0.014), q(x + spread, y + 0.002, 0.036 * l), q(x + spread * 2.1, y + 0.013, 0.058 * l)] : open ? [q(x, y, 0.014), q(x, y + 0.004, 0.034 * l), q(x, y + 0.018, 0.049 * l)] : [q(x, y, 0.014), q(x, y + 0.005, 0.03 * l), q(x, y + 0.024, 0.029 * l), q(x, y + 0.029, 0.008)];
      f.tube(curve(pts, f.small ? 1 : 2).map((p, i, A) => ({ at: p, rx: (0.0078 - 0.0016 * i / (A.length - 1)) * k })), { c: shade(c, 0.97), mat, up: a, seg: 6, caps: [0, 0.7] });
    }
    const T = thumbUp; f.tube(curve(open ? [q(T * 0.018, -0.002, -0.026), q(T * 0.032, 0.008, -0.006), q(T * 0.035, 0.013, 0.014)] : [q(T * 0.016, -0.01, -0.026), q(T * 0.031, 0.008, -0.01), q(T * 0.024, 0.026, 0.006)], 2).map((p, i, A) => ({ at: p, rx: (0.0095 - 0.0022 * i / (A.length - 1)) * k })), { c, mat, up: a, seg: 6, caps: [0, 0.7] });
    if (spec.claws) for (let i = 0; i < 4; i++) { const x = (i - 1.5) * 0.0142, e = open ? q(x * (open === "cast" ? 2 : 1), 0.016, 0.052) : q(x, 0.012, 0.012); f.tube([{ at: e, rx: 0.0062 * k }, { at: add(e, add(d, n, 0.35), 0.016 * k * spec.claws), rx: 0.0042 * k }, { at: add(e, add(d, n, 0.9), 0.03 * k * spec.claws), rx: 0.0006 }], { c: spec.clawC || "#d9cfb4", mat: "leather", seg: 5 }); }
  });
  if (gl && gl.long) sleeve(P, S, gl.long === true ? 1.55 : gl.long, 1.98, { c, mat, out: 0.007, flare: (u) => (2 - u) * (gl.flare == null ? 0.014 : gl.flare), thick: 0.004, edge: gl.edge || shade(c, 1.25) });
}

function foot(P, S) {
  const { at: A, dir: F } = P.feet[S], f = P.f, L = P.L, bo = L.boots === false ? null : L.boots || { c: "#3a2d22" }, k = (0.96 + (P.b.leg - 1) * 0.5) * P.b.foot, X = cross([0, 1, 0], F), q = (z, y) => add([A[0], y, A[2]], F, z * k);
  const rows = [[-0.05, 0.022, 0.03, 0.024], [-0.032, 0.029, 0.05, 0.026], [0, 0.031, 0.058, 0.026], [0.032, 0.033, 0.046, 0.024], [0.066, 0.0385, 0.03, 0.02], [0.094, 0.036, 0.022, 0.017], [0.113, 0.026, 0.014, 0.013]];
  f.in("foot" + S, () => {
    if (!bo) { f.tube(rows.slice(0, 5).map(([z, x, h, y]) => ({ at: q(z, y), rx: x * k, rz: h * 0.92 * k, zb: y, up: [0, 1, 0], n: 2.3 })), { c: L.skin, mat: L.furry ? "fur" : "skin", caps: [0.8, 0.2], seg: 10 });
      const n = L.toes || 5; for (let i = 0; i < n; i++) { const x = ((i / (n - 1)) - 0.5) * 0.066 * k, p = add(q(0.068, 0.013), X, x), big = (S === "R" ? i === n - 1 : i === 0) ? 1.35 : 1; f.tube([{ at: p, rx: 0.0095 * k * big }, { at: add(add(p, F, 0.024 * k), X, x * 0.12), rx: 0.0095 * k * big }, { at: add(add(p, F, 0.036 * k * big), [0, -0.003, 0]), rx: 0.006 * k * big }], { c: L.skin, mat: "skin", seg: 6, caps: [0, 0.6] }); if (L.toeClaws) f.spike(add(add(p, F, 0.034 * k), [0, 0.002, 0]), add(add(p, F, 0.062 * k), [0, -0.009, 0]), 0.0065 * k, L.toeClaws, { mat: "leather", sides: 5 }); } return; }
    f.tube(rows.map(([z, x, h, y]) => ({ at: q(z, y + 0.006), rx: x * k, rz: h * k, zb: y, up: [0, 1, 0], n: 2.4 })), { c: (a, t) => shade(bo.c, 0.86 + 0.24 * Math.max(0, Math.cos(a)) - (t > 0.75 ? -0.08 : 0)), mat: bo.mat || "leather", caps: [0.6, 0.5], seg: f.small ? 8 : 12 });
    f.tube([[-0.058, 0.02], [-0.04, 0.032], [0.0, 0.033], [0.066, 0.042], [0.1, 0.037], [0.122, 0.022]].map(([z, x]) => ({ at: q(z, 0.009), rx: x * k, rz: 0.009, up: [0, 1, 0], n: 5 })), { c: bo.sole || shade(bo.c, 0.45), mat: "leather", caps: [0.3, 0.3], seg: 8 });
    if (bo.toe) f.tube(rows.slice(4).map(([z, x, h, y]) => ({ at: q(z + 0.003, y + 0.006), rx: x * k + 0.003, rz: h * k + 0.004, zb: y, up: [0, 1, 0], n: 2.4 })), { c: bo.toe, mat: "metal", caps: [0, 0.6], seg: 10 });
  });
  if (bo) {
    const h = bo.h == null ? 1.42 : bo.h; // how high up the leg it comes (1 is the knee, 2 the ankle)
    if (h < 1.95) legging(P, S, h, 2.06, { c: (a, t) => shade(bo.c, 1.02 - 0.12 * Math.sin(t * PI)), mat: bo.mat || "leather", out: 0.011 + ((L.legs || {}).loose || 0) * 1.1 * ease(1.95, 1.5, h), flare: (u) => 0.006 * ease(1.7, h, u), fold: (a, i, t) => 0.0025 * Math.sin(t * 15) * ease(0.45, 0.8, t), thick: 0.004, edge: shade(bo.c, 1.3), seg: 12 });
    if (bo.cuff) legging(P, S, h - 0.02, h + 0.17, { rows: 3, c: bo.cuff, mat: bo.mat || "leather", out: 0.019, flare: (u) => 0.006 * (h + 0.17 - u) / 0.19, inside: true, thick: 0.008, edge: shade(bo.cuff, 1.2) });
    if (bo.straps) for (const u of [h + 0.18, h + 0.36]) { legging(P, S, u, u + 0.055, { rows: 2, c: bo.straps, mat: "leather", out: 0.014, thick: 0.004 }); const r = P.leg(S, u + 0.03, 0.017); f.in("shin" + S, () => f.box(add(r.at, [(S === "R" ? -1 : 1) * r.rx * 0.6, 0, r.rz * 0.8]), [0.014, 0.014, 0.008], "#a08b58", { mat: "metal", rot: [0, S === "R" ? -0.6 : 0.6, 0] })); }
    if (bo.wrap) for (let i = 0; i < 5; i++) { const u = 1.3 + i * 0.13; legging(P, S, u, u + 0.09, { rows: 2, c: shade(bo.wrap, 0.9 + (i % 2) * 0.16), mat: "cloth", out: 0.014 + ((L.legs || {}).loose || 0) + (i % 2) * 0.002, thick: 0.003 }); }
  }
}

/* ---- the head ---------------------------------------------------------------------------------- */

// the head from the chin (0) to the crown (1): half as wide, and how deep in front and behind
const SKULL = [[0, 0.1, 0.3, 0.02], [0.05, 0.19, 0.365, 0.05], [0.12, 0.25, 0.378, 0.12], [0.2, 0.29, 0.372, 0.22], [0.3, 0.325, 0.365, 0.33], [0.42, 0.352, 0.352, 0.42], [0.52, 0.366, 0.356, 0.47], [0.65, 0.382, 0.382, 0.505], [0.78, 0.368, 0.352, 0.49], [0.89, 0.29, 0.25, 0.385], [0.96, 0.17, 0.14, 0.23], [1, 0.0001, 0.0001, 0.0001]];
const ROWS = [0.0, 0.03, 0.07, 0.115, 0.152, 0.18, 0.199, 0.203, 0.226, 0.252, 0.282, 0.312, 0.345, 0.385, 0.425, 0.465, 0.5, 0.535, 0.57, 0.605, 0.65, 0.71, 0.78, 0.85, 0.91, 0.96, 0.99, 1];

function face(P) {
  const { f, L, H, HH } = P, F = Object.assign({ jaw: 1, chin: 1, cheek: 1, nose: 1, noseW: 1, hook: 0, brow: 1, eye: 1, gap: 1, lid: 0.62, tilt: 0, lips: 1, mouth: 1, frown: 0, gaunt: 0, eyeC: "#4a3626", white: "#e9e2d6", browC: null, browW: 1, browTilt: 0.02, blush: 1 }, L.face), sk = rgb(L.skin), mat = L.furry ? "fur" : "skin";
  const mw = 0.125 * F.mouth, ex = 0.163 * F.gap, ey = 0.49;
  /** the shape of the head at a turn (0 is the front) and height, features and all */
  const at = (a, y, feat = 1) => {
    let [w, zf, zb] = along(SKULL, y); const low = ease(0.42, 0.1, y); w *= 1 + (F.jaw - 1) * low; zf *= 1 + (F.chin - 1) * ease(0.2, 0.05, y) * 0.5;
    const c = Math.cos(a), s = Math.sin(a), e = y > 0.08 && y < 0.7 ? 2.4 : 2.1, q = Math.pow(Math.pow(Math.abs(c), e) + Math.pow(Math.abs(s), e), -1 / e); let x = s * w * q, z = c * (c > 0 ? zf : zb) * q, yy = y;
    if (feat && c > 0) {
      const X = Math.abs(x); let d = 0;
      d += 0.026 * F.brow * g(X - 0.15, 0.1) * g(y - 0.6, 0.032); // brow
      d -= 0.062 * g(X - ex, 0.082) * g(y - ey, 0.05); // eye sockets
      if (!F.flat) { const run = clamp((0.545 - y) / 0.215), n = y > 0.29 ? ease(0, 1, run) : ease(0.262, 0.3, y); d += F.nose * n * (0.035 + 0.115 * run + F.hook * 0.05 * g(run - 0.45, 0.2)) * g(x, 0.036 * F.noseW * (0.75 + 0.55 * run)) + 0.028 * F.nose * g(X - 0.056 * F.noseW, 0.022) * g(y - 0.315, 0.024); }
      d += 0.024 * F.cheek * g(X - 0.235, 0.06) * g(y - 0.395, 0.05) - 0.045 * F.gaunt * g(X - 0.23, 0.05) * g(y - 0.26, 0.07) - 0.02 * F.gaunt * g(X - 0.3, 0.05) * g(y - 0.62, 0.05);
      const m = g(x, mw * 0.72) * ease(mw * 1.3, mw * 0.85, X); d += m * F.lips * (0.005 * g(y - 0.228, 0.013) + 0.024 * g(y - 0.176, 0.017)) - 0.007 * m * g(y - 0.201, 0.009) - 0.012 * g(y - 0.13, 0.016) * g(x, 0.1) + 0.02 * F.chin * g(x, 0.075) * g(y - 0.065, 0.035);
      d -= 0.012 * g(X - 0.15 - (0.3 - y) * 0.2, 0.02) * g(y - 0.27, 0.05) * (F.age || 0); // lines from the nose to the mouth
      z += d; if (y > 0.15 && y < 0.26) yy -= F.frown * 0.028 * ease(0.03, mw, X) * ease(mw * 2, mw * 1.1, X) * ease(0.15, 0.199, y) * ease(0.26, 0.207, y); // eased off all round, or the skin folds into a line across the cheeks
    }
    return [x, yy, z];
  };
  P.skull = at;
  // the head itself, its color painted on: darker sockets and jaw, warmer cheeks, nose and lips
  const cols = f.small ? 24 : 38, ang = [...Array(cols).keys()].map((j) => { const u = j / cols * 2 * PI; return u - 0.52 * Math.sin(u); }), lipC = blend(L.skin, F.lipC || "#8e3f38", F.lipK == null ? 0.55 : F.lipK), G = [], C = [], W = [], stub = F.stubble || 0, bc = L.beard ? L.beard.c : L.hair && L.hair.c ? L.hair.c : "#3a2c22";
  // a clean upper lip: extra rows stop the dark mouth line spreading up under the nose like a mustache
  const rows = [...ROWS, 0.207, 0.236].sort((a, b) => a - b);
  rows.forEach((y, i) => { G.push([]); C.push([]); W.push([]); for (const a of ang) {
    const p = i === 0 ? [0, 0.012, 0.13] : at(a, y), X = Math.abs(p[0]), front = p[2] > 0; G[i].push(H(...p));
    let c = sk; const mx = (o, k) => { c = lerp(c, rgb(o), clamp(k)); };
    if (front) {
      mx(shade(L.skin, 0.5), 0.5 * g(X - ex, 0.075) * g(y - ey, 0.045)); mx(F.blushC || "#b04a38", 0.17 * F.blush * (g(X - 0.23, 0.07) * g(y - 0.37, 0.05) + 0.9 * g(X, 0.055) * g(y - 0.325, 0.03)));
      if (X < mw * 1.05) mx(lipC, (y > 0.204 ? 0.45 : 1) * ease(0.236, 0.226, y) * ease(0.152, 0.17, y) * ease(mw * 1.05, mw * 0.8, X)); if (X < mw * 0.95 && y > 0.195 && y < 0.205) mx(shade(L.skin, 0.45), 0.7);
      mx(shade(L.skin, 1.45), 0.85 * ease(0.205, 0.225, y) * ease(0.32, 0.295, y) * ease(mw * 1.3, mw * 0.7, X)); // lift the shadow under the nose
      if (stub) mx(bc, (stub * ease(0.3, 0.2, y + 0.0) * (1 - 0.8 * ease(mw, mw * 0.7, X) * g(y - 0.2, 0.03))) * (1 - ease(0.2, 0.21, y) * ease(mw * 1.6, mw * 1.2, X))); // never on the upper lip
      if (F.warpaint) for (const [x0, x1, y0, y1, col] of F.warpaint) if (X > x0 && X < x1 && y > y0 && y < y1) mx(col, 0.8);
      if (F.age) mx(shade(L.skin, 0.75), F.age * 0.4 * (g(y - 0.68, 0.008) + g(y - 0.73, 0.008)) * g(x0(p), 0.2)); }
    else if (stub) mx(bc, stub * ease(0.3, 0.2, y) * ease(-0.2, 0, p[2]));
    if (y < 0.1) mx(shade(L.skin, 0.55), 0.6 * ease(0.09, 0, y)); if (F.marks) mx(F.marks.c, F.marks.at(p) || 0); C[i].push(c);
    const inside = ease(mw + 0.03, mw - 0.015, X), zk = ease(-0.12, 0.12, p[2]); W[i].push(y < 0.2 ? ["head", "jaw", zk * Math.max(inside, ease(0.2, 0.05, y))] : y > 0.555 && y < 0.66 && front && X < 0.33 ? ["head", "brow", g(y - 0.605, 0.025) * 0.8] : "head"); } });
  // under the nose the skin faces the floor, and light from above left a dark smudge there that read as a mustache: light it like the rest of the face
  const lit = (i, j, p, n) => { const a = ang[j], front = Math.cos(a) > 0, x = Math.abs(at(a, rows[i], 0)[0]), k = front && !L.furry ? 0.8 * ease(0.2, 0.215, rows[i]) * ease(0.335, 0.29, rows[i]) * ease(0.21, 0.13, x) : 0; return k ? norm([n[0] * (1 - k * 0.5), n[1] * (1 - k) + 0.3 * k, n[2] * (1 - k) + k]) : n; };
  f.grid(G, { wrap: true, point: true, n: lit, c: (i, j) => C[i][j], w: (i, j) => W[i][j], mat });
  if (!L.furry && !F.flat && !f.small && F.nose > 0.3) for (const s of [-1, 1]) { const x = s * 0.03 * F.noseW, q = at(Math.asin(clamp(x / 0.36, -1, 1)), 0.302); f.in("head", () => f.ball(H(x, 0.297, q[2] - 0.006), [0.026 * HH, 0.014 * HH, 0.02 * HH], shade(L.skin, 0.42), { mat })); } // nostrils: the nose still reads as one without the shadow
  // inside the mouth, for when it opens
  f.in("head", () => f.ball(H(0, 0.2, 0.25), [mw * 1.7 * HH, 0.13 * HH, 0.16 * HH], blend(shade(L.skin, 0.72), "#a04a42", 0.45), { mat: "skin" })); f.in("head", () => f.box(H(0, 0.222, 0.315), [mw * 1.25 * HH, 0.022 * HH, 0.03 * HH], "#d8d0c0", { mat: "leather" }));
  if (F.teeth) for (const s of [-1, 1]) f.in(F.teeth > 0 ? "jaw" : "head", () => { const x = s * mw * 0.72, z = at(Math.atan2(x, 0.37), 0.2)[2]; f.tube([H(x, 0.18, z - 0.03), H(x * 1.08, 0.2 + F.teeth * 0.04, z + 0.018), H(x * 1.15, 0.2 + F.teeth * 0.11, z + 0.012)].map((p, i) => ({ at: p, rx: [0.024, 0.021, 0.004][i] * HH })), { c: F.teethC || "#e4dcc2", mat: "leather", seg: 6 }); });
  // eyes: whole eyeballs that turn, under lids that close
  if (F.eyes !== false && !F.bug) {
    const r = 0.079 * F.eye, z = at(Math.asin(clamp(ex / 0.4)), ey, 0)[2] - r * 0.86, spots = SIDES.map(([S, s]) => [S, s, H(s * ex, ey, z)]);
    f.bone("lids", "head", H(0, ey, z)); for (const [S, , p] of spots) f.bone("eye" + S, "head", p);
    for (const [S, s, p] of spots) {
      f.in("eye" + S, () => { const eyeLook = F.lit ? "glow" : undefined, iris = F.eyeC, R = r * HH, rings = [[1, 0.0], [0.985, 0.2, "#15100e"], [0.984, 0.2, iris], [0.88, 0.47, shade(iris, 0.62)], [0.879, 0.475, F.white], [0.5, 0.87, F.white], [-0.2, 0.98, shade(F.white, 0.8)]];
        const E = rings.map(([d, w]) => [...Array(12).keys()].map((j) => { const a = j / 12 * PI * 2; return add(p, [Math.sin(a) * w * R, Math.cos(a) * w * R, d * R]); })), slit = F.slit; if (slit) E[1] = E[1].map((q) => [p[0] + (q[0] - p[0]) * 0.35, p[1] + (q[1] - p[1]) * 1.9, q[2] - 0.0]); E[2] = E[1].map((q) => q.slice());
        f.grid(E, { wrap: true, point: true, mat: "eye", look: eyeLook, c: (i) => rings[Math.max(1, i)][2] || iris }); if (!F.lit) f.ball(add(p, [-0.3 * R, 0.36 * R, 0.9 * R]), 0.24 * R, "#fffaf0", { mat: "eye" }); });
      const lid = (bone, lo, hi, c, edge) => { const K = 1.13 * r * HH, rows = 7, cs = 8, G2 = []; for (let i = 0; i <= rows; i++) { const row = []; for (let j = 0; j <= cs; j++) { const u = (j / cs - 0.5) * 2, sx = Math.sin(u * 1.45), cx = Math.cos(u * 1.45), slant = F.tilt * u * s, m = lo + (hi - lo) * i / rows; const phi = m * (0.35 + 0.65 * cx) + slant; row.push(add(p, [sx * K * 1.06, Math.sin(phi) * cx * K, Math.cos(phi) * cx * K])); } G2.push(lo < hi ? row : row.reverse()); }
        f.grid(G2, { c: (i) => (i === 0 && edge ? edge : c), w: bone, mat }); };
      f.blink = 0.2 + F.lid * 1.45; const openA = -0.25 + F.lid * 1.25, lidC = F.shadow ? blend(L.skin, F.shadow, 0.6) : shade(L.skin, 0.84); lid("lids", openA, 1.9, lidC, "#1c1310"); lid("head", -0.42 - F.lid * 0.2, -1.9, shade(L.skin, 0.9), shade(L.skin, 0.5));
      if (F.brows !== false) { const c = F.browC || (L.hair && L.hair.c) || "#3a2c22", t = F.browTilt * -s * 1; const pts = [0.42, 0.75, 1.15, 1.6, 1.95].map((k, i) => { const x = s * ex * k, y = 0.597 + [-0.01, 0.004, 0.014, 0.008, -0.018][i] - F.browTilt * (1.2 - k) * 0.35; return H(x, y, at(Math.asin(clamp(x / 0.42, -1, 1)), y)[2] + 0.012); }); f.in("brow", () => f.tube(pts.map((p, i) => ({ at: p, rx: [0.014, 0.022, 0.02, 0.014, 0.004][i] * HH * F.browW * 1.15, rz: 0.012 * HH, up: [0, 0.2, 1] })), { c, mat: "hair", seg: 6, caps: [0.6, 0] })); }
    }
  }
  if (F.scar) { const pts = F.scar.map(([x, y]) => H(x, y, at(Math.asin(clamp(x / 0.4, -1, 1)), y)[2] + 0.012)); f.in("head", () => f.tube(curve(pts, 3).map((p) => ({ at: p, rx: 0.013 * HH, rz: 0.009 * HH, up: [0, 0, 1] })), { c: blend(L.skin, "#8a3f38", 0.5), mat: "skin", seg: 5, caps: [0.5, 0.5] })); }
  if (F.snoot) f.in("head", () => { const [l, w, dr, c] = F.snoot, z = 0.36; f.tube(curve([H(0, 0.47, z - 0.08), H(0, 0.42, z + 0.1), H(0, 0.36 - dr * 0.4, z + l * 0.7), H(0, 0.32 - dr, z + l)], 2).map((p, i, A) => { const t = i / (A.length - 1), k = 0.05 + (w - 0.05) * Math.pow(t, 0.8); return { at: p, rx: k * HH, rz: k * 0.92 * HH, up: [0, 1, 0.2] }; }), { c: (a, t) => blend(L.skin, c, t * 0.75), mat, caps: [0, 0.9], seg: 12 }); for (const s of [-1, 1]) f.ball(H(s * w * 0.72, 0.3 - dr, z + l * 0.86), [w * 0.8 * HH, w * 0.7 * HH, w * HH], blend(L.skin, c, 0.6), { mat }); });
  if (F.muzzle) muzzle(P, F); if (F.bug) bugEyes(P, F);
  ears(P, F);
  // the neck, into the collar
  const nb = P.b.neck * (L.bones ? 0.45 : 1); f.tube([{ at: [0, 0.826, P.lean(0.826)], rx: 0.056 * nb, rz: 0.048 * nb }, { at: [0, 0.85, P.lean(0.85) + 0.002], rx: 0.043 * nb, rz: 0.041 * nb }, { at: lerp([0, 0.85, P.lean(0.85)], H(0, 0.1, -0.1), 0.6), rx: 0.04 * nb, rz: 0.04 * nb }, { at: H(0, 0.17, -0.09), rx: 0.042 * nb, rz: 0.043 * nb }], { c: (a, t) => shade(L.skin, 0.9 - 0.28 * t), mat, w: (i) => ["chest", "head", [0, 0.15, 0.6, 1][i]], seg: 12 });
}
const x0 = (p) => p[0];

function ears(P, F) {
  const { f, L, H, HH } = P, e = L.ears || "round"; if (e === "none") return; const o = typeof e === "object" ? e : { kind: e }, kind = o.kind || "round";
  // an ear is a leaf: wide in the middle, cupped forward; long ones sweep out
  const shape = { round: { l: 0.23, w: 0.075, dir: [0.35, 1, -0.32], at: [0.355, 0.36, -0.05] }, point: { l: 0.42, w: 0.075, dir: [0.42, 1, -0.55], at: [0.355, 0.38, -0.05], tip: 1 }, goblin: { l: 0.95, w: 0.17, dir: [1, 0.16, -0.32], at: [0.31, 0.47, -0.06], tip: 1, droop: 0.32 }, wolf: { l: 0.44, w: 0.14, dir: [0.32, 1, -0.12], at: [0.23, 0.82, -0.06], tip: 1 }, cat: { l: 0.39, w: 0.17, dir: [0.3, 1, -0.05], at: [0.225, 0.885, -0.02], tip: 1 } }[kind], l = o.l || shape.l, w = o.w || shape.w, d = norm(shape.dir), droop = o.droop == null ? shape.droop || 0 : o.droop;
  for (const [, s] of SIDES) { const m = (v) => [v[0] * s, v[1], v[2]], N = 9, G = [], facing = norm(m(kind === "wolf" || kind === "cat" ? [0.25, 0.1, 1] : kind === "goblin" ? [0.1, 0.35, 1] : [0.8, 0, 0.75]));
    for (let i = 0; i <= N; i++) { const t = i / N, c = add(add(m(shape.at), m(d), l * t), [0, -droop * t * t, 0]), across = norm(cross(facing, m(d))), wid = w * (kind === "cat" ? Math.pow(1 - t, 0.75) : shape.tip ? Math.pow(Math.sin(PI * Math.pow(0.12 + t * 0.88, 0.72)), 0.9) : Math.sqrt(Math.max(0.0, Math.sin(PI * (0.1 + t * 0.9))))) + 0.004, row = []; for (let j = 0; j <= 6; j++) { const u = j / 3 - 1; row.push(H(...add(add(c, across, u * wid), facing, (u * u - 0.45) * wid * 0.55))); } G.push(kind === "cat" ? row.reverse() : row); }
    const inC = o.inner || blend(shade(L.skin, 0.72), "#8a4238", 0.25), paint = (i, j) => (j === 0 || j === 6 || i === N ? L.furC || L.skin : Math.abs(j - 3) < 2 ? inC : blend(kind === "cat" ? L.furC || L.skin : L.skin, inC, 0.4));
    f.grid(G, { c: paint, inside: true, lining: L.furC || L.skin, thick: 0.014 * HH * (kind === "goblin" ? 1.4 : 1), edge: L.furC || L.skin, mat: L.furry ? "fur" : "skin", w: kind === "goblin" || kind === "wolf" ? "head" : "head" });
    if (o.ring) f.in("head", () => f.ring(H(...add(add(m(shape.at), m(d), l * 0.72), [0, -droop * 0.52 - w * 0.75, 0.02])), 0.035 * HH, 0.009 * HH, o.ring, { mat: "metal", rot: [0, 0.4, 0] })); }
}
function muzzle(P, F) { // wolves, gnolls, lizards: a snout with a jaw that opens
  const { f, L, H, HH } = P, z = F.muzzle, l = z.l || 0.42, w = z.w || 0.15, c = z.c || shade(L.skin, 1.25), top = z.top || L.skin, mat = L.furry ? "fur" : "skin";
  const up = [[0.12, 0.46, 1.5], [0.3, 0.4, 1.22], [0.36 + l * 0.45, 0.345, 0.92], [0.36 + l * 0.85, 0.325, 0.74], [0.36 + l, 0.32, 0.55]], lo = [[0.12, 0.2, 1.3], [0.3, 0.2, 1.05], [0.36 + l * 0.45, 0.205, 0.78], [0.36 + l * 0.86, 0.215, 0.5]];
  f.tube(up.map(([a, y, k]) => ({ at: H(0, y - 0.03, a), rx: w * k * HH, rz: w * 0.72 * k * HH, zb: w * 0.5 * k * HH, up: [0, 1, 0], n: 2.4 })), { c: (a, t) => (Math.abs(a) < 0.9 || Math.abs(a - 2 * PI) < 0.9 ? top : c), w: "head", mat, caps: [0, 0.5], seg: 14 });
  f.tube(lo.map(([a, y, k]) => ({ at: H(0, y - 0.01, a), rx: w * k * HH * 0.92, rz: 0.05 * HH, zb: w * 0.5 * k * HH, up: [0, 1, 0], n: 2.4 })), { c: shade(c, 0.86), w: (i) => ["head", "jaw", [0.4, 0.9, 1, 1][i]], mat, caps: [0, 0.6], seg: 12 });
  f.in("head", () => { f.ball(H(0, 0.375, 0.37 + l), [0.115 * HH, 0.085 * HH, 0.08 * HH], z.nose || "#1d1817", { mat: "eye" }); for (const s of [-1, 1]) for (const k of [0.4, 0.78]) f.spike(H(s * w * 0.72 * (1.2 - k * 0.4), 0.27, 0.36 + l * k), H(s * w * 0.7 * (1.2 - k * 0.4), 0.27 - 0.075 * (z.teeth || 0.55), 0.365 + l * k), 0.017 * HH, "#ece5cf", { mat: "leather", sides: 5 }); });
}
function bugEyes(P, F) { // the starlings: big dark shining eyes and two antennas that nod with the head
  const { f, L, H, HH } = P, e = F.bug, q = e.size || 1, c = e.c || "#221c3a", y = 0.475, x = 0.172;
  f.bone("lids", "head", H(0, y, 0.2)); // (nothing to close, but every face has the same bones)
  for (const [, s] of SIDES) f.in("head", () => { f.ball(H(s * x, y, 0.232), [0.265 * q * HH, 0.31 * q * HH, 0.24 * HH], c, { mat: "eye", rot: [0, s * 0.42, s * -0.24] }); f.ball(H(s * x - 0.045, y + 0.075, 0.342), [0.06 * HH, 0.075 * HH, 0.03 * HH], "#f4f0ff", { mat: "eye" }); f.ball(H(s * x + 0.05, y - 0.07, 0.338), [0.032 * HH, 0.036 * HH, 0.02 * HH], shade(c, 3.2), { mat: "eye" }); });
  const al = e.antenna || 0.5; f.bone("tail", "head", H(0, 0.92, 0.1));
  for (const [, s] of SIDES) f.in("tail", () => { const pts = curve([H(s * 0.1, 0.88, 0.16), H(s * 0.17, 0.98 + al * 0.45, 0.2), H(s * (0.26 + al * 0.12), 0.98 + al * 0.95, 0.26)], 4); f.tube(pts.map((p, i, A) => ({ at: p, rx: (0.03 - 0.01 * i / (A.length - 1)) * HH })), { c: e.ac || "#d77f9c", mat: "skin", seg: 7 }); const t = pts[pts.length - 1]; if (e.cap) f.tube([{ at: add(t, [0, -0.02 * HH, 0]), rx: 0.05 * HH }, { at: add(t, [0, 0.05 * HH, 0.0]), rx: 0.062 * HH }, { at: add(t, [0, 0.1 * HH, 0.01 * HH]), rx: 0.03 * HH }], { c: e.cap, mat: "metal", caps: [0.3, 0.6], seg: 8 }); else f.ball(t, 0.125 * HH * (e.ball || 1), e.ac || "#d77f9c", { mat: "skin" }); });
}

/* ---- hair -------------------------------------------------------------------------------------- */

/** a spot over the skull: side (-1.6..1.6), and back from the front (0) over the crown (1.57) to the nape (3.1) */
const over = (P, side, back, out = 0) => { if (P.brim && back < 2.1) out = Math.min(out, -0.02); const c = Math.cos(side), d = [Math.sin(side), c * Math.sin(back), c * Math.cos(back)]; return P.H(d[0] * (0.392 + out), 0.56 + d[1] * (0.445 + out), -0.055 + d[2] * (0.455 + out)); };
const middle = (P) => P.H(0, 0.56, -0.055);
/** one lock of hair: a flat tapering ribbon with body, lying along the head or hanging free */
function lock(P, pts, w, c, o = {}) {
  const f = P.f, line = curve(pts, f.small ? 2 : 3), mid = middle(P), n = line.length - 1;
  f.tube(line.map((p, i) => { const t = i / n, k = (o.root || 0.75) + (1 - (o.root || 0.75)) * Math.sin(Math.min(1, t * 1.9) * PI / 2); return { at: p, rx: w * P.HH * k * (1 - 0.82 * Math.pow(t, o.taper || 2.2)), rz: w * (o.fat || 0.42) * P.HH * k * (1 - 0.7 * Math.pow(t, 2.5)), up: norm(sub(p, mid)) }; }), { c: (a, t) => shade(c, 0.74 + 0.3 * t + 0.14 * Math.max(0, Math.cos(a))), mat: "hair", w: o.w || "head", seg: f.small ? 5 : 7, caps: [0.4, 0.5] });
}
/** the hair that covers the head, out to the hairline. line(turn) says how low it comes */
function scalp(P, c, o = {}) {
  const f = P.f, cols = f.small ? 22 : 36, rows = 9, vol = P.brim ? 0.004 : o.vol == null ? 0.035 : o.vol, G = [], hair = o.line || ((a) => { const q = Math.abs(a); return q < 0.75 ? 0.8 - 0.05 * Math.cos(q * 4) * (o.peak || 0.4) : q < 1.25 ? 0.8 - (q - 0.75) * 0.52 : q < 1.9 ? 0.54 - (o.side || 0) * 0.2 : 0.54 - ease(1.9, 2.6, q) * (o.nape == null ? 0.32 : o.nape); });
  for (let i = 0; i <= rows; i++) { G.push([]); for (let j = 0; j < cols; j++) { const a = (j / cols) * 2 * PI - PI, t = i / rows, y = hair(a) + (1 - hair(a)) * Math.pow(t, 0.85), p = P.skull(a, Math.min(1, y), 0), up = ease(0, 0.18, t), k = vol * up + 0.016 + (o.lump || 0.01) * up * Math.sin(a * (o.strands || 9) + (o.swirl || 2) * t * 3); const d = norm([p[0], (p[1] - 0.56) * 0.9, p[2] + 0.055]); G[i].push(P.H(p[0] + d[0] * k, p[1] + d[1] * k + (o.high || 0) * ease(0.3, 1, t) * 0.1, p[2] + d[2] * k)); } }
  f.grid(G, { wrap: true, point: true, mat: "hair", w: "head", c: (i, j) => shade(c, (0.78 + 0.2 * (i / rows)) * (0.93 + 0.12 * Math.sin((j / cols * 2 * PI - PI) * (o.strands || 9) + (o.swirl || 2) * i / rows * 3))) });
}
const HAIR = {
  bald() { },
  buzz(P, h) { scalp(P, h.c, { vol: 0.004, lump: 0.002, strands: 17, peak: 0.8 }); },
  short(P, h, r) { scalp(P, h.c, { vol: 0.03, lump: 0.014, strands: 11, swirl: 3 }); for (let i = 0; i < 7; i++) { const s = (i - 3) * 0.26; lock(P, [over(P, s, 0.62, 0.03), over(P, s * 1.05 + 0.05, 0.34, 0.075), over(P, s * 1.12 + 0.12, 0.14 + r(0, 0.1), 0.035)], 0.095, shade(h.c, r(0.95, 1.1))); } },
  /** combed back from the forehead, close at the sides */
  swept(P, h, r) {
    scalp(P, shade(h.c, 0.85), { vol: 0.02, lump: 0.01, strands: 15, peak: 1, side: -0.1 });
    for (let i = 0; i < 9; i++) { const s = (i - 4) * 0.185, up = 0.19 - Math.abs(i - 4) * 0.026 + r(-0.012, 0.022), drift = 0.13 * (h.part || 0); lock(P, [over(P, s * 0.92, 0.6, 0.0), over(P, s * 0.95 + drift * 0.6, 0.72, up * 0.8), over(P, s * 0.98 + drift * 1.5, 1.1, up), over(P, s + drift * 2, 1.7, up * 0.62), over(P, s * 1.04 + drift * 2.3, 2.2 + r(-0.1, 0.16), 0.05)], r(0.082, 0.1), shade(h.c, i % 2 ? r(1.08, 1.25) : r(0.86, 0.98)), { taper: 2.6, fat: 0.55 }); }
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) lock(P, [over(P, s * (1.02 + i * 0.05), 0.75 + i * 0.4, 0.015), over(P, s * (1.12 + i * 0.03), 1.1 + i * 0.42, 0.045), over(P, s * (1.12 - i * 0.02), 1.7 + i * 0.38, 0.022)], 0.085, shade(h.c, 0.85));
    if (h.loose) lock(P, [over(P, -0.5, 0.78, 0.08), over(P, -0.62, 0.45, 0.15), P.H(-0.345, 0.66, 0.36), P.H(-0.355, 0.55, 0.3)], 0.045, shade(h.c, 1.08), { fat: 0.5 }); // one that won't stay back
  },
  /** thick and untidy, falling forward */
  messy(P, h, r) { scalp(P, h.c, { vol: 0.055, lump: 0.02, strands: 8, nape: 0.36 }); for (let i = 0; i < 20; i++) { const row = i % 3, s = ((i * 0.618) % 1 - 0.5) * 2.2, b = 0.6 + row * 0.72 + r(-0.12, 0.12), way = r(-0.3, 0.3); lock(P, [over(P, s * 0.8, b + 0.25, 0.03), over(P, s * 0.95 + way * 0.5, b, 0.1), over(P, s * 1.05 + way, b - 0.4 + row * 0.55, r(0.03, 0.09))], r(0.085, 0.12), shade(h.c, r(0.86, 1.15))); } },
  part(P, h, r) { const s0 = h.side || 1; scalp(P, h.c, { vol: 0.04, lump: 0.012, strands: 10, nape: 0.34 }); for (let i = 0; i < 8; i++) { const b = 0.52 + i * 0.2; lock(P, [over(P, 0.34 * s0, b, 0.02), over(P, -0.1 * s0, b - 0.08, 0.105), over(P, -0.62 * s0, b - 0.05, 0.085), over(P, -1.12 * s0, b + 0.2, 0.03)], 0.1, shade(h.c, r(0.93, 1.1))); if (i < 6) lock(P, [over(P, 0.34 * s0, b + 0.1, 0.02), over(P, 0.72 * s0, b + 0.12, 0.06), over(P, 1.15 * s0, b + 0.35, 0.02)], 0.095, shade(h.c, r(0.85, 1))); } },
  /** loose, past the shoulders */
  long(P, h, r) {
    const l = h.l || 0.9; scalp(P, h.c, { vol: 0.05, lump: 0.012, strands: 10, nape: 0.4 }); const n = 13;
    for (let i = 0; i < n; i++) { const s = (i / (n - 1) - 0.5) * 2, side = s * 1.32, b = 2.15 - Math.abs(s) * 0.95, drop = l * r(0.88, 1.05) * (1 - 0.1 * Math.abs(s)), x = Math.sin(side) * 0.47, z = -0.12 - Math.cos(side) * 0.42; lock(P, [over(P, side * 0.45, 1.45 - Math.abs(s) * 0.4, 0.05), over(P, side * 0.92, b - 0.25, 0.085), P.H(x, 0.32, z), P.H(x * 1.05, 0.32 - drop * 0.55, z - 0.04), P.H(x * 0.92, 0.32 - drop, z - 0.01 + r(-0.03, 0.05))], 0.12, shade(h.c, r(0.88, 1.12)), { fat: 0.5, w: (i, t) => ["head", "chest", ease(0.6, 1, t) * 0.55] }); }
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) lock(P, [over(P, s * 0.1, 0.62 + i * 0.14, 0.045), over(P, s * 0.62, 0.6 + i * 0.14, 0.1), over(P, s * 1.12, 0.72 + i * 0.2, 0.06), P.H(s * 0.42, 0.34 - i * 0.05, 0.1 - i * 0.08)], 0.1, shade(h.c, r(0.95, 1.12)));
  },
  /** gathered at the back */
  tail(P, h, r) { HAIR.gather(P, h, r); const y = h.high ? 0.86 : 0.6, z = -0.52, l = h.l || 0.75; for (let i = 0; i < 6; i++) { const a = i / 6 * PI * 2, x = Math.sin(a) * 0.06, d = Math.cos(a) * 0.05; lock(P, [P.H(x * 0.5, y, z + d), P.H(x * 1.7, y + 0.03 - l * 0.12, z - 0.16 + d), P.H(x * 2.1, y - l * 0.55, z - 0.17 + d), P.H(x * 1.2, y - l * r(0.92, 1.05), z - 0.08 + d)], 0.09, shade(h.c, r(0.88, 1.12)), { fat: 0.6, w: (i, t) => ["head", "chest", ease(0.5, 1, t) * 0.4] }); } P.f.in("head", () => P.f.ring(P.H(0, y, z - 0.015), 0.06 * P.HH, 0.022 * P.HH, h.tie || "#4a3426", { rot: [0.25, 0, 0], mat: "leather" })); },
  gather(P, h, r) { scalp(P, h.c, { vol: 0.035, lump: 0.01, strands: 14, nape: 0.3 }); const y = h.high ? 2.0 : 2.5; for (let i = 0; i < 9; i++) { const s = (i - 4) * 0.29; lock(P, [over(P, s, 0.55 + Math.abs(s) * 0.12, 0.012), over(P, s * 1.0, 1.2, 0.055), over(P, s * 0.55, y - 0.35, 0.05), over(P, s * 0.1, y, 0.02)], 0.105, shade(h.c, r(0.93, 1.08)), { taper: 4 }); } },
  /** a warrior's knot on top */
  knot(P, h, r) { HAIR.gather(P, Object.assign({}, h, { high: true }), r); P.f.in("head", () => { P.f.ball(P.H(0, 1.0, -0.33), [0.24 * P.HH, 0.2 * P.HH, 0.24 * P.HH], shade(h.c, 1.05), { mat: "hair" }); P.f.ring(P.H(0, 0.93, -0.31), 0.085 * P.HH, 0.025 * P.HH, h.tie || "#7a2c30", { rot: [PI / 2 - 0.5, 0, 0], mat: "cloth" }); }); for (let i = 0; i < 4; i++) lock(P, [P.H(0, 1.04, -0.33), P.H((i - 1.5) * 0.06, 1.12, -0.44), P.H((i - 1.5) * 0.09, 0.98 - (i % 2) * 0.05, -0.62)], 0.06, h.c); for (const s of [-1, 1]) lock(P, [over(P, s * 0.75, 0.55, 0.02), P.H(s * 0.36, 0.55, 0.27), P.H(s * 0.35, 0.3, 0.26)], 0.04, h.c); },
  braid(P, h, r) { HAIR.gather(P, h, r); const l = h.l || 1.1, front = h.front ? 1 : 0, pts = curve(front ? [P.H(0.1, 0.4, -0.45), P.H(0.42, 0.12, -0.3), P.H(0.5, -0.16, 0.05), P.H(0.42, -0.5, 0.3), P.H(0.36, -0.2 - l * 0.8, 0.38)] : [P.H(0, 0.42, -0.5), P.H(0, 0.15, -0.6), P.H(0, 0.4 - l * 0.6, -0.62), P.H(0, 0.4 - l, -0.58)], 3), n = pts.length - 1; pts.forEach((p, i) => { const t = i / n, w = t > 0.7 ? "chest" : ["head", "chest", t]; if (i < n) for (const s of [-1, 1]) P.f.tube([lerp(p, pts[i + 1], s * 0.25), add(lerp(p, pts[i + 1], 0.5), [s * 0.05 * P.HH, 0, 0.0]), lerp(p, pts[i + 1], 1.1)].map((q, k) => ({ at: q, rx: [0.04, 0.072, 0.035][k] * P.HH * (1.1 - 0.45 * t) })), { c: shade(h.c, 0.85 + 0.25 * ((i + (s > 0)) % 2)), mat: "hair", w, seg: 6, caps: [0.6, 0.6] }); }); P.f.in("chest", () => P.f.ring(pts[n], 0.045 * P.HH, 0.016 * P.HH, h.tie || "#4a3426", { mat: "leather" })); lock(P, [pts[n], add(pts[n], [0, -0.09 * P.HH, 0.01])], 0.05, h.c, { w: "chest" }); },
  bob(P, h, r) { scalp(P, h.c, { vol: 0.055, lump: 0.01, strands: 9, nape: 0.36 }); const n = 13; for (let i = 0; i < n; i++) { const s = (i / (n - 1) - 0.5) * 2, side = s * 1.35, x = Math.sin(side) * 0.46, z = -0.1 - Math.cos(side) * 0.42 + Math.abs(s) ** 3 * 0.28; lock(P, [over(P, side * 0.5, 1.5 - Math.abs(s) * 0.5, 0.055), over(P, side * 0.95, 2.05 - Math.abs(s) * 0.95, 0.1), P.H(x * 1.04, 0.34, z), P.H(x * 0.94, 0.12, z + 0.05)], 0.125, shade(h.c, r(0.9, 1.1)), { fat: 0.5, taper: 4 }); } for (let i = 0; i < 6; i++) { const s = (i - 2.5) * 0.24; lock(P, [over(P, s * 0.6, 1.1, 0.055), over(P, s * 0.9, 0.62, 0.105), over(P, s, 0.32, 0.055), over(P, s * 1.04, 0.16, 0.03)], 0.095, shade(h.c, r(0.95, 1.12)), { taper: 4 }); } },
  /** a stripe down the middle, shaved at the sides */
  crest(P, h, r) { scalp(P, h.c, { vol: 0.0, lump: 0.002, strands: 17, peak: 0.6 }); for (let i = 0; i < 11; i++) { const b = 0.52 + i * 0.22, tall = 0.24 * Math.sin((i + 1.5) / 12.5 * PI) + 0.07; for (const s of [-0.09, 0.09]) lock(P, [over(P, s, b, 0), over(P, s * 1.1, b + 0.06, tall * 0.7), over(P, s * 0.4 + r(-0.04, 0.04), b + 0.24, tall)], 0.085, shade(h.c, r(0.92, 1.14)), { fat: 0.6 }); } },
  curls(P, h, r) { scalp(P, h.c, { vol: 0.09, lump: 0.02, strands: 7, nape: 0.34 }); for (let i = 0; i < (P.f.small ? 26 : 46); i++) { const y = (i + 0.5) / 46, side = Math.asin(1 - 2 * ((i * 0.618) % 1)) * 0.95, b = 0.55 + y * 2.1; const p = over(P, side, b, 0.1 + r(-0.01, 0.03)); P.f.in("head", () => P.f.ball(p, r(0.13, 0.18) * P.HH, shade(h.c, r(0.82, 1.18)), { mat: "hair" })); } },
  /** bald on top, long at the back and sides */
  fringe(P, h, r) { for (let i = 0; i < 13; i++) { const s = (i / 12 - 0.5) * 2, side = s * 1.35, x = Math.sin(side) * 0.45, z = -0.1 - Math.cos(side) * 0.42, l = h.l || 0.45; lock(P, [over(P, side, 2.2 - Math.abs(s) * 0.85, -0.05), over(P, side, 2.4 - Math.abs(s) * 0.85, 0.01), P.H(x, 0.45, z - 0.01), P.H(x * 1.03, 0.45 - l, z + 0.01 + r(-0.03, 0.03))], 0.115, shade(h.c, r(0.88, 1.1)), { w: (i, t) => ["head", "chest", ease(0.7, 1, t) * 0.4] }); } },
  /** a wolf's or a wild man's mane: thick, layered, down the neck */
  mane(P, h, r) { const c2 = h.c2 || h.c; scalp(P, h.c, { vol: 0.05, lump: 0.02, strands: 8, nape: 0.36 }); for (let i = 0; i < 34; i++) { const row = Math.floor(i / 9), s = ((i % 9) - 4) / 4, side = s * 1.25, b = 0.75 + row * 0.5; lock(P, [over(P, side * 0.8, b, 0.02), over(P, side * 0.95, b + 0.35, 0.1 + row * 0.01), over(P, side * 1.05, b + 0.72, 0.09 + r(0, 0.05))], 0.125, shade(row % 2 ? c2 : h.c, r(0.86, 1.14)), { fat: 0.5 }); } for (let i = 0; i < 9; i++) { const s = (i - 4) / 4, x = s * 0.34; lock(P, [P.H(x * 0.95, 0.42, -0.36 + s * s * 0.12), P.H(x * 1.15, 0.12, -0.47 + s * s * 0.2), P.H(x * 1.1, -0.16 + r(-0.05, 0.05), -0.42 + s * s * 0.2)], 0.15, shade(c2, r(0.86, 1.1)), { fat: 0.5, w: (i, t) => ["head", "chest", t * 0.7] }); } },
};
/** beards are chin and jaw only: nobody has a mustache */
const BEARD = {
  /** close, following the jaw */
  short(P, h, r, k = 1) { const f = P.f, F = P.L.face || {}, mw = 0.125 * (F.mouth || 1), cols = f.small ? 14 : 24, rows = 7, G = []; for (let i = 0; i <= rows; i++) { G.push([]); for (let j = 0; j <= cols; j++) { const a = (j / cols - 0.5) * 2 * 1.45, q = Math.abs(a), top = q > 0.42 ? 0.2 + ease(0.42, 1.35, q) * 0.24 : 0.155, y = 0.012 + (top - 0.012) * i / rows, p = P.skull(a, y), out = (0.03 + 0.018 * Math.sin(a * 16 + i)) * k * ease(0, 0.25, 1 - i / rows + 0.08) * ease(1.5, 1.2, q); G[i].push(P.H(p[0] * (1 + out), p[1] - out * 0.8, p[2] + out * Math.cos(a))); } } f.grid(G, { c: (i, j) => shade(h.c, 0.82 + 0.05 * i + (j % 2) * 0.08), mat: "hair", w: "jaw", thick: 0.004 }); },
  goatee(P, h, r) { for (let i = 0; i < 5; i++) { const x = (i - 2) * 0.042; lock(P, [P.H(x, 0.135, 0.385), P.H(x * 0.9, 0.05, 0.4), P.H(x * 0.4, -0.07 - (h.l || 0), 0.38)], 0.042, shade(h.c, r(0.9, 1.1)), { w: "jaw", fat: 0.7 }); } },
  full(P, h, r) { BEARD.short(P, h, r, 1.6); const l = h.l || 0.25; for (let i = 0; i < 11; i++) { const s = (i - 5) / 5, x = s * 0.25; lock(P, [P.H(x * 1.1, 0.07 + ease(0.45, 0.85, Math.abs(s)) * 0.2, 0.37 - s * s * 0.2), P.H(x * 1.12, 0.02, 0.4 - s * s * 0.2), P.H(x * 0.75, -l * (1 - 0.45 * s * s), 0.37 - s * s * 0.12)], 0.085, shade(h.c, r(0.86, 1.14)), { w: "jaw", fat: 0.6 }); } },
  braids(P, h, r) { BEARD.full(P, Object.assign({}, h, { l: 0.12 }), r); for (const s of [-1, 1]) { for (let i = 0; i < 4; i++) P.f.in("jaw", () => P.f.ball(P.H(s * 0.1, -0.12 - i * 0.075, 0.38), [0.085 * P.HH, 0.09 * P.HH, 0.075 * P.HH], shade(h.c, 0.85 + (i % 2) * 0.22), { mat: "hair" })); P.f.in("jaw", () => P.f.ring(P.H(s * 0.1, -0.41, 0.38), 0.035 * P.HH, 0.016 * P.HH, h.tie || "#b08d4a", { mat: "metal" })); } },
};

/* ---- clothes ------------------------------------------------------------------------------------ */

function clothes(P) {
  const { f, L, b } = P, t = L.top || { kind: "shirt", c: "#6b5a45" }, seed = L.seed || 1, bare = t.kind === "bare", soft = (c, k = 0.14) => (a, u) => shade(c, 1 - k * 0.5 + k * Math.cos(a * 3 + u * 9) * 0.5 - 0.1 * (1 - u));
  // trousers
  const lg = L.legs || { c: "#453c33" };
  for (const [S] of SIDES) {
    const short = lg.short || 0, skin = lg.bare || short; if (skin) legging(P, S, short && !lg.bare ? short - 0.14 : -0.25, 2.05, { c: (a, u) => shade(L.skin, 0.88 + 0.12 * Math.cos(a)), mat: L.furry ? "fur" : "skin", rows: 14, fold: (a, i, u) => (Math.abs(a - PI) < 1 ? 0.004 * b.leg : 0) });
    if (!lg.bare) legging(P, S, -0.25, short || 1.95, { c: soft(lg.c), mat: lg.mat || "cloth", out: lg.loose || 0.004, rows: short ? 6 : 15, fold: (a, i, u) => crease(0.0035 + (lg.loose || 0) * 0.18, 3, seed)(a, i) * (0.5 + g(u - 0.55, 0.12) * 1.4 + ease(0.7, 0.95, u)), thick: short ? 0.005 : 0 });
    if (lg.stripe) { const o = P.outer(S); legging(P, S, 0.02, 1.5, { from: o - 0.25, to: o + 0.25, seg: 3, out: (lg.loose || 0.004) + 0.003, c: lg.stripe, mat: lg.mat || "cloth" }); }
    if (lg.wrapped) for (const u of [0.55, 0.72]) legging(P, S, u, u + 0.07, { rows: 2, out: 0.012 + (lg.loose || 0), c: lg.wrapped, mat: "cloth", thick: 0.003 });
  }
  trunk(P, 0.435, 0.53, { c: soft(lg.bare ? L.skin : lg.c), mat: lg.mat || "cloth", out: (lg.loose || 0.004) * 0.7, caps: [0.5, 0] });
  // the body and what covers it
  const c = bare ? L.skin : t.c, mat = bare ? (L.furry ? "fur" : "skin") : t.mat || "cloth", tight = t.tight, muscle = bare || tight ? (a, i, u) => { const y = 0.48 + u * 0.36, X = Math.sin(a), Z = Math.cos(a); let d = 0; if (Z > 0) { d += 0.009 * b.chest * g(Math.abs(X) - 0.42, 0.24) * g(y - 0.745, 0.026) - 0.004 * g(X, 0.09) * ease(0.56, 0.62, y); if (y < 0.69) d += (b.belly > 0.03 ? 0 : 0.0028) * Math.cos((y - 0.52) * 105) * g(X, 0.35); } else d += 0.006 * g(Math.abs(X) - 0.45, 0.3) * g(y - 0.74, 0.04) - 0.004 * g(X, 0.1); return d; } : null;
  trunk(P, 0.48, 0.846, { caps: [0, 0.25], rows: f.small ? 9 : 15, c: bare ? (a, u) => { const y = 0.48 + u * 0.36; let q = shade(c, 0.94 + 0.08 * Math.cos(a)); if (L.belly && Math.cos(a) > 0.35) q = blend(q, L.belly, ease(0.35, 0.75, Math.cos(a)) * 0.9); return q; } : t.two ? (a, u) => (Math.cos(a) > 0.86 ? rgb(t.two) : soft(c)(a, u)) : soft(c), mat, out: bare ? 0 : tight ? 0.004 : 0.009, fold: muscle || ((a, i, u) => crease(0.0035, 5, seed)(a, i) * (1.5 - u) + 0.006 * g(u - 0.15, 0.1)) });
  const sl = t.sleeves || (bare ? "none" : "long"), sc = t.sleeveC || t.c;
  for (const [S] of SIDES) {
    const end = { long: 1.86, short: 0.62, none: -0.02, wide: 1.8, rolled: 1.12 }[sl];
    if (sl !== "long" && sl !== "wide") sleeve(P, S, -0.25, 2.05, { c: (a, u) => shade(L.skin, 0.9 + 0.1 * Math.cos(a)), mat: L.furry ? "fur" : "skin", rows: 15, fold: (a, i, u) => 0.0035 * b.arm * (g(u - 0.32, 0.08) * Math.cos(a) + g(u - 0.62, 0.08)) });
    if (sl === "none") { if (!bare) sleeve(P, S, -0.25, -0.05, { c: sc, mat, out: 0.007, rows: 3, thick: 0.006, edge: t.trim, inside: true }); continue; }
    sleeve(P, S, -0.25, end, { c: soft(sc), mat: t.sleeveMat || mat, out: tight ? 0.004 : 0.008, rows: Math.round((end + 0.25) * 8), fold: (a, i, u) => crease(tight ? 0.0012 : 0.004, 3, seed + 2)(a, i) * (0.6 + g(u - 0.55, 0.12) * 1.3), flare: sl === "wide" ? (u) => ease(1.0, 1.8, u) * 0.04 : sl === "rolled" ? (u) => ease(0.9, 1.1, u) * 0.006 : null, thick: sl === "long" ? 0 : 0.005, edge: t.trim, inside: sl === "wide" });
    if (sl === "rolled") sleeve(P, S, 1.02, 1.17, { rows: 2, c: shade(sc, 1.12), mat, out: 0.015, thick: 0.007 });
    if (t.cuff) sleeve(P, S, 1.62, 1.9, { rows: 3, c: t.cuff, mat: t.cuffMat || mat, out: 0.012, thick: 0.004 });
  }
  if (t.trim && !bare) trunk(P, 0.832, 0.848, { rows: 2, c: t.trim, mat, out: 0.013, thick: 0.004 });
  if (t.collar) { const h = t.collar === true ? 0.045 : t.collar; f.tube([0, 0.5, 1].map((k) => ({ at: [0, 0.832 + h * k, P.lean(0.84) + 0.002 - 0.004 * k], rx: 0.058 * b.neck + k * 0.004, rz: 0.054 * b.neck + k * 0.006 })), { from: t.open ? 0.35 : 0.08, to: 2 * PI - (t.open ? 0.35 : 0.08), c: t.collarC || t.c, mat, w: "chest", thick: 0.007, inside: true, edge: t.trim || shade(t.c, 1.25), seg: 16 }); }
  if (t.vest) { const v = t.vest; trunk(P, 0.5, 0.83, { from: 0.32, to: 2 * PI - 0.32, out: 0.018, c: soft(v.c, 0.08), mat: v.mat || "leather", thick: 0.007, edge: v.edge || shade(v.c, 1.35), fold: (a, i, u) => 0.004 * g(u, 0.15) }); for (const [S] of SIDES) sleeve(P, S, -0.25, -0.02, { rows: 3, out: 0.016, c: v.c, mat: v.mat || "leather", thick: 0.006, edge: v.edge || shade(v.c, 1.35) }); }
  if (t.buttons) for (let i = 0; i < 5; i++) { const r = P.torso(0.56 + i * 0.055, 0.017); f.in("chest", () => f.ball([t.side || 0, r.at[1], r.at[2] + r.rz * (t.side ? 0.96 : 1)], [0.013, 0.013, 0.008], t.buttons, { mat: "metal" })); }
  if (t.tie) { const p = (y, o) => { const r = P.torso(y, o); return [0, y, r.at[2] + r.rz]; }; f.tube([p(0.82, 0.014), p(0.76, 0.017), p(0.64, 0.018), p(0.6, 0.016)].map((q, i) => ({ at: q, rx: [0.012, 0.014, 0.02, 0.003][i], rz: 0.006, up: [0, 0, 1] })), { c: t.tie, mat: "cloth", w: "chest", seg: 6, caps: [0.3, 0] }); }
  // skirts of tunics, coats and robes: they hang from the belt and swing with the legs
  const hem = t.hem || { tunic: 0.33, robe: 0.05, coat: 0.2 }[t.kind]; if (hem) skirt(P, Object.assign({ hem, open: t.kind === "coat" ? 0.42 : 0, c: t.skirtC || t.c, trim: t.trim, mat, seed, flare: t.flare }, t.skirt));
}
function skirt(P, o) {
  if (o.hem < 0.23 && !o.slit && !o.open && P.f.legs !== false) P.f.robe = true; // short steps, or the knees would come through
  const { f, b } = P, y0 = o.top || 0.545, rows = Math.max(5, Math.round((y0 - o.hem) / 0.045)), drop = (y0 - o.hem) / 0.45, fl = (o.flare == null ? 1 : o.flare) * (0.03 + 0.085 * drop), n = o.folds || 7, top = P.torso(y0, 0.012), low = P.torso(0.5, 0.014);
  const ts = span(0, 1, rows), cut = o.trim ? 1 - Math.min(0.2, 0.026 / (y0 - o.hem)) : 2; if (o.trim) { const keep = ts.filter((t) => t < cut - 0.02); ts.length = 0; ts.push(...keep, cut - 0.0015, cut, 1); }
  const at = (t) => { const q = ease(0, 0.18, t); return { at: [0, y0 + (o.hem - y0) * t, 0.012 * t + (o.back || 0) * t], rx: top.rx + (low.rx + 0.012 - top.rx) * q + fl * t, rz: top.rz + (low.rz + 0.012 - top.rz) * q + fl * t * 1.05, zb: top.zb + (low.zb + 0.01 - top.zb) * q + fl * t * 1.15, n: 2.2 }; };
  (P.skirts = P.skirts || []).push((y) => (y > y0 || y < o.hem - 0.03 ? null : at((y0 - y) / (y0 - o.hem))));
  f.tube(ts.map(at), {
    from: o.from || o.open || null, to: o.to || (o.open ? 2 * PI - o.open : null), seg: Math.round((f.small ? 18 : 34) * (o.from ? 0.5 : 1)), mat: o.mat, thick: 0.007, inside: true, lining: o.lining || shade(o.c, 0.5), edge: o.trim || shade(o.c, 1.15),
    fold: (a, i) => { const t = ts[i]; return t * (0.013 * Math.sin(a * n + o.seed) + 0.006 * Math.sin(a * (n * 2 + 1) + t * 3)) * (0.4 + 0.6 * drop); }, c: (a, u) => { const t = ts[Math.round(u * (ts.length - 1))]; return o.trim && t >= cut ? rgb(o.trim) : shade(o.c, 0.86 + 0.17 * Math.sin(a * n + o.seed) * t + 0.08 * (1 - t)); },
    w: (i, u, a) => { const s = Math.sin(a), t = ts[i]; return ["hips", s < 0 ? "legR" : "legL", ease(0.05, 0.9, t) * 0.8 * ease(0, 0.75, Math.abs(s))]; } });
}
function belts(P) {
  const { f, L } = P, o = L.belt; if (o === false) return; const q = o || {}, c = q.c || "#4a3324", y = q.y || 0.53, over = 0.02 + (q.out || 0), at = (a, up = 0, out = 0) => { const r = P.torso(y + up, over + 0.004 + out), e = Math.pow(Math.pow(Math.abs(Math.cos(a)), 2.25) + Math.pow(Math.abs(Math.sin(a)), 2.25), -1 / 2.25); return [Math.sin(a) * r.rx * e, y + up, r.at[2] + Math.cos(a) * (Math.cos(a) < 0 ? r.zb : r.rz) * e]; };
  trunk(P, y - (q.h || 0.017), y + (q.h || 0.017), { rows: 2, c, mat: q.mat || "leather", out: over, thick: 0.006, edge: shade(c, 1.35), w: () => "hips" });
  f.in("hips", () => {
    if (q.buckle !== false) { const p = at(0); f.pad(p, [0.036, 0.034, 0.012], q.buckle || "#a88f55", { mat: "metal", n: 5 }); f.pad(add(p, [0, 0, 0.005]), [0.018, 0.016, 0.009], shade(c, 0.7), { mat: "leather", n: 5 }); }
    for (const [a, w = 0.05, h = 0.055, pc = c] of q.pouches || []) { const p = at(a, -0.028, 0.014), Z = [Math.sin(a), 0, Math.cos(a)]; f.pad(p, [w, h, 0.034], pc, { z: Z, mat: "leather", n: 3.4 }); f.pad(add(add(p, [0, h * 0.24, 0]), Z, 0.004), [w * 1.08, h * 0.55, 0.036], shade(pc, 1.2), { z: Z, mat: "leather", n: 3.6 }); f.ball(add(add(p, [0, h * 0.02, 0]), Z, 0.022), 0.011, "#b09a62", { mat: "metal" }); }
    if (q.cloth) { const G = []; for (let i = 0; i <= 6; i++) { G.push([]); for (let j = 0; j <= 6; j++) { const t = i / 6, u = j / 3 - 1, r = P.torso(0.51, 0.03), yy = y - 0.01 - t * (q.clothL || 0.2), sk = (P.skirts || []).reduce((m, f2) => { const w = f2(yy); return w ? Math.max(m, w.at[2] + w.rz + 0.02) : m; }, 0); G[i].push([-u * (q.clothW || 0.055) * (1 + t * 0.25), yy, Math.max(sk, r.at[2] + r.rz + t * 0.035) * (1 - 0.06 * u * u) + 0.006 * Math.sin(u * 5) * t]); } } f.grid(G.map((r) => r.reverse()), { c: (i, j) => (q.clothTrim && (i === 6 || j === 0 || j === 6) ? q.clothTrim : shade(q.cloth, 0.95 + 0.08 * Math.sin(j * 2))), mat: "cloth", thick: 0.005, inside: true, w: "hips" }); }
    for (const [a, item, o2] of q.hang || []) GEAR[item](P, Object.assign({ at: at(a, -0.01, 0.018), a }, o2));
  });
}
/** a band across the body, from one shoulder round to the other hip */
function strap(P, o) {
  const f = P.f, s = o.s || 1, w = o.w || 0.018, out = o.out || 0.024, line = (back) => span(0, 1, 9).map((t) => { const y = 0.832 - t * (0.832 - (o.y || 0.545)), a = (back ? PI : 0) + (back ? -1 : 1) * s * (0.95 - t * 2.35), r = P.torso(y, out), e = Math.pow(Math.pow(Math.abs(Math.cos(a)), 2.25) + Math.pow(Math.abs(Math.sin(a)), 2.25), -1 / 2.25); return { at: [Math.sin(a) * r.rx * e, y, r.at[2] + Math.cos(a) * (Math.cos(a) < 0 ? r.zb : r.rz) * e], rx: w, rz: 0.005, n: 4, up: [Math.sin(a), 0.12, Math.cos(a)] }; });
  for (const back of o.front ? [false] : [false, true]) f.tube(line(back), { c: o.c || "#4a3324", mat: "leather", w: (i, t) => P.torsoW(0.832 - t * 0.29), seg: 8, caps: [0.1, 0.1] });
  if (o.buckle) { const r = line(false)[4]; f.in("chest", () => f.pad(add(r.at, r.up, 0.005), [0.034, 0.034, 0.01], o.buckle, { z: r.up, mat: "metal", n: 5 })); }
}
function cloak(P) {
  const { f, L, b } = P, o = L.cloak; if (!o) return; const hem = o.hem == null ? 0.07 : o.hem, rows = f.small ? 9 : 15, cols = f.small ? 14 : 24, n = o.folds || 3.5, seed = L.seed || 1, G = [], half = o.side || 0; // side: only over one shoulder
  f.bone("cape", "chest", [0, 0.82, P.lean(0.82) - 0.07]).bone("cape2", "cape", [0, 0.45, P.lean(0.82) - 0.12]);
  for (let i = 0; i <= rows; i++) { G.push([]); const t = i / rows, y = 0.846 - t * (0.846 - hem) - 0.012 * ease(0, 0.12, t); for (let j = 0; j <= cols; j++) {
    let a = (j / cols - 0.5) * 2; if (half) a = half > 0 ? (a + 0.75) / 1.75 : (a - 0.75) / 1.75;
    const yoke = ease(0, 0.16, t), reach = (0.062 + 0.105 * yoke) * (yoke * b.w + (1 - yoke)) + (o.wide == null ? 0.075 : o.wide) * t, wrap = 1.75 - 0.5 * ease(0.1, 0.7, t), x = Math.sin(a * wrap) * reach, zc = P.lean(Math.max(0.6, y)) * (1 - t * 0.5), z = zc - Math.cos(a * wrap) * (0.062 + 0.045 * yoke + 0.075 * t + (b.chest - 1) * 0.06) - 0.01, f1 = Math.sin(a * PI * n + seed) * 0.02 * ease(0.08, 0.9, t) + Math.sin(a * PI * n * 2.1 + t * 2) * 0.008 * t;
    let X = x * (1 + f1 * 1.4), Z = z - f1 * Math.cos(a * 1.2); for (const sk of P.skirts || []) { const r = sk(y); if (!r || Z > r.at[2]) continue; const dx = X, dz = Z - r.at[2], q = Math.hypot(dx / (r.rx + 0.03), dz / (r.zb + 0.032)); if (q < 1) { const k = 1 / Math.max(0.2, q); X = dx * k; Z = r.at[2] + dz * k; } }
    const torn = o.torn ? t * 0.07 * o.torn * Math.abs(Math.sin(j * 2.4 + seed)) : 0; G[i].push([X, y + torn - 0.02 * Math.abs(a) * ease(0, 0.16, t), Z]); } }
  const wide = (j) => Math.sin((j / cols - 0.5) * 2 * PI * n + seed); f.grid(G, { c: (i, j) => (o.trim && (i >= rows - 0 || j === 0 || j === cols) ? rgb(o.trim) : shade(o.c, 0.93 + 0.13 * wide(j) * (i / rows) - 0.1 * (1 - i / rows))), mat: o.mat || "cloth", inside: true, lining: o.lining || shade(o.c, 0.55), thick: 0.007, edge: o.trim || shade(o.c, 1.2), w: (i) => { const t = i / rows; return t < 0.14 ? ["chest", "cape", ease(0.04, 0.14, t)] : ["cape", "cape2", ease(0.35, 0.7, t)]; } });
  if (o.fur) for (let i = 0; i < 22; i++) { const a = (i / 21 - 0.5) * 4.4, r = P.torso(0.822, 0.022), p = [Math.sin(a) * r.rx * 1.18, 0.835 + 0.006 * (i % 2), r.at[2] - Math.cos(a) * r.zb * 1.2]; f.in("chest", () => { f.tube([p, add(p, [Math.sin(a) * 0.022, -0.012, -Math.cos(a) * 0.022]), add(p, [Math.sin(a) * 0.034, -0.05, -Math.cos(a) * 0.034])].map((q, k) => ({ at: q, rx: [0.024, 0.026, 0.004][k], rz: [0.018, 0.018, 0.003][k], up: [Math.sin(a), 0.4, -Math.cos(a)] })), { c: shade(o.fur, 0.85 + 0.3 * ((i * 0.618) % 1)), mat: "fur", seg: 6, caps: [0.7, 0.3] }); }); }
  if (o.clasp) f.in("chest", () => { const r = P.torso(0.815, 0.02), z = r.at[2] + r.rz * 0.93; for (const s of half ? [half] : [-1, 1]) f.limb([s * 0.052, 0.823, z - 0.012], [s * 0.052, 0.823, z + 0.001], 0.014, 0.012, o.clasp, { mat: "metal" }); if (!half) f.beam([-0.045, 0.823, z - 0.004], [0.045, 0.823, z - 0.004], 0.008, 0.006, o.clasp, { mat: "metal" }); });
}
function hood(P) {
  const { f, L, H } = P, o = L.hood; if (!o) return;
  if (o.down) { f.tube([0, 1, 2, 3].map((k) => ({ at: [0, 0.836 + [0, 0.022, 0.03, 0.012][k], P.lean(0.84) - 0.014], rx: [0.092, 0.1, 0.082, 0.066][k] * (0.7 + 0.3 * P.b.w), rz: [0.068, 0.076, 0.062, 0.052][k], zb: [0.09, 0.115, 0.1, 0.07][k] })), { c: (a, t) => shade(o.c, 0.8 + 0.25 * Math.sin(t * PI) + 0.06 * Math.sin(a * 5)), mat: "cloth", w: "chest", fold: crease(0.004, 5, 2), seg: 20 }); return; }
  const arch = [[0.47, 0.97, 1.0], [0.4, 1.03, 1.03], [0.2, 1.08, 1.07], [-0.05, 1.08, 1.08], [-0.3, 0.98, 1.0], [-0.52, 0.74, 0.8], [-0.64, 0.4, 0.48], [-0.69, 0.05, 0.1]], cols = f.small ? 14 : 22, deep = o.deep || 0;
  f.grid(arch.map(([z, kx, ky], i) => [...Array(cols + 1).keys()].map((j) => { const b = (j / cols - 0.5) * 2 * 2.35, wob = 0.012 * Math.sin(b * 4 + i), x = Math.sin(b) * 0.5 * kx, y = 0.55 + Math.cos(b) * 0.545 * ky - ease(0.75, 1, Math.abs(j / cols - 0.5) * 2) * 0.16 - (i > 4 ? (i - 4) * 0.045 : 0); return H(x + wob, y, z + (z > 0.1 ? deep * Math.max(0, Math.cos(b)) : 0) - (i < 2 ? 0.16 * ease(0.55, 1, Math.abs(j / cols - 0.5) * 2) : 0)); }).reverse()), { c: (i, j) => shade(o.c, 0.9 + 0.1 * Math.sin(j * 1.3) + (i === 0 ? 0.12 : 0)), mat: o.mat || "cloth", inside: true, lining: o.lining || shade(o.c, 0.32), thick: 0.008, edge: o.trim || shade(o.c, 1.2), w: "head" });
  f.tube([[0.885, 0.078, 0.07], [0.86, 0.095, 0.085], [0.825, 0.14 * P.b.w, 0.1], [0.79, 0.172 * P.b.w, 0.112]].map(([y, x, z]) => ({ at: [0, y, P.lean(y) + (y > 0.87 ? P.b.hunch * 0.15 : 0)], rx: x, rz: z })), { c: (a, t) => shade(o.c, 0.84 + 0.12 * t + 0.07 * Math.sin(a * 6)), mat: o.mat || "cloth", w: (i) => ["chest", "head", [0.5, 0.15, 0, 0][i]], thick: 0.007, edge: o.trim || shade(o.c, 1.2), fold: crease(0.005, 6, 1), inside: true, seg: 22 });
}
function scarf(P) { const { f, L } = P, o = L.scarf; if (!o) return; for (const [y, r, k] of [[0.848, 0.068, 1], [0.872, 0.062, 1.1]]) f.tube([...Array(17).keys()].map((i) => { const a = i / 16 * PI * 2; return { at: [Math.sin(a) * r * P.b.neck, y + 0.008 * Math.cos(a + y * 90) - 0.006 * Math.cos(a), P.lean(0.85) * 1.05 + Math.cos(a) * r], rx: 0.02, rz: 0.017, up: [0, 1, 0] }; }), { c: (a, t) => shade(o.c, (0.9 + 0.12 * Math.sin(a * 3 + t * 20)) * k), mat: "cloth", w: ["chest", "head", y > 0.86 ? 0.45 : 0.1], seg: 8 }); if (o.end) { f.has("cape") || f.bone("cape", "chest", [0, 0.82, P.lean(0.82) - 0.07]); const s = o.end; f.tube(curve([[s * 0.045, 0.85, P.lean(0.85) - 0.06], [s * 0.07, 0.78, P.lean(0.8) - 0.115], [s * 0.085, 0.66, P.lean(0.7) - 0.13], [s * 0.095, 0.53, P.lean(0.7) - 0.15]], 3).map((p, i, A) => ({ at: p, rx: 0.024 + 0.006 * i / A.length, rz: 0.006, up: [0, 0, 1] })), { c: (a, t) => shade(t > 0.9 ? o.trim || o.c : o.c, 0.95 + 0.1 * Math.sin(t * 14)), mat: "cloth", w: "cape", seg: 8, caps: [0.2, 0.1] }); } }

/* ---- armor ------------------------------------------------------------------------------------- */

const rivets = (f, pts, c, r = 0.011) => pts.forEach((p) => f.ball(p, r, c, { mat: "metal" }));
/** a metal plate's color: brighter toward the edges, where it's been knocked and polished */
const worn = (c, k = 0.2) => (a, t) => shade(c, 0.92 + k * Math.pow(Math.abs(t * 2 - 1), 3) + 0.05 * Math.sin(a * 7 + t * 5));
const CHEST = {
  /** a knight's breastplate: a raised keel, a waist, and hoops over the hips */
  plate(P, o) { const { f } = P, c = o.c, e = o.edge || shade(c, 1.45), keel = (a, i, t) => 0.012 * g(Math.sin(a), 0.2) * (Math.cos(a) > 0 ? 1 : 0) * ease(0, 0.4, t) + 0.006 * g(t - 0.68, 0.2); trunk(P, 0.565, 0.822, { rows: 9, out: 0.021, c: worn(c), mat: "metal", thick: 0.009, edge: e, fold: keel }); trunk(P, 0.808, 0.846, { rows: 2, out: 0.02, c: e, mat: "metal", thick: 0.008 }); if (o.fauld !== 0) for (let i = 0; i < (o.fauld || 3); i++) trunk(P, 0.535 - i * 0.03, 0.578 - i * 0.03, { rows: 2, out: 0.024 + i * 0.005, flare: (y) => (0.58 - i * 0.03 - y) * 0.2, c: worn(shade(c, 0.95 - i * 0.03)), mat: "metal", thick: 0.007, edge: e, w: () => "hips" }); if (o.emblem) CHEST.badge(P, o.emblem, 0.733, 0.036); },
  /** close-fitting segments, for someone who moves fast */
  fitted(P, o) { const { f } = P, c = o.c, e = o.edge || shade(c, 1.6); trunk(P, 0.695, 0.818, { rows: 6, from: -1.18, to: 1.18, seg: 16, out: 0.017, c: worn(c, 0.14), mat: "metal", thick: 0.009, edge: e, fold: (a, i, t) => 0.007 * g(Math.sin(a), 0.16) + 0.004 * g(Math.abs(a) - 0.5, 0.2) }); trunk(P, 0.69, 0.82, { rows: 5, from: PI - 1.05, to: PI + 1.05, seg: 12, out: 0.016, c: worn(c, 0.1), mat: "metal", thick: 0.008, edge: e }); for (let i = 0; i < 4; i++) trunk(P, 0.553 + i * 0.034, 0.584 + i * 0.034, { rows: 2, from: -0.86 + i * 0.03, to: 0.86 - i * 0.03, seg: 10, out: 0.014 + (i % 2) * 0.0015, c: worn(shade(c, 0.9 + i * 0.03), 0.1), mat: "metal", thick: 0.006, edge: e, fold: (a) => 0.003 * g(Math.sin(a), 0.2) }); },
  /** small plates riveted inside a leather or cloth coat */
  brigandine(P, o) { const { f } = P, c = o.c; trunk(P, 0.5, 0.825, { rows: 9, out: 0.02, c: (a, t) => shade(c, 0.94 + 0.08 * Math.cos(t * 44)), mat: o.mat || "leather", thick: 0.009, edge: o.edge || shade(c, 1.4), fold: (a, i, t) => 0.003 * Math.cos(t * 44) }); f.in("chest", () => { for (let i = 0; i < 6; i++) for (let j = -2; j <= 2; j++) { const y = 0.535 + i * 0.05, a = j * 0.42, r = P.torso(y, 0.031); rivets(f, [[Math.sin(a) * r.rx * 1.06, y, r.at[2] + Math.cos(a) * r.rz * 1.03]], o.stud || "#a99a72", 0.0125); } }); },
  /** boiled leather, laced at the front */
  leather(P, o) { const { f } = P, c = o.c; trunk(P, 0.51, 0.815, { rows: 8, from: 0.14, to: 2 * PI - 0.14, seg: 26, out: 0.018, c: (a, t) => shade(c, 0.88 + 0.14 * t + 0.05 * Math.sin(a * 5)), mat: "leather", thick: 0.008, edge: o.edge || shade(c, 1.5) }); f.in("chest", () => { for (let i = 0; i < 6; i++) { const y = 0.55 + i * 0.045, r = P.torso(y, 0.024); f.beam([-0.02, y, r.at[2] + r.rz], [0.02, y + 0.022, r.at[2] + r.rz], 0.006, 0.005, "#c0a878", { mat: "cloth" }).beam([0.02, y, r.at[2] + r.rz], [-0.02, y + 0.022, r.at[2] + r.rz], 0.006, 0.005, "#c0a878", { mat: "cloth" }); } }); if (o.tabs) for (let i = 0; i < 9; i++) { const a = -PI + (i + 0.5) / 9 * 2 * PI; trunk(P, 0.43, 0.525, { rows: 3, from: a - 0.31, to: a + 0.31, seg: 3, out: 0.026, flare: (y) => (0.525 - y) * 0.22, c: shade(c, 0.86 + (i % 2) * 0.12), mat: "leather", thick: 0.007, edge: shade(c, 1.45), w: () => ["hips", Math.sin(a) < 0 ? "legR" : "legL", 0.35 * Math.abs(Math.sin(a))] }); } },
  /** rings: a soft heavy shirt that hangs below the belt */
  mail(P, o) { const { f } = P, c = o.c, link = (a, t, p) => shade(c, 0.78 + 0.34 * (Math.sin(a * 44 + Math.round(p[1] * 105) * PI) > 0 ? 1 : 0)); trunk(P, 0.5, 0.838, { rows: 18, seg: f.small ? 22 : 40, out: 0.017, c: link, mat: "metal" }); skirt(P, { top: 0.545, hem: o.hem || 0.37, c, mat: "metal", seed: 3, flare: 0.7 }); for (const [S] of SIDES) sleeve(P, S, -0.25, o.sleeves || 0.75, { rows: 8, out: 0.012, c: link, mat: "metal", thick: 0.006, seg: 20 }); },
  scale(P, o) { const { f } = P, c = o.c; trunk(P, 0.5, 0.825, { rows: 6, out: 0.014, c: shade(c, 0.6), mat: "leather" }); for (let i = 0; i < 9; i++) { const y = 0.795 - i * 0.034, n = 13; for (let j = 0; j < n; j++) { const a = (j + (i % 2) * 0.5) / n * 2 * PI, r = P.torso(y, 0.021), p = [Math.sin(a) * r.rx * 1.03, y, r.at[2] + Math.cos(a) * (Math.cos(a) > 0 ? r.rz : r.zb) * 1.03], Z = [Math.sin(a), 0.22, Math.cos(a)]; f.slab([[-0.024, 0.02], [0.024, 0.02], [0.023, -0.012], [0, -0.03], [-0.023, -0.012]], { at: p, x: [Math.cos(a), 0, -Math.sin(a)], y: [-Math.sin(a) * 0.2, 1, -Math.cos(a) * 0.2], thick: 0.01, c: shade(c, 0.9 + ((i * 7 + j * 3) % 5) * 0.05), edge: shade(c, 1.3), mat: "metal", w: P.torsoW(y) }); } } },
  /** a soldier's vest: hard front and back panels, pockets below */
  vest(P, o) { const { f } = P, c = o.c, e = o.edge || shade(c, 1.4); for (const [a, k] of [[0, 1.0], [PI, 1.0]]) trunk(P, 0.6, 0.812, { rows: 6, from: a - 0.92, to: a + 0.92, seg: 12, out: 0.024, c: worn(c, 0.12), mat: o.mat || "iron", thick: 0.012, edge: e, fold: (q, i, t) => (t > 0.5 && t < 0.62 ? 0.004 : 0) }); trunk(P, 0.52, 0.602, { rows: 2, out: 0.016, c: shade(c, 0.72), mat: "cloth", thick: 0.006 }); f.in("chest", () => { for (const x of [-0.055, 0, 0.055]) { const r = P.torso(0.582, 0.03); f.pad([x, 0.582, r.at[2] + r.rz * (1 - Math.abs(x) * 1.2)], [0.046, 0.058, 0.026], shade(o.pocket || c, 0.8), { mat: "cloth", n: 4 }); f.pad([x, 0.6, r.at[2] + r.rz * (1 - Math.abs(x) * 1.2) + 0.003], [0.049, 0.024, 0.029], shade(o.pocket || c, 0.95), { mat: "cloth", n: 4 }); } }); if (o.emblem) CHEST.badge(P, o.emblem, 0.76, 0.02, -0.055); },
  badge(P, e, y, r, x = 0) { const q = P.torso(y, 0.034), z = q.at[2] + q.rz * (1 - Math.abs(x) * 0.9), f = P.f, star = (n, k) => [...Array(n * 2).keys()].map((i) => { const a = i * PI / n + PI / 2, d = i % 2 ? r * k : r; return [Math.cos(a) * d, Math.sin(a) * d]; }); f.slab(e.kind === "star" ? star(4, 0.36) : e.kind === "sun" ? star(8, 0.62) : e.kind === "moon" ? [...span(0.6, 5.68, 9).map((a) => [Math.cos(a) * r, Math.sin(a) * r]), ...span(5.4, 0.88, 7).map((a) => [Math.cos(a) * r * 0.78 + r * 0.34, Math.sin(a) * r * 0.78])] : [[-r * 0.8, r], [r * 0.8, r], [r * 0.8, -r * 0.2], [0, -r * 1.1], [-r * 0.8, -r * 0.2]], { at: [x, y, z], x: [1, 0, 0], y: [0, 1, 0.06], thick: 0.012, c: e.c, edge: shade(e.c, 1.2), mat: "metal", w: "chest", mid: e.kind === "moon" ? [-r * 0.85, 0] : null }); },
};
const SHOULDER = {
  /** overlapping plates, the top one domed */
  lames(P, S, o) { const n = o.n || 3, c = o.c, k = o.big || 1, a = P.outer(S); for (let i = n - 1; i >= 0; i--) sleeve(P, S, -0.21 + i * 0.17, 0.07 + i * 0.19, { rows: i ? 3 : 5, from: a - 1.75, to: a + 1.75, seg: 12, out: (0.022 + (n - i) * 0.0035) * k, flare: (u) => 0.02 * k * ease(-0.2 + i * 0.17, 0.07 + i * 0.19, u) - (i ? 0 : 0.012 * ease(-0.05, -0.21, u)), c: worn(shade(c, 1.04 - i * 0.05)), mat: o.mat || "metal", thick: 0.008, edge: o.edge || shade(c, 1.5), w: () => ["chest", P.armW(S)(0.5) , 0.42 + i * 0.16] }); if (o.stud) { const q = P.arm(S, 0, 0.034 * k); P.f.in("chest", () => rivets(P.f, [[q.at[0] + (S === "R" ? -1 : 1) * q.rx * 0.6, q.at[1] + 0.02, q.at[2] + q.rz * 0.72]], o.stud, 0.016)); } },
  /** one hard cap */
  cap(P, S, o) { const a = P.outer(S), c = o.c, k = o.big || 1; sleeve(P, S, -0.16, 0.3, { rows: 6, from: a - 1.35, to: a + 1.35, seg: 12, out: 0.022 * k, flare: (u) => 0.012 * k * Math.sin(ease(-0.16, 0.3, u) * PI), c: worn(c, 0.15), mat: o.mat || "metal", thick: 0.009, edge: o.edge || shade(c, 1.45), w: () => ["chest", P.armW(S)(0.5), 0.55] }); },
  /** leather layers stitched along the rim */
  leather(P, S, o) { SHOULDER.lames(P, S, Object.assign({ n: 2, mat: "leather" }, o)); },
  fur(P, S, o) { const a = P.outer(S), f = P.f; for (let i = 0; i < 16; i++) { const u = -0.18 + (i % 4) * 0.13, q = a + ((i >> 2) - 1.5) * 0.72, r = P.arm(S, u, 0.012), t = norm(sub(P.arm(S, u + 0.1).at, r.at)), U = norm(add([0, 0, 1], t, -dot([0, 0, 1], t))), V = cross(t, U), N = add(U.map((v) => v * Math.cos(q)), V, Math.sin(q)), p = add(r.at, N, r.rx); f.tube([p, add(add(p, N, 0.02), t, 0.02), add(add(p, N, 0.022), t, 0.062)].map((z, k) => ({ at: z, rx: [0.028, 0.028, 0.004][k], rz: [0.016, 0.016, 0.003][k], up: N })), { c: shade(o.c, 0.8 + 0.4 * ((i * 0.618) % 1)), mat: "fur", w: ["chest", P.armW(S)(0.5), 0.5], seg: 6, caps: [0.6, 0.3] }); } },
};
const on = (o, S) => o && (!o.only || o.only === S);
function armor(P) {
  const { f, L } = P, A = L.armor || {};
  if (A.chest) (CHEST[A.chest.kind || "plate"])(P, A.chest);
  for (const [S] of SIDES) {
    if (on(A.shoulder, S)) SHOULDER[A.shoulder.kind || "lames"](P, S, A.shoulder); const out = P.outer(S), A2 = (o, d) => Object.assign({ c: "#8a8f95" }, o || {}, d);
    if (on(A.arm, S)) { const o = A.arm, c = o.c, m = o.mat || "metal"; if (o.upper) sleeve(P, S, 0.42, 0.8, { rows: 3, out: 0.012, from: out - 1.5, to: out + 1.5, c: worn(c), mat: m, thick: 0.006, edge: o.edge || shade(c, 1.45) }); if (o.elbow) sleeve(P, S, 0.88, 1.13, { rows: 4, out: 0.016, from: out - 1.7, to: out + 1.7, c: worn(shade(c, 1.05)), mat: m, thick: 0.007, edge: o.edge || shade(c, 1.45), fold: (a, i, t) => 0.009 * Math.sin(t * PI) }); sleeve(P, S, 1.2, 1.9, { rows: 6, out: 0.012, flare: (u) => 0.008 * ease(1.45, 1.2, u) + 0.003 * ease(1.75, 1.9, u), from: o.open ? out - 1.9 : null, to: o.open ? out + 1.9 : null, c: worn(c), mat: m, thick: 0.006, edge: o.edge || shade(c, 1.45), fold: (a, i, t) => 0.004 * g(Math.sin(a - out) - 1, 0.25) }); if (o.straps) for (const u of [1.36, 1.68]) sleeve(P, S, u, u + 0.07, { rows: 2, out: 0.019, c: o.straps, mat: "leather", thick: 0.004 }); }
    if (on(A.leg, S)) { const o = A.leg, c = o.c, m = o.mat || "metal", e = o.edge || shade(c, 1.45); if (o.thigh !== false) legging(P, S, 0.24, 0.78, { rows: 4, from: -1.35, to: 1.35, seg: 10, out: 0.012, flare: (u) => 0.006 * ease(0.4, 0.24, u), c: worn(c), mat: m, thick: 0.007, edge: e, fold: (a) => 0.004 * g(a, 0.3) }); if (o.knee !== false) legging(P, S, 0.86, 1.13, { rows: 4, from: -1.45, to: 1.45, seg: 10, out: 0.016, c: worn(shade(c, 1.08)), mat: m, thick: 0.008, edge: e, fold: (a, i, t) => 0.012 * Math.sin(t * PI) * g(a, 0.8) }); if (o.shin !== false) legging(P, S, 1.17, 1.86, { rows: 6, from: o.full ? null : -1.5, to: o.full ? null : 1.5, seg: 10, out: 0.022, c: worn(c), mat: m, thick: 0.007, edge: e, fold: (a, i, t) => 0.006 * g(a > PI ? a - 2 * PI : a, 0.28) }); }
    if (on(A.gauntlet, S)) { const o = A.gauntlet, h = P.hands[S], k = 1.14 * P.b.hand; f.in(P.hand(S), () => { let n = cross(norm(h.spec.dir || [0, 0.25, 1]), h.d); n = norm(n); if (dot(n, h.spec.palm || [-h.s, -0.3, 0]) < 0) n = n.map((v) => -v); for (let i = 0; i < 3; i++) { const z = -0.042 + i * 0.02; f.tube([z, z + 0.012, z + 0.025].map((q, j) => ({ at: add(add(h.at, h.d, q * k), n, (h.spec.item || h.spec.fist ? -0.017 : -0.004) * k), rx: (0.0265 + i * 0.002) * k + 0.002, rz: 0.0185 * k, up: n })), { from: PI - 1.75, to: PI + 1.75, seg: 8, c: worn(shade(o.c, 1 - i * 0.05)), mat: "metal", thick: 0.005, edge: o.edge || shade(o.c, 1.45) }); } }); sleeve(P, S, 1.58, 1.94, { rows: 3, out: 0.013, flare: (u) => 0.016 * ease(1.85, 1.58, u), c: worn(o.c), mat: "metal", thick: 0.006, edge: o.edge || shade(o.c, 1.45) }); }
  }
}

/* ---- what goes on the head ------------------------------------------------------------------------ */

/** a dome over the skull: from the crown down to line(side turn) */
function dome(P, o) { const f = P.f, rows = o.rows || 8, cols = f.small ? 18 : 30, G = []; for (let i = 0; i <= rows; i++) { G.push([]); for (let j = 0; j < (o.wrap === false ? cols + 1 : cols); j++) { const a = (j / cols) * 2 * PI - PI, y = o.line(a) + ((o.top || 1) - o.line(a)) * Math.pow(i / rows, 0.8), p = P.skull(a, Math.min(1, y), 0), d = norm([p[0], (p[1] - 0.52) * (p[1] > 0.52 ? 1 : 0.0), p[2] + 0.055]), k = o.out + (o.fold ? o.fold(a, i / rows) : 0); G[i].push(P.H(p[0] + d[0] * k, p[1] + d[1] * k, p[2] + d[2] * k)); } } f.grid(G, { wrap: true, point: true, c: typeof o.c === "function" ? (i, j) => o.c((j / cols) * 2 * PI - PI, i / rows) : o.c, mat: o.mat || "metal", w: "head", thick: o.thick == null ? 0.007 : o.thick, edge: o.edge, inside: o.inside }); }
const band = (P, y0, y1, out, o) => { const f = P.f, n = 28, G = [y0, (y0 + y1) / 2, y1].map((y) => [...Array(n).keys()].map((j) => { const a = j / n * 2 * PI - PI, yy = y + (o.tip || 0) * Math.cos(a), p = P.skull(a, yy, 0), d = norm([p[0], 0, p[2] + 0.055]); return P.H(p[0] + d[0] * out, yy, p[2] + d[2] * out); })); f.grid(G, { wrap: true, c: o.c, mat: o.mat || "leather", w: "head", thick: o.thick || 0.006, edge: o.edge }); };
const HELM = {
  /** an open helmet with a brow band and a nose guard */
  nasal(P, o) { const c = o.c, { f, H, HH } = P; dome(P, { line: (a) => 0.66 - 0.2 * ease(1.1, 1.9, Math.abs(a)), out: 0.05, c: (a, t) => shade(c, 0.92 + 0.12 * t + 0.1 * g(Math.sin(a * 2), 0.14)), edge: shade(c, 1.4), fold: (a, t) => 0.02 * g(Math.sin(a * 2), 0.12) * t }); band(P, 0.655, 0.72, 0.07, { c: o.edge || shade(c, 1.25), mat: "metal", tip: 0.01 }); f.in("head", () => { f.tube([H(0, 0.7, 0.455), H(0, 0.5, 0.475), H(0, 0.34, 0.51)].map((p, i) => ({ at: p, rx: [0.05, 0.035, 0.045][i] * HH, rz: 0.018 * HH, n: 4, up: [0, 0, 1] })), { c: shade(c, 1.1), mat: "metal", caps: [0.2, 0.3], seg: 8 }); rivets(f, [-0.9, -0.45, 0.45, 0.9].map((a) => { const p = P.skull(a, 0.69, 0); return H(p[0] * 1.2, 0.69, p[2] * 1.2); }), o.stud || "#b39b5c", 0.012); }); },
  /** wide-brimmed iron hat */
  kettle(P, o) { HELM.nasal(P, Object.assign({}, o, {})); const f = P.f, n = 28, c = o.c; f.grid([[0.08, 0.7], [0.2, 0.665], [0.25, 0.63]].map(([d, y]) => [...Array(n).keys()].map((j) => { const a = j / n * 2 * PI - PI, p = P.skull(a, 0.68, 0), q = norm([p[0], 0, p[2] + 0.055]); return P.H(p[0] + q[0] * d, y, p[2] + q[2] * d); })).reverse(), { wrap: true, c, mat: "metal", w: "head", thick: 0.006, inside: true, edge: shade(c, 1.45) }); },
  /** a closed knight's helm with an eye slot and a hinged face */
  great(P, o) { const c = o.c, { f, H, HH } = P, cut = (a, t) => (Math.abs(a) < 1.05 && t > 0.47 && t < 0.575 ? 1 : 0); dome(P, { rows: 16, line: (a) => 0.06 + 0.06 * Math.abs(Math.sin(a)), out: 0.075, c: (a, t) => (cut(a, t) ? rgb("#0c0b0c") : shade(c, 0.9 + 0.12 * t + 0.14 * g(Math.sin(a), 0.08) * (Math.cos(a) > 0 ? 1 : 0))), edge: shade(c, 1.4), fold: (a, t) => 0.055 * g(a, 0.42) * g(t - 0.3, 0.2) + 0.012 * g(a, 0.09) - 0.03 * cut(a, t) }); band(P, 0.625, 0.66, 0.1, { c: o.edge || shade(c, 1.3), mat: "metal" }); f.in("head", () => { for (const s of [-1, 1]) { f.limb(H(s * 0.43, 0.56, 0.02), H(s * 0.49, 0.56, 0.02), 0.045 * HH, 0.035 * HH, o.edge || shade(c, 1.3), { mat: "metal" }); for (let i = 0; i < 3; i++) f.ball(H(s * (0.08 + i * 0.045), 0.28 - i * 0.02, 0.5 - i * 0.02), 0.022 * HH, "#0c0b0c", { mat: "iron" }); } }); if (o.plume) for (let i = 0; i < 9; i++) lock(P, [over(P, 0, 0.75 + i * 0.13, 0.07), over(P, r3(i) * 0.05, 1.0 + i * 0.18, 0.24 - i * 0.006), over(P, r3(i) * 0.12, 1.4 + i * 0.22, 0.22 - i * 0.015)], 0.09, shade(o.plume, 0.85 + (i % 3) * 0.12), { fat: 0.8 }); },
  /** a modern shell: hard dome, dark or lit visor, jaw guard */
  visor(P, o) {
    const c = o.c, { f, H, HH } = P, v0 = o.v0 || 0.4, v1 = o.v1 || 0.6; dome(P, { rows: 12, line: (a) => (Math.abs(a) < 0.95 ? v1 : v1 - (v1 - 0.14) * ease(0.95, 1.2, Math.abs(a))), out: 0.095, c: (a, t) => shade(c, 0.9 + 0.12 * t + (Math.abs(Math.abs(a) - 0.5) < 0.09 && t > 0.3 ? 0.16 : 0)), mat: o.mat || "iron", edge: shade(c, 1.5), thick: 0.01, fold: (a, t) => 0.014 * ease(0.62, 0.48, Math.abs(a)) * ease(0.1, 0.3, t) });
    const strip = (y0, y1, out, a1, q) => { const n = 16, G = span(y0, y1, 3).map((y) => span(-a1, a1, n).map((a) => { const p = P.skull(a, y, 0), d = norm([p[0], 0, p[2] + 0.055]); return H(p[0] + d[0] * out, y, p[2] + d[2] * out); })); f.grid(G, Object.assign({ w: "head" }, q)); };
    strip(v0 - 0.02, v1 + 0.02, 0.078, 1.12, { c: (i, j) => shade(o.visor || "#15181c", 0.8 + i * 0.25), mat: "eye", look: o.lit ? "glow" : undefined }); if (o.lit) strip(v0 - 0.02, v1 + 0.02, 0.072, 1.14, { c: "#15181c", mat: "eye" });
    if (o.jaw !== false) strip(0.03, v0, 0.092, 1.3, { c: (i) => shade(c, 0.78 + i * 0.07), mat: o.mat || "iron", thick: 0.008, edge: shade(c, 1.4) }); if (o.filter) f.in("head", () => { for (const s of [-1, 1]) f.limb(H(s * 0.12, 0.17, 0.4), H(s * 0.17, 0.13, 0.53), 0.075 * HH, 0.07 * HH, o.filter, { mat: "iron" }).limb(H(s * 0.17, 0.13, 0.53), H(s * 0.174, 0.127, 0.545), 0.055 * HH, 0.055 * HH, shade(o.filter, 0.5), { mat: "iron" }); });
    f.in("head", () => { for (const s of [-1, 1]) f.limb(H(s * 0.4, 0.45, -0.03), H(s * 0.475, 0.45, -0.03), 0.095 * HH, 0.08 * HH, shade(c, 0.7), { mat: "iron" }); });
  },
  /** goggles, over the eyes or pushed up on the forehead */
  goggles(P, o) { const { f, H, HH } = P, up = o.up ? 0.215 : 0, y = 0.49 + up, z = (x) => P.skull(Math.asin(clamp(x / 0.4)), Math.min(0.8, y), 0)[2]; band(P, y - 0.032, y + 0.032, o.up ? 0.075 : 0.03, { c: o.strap || "#33261c", mat: "leather", tip: o.up ? 0.0 : 0 }); f.in("head", () => { for (const s of [-1, 1]) { const x = s * 0.158, d = norm([s * 0.2, o.up ? 0.5 : 0.02, 1]), a = H(x, y, z(0.158) + (o.up ? 0.045 : 0.01)), e = add(a, d, 0.085 * HH); f.tube([{ at: a, rx: 0.118 * HH }, { at: add(a, d, 0.05 * HH), rx: 0.122 * HH }, { at: e, rx: 0.112 * HH }, { at: add(a, d, 0.078 * HH), rx: 0.094 * HH }], { c: (q, t) => shade(o.c || "#8f6a34", t > 0.6 ? 0.72 : 1), mat: "metal", seg: 14, up: [0, 1, 0] }); f.ball(add(a, d, 0.074 * HH), [0.196 * HH, 0.196 * HH, 0.07 * HH], o.glass || "#7fa9ad", { mat: "eye", rot: [-(o.up ? 0.46 : 0.02), s * 0.2, 0] }); } f.beam(H(-0.05, y, z(0) + (o.up ? 0.075 : 0.05)), H(0.05, y, z(0) + (o.up ? 0.075 : 0.05)), 0.03 * HH, 0.03 * HH, o.c || "#8f6a34", { mat: "metal" }); }); },
  circlet(P, o) { band(P, 0.7, 0.735, 0.055, { c: o.c || "#c9a24a", mat: "metal", tip: 0.03 }); if (o.gem) P.f.in("head", () => P.f.ball(P.H(0, 0.755, 0.45), [0.055 * P.HH, 0.075 * P.HH, 0.04 * P.HH], o.gem, { mat: "eye" })); },
  crown(P, o) { band(P, 0.72, 0.79, 0.07, { c: o.c, mat: "metal" }); P.f.in("head", () => { for (let i = 0; i < 9; i++) { const a = i / 9 * 2 * PI, p = P.skull(a, 0.78, 0), q = (k, y) => P.H(p[0] * k, y, p[2] * k); P.f.tube([q(1.18, 0.78), q(1.2, 0.86), q(1.23, 0.95 + (i % 3 === 0 ? 0.05 : 0))].map((z, j) => ({ at: z, rx: [0.05, 0.036, 0.008][j] * P.HH, rz: 0.016 * P.HH, up: [Math.sin(a), 0, Math.cos(a)] })), { c: shade(o.c, 1.05), mat: "metal", seg: 6 }); } }); },
  /** a tall soft hat that has been slept in */
  wizard(P, o) { const f = P.f, c = o.c, n = 28; f.grid([[0.3, 0.64], [0.16, 0.7], [0.05, 0.735]].map(([d, y], i) => [...Array(n).keys()].map((j) => { const a = j / n * 2 * PI - PI, p = P.skull(a, 0.72, 0), q = norm([p[0], 0, p[2] + 0.055]); return P.H(p[0] + q[0] * d, y + 0.035 * Math.sin(a * 2 + 0.6) * (i ? 0.3 : 1), p[2] + q[2] * d); })), { wrap: true, c: (i) => shade(c, 0.95 + (i === 0 ? 0.15 : 0)), mat: "cloth", w: "head", thick: 0.008, inside: true }); const pts = curve([P.H(0, 0.72, -0.06), P.H(0, 0.98, -0.09), P.H(0.02, 1.24, -0.17), P.H(0.09, 1.42, -0.32), P.H(0.17, 1.4, -0.47)], 3); f.tube(pts.map((p, i) => { const t = i / (pts.length - 1); return { at: p, rx: (0.415 * (1 - t) ** 0.85 + 0.022) * P.HH, rz: (0.455 * (1 - t) ** 0.85 + 0.022) * P.HH, up: [0, 0, 1] }; }), { c: (a, t) => shade(c, 0.88 + 0.1 * Math.sin(t * 26 + a)), mat: "cloth", w: "head", fold: (a, i, t) => 0.004 * Math.sin(t * 26 + a), caps: [0, 0.7], seg: 18 }); band(P, 0.73, 0.79, 0.055, { c: o.band || "#7a5a34", mat: "leather" }); },
  hat(P, o) { const f = P.f, c = o.c, n = 28; f.grid([[0.26, 0.69], [0.14, 0.71], [0.03, 0.735]].map(([d, y], i) => [...Array(n).keys()].map((j) => { const a = j / n * 2 * PI - PI, p = P.skull(a, 0.72, 0), q = norm([p[0], 0, p[2] + 0.055]), up = o.cocked ? ease(0.4, 1, Math.abs(Math.sin(a * 1.5))) * 0.16 : 0.05 * Math.abs(Math.sin(a)); return P.H(p[0] + q[0] * d * (1 - (i ? 0 : up)), y + (i ? up * 0.2 : up), p[2] + q[2] * d); })), { wrap: true, c: (i) => shade(c, i ? 0.95 : 1.12), mat: "leather", w: "head", thick: 0.009, inside: true, edge: o.trim }); dome(P, { line: () => 0.73, out: 0.055, c: (a, t) => shade(c, 0.95 + 0.06 * t), mat: "leather", fold: (a, t) => (o.cocked ? 0.02 : 0.05) * ease(0.1, 0.6, t) - 0.03 * g(Math.sin(a), 0.3) * ease(0.7, 1, t) }); band(P, 0.745, 0.79, 0.075, { c: o.band || shade(c, 0.6), mat: "leather" }); if (o.feather) lock(P, [P.H(0.4, 0.76, 0.05), P.H(0.52, 0.98, -0.12), P.H(0.5, 1.1, -0.42), P.H(0.42, 1.02, -0.62)], 0.075, o.feather, { fat: 0.2, root: 0.3 }); },
  /** a cowboy hat: the brim rolled up at the sides, the crown creased and pinched */
  cowboy(P, o) {
    const f = P.f, c = o.c, n = f.small ? 24 : 40, roll = o.roll == null ? 0.17 : o.roll, brim = o.wide || 0.38, dy = 0.05;
    f.grid([1, 0.82, 0.6, 0.35, 0.05].map((t) => [...Array(n).keys()].map((j) => { const a = j / n * 2 * PI - PI, p = P.skull(a, 0.72, 0), q = norm([p[0], 0, p[2] + 0.055]), s2 = Math.sin(a) ** 2, wide = brim * (1 - 0.36 * Math.max(0, Math.cos(a))); return P.H(p[0] + q[0] * wide * t * (1 - 0.16 * s2 * t), 0.72 + dy + roll * s2 * t ** 2.2 - 0.07 * (1 - s2) * t * t + 0.006 * Math.sin(a * 5 + 1) * t, p[2] + q[2] * wide * t * (1 + 0.08 * (1 - s2))); })), { wrap: true, c: (i, j) => shade(c, i ? 0.93 + 0.05 * Math.sin(j * 0.7) : 1.15), mat: "leather", w: "head", thick: 0.009, inside: true, edge: o.trim || shade(c, 1.3) });
    f.tube([[0.72, 0.43, 0.475], [0.84, 0.425, 0.47], [0.98, 0.395, 0.44], [1.1, 0.35, 0.405], [1.16, 0.27, 0.33], [1.165, 0.12, 0.2]].map(([y, x, z]) => ({ at: P.H(0, y + dy, -0.045), rx: x * P.HH, rz: z * P.HH, up: [0, 0, 1] })), { c: (a, t) => shade(c, 0.9 + 0.14 * t), mat: "leather", w: "head", seg: n, caps: [0, 0.05], fold: (a, i, t) => -P.HH * ease(0.35, 0.85, t) * (0.09 * g(Math.abs(a > PI ? a - 2 * PI : a) - 0.6, 0.28) + 0.035 * g(Math.abs(Math.abs(a > PI ? a - 2 * PI : a) - PI), 0.4)) });
    band(P, 0.735 + dy, 0.8 + dy, 0.1, { c: o.band || shade(c, 0.5), mat: "leather" });
    if (o.pin) f.in("head", () => f.pad(P.H(0, 0.77 + dy, 0.51), [0.1 * P.HH, 0.085 * P.HH, 0.03 * P.HH], o.pin, { mat: "metal" }));
    for (const [i, k] of (o.feathers || []).entries()) lock(P, [P.H(0.42, 0.78, 0.02 - i * 0.09), P.H(0.5, 0.98 - i * 0.05, -0.1 - i * 0.1), P.H(0.5, 1.12 - i * 0.09, -0.32 - i * 0.1), P.H(0.44, 1.12 - i * 0.12, -0.52 - i * 0.08)], 0.062, k, { fat: 0.2, root: 0.3 });
  },
  /** an officer's peaked cap */
  cap(P, o) { const f = P.f, c = o.c, ring = (d, y, tip = 0) => [...Array(28).keys()].map((j) => { const a = j / 28 * 2 * PI - PI, p = P.skull(a, 0.72, 0), q = norm([p[0], 0, p[2] + 0.055]); return P.H(p[0] + q[0] * d, y + tip * Math.cos(a), p[2] + q[2] * d); }); f.grid([ring(0.05, 0.7), ring(0.055, 0.785), ring(0.15, 0.89, 0.045), ring(0.13, 0.935, 0.05), ring(-0.12, 0.945, 0.05), ring(-0.3, 0.945, 0.045), [...Array(28).keys()].map(() => P.H(0, 0.945, -0.03))], { wrap: true, c: (i) => (i < 2 ? rgb(o.band || shade(c, 0.6)) : shade(c, 1)), mat: "cloth", w: "head" }); f.in("head", () => { const G = span(-0.95, 0.95, 10).map((a) => { const p = P.skull(a, 0.72, 0); return [0, 0.5, 1].map((t) => P.H(p[0] * (1.13 + 0.12 * t * Math.cos(a)), 0.705 - 0.075 * t * Math.cos(a), p[2] * 1.12 + 0.17 * t * Math.cos(a) ** 0.7)); }); f.grid(G, { c: "#17161a", mat: "eye", thick: 0.005, inside: true, w: "head" }); f.ball(P.H(0, 0.85, 0.5), [0.11 * P.HH, 0.11 * P.HH, 0.04 * P.HH], o.badge || "#c8a03c", { mat: "metal" }); }); },
  hard(P, o) { const c = o.c; dome(P, { line: () => 0.7, out: 0.075, c: (a, t) => shade(c, 0.95 + 0.1 * t), mat: "eye", edge: shade(c, 0.8), fold: (a, t) => 0.02 * g(Math.sin(a), 0.1) * ease(0.2, 0.5, t) }); band(P, 0.685, 0.715, 0.15, { c: shade(c, 0.92), mat: "eye", thick: 0.02 }); },
  mask(P, o) { const { f, H, HH } = P, n = 16; f.grid(span(o.y0 || 0.0, o.y1 || 0.34, 5).map((y) => span(-1.45, 1.45, n).map((a) => { const p = P.skull(a, Math.max(0.02, y)), d = norm([p[0], 0, p[2] + 0.055]); return H(p[0] + d[0] * 0.028, y - (y < 0.05 ? 0.05 : 0), p[2] + d[2] * 0.028 - (Math.abs(a) < 0.25 && y > 0.2 ? 0.02 : 0)); })), { c: (i, j) => shade(o.c, 0.9 + 0.07 * Math.sin(j * 2 + i)), mat: o.mat || "cloth", w: (i) => ["head", "jaw", i < 3 ? 0.5 : 0], thick: 0.005 }); },
  /** a hood of rubber or a diver's glass: the whole head inside */
  sealed(P, o) { const { f, H, HH } = P, c = o.c; dome(P, { rows: 10, line: () => 0.0, out: 0.1, c: (a, t) => (Math.abs(a) < 0.82 && t > 0.24 && t < 0.72 ? rgb(o.glass || "#1f3036") : shade(c, 0.95 + 0.08 * Math.sin(a * 3 + t * 6))), mat: "leather", fold: (a, t) => 0.02 * Math.sin(a * 5) * ease(0.3, 0, t) + (Math.abs(a) < 0.86 && t > 0.2 && t < 0.76 ? 0.018 : 0) }); f.in("head", () => { f.limb(H(0, 0.15, 0.42), H(0, 0.12, 0.58), 0.1 * HH, 0.095 * HH, "#2b2d31", { mat: "iron" }).limb(H(0, 0.12, 0.58), H(0, 0.118, 0.595), 0.07 * HH, 0.07 * HH, "#6b6f72", { mat: "iron" }); }); f.tube([[0.9, 0.075], [0.865, 0.1], [0.83, 0.13 * P.b.w]].map(([y, r]) => ({ at: [0, y, P.lean(y)], rx: r, rz: r * 0.8 })), { c: shade(c, 0.92), mat: "leather", w: "chest", thick: 0.006, fold: crease(0.004, 7) }); },
  /** a smooth metal face with scratches, for someone who hides theirs */
  steelFace(P, o) { const { f, H, HH } = P; f.grid(span(0.02, 0.8, 10).map((y) => span(-1.12, 1.12, 18).map((a) => { const p = P.skull(a, y, 0), k = 0.045 + 0.035 * g(a, 0.12) * g(y - 0.4, 0.12); return H(p[0] * (1 + 0.1), p[1], p[2] + k); })), { c: (i, j) => shade(o.c, 0.8 + 0.18 * (i / 10) + (i === 0 || j === 0 || j === 18 ? 0.25 : 0)), mat: "metal", w: "head", thick: 0.008 }); f.in("head", () => { for (const s of [-1, 1]) { f.ball(H(s * 0.155, 0.5, 0.375), [0.15 * HH, 0.07 * HH, 0.08 * HH], "#0b0c0b", { mat: "iron", rot: [0, s * 0.3, s * 0.18] }); f.ball(H(s * 0.15, 0.497, 0.412), [0.052 * HH, 0.034 * HH, 0.02 * HH], o.eye || "#9bbf62", { look: "glow" }); } for (const [a, b] of [[[-0.2, 0.72], [-0.02, 0.6]], [[0.06, 0.4], [0.22, 0.2]], [[0.1, 0.42], [0.25, 0.26]]]) f.beam(H(a[0], a[1], 0.435), H(b[0], b[1], 0.43), 0.012 * HH, 0.02 * HH, "#3a3f44", { mat: "iron" }); }); },
};
const r3 = (i) => [0, 1, -1][i % 3];

/* ---- everything together -------------------------------------------------------------------------- */

/** Build a person from their look. Returns the measurements, for a character's own details. */
export function person(f, L) {
  L = Object.assign({ skin: "#c4936f" }, L); const P = build(f, L), r = dice((L.seed || 1) * 31 + 7);
  if (L.face !== false) face(P); else { P.skull = (a, y) => { const [w, zf, zb] = along(SKULL, y); return [Math.sin(a) * w, y, Math.cos(a) * (Math.cos(a) > 0 ? zf : zb)]; }; f.bone("lids", "head", P.H(0, 0.5, 0.2)); }
  if (L.bones) { skeleton(P); return finish(f, P, L); }
  const tight = [].concat(L.helm || []).some((h) => ["nasal", "kettle", "great", "visor", "hard", "sealed", "cap"].includes(h.kind)); // hair lies flat under a helmet
  P.brim = [].concat(L.helm || []).some((h) => ["hat", "wizard", "cowboy"].includes(h.kind)); // and stays low under a hat
  if (L.hair) HAIR[tight ? "buzz" : L.hood && !L.hood.down && ["curls", "crest", "messy", "mane", "knot"].includes(L.hair.style) ? "short" : L.hair.style || "short"](P, L.hair, r); if (L.beard) BEARD[L.beard.style || "short"](P, L.beard, r);
  if (L.hood && !L.hood.down && !L.hair && L.face !== false && !L.furry) HAIR.short(P, { c: "#2c231d" }, r);
  clothes(P); belts(P); for (const s of [].concat(L.strap || [])) strap(P, s); armor(P); cloak(P); hood(P); scarf(P);
  for (const h of [].concat(L.helm || [])) HELM[h.kind](P, h);
  return finish(f, P, L);
}
function finish(f, P, L) {
  for (const [S] of SIDES) { if (!L.bones) foot(P, S); hand(P, S); const { at, spec } = P.hands[S]; if (spec.item) { if (spec.item === "bow") f.weapon = "bow"; else if (S === "R" && spec.item !== "arrow") f.weapon = GEAR[spec.item].is || spec.item; f.in(P.hand(S), () => GEAR[spec.item](P, Object.assign({ at, dir: norm(spec.dir || [0, 1, 0.2]), S, d: P.hands[S].d }, spec.o))); } }
  for (const [item, o] of L.carry || []) f.in(o && o.w || "chest", () => GEAR[item](P, o || {}));
  if (L.extra) L.extra(f, P);
  f.manner = L.manner || null; return P;
}
/** nothing left but the bones */
function skeleton(P) {
  const { f, L } = P, c = L.skin, bone = (p, w, r = 0.013) => { const [a, b] = p; f.tube([[0, 1.75], [0.08, 1.45], [0.22, 0.9], [0.5, 0.78], [0.78, 0.9], [0.92, 1.5], [1, 1.7]].map(([t, k]) => ({ at: lerp(a, b, t), rx: r * k })), { c: (q, t) => shade(c, 0.78 + 0.24 * Math.abs(t - 0.5) * 2), mat: "leather", caps: [0.6, 0.6], seg: 8, w }); };
  const mid = (y) => { const r = P.torso(y); return [0, y, r.at[2] - r.zb * 0.55]; }; for (let i = 0; i < 12; i++) { const y = 0.5 + i * 0.03; f.pad(mid(y), [0.034, 0.021, 0.034], shade(c, i % 2 ? 0.95 : 0.85), { mat: "leather", w: () => P.torsoW(y) }); }
  for (let i = 0; i < 7; i++) { const y = 0.655 + i * 0.024, r = P.torso(y, -0.004), cut = i < 2 ? 1.1 : 0.35, pts = [...Array(13).keys()].map((j) => { const a = cut + (2 * PI - 2 * cut) * j / 12, back = Math.cos(a) < 0; return { at: [Math.sin(a) * r.rx * 0.95, y + (back ? 0.02 : -0.012 * Math.cos(a)), r.at[2] + Math.cos(a) * (back ? r.zb * 0.7 : r.rz)], rx: 0.0085, rz: 0.006, up: [Math.sin(a), 0, Math.cos(a)] }; }); f.tube(pts, { c: (a, t) => shade(c, 0.8 + 0.2 * Math.abs(Math.sin(t * PI))), mat: "leather", w: "chest", seg: 6, caps: [0.8, 0.8] }); }
  f.in("chest", () => { const z = P.torso(0.74).rz + P.lean(0.74); f.pad([0, 0.735, z], [0.028, 0.14, 0.016], c, { mat: "leather" }); for (const s of [-1, 1]) { bone([[s * 0.012, 0.812, z - 0.022], [s * 0.135 * P.b.w, 0.812, P.lean(0.8)]], "chest", 0.0095); f.slab([[-0.045, 0.04], [0.035, 0.05], [0.012, -0.075]], { at: [s * 0.085, 0.75, P.lean(0.75) - 0.075], x: [s, 0, 0.3], y: [0, 1, 0], thick: 0.012, c, mat: "leather" }); } });
  f.in("hips", () => { for (const s of [-1, 1]) f.slab([[0.0, 0.0], [0.05, 0.045], [0.088, 0.03], [0.085, -0.01], [0.05, -0.045], [0.012, -0.05]], { at: [0, 0.485, 0.0], x: [s, 0, 0.35], y: [0, 1, 0.15], thick: 0.03, c, edge: shade(c, 0.9), mat: "leather" }); f.pad([0, 0.485, -0.04], [0.06, 0.06, 0.034], shade(c, 0.9), { mat: "leather" }); });
  for (const [S] of SIDES) { const a = P.arms[S], l = P.legs[S], W = (n) => (f.two ? "armR" : n + S); bone([a[0], a[1]], W("arm"), 0.0135); for (const d of [-0.009, 0.009]) bone([add(a[1], [d, 0, 0]), add(a[2], [d, 0, 0])], W("fore"), 0.0085); bone([l[0], l[1]], "leg" + S, 0.0165); bone([l[1], l[2]], "shin" + S, 0.014); const A = l[2], F = P.feet[S].dir, X = cross([0, 1, 0], F); f.in("foot" + S, () => { f.pad(add(A, F, -0.02), [0.034, 0.05, 0.045], c, { mat: "leather", z: F }); for (let i = -1; i <= 1; i++) f.tube([add([A[0], 0.04, A[2]], X, i * 0.008), add(add([A[0], 0.022, A[2]], F, 0.055), X, i * 0.02), add(add([A[0], 0.01, A[2]], F, 0.105), X, i * 0.027)].map((p, k) => ({ at: p, rx: 0.0095 - k * 0.002 })), { c, mat: "leather", seg: 6, caps: [0.5, 0.6] }); }); }
  f.in("head", () => { for (const s of [-1, 1]) { f.ball(P.H(s * 0.16, 0.49, 0.275), [0.2 * P.HH, 0.19 * P.HH, 0.15 * P.HH], "#17120e", { mat: "leather" }); if (L.eyes) f.ball(P.H(s * 0.16, 0.485, 0.35), [0.055 * P.HH, 0.055 * P.HH, 0.03 * P.HH], L.eyes, { look: "glow" }); } f.slab([[-0.045, -0.05], [0.045, -0.05], [0, 0.06]].map((p) => p.map((v) => v * P.HH)), { at: P.H(0, 0.34, 0.385), x: [1, 0, 0], y: [0, 1, 0], thick: 0.012, c: "#17120e", mat: "leather" }); for (let i = 0; i < 7; i++) f.pad(P.H((i - 3) * 0.042, 0.232, 0.375 - Math.abs(i - 3) * 0.012), [0.036 * P.HH, 0.06 * P.HH, 0.03 * P.HH], "#e9e0c6", { mat: "leather" }); });
  f.in("jaw", () => { for (let i = 0; i < 7; i++) f.pad(P.H((i - 3) * 0.04, 0.172, 0.365 - Math.abs(i - 3) * 0.012), [0.034 * P.HH, 0.055 * P.HH, 0.028 * P.HH], "#ddd3b6", { mat: "leather" }); });
  if (L.rags) { skirt(P, Object.assign({ top: 0.52, hem: 0.36, mat: "cloth", seed: 4, folds: 5, flare: 0.5 }, L.rags)); belts(P); } for (const s of [].concat(L.strap || [])) strap(P, s); armor(P); cloak(P); hood(P); for (const h of [].concat(L.helm || [])) HELM[h.kind](P, h);
}
export { cloak, dome, joint, legging, lock, over, skirt, sleeve, span, strap, trunk, worn };
