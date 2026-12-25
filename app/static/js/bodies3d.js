/* The shared bodies for everything that isn't a person: beasts on four legs, wings, and walking machines.
   figures3d.js calls these with a few numbers and colors and adds what makes each one itself. Lengths are in
   squares, y up, facing +z, and one body fills one square. */
import { add, along, blend, clamp, cross, curve, dice, ease, lerp, norm, rgb, shade } from "./clay3d.js?v=210";

const PI = Math.PI, SIDES = [["R", -1], ["L", 1]];
/** a tapering tuft of fur, a horn, a claw: from a to b, bending through the middle */
export const tuft = (f, a, b, r, c, o = {}) => f.tube(curve([a, add(lerp(a, b, 0.5), o.bow || [0, r * 0.5, 0]), b], 2).map((p, i, A) => ({ at: p, rx: r * (1 - 0.94 * Math.pow(i / (A.length - 1), o.fat || 1.4)), rz: r * (o.flat || 1) * (1 - 0.94 * Math.pow(i / (A.length - 1), o.fat || 1.4)), up: o.up })), Object.assign({ c: (q, t) => shade(c, 0.8 + 0.3 * t), seg: 6, caps: [0, 0] }, o.tube));

/* ---- four legs --------------------------------------------------------------------------------- */
/** Someone on four legs. h: height of the back, w: how thick, head: where its middle is, hs: its size, snout: how far
 *  it sticks out, sw: how wide that is, ruff: { c, l } longer hair round the neck, scaly: a hide instead of fur. */
