/* The modelling clay: collects parts into one skinned mesh for each kind of light (solid, glow, glass).
   Every point carries its color, what it's made of (MATS: skin, cloth, leather, metal...) and up to two
   bones, so elbows, knees and hems bend softly. people3d.js and gear3d.js build characters with it;
   figures3d.js builds the beasts and machines.

   tube() is the main tool: rings along a line, joined into a smooth surface. Clothes and armor are tubes
   made from the body's own rings, a little further out, so they fit whoever wears them. */
import * as T from "./vendor/three-188-2.js?v=216";

/** What a part is made of; surface3d.js knows how each one takes the light. */
export const MATS = { clay: 0, skin: 1, cloth: 2, leather: 3, metal: 4, wood: 5, hair: 6, eye: 7, fur: 8, iron: 9 };
const UP = new T.Vector3(0, 1, 0);
function sphere(w, h) { const g = new T.BufferGeometry(), p = [], i = []; for (let y = 0; y <= h; y++) for (let x = 0; x < w; x++) { const a = Math.PI * y / h, b = Math.PI * 2 * x / w; p.push(Math.sin(a) * Math.sin(b) / 2, Math.cos(a) / 2, Math.sin(a) * Math.cos(b) / 2); if (y < h) { const q = (x + 1) % w, c = y * w; i.push(c + x, c + w + x, c + w + q, c + x, c + w + q, c + q); } } g.setIndex(i); g.setAttribute("position", new T.Float32BufferAttribute(p, 3)); g.setAttribute("normal", new T.Float32BufferAttribute(p.map((v) => v * 2), 3)); return g; }
export const lerp = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
export const flip = ([x, y, z]) => [-x, y, z];
export const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k);
export const sub = (a, b) => a.map((v, i) => v - b[i]);
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const norm = (d) => { const l = len(d) || 1; return d.map((v) => v / l); };
export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const ease = (a, b, v) => { const k = clamp((v - a) / (b - a)); return k * k * (3 - 2 * k); };
const tints = new Map();
export const rgb = (c) => { if (Array.isArray(c)) return c; let v = tints.get(c); if (!v) { const q = new T.Color(c); tints.set(c, v = [q.r, q.g, q.b]); } return v; };
export const blend = (a, b, k) => lerp(rgb(a), rgb(b), k);
/** lighter (k over 1) or darker */
export const shade = (c, k) => rgb(c).map((v) => Math.min(1, v * k));
/** steady made-up numbers: the same seed always gives the same row */
export function dice(seed) { let s = (seed * 2654435761) >>> 0 || 7; return (a = 0, b = 1) => { s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x6d2b79f5 | 0; return a + (((s ^ (s >>> 13)) >>> 0) / 4294967296) * (b - a); }; }
/** a value between keys [[x, v...], ...], on a smooth curve through them */
export function along(keys, x) {
  let i = 0; while (i < keys.length - 2 && x > keys[i + 1][0]) i++;
  const a = keys[Math.max(0, i - 1)], b = keys[i], c = keys[i + 1], d = keys[Math.min(keys.length - 1, i + 2)], h = c[0] - b[0] || 1, t = clamp((x - b[0]) / h), t2 = t * t, t3 = t2 * t;
  return b.slice(1).map((v, n) => { const w = c[n + 1], m0 = (w - a[n + 1]) / (c[0] - a[0] || 1) * h, m1 = (d[n + 1] - v) / (d[0] - b[0] || 1) * h; return (2 * t3 - 3 * t2 + 1) * v + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * w + (t3 - t2) * m1; });
}
/** a smooth line through points, n steps for each piece */
export function curve(pts, n = 4) { const keys = pts.map((p, i) => [i, ...p]), out = []; for (let i = 0; i <= (pts.length - 1) * n; i++) out.push(along(keys, i / n)); return out; }

/** The same points with far fewer triangles, for when the figure is small on the screen: points closer together than
 *  a couple of pixels, facing the same way, become one. */
function coarse(g, cell) {
  const p = g.getAttribute("position").array, n = g.getAttribute("normal").array, m = g.getAttribute("aMat").array, from = g.index.array, seen = new Map(), to = new Uint32Array(m.length), out = [], N = 4096;
  for (let i = 0; i < m.length; i++) { const a = i * 3, x = Math.abs(n[a]), y = Math.abs(n[a + 1]), z = Math.abs(n[a + 2]), way = x > y && x > z ? (n[a] > 0 ? 0 : 1) : y > z ? (n[a + 1] > 0 ? 2 : 3) : n[a + 2] > 0 ? 4 : 5, k = (((Math.round(p[a] / cell) + 200) * N + Math.round(p[a + 1] / cell) + 200) * N + Math.round(p[a + 2] / cell) + 200) * 64 + way * 10 + Math.min(9, m[i]), had = seen.get(k); if (had === undefined) seen.set(k, to[i] = i); else to[i] = had; }
  for (let i = 0; i < from.length; i += 3) { const a = to[from[i]], b = to[from[i + 1]], c = to[from[i + 2]]; if (a !== b && b !== c && a !== c) out.push(a, b, c); }
  const f = new T.BufferGeometry(); for (const [k, v] of Object.entries(g.attributes)) f.setAttribute(k, v); f.setIndex(out); return f;
}
export class Clay {
  constructor(small) { this.small = small; this.out = {}; this.box3 = [[9, 9, 9], [-9, -9, -9]]; this.k = 1; this.kind = "blob"; this.bones = [{ name: "root", parent: -1, at: [0, 0, 0] }]; this.tag = null; this.mat = "clay"; }
  bone(name, parent, at) { this.bones.push({ name, parent: this.index(parent), at: at.map((v) => v * this.k) }); return this; }
  index(name) { return Math.max(0, this.bones.findIndex((b) => b.name === name)); }
  has(name) { return this.bones.some((b) => b.name === name); }
  /** everything fn makes belongs to this bone */
  in(name, fn) { const was = this.tag; this.tag = name; fn(); this.tag = was; return this; }
  /** something held at h: it goes with the hand it's in */
  hold(what, h, fn) {
    if (!this.hands || this.tag) { fn(); return this; }
    const d = (a) => Math.hypot(a[0] - h[0], a[1] - h[1], a[2] - h[2]), r = d(this.hands.R), l = d(this.hands.L);
    if (Math.min(r, l) > 0.2) { fn(); return this; }
    if (r <= l && !this.weapon) this.weapon = what;
    return this.in(r <= l || this.two ? "handR" : "handL", fn);
  }
  /** the bone for a part a model added itself, by where its middle is */
  guess(c, wide) {
    if (this.kind === "person") {
      const near = (h) => Math.hypot(c[0] - h[0], c[1] - h[1], c[2] - h[2]) < 0.17;
      if (this.hands && near(this.hands.R)) return "handR";
      if (this.hands && near(this.hands.L)) return this.two ? "handR" : "handL";
      if (c[1] > 0.89 && Math.abs(c[0]) < 0.22) return "head";
      if (c[1] < 0.42) return this.legs && wide < 0.26 && Math.abs(c[0]) > 0.04 && Math.abs(c[0]) < 0.24 ? (c[1] < 0.25 ? "shin" : "leg") + (c[0] < 0 ? "R" : "L") : "hips";
      return c[1] < 0.55 ? "hips" : "chest";
    }
    if (this.kind === "mech") {
      if (this.arms && Math.abs(c[0]) > this.arms - 0.04 && c[1] < 0.86 && c[1] > 0.02) return "fore" + (c[0] < 0 ? "R" : "L");
      if (c[1] > this.crown && Math.abs(c[0]) < 0.16) return "head";
      return c[1] < 0.4 ? (Math.abs(c[0]) > 0.05 ? (c[1] < 0.22 ? "shin" : "leg") + (c[0] < 0 ? "R" : "L") : "hips") : "chest";
    }
    if (this.kind === "beast") return c[2] > this.neck ? "head" : "body";
    return "root";
  }
  pile(look) { return this.out[look || "solid"] = this.out[look || "solid"] || { p: [], n: [], c: [], m: [], b: [], w: [], i: [] }; }
  /** one point; w: a bone's name, or [bone, other bone, how much of the other] */
  point(o, p, n, c, m, w) {
    const k = this.k; o.p.push(p[0] * k, p[1] * k, p[2] * k); o.n.push(n[0], n[1], n[2]); o.c.push(c[0], c[1], c[2]); o.m.push(m);
    if (Array.isArray(w)) { o.b.push(this.index(w[0]), this.index(w[1])); o.w.push(w[2]); } else { const b = typeof w === "number" ? w : this.index(w); o.b.push(b, b); o.w.push(0); }
    for (let a = 0; a < 3; a++) { const v = p[a] * k; if (v < this.box3[0][a]) this.box3[0][a] = v; if (v > this.box3[1][a]) this.box3[1][a] = v; }
  }
  put(geo, at, size, q, color, look, mat) {
    const o = this.pile(look), pos = geo.getAttribute("position"), nor = geo.getAttribute("normal"), idx = geo.index, from = o.p.length / 3;
    const v = new T.Vector3(), w = new T.Vector3(), c = rgb(color), n = pos.count, lo = [9, 9, 9], hi = [-9, -9, -9], pts = [], ns = [];
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, i).multiply(size).applyQuaternion(q).add(at); w.fromBufferAttribute(nor, i).divide(size).normalize().applyQuaternion(q);
      const p = [v.x, v.y, v.z]; pts.push(p); ns.push([w.x, w.y, w.z]); p.forEach((a, m) => { lo[m] = Math.min(lo[m], a); hi[m] = Math.max(hi[m], a); });
    }
    const b = this.index(this.tag || this.guess(lo.map((a, i) => (a + hi[i]) / 2), hi[0] - lo[0])), m = MATS[mat || this.mat] || 0;
    for (let i = 0; i < n; i++) this.point(o, pts[i], ns[i], c, m, b);
    if (idx) for (let i = 0; i < idx.count; i++) o.i.push(from + idx.getX(i)); else for (let i = 0; i < n; i++) o.i.push(from + i);
    geo.dispose();
  }
  turn(rot) { return new T.Quaternion().setFromEuler(new T.Euler(...(rot || [0, 0, 0]))); }
  along(a, b) { const d = new T.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = d.length() || 0.001; return [new T.Quaternion().setFromUnitVectors(UP, d.divideScalar(len)), len, new T.Vector3(...lerp(a, b, 0.5))]; }
  /** a rounded lump */
  ball(at, size, c, o = {}) { const s = typeof size === "number" ? [size, size, size] : size, big = Math.max(...s) > 0.05; this.put(sphere(this.small || !big ? 8 : 14, this.small || !big ? 6 : 10), new T.Vector3(...at), new T.Vector3(...s), this.turn(o.rot), c, o.look, o.mat); return this; }
  /** a block; taper narrows (or widens) its top */
  box(at, size, c, o = {}) {
    const g = new T.BoxGeometry(1, 1, 1);
    if (o.taper) { const p = g.getAttribute("position"); for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * o.taper, p.getY(i), p.getZ(i) * o.taper); g.computeVertexNormals(); }
    this.put(g, new T.Vector3(...at), new T.Vector3(...size), this.turn(o.rot), c, o.look, o.mat); return this;
  }
  /** a round bar from a to b, r1 thick at a and r2 at b; flat squashes it front to back */
  limb(a, b, r1, r2, c, o = {}) { const [q, len, mid] = this.along(a, b); this.put(new T.CylinderGeometry(r2, r1, 1, o.sides || (this.small || Math.max(r1, r2) < 0.02 ? 7 : 12)), mid, new T.Vector3(1, len, o.flat || 1), q, c, o.look, o.mat); return this; }
  spike(a, b, r, c, o) { return this.limb(a, b, r, 0.001, c, o); }
  /** a square bar from a to b */
  beam(a, b, w, h, c, o = {}) { const [q, len, mid] = this.along(a, b); this.put(new T.BoxGeometry(1, 1, 1), mid, new T.Vector3(w, len, h), q, c, o.look, o.mat); return this; }
  /** a rope through several points */
  path(pts, r1, r2, c, o) { this.ball(pts[0], r1 * 2, c, o); pts.slice(1).forEach((b, i) => { const n = pts.length - 1, ra = r1 + (r2 - r1) * i / n, rb = r1 + (r2 - r1) * (i + 1) / n; this.limb(pts[i], b, ra, rb, c, o); this.ball(b, rb * 2, c, o); }); return this; }
  ring(at, r, thick, c, o = {}) { this.put(new T.TorusGeometry(r, thick, 6, this.small ? 12 : 20), new T.Vector3(...at), new T.Vector3(1, 1, 1), this.turn(o.rot || [Math.PI / 2, 0, 0]), c, o.look, o.mat); return this; }
  /** thin skin or cloth between points (wings), seen from both sides */
  skin(pts, c, o = {}) {
    const p = []; for (let i = 1; i < pts.length - 1; i++) p.push(...pts[0], ...pts[i], ...pts[i + 1], ...pts[0], ...pts[i + 1], ...pts[i]);
    const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(p, 3)); g.computeVertexNormals();
    this.put(g, new T.Vector3(), new T.Vector3(1, 1, 1), new T.Quaternion(), c, o.look, o.mat); return this;
  }
  /** the same thing on both sides: fn(side, m) where m mirrors a point */
  both(fn) { for (const s of [-1, 1]) fn(s, (p) => (s < 0 ? p : flip(p))); return this; }

  /** A sheet of points G[row][col], smooth all over. o.wrap joins the last column to the first; o.thick gives it an
   *  edge (o.edge its color); o.inside shows the back too. c: a color, or (row, col, point) => color; w: the same for bones. */
  grid(G, o = {}) {
    const R = G.length, C = G[0].length, wrap = !!o.wrap, pile = this.pile(o.look), m = MATS[o.mat || this.mat] || 0, col = typeof o.c === "function" ? o.c : () => o.c, tag = this.tag || "root", bone = typeof o.w === "function" ? o.w : () => o.w || tag;
    const N = G.map((r) => r.map(() => [0, 0, 0])), cc = wrap ? C : C - 1;
    const face = (a, b, c) => { const n = cross(sub(b[0], a[0]), sub(c[0], a[0])); for (const v of [a, b, c]) { v[1][0] += n[0]; v[1][1] += n[1]; v[1][2] += n[2]; } };
    for (let i = 0; i < R - 1; i++) for (let j = 0; j < cc; j++) { const q = (j + 1) % C, a = [G[i][j], N[i][j]], b = [G[i][q], N[i][q]], c = [G[i + 1][j], N[i + 1][j]], d = [G[i + 1][q], N[i + 1][q]]; face(a, b, d); face(a, d, c); }
    for (const e of [0, R - 1]) if (o.point && len(sub(G[e][0], G[e][C >> 1])) < 1e-5) { const s = [0, 0, 0]; N[e].forEach((n) => { s[0] += n[0]; s[1] += n[1]; s[2] += n[2]; }); N[e] = N[e].map(() => s.slice()); } // rings that close to one point
    for (const r of N) for (let j = 0; j < C; j++) r[j] = norm(r[j]);
    if (o.n) N.forEach((r, i) => r.forEach((n, j) => { r[j] = o.n(i, j, G[i][j], n); })); // light it as if it faced another way
    const lay = (back, d) => { const from = pile.p.length / 3; for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) { const p = G[i][j], n = N[i][j]; this.point(pile, d ? add(p, n, -d) : p, back ? n.map((v) => -v) : n, rgb(back ? o.lining || shade(col(i, j, p), 0.55) : col(i, j, p)), m, bone(i, j, p)); }
      for (let i = 0; i < R - 1; i++) for (let j = 0; j < cc; j++) { const q = (j + 1) % C, a = from + i * C + j, b = from + i * C + q, c = a + C, e = b + C; if (back) pile.i.push(a, e, b, a, c, e); else pile.i.push(a, b, e, a, e, c); } };
    lay(false, 0); if (o.inside) lay(true, o.thick || 0.002);
    if (o.thick) { // the cut edge, all the way round
      const line = (cells) => { const from = pile.p.length / 3; cells.forEach(([i, j], k) => { const p = G[i][j], n = N[i][j], [pi, pj] = cells[Math.max(0, k - 1)], [ni, nj] = cells[Math.min(cells.length - 1, k + 1)], side = norm(cross(sub(G[ni][nj], G[pi][pj]), n)), c = rgb(o.edge || shade(col(i, j, p), 1.15)); for (const d of [0, -o.thick]) this.point(pile, add(p, n, d), norm(add(side, n, d ? -0.2 : 0.5)), c, m, bone(i, j, p)); if (k) { const a = from + k * 2 - 2; pile.i.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); } }); };
      const J = [...Array(C).keys()], I = [...Array(R).keys()]; if (wrap) J.push(0);
      line(J.map((j) => [0, j])); line(J.slice().reverse().map((j) => [R - 1, j])); if (!wrap) { line(I.slice().reverse().map((i) => [i, 0])); line(I.map((i) => [i, C - 1])); }
    }
    return this;
  }
  /** Rings joined up. ring: { at, rx, rz, zb: depth at the back, n: how square, up: which way is its front }.
   *  o: seg points round; from, to: only part of the way round (0 is the front, positive toward +x);
   *  out: push it outward; fold(angle, row, t) => more outward; caps: [start, end] close with a rounded end;
   *  c: color or (angle, t, point) => color; w: bone or (row, t, angle) => bone. */
  tube(rings, o = {}) {
    const n = rings.length, full = o.from == null, seg = o.seg || (this.small ? 8 : 14), a0 = full ? 0 : o.from, a1 = full ? Math.PI * 2 : o.to, cols = full ? seg : seg + 1, G = [], ang = [], T0 = [];
    for (let j = 0; j < cols; j++) ang.push(a0 + (a1 - a0) * j / seg);
    rings.forEach((r, i) => {
      const t = norm(sub(rings[Math.min(n - 1, i + 1)].at, rings[Math.max(0, i - 1)].at)); let u = r.up || o.up || [0, 0, 1], d = dot(u, t); if (Math.abs(d) > 0.97) { u = [0, 1, 0]; d = dot(u, t); } u = norm(add(u, t, -d)); const v = cross(t, u); T0.push(t);
      G.push(ang.map((a, j) => { const c = Math.cos(a), s = Math.sin(a), e = r.n || 2, q = e === 2 ? 1 : Math.pow(Math.pow(Math.abs(c), e) + Math.pow(Math.abs(s), e), -1 / e), more = (o.out || 0) + (o.fold ? o.fold(a, i, i / (n - 1)) : 0), z = (c < 0 && r.zb != null ? r.zb : r.rz != null ? r.rz : r.rx) + more, x = r.rx + more; return add(add(r.at, u, c * q * z), v, s * q * x); }));
    });
    const caps = o.caps === true ? [1, 1] : o.caps || [0, 0], row = (i) => i;
    const end = (e, at) => { // a rounded end: two smaller rings and a point
      const g = G[e ? G.length - 1 : 0], c = g.reduce((s, p) => add(s, p, 1 / g.length), [0, 0, 0]), t = T0[e ? n - 1 : 0], r = len(sub(g[0], c)), k = at === true ? 1 : at; const made = [[0.72, 0.5], [0, 0.72]].map(([w, h]) => g.map((p) => add(lerp(c, p, w), t, (e ? 1 : -1) * r * h * k)));
      if (e) G.push(...made); else G.unshift(...made.reverse());
    };
    if (caps[0]) end(0, caps[0]); if (caps[1]) end(1, caps[1]);
    const shift = caps[0] ? 2 : 0, at = (i) => clamp(i - shift, 0, n - 1);
    const cf = typeof o.c === "function" ? (i, j, p) => o.c(ang[j], at(i) / (n - 1), p) : o.c, wf = typeof o.w === "function" ? (i, j) => o.w(at(i), at(i) / (n - 1), ang[j]) : o.w;
    return this.grid(G, { wrap: full, point: !!(caps[0] || caps[1]), c: cf, w: wf, mat: o.mat, look: o.look, thick: o.thick, edge: o.edge, inside: o.inside, lining: o.lining });
  }
  /** A flat shape cut from a plate: pts are [across, up] from `at`, along the directions X and Y. The rim is thinner
   *  than the middle (bevel 1: a sharp edge), and edge is its color. */
  slab(pts, o) {
    const X = norm(o.x), Y = norm(o.y), Z = norm(cross(X, Y)), t = (o.thick || 0.02) / 2, thin = t * (1 - (o.bevel == null ? 0.4 : o.bevel)), k = o.inset || 0.72, pile = this.pile(o.look), m = MATS[o.mat || this.mat] || 0, bone = o.w || this.tag || "root";
    let mid = o.mid; if (!mid) { mid = [0, 0]; for (const p of pts) { mid[0] += p[0] / pts.length; mid[1] += p[1] / pts.length; } }
    const spot = (p, z) => add(add(add(o.at, X, p[0]), Y, p[1]), Z, z), inn = pts.map((p) => [mid[0] + (p[0] - mid[0]) * k, mid[1] + (p[1] - mid[1]) * k]);
    let area = 0; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; area += p[0] * q[1] - q[0] * p[1]; }); const ccw = area > 0;
    const tri = (a, b, c, col) => { let n = norm(cross(sub(b, a), sub(c, a))); const f = pile.p.length / 3; for (const p of [a, b, c]) this.point(pile, p, n, rgb(col), m, bone); pile.i.push(f, f + 1, f + 2); };
    for (const s of [1, -1]) pts.forEach((p, i) => {
      const j = (i + 1) % pts.length, q = pts[j], A = spot(inn[i], s * t), B = spot(inn[j], s * t), a = spot(p, s * thin), b = spot(q, s * thin), M = spot(mid, s * t), fwd = (s > 0) === ccw;
      const T3 = (x, y, z, c) => (fwd ? tri(x, y, z, c) : tri(x, z, y, c)); T3(M, A, B, o.c); T3(A, a, b, o.edge || o.c); T3(A, b, B, o.edge || o.c);
      if (s > 0 && thin > 0.0005) { const d = spot(p, -thin), e = spot(q, -thin); T3(a, d, e, o.edge || o.c); T3(a, e, b, o.edge || o.c); }
    });
    return this;
  }
  /** a soft-cornered block: pouches, buckles, packs. y and z: its up and front */
  pad(at, size, c, o = {}) {
    const Y = norm(o.y || [0, 1, 0]), h = size[1] / 2, r = Math.min(size[0], size[2], size[1]) * 0.25;
    return this.tube([[-h, 0.72], [-h + r * 0.5, 0.95], [-h + r * 1.6, 1], [h - r * 1.6, 1], [h - r * 0.5, 0.95], [h, 0.72]].map(([y, k]) => ({ at: add(at, Y, y), rx: size[0] / 2 * k, rz: size[2] / 2 * k, n: o.n || 4, up: o.z })), Object.assign({ c, seg: 12, caps: [0.12, 0.12] }, o));
  }
  /** The finished shape: a geometry for each kind of light, and how much room it takes. */
  finish() {
    const geos = {};
    for (const [look, o] of Object.entries(this.out)) {
      const n = o.p.length / 3, idx = new Uint16Array(n * 4), wt = new Float32Array(n * 4), g = geos[look] = new T.BufferGeometry();
      for (let i = 0; i < n; i++) { idx[i * 4] = o.b[i * 2]; idx[i * 4 + 1] = o.b[i * 2 + 1]; wt[i * 4] = 1 - o.w[i]; wt[i * 4 + 1] = o.w[i]; }
      g.setIndex(new T.Uint16BufferAttribute(o.i, 1));
      g.setAttribute("skinIndex", new T.Uint16BufferAttribute(idx, 4)); g.setAttribute("skinWeight", new T.Float32BufferAttribute(wt, 4)); g.setAttribute("aMat", new T.Float32BufferAttribute(o.m, 1));
      g.setAttribute("position", new T.Float32BufferAttribute(o.p, 3)); g.setAttribute("normal", new T.Float32BufferAttribute(o.n, 3)); g.setAttribute("color", new T.Float32BufferAttribute(o.c, 3));
    }
    const [lo, hi] = this.box3;
    const far = {}; for (const [look, g] of Object.entries(geos)) far[look] = coarse(g, 0.019 * Math.max(0.5, this.k));
    return { geos, far, lo, hi, top: hi[1], rig: { kind: this.kind, bones: this.bones, two: !!this.two, gun: !!this.gun, weapon: this.weapon || null, feet: this.feet || null, manner: this.manner || null, blink: this.blink || 0, robe: !!this.robe } };
  }
}