export function beast(f, o = {}) {
  const mat = f.mat = o.scaly ? "skin" : "fur", c = o.c || "#6d6459", h = o.h || 0.46, w = o.w || 0.13, belly = o.belly || c, back = -0.27, front = 0.17, leg = o.leg || w * 0.42, r = dice(Math.round(h * 1000 + w * 7000));
  const hd = o.head || [0, h + 0.15, 0.36], hs = o.hs || 0.17, dark = shade(c, 0.72), low = (k) => ease(0.15, 0.8, -k);
  f.kind = "beast"; f.neck = front + 0.09; f.bone("body", "root", [0, h, 0]).bone("head", "body", [0, h + 0.03, front]).bone("jaw", "head", add(hd, [0, -hs * 0.2, hs * 0.12])).bone("tail", "body", [0, h, back - 0.05]);
  for (const [S, s] of SIDES) f.bone("front" + S, "body", [s * w * 0.7, h - 0.03, front]).bone("back" + S, "body", [s * w * 0.7, h - 0.02, back]);
  const hide = (a, t, p) => { const under = low(Math.cos(a)); return shade(blend(blend(c, dark, 0.5 * ease(0.5, 1, Math.cos(a))), belly, under), 0.95 + 0.07 * Math.sin(p[2] * 60 + Math.sin(a * 3) * 2)); };
  const scutes = (a, t, p) => (o.scaly && Math.cos(a) < -0.62 ? shade(belly, Math.sin(p[2] * 95 + p[1] * 40) > 0 ? 1.03 : 0.82) : hide(a, t, p));
  // the trunk: rump, tucked loin, deep chest, shoulders
  f.tube([[-0.365, 0, 0.3, 0.34, 0.34], [-0.33, 0, 0.7, 0.7, 0.72], [-0.26, 0, 0.92, 0.92, 0.95], [-0.15, -0.02, 0.83, 0.84, 0.74], [-0.03, -0.01, 0.92, 0.86, 1.0], [0.08, 0, 1.02, 0.98, 1.18], [0.17, 0.02, 0.98, 1.04, 1.16], [0.235, 0.05, 0.72, 0.84, 0.86], [0.27, 0.08, 0.4, 0.5, 0.45]].map(([z, y, rx, rz, zb]) => ({ at: [0, h + y * w, z], rx: rx * w, rz: rz * w, zb: zb * w, up: [0, 1, 0] })), { c: scutes, w: "body", seg: 18, caps: [0.6, 0.6], fold: o.scaly ? null : (a, i) => w * 0.035 * Math.sin(a * 6 + i * 2.1) });
  if (hd) {
    // the neck runs into the head, and bends between the two
    const n0 = [0, h + 0.03, front - 0.02], mid = lerp(n0, hd, 0.55); mid[1] += (hd[1] - h) * 0.14; f.tube(curve([n0, mid, [hd[0], hd[1], hd[2] - hs * 0.12]], 4).map((p, i) => { const t = i / 8; return { at: p, rx: w * 0.84 * (1 - t) + hs * 0.4 * t, rz: w * 0.9 * (1 - t) + hs * 0.42 * t, zb: w * 1.0 * (1 - t) + hs * 0.44 * t, up: [0, 1, 0.2] }; }), { c: scutes, w: (i, t) => ["body", "head", ease(0.1, 0.75, t)], seg: 14 });
    if (o.ruff) { const R = o.ruff, rows = R.rows || 3, rc = R.c || c; f.in("head", () => { for (let k = 0; k < rows; k++) { const t = 0.42 + k * (0.5 / rows), at = lerp(n0, hd, t), n = R.n || 11, rad = (w * 0.8 * (1 - t) + hs * 0.46 * t) * (R.big || 1); for (let i = 0; i < n; i++) { const a = (i + (k % 2) * 0.5) / n * PI * 2, d = [Math.sin(a), Math.cos(a), 0], L = (R.l || 0.09) * r(0.8, 1.2) * (Math.cos(a) < -0.3 ? 1.25 : 1), p = add(at, d, rad * 0.8); tuft(f, p, add(add(p, d, L * 0.75), [0, -L * 0.35, -L * 0.8]), (R.r || 0.03), blend(rc, dark, r(0, 0.35)), { bow: [d[0] * L * 0.25, d[1] * L * 0.25, 0], flat: 0.6 }); } } }); }
    skull(f, Object.assign({}, o, { hd, hs, c, mat, dark, belly }));
  }
  // legs: heavy where they join, thin at the ankle, on real paws
  for (const [S, s] of SIDES) {
    const fz = s < 0 ? -0.03 : 0.02, bz = s < 0 ? 0.03 : -0.02, paw = o.paw || shade(c, 0.86);
    const limb = (name, pts, radii) => { const P = curve(pts, 4), n = P.length - 1; f.tube(P.map((p, i) => ({ at: p, rx: along(radii, i / n)[0] * leg, rz: along(radii, i / n)[1] * leg, up: [0, 0, 1] })), { c: (a, t) => shade(blend(c, paw, ease(0.45, 0.95, t)), 0.94 + 0.08 * Math.cos(a)), w: (i, t) => ["body", name, ease(0, 0.22, t)], seg: 11, caps: [0.45, 0] }); };
    limb("front" + S, [[s * w * 0.62, h + 0.01, front - 0.01], [s * w * 0.84, h * 0.66, front - 0.035], [s * w * 0.84, h * 0.34, front + 0.005 + fz], [s * w * 0.84, 0.045, front + 0.01 + fz]], [[0, 0.75, 1.1], [0.13, 1.35, 1.9], [0.3, 1.35, 1.7], [0.55, 0.92, 1.05], [0.8, 0.8, 0.85], [1, 0.95, 1.05]]);
    limb("back" + S, [[s * w * 0.58, h + 0.01, back + 0.01], [s * w * 0.88, h * 0.62, back + 0.055], [s * w * 0.88, h * 0.34, back - 0.055 + bz], [s * w * 0.88, 0.045, back - 0.015 + bz]], [[0, 0.8, 1.3], [0.13, 1.55, 2.4], [0.3, 1.55, 2.3], [0.55, 0.85, 1.05], [0.8, 0.74, 0.8], [1, 0.95, 1.05]]);
    for (const [n, x, z] of [["front", s * w * 0.84, front + 0.02 + fz], ["back", s * w * 0.88, back + bz]]) f.in(n + S, () => {
      if (o.hoof) { for (const q of [-1, 1]) f.tube([{ at: [x + q * leg * 0.45, 0.0, z + leg * 0.4], rx: leg * 0.55, rz: leg * 1.1 }, { at: [x + q * leg * 0.35, 0.05, z], rx: leg * 0.45, rz: leg * 0.7 }], { c: "#2b2420", mat: "leather", seg: 8, caps: [0.1, 0.3] }); return; }
      f.ball([x, 0.034, z + leg * 0.5], [leg * 2.3, 0.066, leg * 3], paw); for (let k = 0; k < 4; k++) { const q = (k - 1.5) / 1.5, tx = x + q * leg * 0.85, tz = z + leg * (2.1 - 0.35 * q * q); f.ball([tx, 0.024, tz], [leg * 0.75, 0.046, leg * 1.15], paw); if (o.claws) tuft(f, [tx, 0.03, tz + leg * 0.35], [tx, 0.004, tz + leg * 0.35 + 0.032], 0.009, o.claws, { tube: { mat: "leather", seg: 5 } }); }
    });
  }
  if (o.tail !== null) { const P = curve(o.tail || [[0, h + 0.02, back - 0.07], [0, h - 0.05, back - 0.17], [0, h - 0.16, back - 0.22]], 5), n = P.length - 1, fat = w * 0.3, bush = o.bush || 0; f.tube(P.map((p, i) => { const t = i / n; return { at: p, rx: fat * (1 - 0.62 * t) + bush * Math.sin(Math.pow(t, 0.8) * PI) }; }), { c: (a, t, p) => shade(o.tailC || (o.scaly ? scutes(a, t, p) : blend(c, dark, t * 0.8)), 0.95 + 0.08 * Math.sin(t * 30)), w: "tail", seg: 9, caps: [0.5, 1] }); }
  f.tag = null;
}
/** A beast's head: brow, muzzle, a jaw that opens, wet nose, eyes under a lid, ears you can see into. */
export function skull(f, o) {
  const { hd, hs, c, mat } = o, dark = o.dark || shade(c, 0.72), sn = o.snout === undefined ? 0.13 : o.snout, sw = o.sw || 0.38, L = sn / hs, muz = o.muzzle || o.belly || c, at = (x, y, z) => [hd[0] + x * hs, hd[1] + y * hs, hd[2] + z * hs], jaw = f.has(o.jaw || "jaw") ? o.jaw || "jaw" : o.bone || "head", bone = o.bone || "head", up = [0, 1, 0];
  const R = (list) => list.map(([z, y, rx, rz, zb]) => ({ at: at(0, y, z), rx: rx * hs, rz: rz * hs, zb: zb * hs, up }));
  f.tube(R([[-0.52, 0.02, 0.2, 0.2, 0.2], [-0.4, 0.02, 0.42, 0.38, 0.4], [-0.15, 0.03, 0.53, 0.46, 0.46], [0.1, 0.05, 0.5, 0.42, 0.36], [0.28, 0.02, 0.41, 0.3, 0.26], [0.42, -0.06, sw * 1.02, 0.22, 0.16], [0.42 + L * 0.5, -0.1, sw * 0.84, 0.18, 0.12], [0.36 + L * 0.95, -0.12, sw * 0.7, 0.16, 0.1]]), { c: (a, t, p) => { const z = (p[2] - hd[2]) / hs; return shade(blend(blend(c, dark, 0.45 * ease(0.4, 1, Math.cos(a))), muz, ease(0.2, 0.45, z) * (0.35 + 0.65 * ease(0.75, -0.2, Math.cos(a)))), 1); }, mat, w: bone, seg: 16, caps: [0.6, 0.7] });
  f.in(jaw, () => f.tube(R([[0.02, -0.3, 0.3, 0.12, 0.13], [0.3, -0.31, sw * 0.86, 0.1, 0.12], [0.4 + L * 0.5, -0.29, sw * 0.68, 0.08, 0.1], [0.34 + L * 0.86, -0.27, sw * 0.5, 0.07, 0.08]]), { c: (a) => (Math.cos(a) > 0.75 ? "#5a2b2a" : blend(c, muz, 0.75)), mat, seg: 11, caps: [0.6, 0.7] }));
  const tip = 0.4 + L; f.in(bone, () => { f.ball(at(0, -0.02, tip), [hs * sw * 0.72, hs * 0.17, hs * 0.16], o.nose || "#211c1a", { mat: "eye" }); });
  for (const [, s] of SIDES) {
    f.in(bone, () => {
      const e = at(s * 0.335, 0.16, 0.2), q = hs * 0.115; f.ball(e, q * 2, o.eye || "#3a2a1c", { mat: "eye" }); f.ball(add(e, norm([s * 0.55, 0.05, 1]), q * 0.62), [q * 0.95, q * (o.slit ? 1.5 : 1.0), q * 0.95], "#0f0c0a", { mat: "eye" }); f.ball(add(e, norm([s * 0.35, 0.6, 1]), q * 0.86), q * 0.42, "#f4efe4", { mat: "eye" });
      f.tube(curve([at(s * 0.14, 0.24, 0.35), at(s * 0.34, 0.315, 0.3), at(s * 0.49, 0.2, 0.1)], 3).map((p, i, A) => ({ at: p, rx: hs * (0.055 + 0.03 * Math.sin(i / (A.length - 1) * PI)) })), { c: dark, mat, seg: 7, caps: [0.6, 0.6] }); // the brow over it
      if (o.ears !== false) { const rd = o.ears === "round", base = at(s * (rd ? 0.36 : 0.29), rd ? 0.36 : 0.32, -0.12), end = rd ? at(s * 0.5, 0.66, -0.14) : at(s * (o.earOut || 0.42), 0.92, -0.2), wide = hs * (rd ? 0.2 : 0.185); f.tube([0, 0.25, 0.55, 0.82, 1].map((t) => ({ at: add(lerp(base, end, t), [0, 0, -hs * 0.06 * Math.sin(t * PI)]), rx: wide * (rd ? Math.sqrt(Math.max(0.05, 1 - Math.pow(t, 2.6))) : 1 - Math.pow(t, 1.5) * 0.95), rz: hs * 0.045 * (1 - t * 0.6), up: [s * 0.25, 0, 1] })), { c: (a, t) => (Math.cos(a) > 0.35 && t < 0.86 ? blend(muz, "#8a5a50", 0.4) : shade(c, 0.85)), mat, seg: 10, caps: [0, 0.5] }); }
      if (o.fangs) tuft(f, at(s * sw * 0.52, -0.2, 0.22 + L * 0.88), at(s * sw * 0.55, -0.46, 0.25 + L * 0.9), hs * 0.058, "#efe8d2", { tube: { mat: "leather" } });
    });
    if (o.fangs) f.in(jaw, () => tuft(f, at(s * sw * 0.4, -0.24, 0.24 + L * 0.72), at(s * sw * 0.44, -0.09, 0.26 + L * 0.74), hs * 0.04, "#efe8d2", { tube: { mat: "leather" } }));
  }
}

/* ---- wings --------------------------------------------------------------------------------------- */
export const wing = (f, root, s, fn) => { const n = "wing" + (s < 0 ? "R" : "L"); f.has(n) || f.bone(n, f.kind === "person" || f.kind === "mech" ? "chest" : f.kind === "beast" ? "body" : "root", [root[0] + s * 0.03, root[1], root[2]]); f.in(n, fn); };
/** Feathered: long flight feathers, two shorter rows over them. */
export const feathers = (f, root, c, c2, k = 1, up = 0.34) => f.both((s) => wing(f, root, s, () => {
  const p = (x, y, z) => [root[0] + s * x * k, root[1] + y * k, root[2] + z * k], arm = curve([p(0.02, 0, 0), p(0.16, up * 0.75, -0.04), p(0.34, up * 1.02, -0.08), p(0.5, up * 0.96, -0.1)], 5), n = arm.length - 1; f.tube(arm.map((q, i) => ({ at: q, rx: (0.034 - 0.02 * i / n) * k })), { c, mat: "fur", seg: 8, caps: [0.5, 0.8] });
  for (const [m, l0, lift, wide, col] of [[12, 0.4, 0, 0.032, c2], [10, 0.24, 0.011, 0.031, c], [8, 0.13, 0.02, 0.03, shade(c, 1.08)]]) for (let i = 0; i < m; i++) { const t = 0.06 + 0.94 * i / (m - 1), a = arm[Math.round(t * n)], d = norm([s * (0.05 + t * 0.85), -1 + t * 0.55, -0.12]), l = l0 * k * (0.62 + 0.5 * Math.sin(t * 2.5)), q = wide * k; f.slab([[-q * 0.5, 0], [q * 0.5, 0], [q, l * 0.6], [q * 0.4, l], [-q * 0.5, l * 0.94], [-q * 0.8, l * 0.5]], { at: add(a, [0, 0, (lift + (i % 2) * 0.004) * k]), x: [-d[1], d[0], 0], y: d, thick: 0.007 * k, bevel: 0.8, c: shade(col, 0.92 + (i % 3) * 0.05), edge: shade(col, 1.1), mat: "hair" }); }
}));
/** Skin stretched between finger bones, sagging a little between them. */
export const leather = (f, root, c, bone, k = 1) => f.both((s) => wing(f, root, s, () => {
  const p = (x, y, z) => [root[0] + s * x * k, root[1] + y * k, root[2] + z * k], top = p(0.24, 0.34, -0.03), base = p(0.02, 0, 0), tips = [p(0.6, 0.26, -0.06), p(0.56, 0.0, -0.13), p(0.4, -0.13, -0.18), p(0.16, -0.12, -0.2)];
  f.tube(curve([base, p(0.1, 0.22, 0), top], 5).map((q, i) => ({ at: q, rx: (0.034 - 0.0016 * i) * k })), { c: bone, mat: "skin", seg: 9, caps: [0.5, 0.7] }); tuft(f, top, add(top, [s * 0.02 * k, 0.07 * k, 0.02 * k]), 0.015 * k, "#d9cfb0", { tube: { mat: "leather" } });
  const F = tips.map((e) => curve([top, add(lerp(top, e, 0.5), [s * 0.025 * k, 0.045 * k, 0]), e], 4)); F.push(curve([base, lerp(base, tips[3], 0.4), tips[3]], 4)); F.slice(0, 4).forEach((l) => f.tube(l.map((q, i) => ({ at: q, rx: (0.0125 - 0.0011 * i) * k })), { c: bone, mat: "skin", seg: 6, caps: [0, 0.8] }));
  for (let g = 0; g < 4; g++) { const G = F[g].map((a, i) => { const b = F[g + 1][i], t = i / 8; return [0, 0.25, 0.5, 0.75, 1].map((u) => { const m = lerp(a, b, u), sag = g < 3 ? Math.sin(u * PI) * t * 0.13 : 0; return [m[0] - (m[0] - top[0]) * sag, m[1] - (m[1] - top[1]) * sag, m[2] - Math.sin(u * PI) * t * 0.03 * k]; }); }); f.grid(s > 0 ? G : G.map((q) => q.slice().reverse()), { c: (i, j) => shade(c, 0.82 + 0.22 * Math.abs(j - 2) / 2 + 0.05 * (i / 8)), inside: true, lining: shade(c, 0.8), thick: 0.004, mat: "skin" }); }
}));

/* ---- machines ------------------------------------------------------------------------------------- */
const WORN = (c, k = 1) => (a, t, p) => shade(c, k * (0.93 + 0.05 * Math.sin(p[0] * 41 + p[1] * 23) + 0.05 * Math.sin(p[1] * 67 + p[2] * 31))); // paint that has seen weather
/** An armored case: rings of rounded squares from the bottom up. */
export const casing = (f, rings, c, o = {}) => f.tube(rings.map(([y, rx, rz, zb, z = 0, x = 0]) => ({ at: [(o.at || [0, 0, 0])[0] + x, (o.at || [0, 0, 0])[1] + y, (o.at || [0, 0, 0])[2] + z], rx, rz, zb: zb == null ? rz : zb, n: o.n || 5, up: [0, 0, 1] })), Object.assign({ c: WORN(c), mat: "iron", seg: 24, caps: [0.12, 0.12] }, o));
const bolt = (f, at, r = 0.011, c = "#8b9095") => f.ball(at, [r * 2, r * 2, r * 1.3], c, { mat: "metal" });
const piston = (f, a, b, r = 0.013) => { f.limb(a, lerp(a, b, 0.55), r * 1.5, r * 1.5, "#2c2f34", { mat: "iron" }); f.limb(lerp(a, b, 0.5), b, r * 0.8, r * 0.8, "#b9bec3", { mat: "metal" }); };
/** A walking machine: a riveted hull on jointed legs, pistons at the joints, one lit slit in a hooded head. */
export function mech(f, o = {}) {
  f.mat = "iron"; const c = o.c || "#5c6269", d = o.d || "#3a3f47", w = o.w || 0.38, eye = o.eye || "#ff4a3a", top = o.top || 0.84, edge = shade(c, 1.35), W = w / 2;
  f.kind = "mech"; f.arms = o.arms === false ? 0 : W + 0.06; f.crown = top + 0.03; f.bone("hips", "root", [0, 0.46, 0]).bone("chest", "hips", [0, 0.52, 0]).bone("head", "chest", [0, top + 0.02, 0.02]);
  for (const [S, s] of SIDES) { const x = s * (o.stance || 0.13); f.bone("leg" + S, "hips", [x, 0.42, 0]).bone("shin" + S, "leg" + S, [x * 1.1, 0.24, 0.05]); if (f.arms) f.bone("arm" + S, "chest", [s * (W + 0.06), top - 0.08, 0]).bone("fore" + S, "arm" + S, [s * (W + 0.12), top - 0.29, 0.02]); }
  for (const [S, s] of SIDES) {
    const x = s * (o.stance || 0.13), kx = x * 1.1, fx = x * 1.15;
    f.in("leg" + S, () => { f.limb([x - s * 0.05, 0.42, 0], [x + s * 0.045, 0.42, 0], 0.062, 0.062, d); f.tube([{ at: [x, 0.43, 0.0], rx: 0.055, rz: 0.06, n: 3.4 }, { at: [x * 1.05, 0.34, 0.028], rx: 0.062, rz: 0.066, n: 3.4 }, { at: [kx, 0.25, 0.045], rx: 0.045, rz: 0.048, n: 3.4 }], { c: WORN(c, 0.92), seg: 16, caps: [0.3, 0.2] }); piston(f, [x + s * 0.02, 0.4, -0.055], [kx + s * 0.02, 0.24, -0.03]); });
    f.in("shin" + S, () => {
      f.limb([kx - 0.055, 0.24, 0.05], [kx + 0.055, 0.24, 0.05], 0.045, 0.045, d); bolt(f, [kx + s * 0.058, 0.24, 0.05], 0.016);
      casing(f, [[0.055, 0.052, 0.055, 0.05, 0.025, fx], [0.1, 0.062, 0.068, 0.058, 0.022, fx], [0.19, 0.074, 0.082, 0.066, 0.03, x * 1.12], [0.235, 0.066, 0.078, 0.045, 0.04, kx], [0.275, 0.045, 0.045, 0.01, 0.062, kx]], c, { seg: 18, edge }); f.beam([fx, 0.09, 0.094], [x * 1.12, 0.2, 0.118], 0.014, 0.012, edge);
      casing(f, [[0, 0.085, 0.16, 0.08], [0.03, 0.085, 0.155, 0.08], [0.058, 0.062, 0.085, 0.06]], d, { at: [fx, 0.002, 0.03], seg: 18, n: 4 }); for (const q of [-1, 1]) f.box([fx + q * 0.04, 0.018, 0.185], [0.055, 0.034, 0.06], shade(d, 1.2), { taper: 0.8 });
    });
    if (o.arms === false) continue;
    const sh = [s * (W + 0.06), top - 0.08, 0], el = [s * (W + 0.12), top - 0.29, 0.02], ha = [s * (W + 0.1), top - 0.46, 0.13], pad = o.pad || c;
    f.in("arm" + S, () => { f.limb(sh, el, 0.042, 0.038, d); piston(f, add(sh, [s * 0.02, -0.02, -0.05]), add(el, [s * 0.01, 0.0, -0.045]), 0.011); casing(f, [[-0.075, 0.09, 0.1, 0.1, 0, s * 0.012], [-0.02, 0.1, 0.112, 0.112], [0.045, 0.088, 0.1, 0.1, 0, -s * 0.006], [0.085, 0.05, 0.062, 0.062, 0, -s * 0.016]], pad, { at: sh, seg: 18, n: 3.2, caps: [0.05, 0.3] }); f.ring(add(sh, [s * 0.012, -0.072, 0]), 0.094, 0.0085, shade(pad, 1.35), { mat: "metal" }); f.limb([el[0] - 0.055, el[1], el[2]], [el[0] + 0.055, el[1], el[2]], 0.043, 0.043, d); bolt(f, [el[0] + s * 0.058, el[1], el[2]], 0.015); });
    if (o.fists !== false) f.in("fore" + S, () => {
      const t = norm(add(ha, el, -1)); f.tube([0, 0.3, 0.75, 1].map((k, i) => ({ at: lerp(el, ha, k), rx: [0.045, 0.068, 0.078, 0.062][i], n: 3.4 })), { c: WORN(c), seg: 16, caps: [0.3, 0.2] }); f.ring(lerp(el, ha, 0.78), 0.076, 0.009, edge, { rot: [Math.acos(clamp(t[1], -1, 1)), 0, 0], mat: "metal" });
      f.ball(ha, [0.12, 0.11, 0.12], d); for (let k = 0; k < 4; k++) { const q = [ha[0] + (k - 1.5) * 0.031, ha[1] - 0.045, ha[2] + 0.045]; f.beam(add(ha, [(k - 1.5) * 0.029, 0, 0.05]), q, 0.026, 0.034, shade(d, 1.25)).beam(q, add(q, [0, -0.028, -0.045]), 0.025, 0.03, d); } f.beam(add(ha, [-s * 0.06, 0, 0.02]), add(ha, [-s * 0.045, -0.045, 0.06]), 0.028, 0.03, shade(d, 1.25));
    });
  }
  const mid = (0.5 + top) / 2;
  f.in("hips", () => { casing(f, [[0.4, W * 0.42, 0.075], [0.45, W * 0.66, 0.1], [0.5, W * 0.6, 0.095]], d); f.limb([0, 0.48, 0], [0, 0.55, 0], W * 0.5, W * 0.5, "#24272b"); });
  f.in("chest", () => {
    casing(f, [[0.525, W * 0.66, 0.108, 0.1], [0.56, W * 0.84, 0.13, 0.118], [mid, W * 0.98, 0.14, 0.13], [top - 0.07, W, 0.137, 0.132], [top - 0.015, W * 0.88, 0.11, 0.115], [top + 0.02, W * 0.56, 0.075, 0.085]], c, { seg: 32, n: 5.5 });
    casing(f, [[-0.075, w * 0.3, 0.012, 0.02], [-0.05, w * 0.36, 0.02, 0.02], [0.05, w * 0.37, 0.02, 0.02], [0.078, w * 0.31, 0.012, 0.02]], o.plate || d, { at: [0, mid + 0.03, 0.138], seg: 24, n: 7 });
    for (const [x, y] of [[-1, 0.095], [1, 0.095], [-1, -0.075], [1, -0.075]]) bolt(f, [x * W * 0.84, mid + 0.02 + y, 0.128]); f.tube([[0.526, 0.67], [0.538, 0.7]].map(([y, k]) => ({ at: [0, y, 0], rx: W * k, rz: 0.112, zb: 0.104, n: 5 })), { c: edge, seg: 28, out: 0.004, mat: "metal" });
    f.box([0, mid + 0.02, -0.15], [w * 0.5, 0.2, 0.07], d, { taper: 0.85 }); for (const s of [-1, 1]) f.limb([s * W * 0.3, mid + 0.06, -0.17], [s * W * 0.34, top + 0.07, -0.18], 0.022, 0.026, "#26292d"); for (let k = 0; k < 3; k++) f.box([0, mid - 0.03 + k * 0.04, -0.187], [w * 0.34, 0.013, 0.008], "#17191c");
  });
  if (o.head !== false) f.in("head", () => { const hc = o.headC || c; f.limb([0, top - 0.01, 0.01], [0, top + 0.05, 0.02], 0.05, 0.05, "#24272b"); casing(f, [[0.025, 0.07, 0.075, 0.07], [0.05, 0.095, 0.094, 0.085], [0.085, 0.099, 0.09, 0.09], [0.112, 0.1, 0.098, 0.092], [0.15, 0.088, 0.09, 0.082], [0.178, 0.052, 0.056, 0.05]], hc, { at: [0, top, 0.025], seg: 22, n: 3.6, caps: [0.1, 0.25] }); f.box([0, top + 0.098, 0.106], [0.142, 0.042, 0.022], "#121315").box([0, top + 0.098, 0.116], [0.118, 0.02, 0.01], eye, { look: "glow" }); f.beam([-0.078, top + 0.127, 0.112], [0.078, top + 0.127, 0.112], 0.02, 0.036, shade(hc, 1.25)); for (const s of [-1, 1]) f.limb([s * 0.092, top + 0.09, 0.02], [s * 0.112, top + 0.09, 0.02], 0.03, 0.026, d); });
  f.tag = null;
}
