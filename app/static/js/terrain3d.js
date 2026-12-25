/* The lay of the land on the 3D map: which squares are sunk or raised, the ground's mesh with real cliffs
   between them, and the water and lava that fill it. Heights are in squares (1 = 5 ft); 0 is the table. */
import * as T from "./vendor/three-188-2.js?v=213";

// cut: straight sides  slope: the ground dips smoothly inside the square  fill: what lies on top  ft: what the ruler says
export const HEIGHTS = {
  pit: { h: -0.75, ft: -10, cut: true }, shaft: { h: -2.6, cut: true, deep: true }, breach: { h: -0.6, cut: true }, void: { h: -1.6, cut: true, deep: true },
  trench: { h: -0.42, ft: -5, slope: 0.3 }, crater: { h: -0.3, slope: 0.5 },
  water: { h: -0.34, slope: 0.34, fill: "water", at: -0.07 }, lava: { h: -0.3, slope: 0.22, fill: "lava", at: -0.02 },
  stairs: { h: -0.45, ft: -5, cut: true }, dais: { h: 0.16, cut: true }, platform: { h: 0.5, ft: 5, cut: true }, ramp: { h: 0.25, ramp: true }, railing: { h: 0.5, ft: 5, cut: true },
};
const WAYS = [[0, 1], [0, -1], [1, 0], [-1, 0]];

export class Land {
  constructor(m) {
    this.m = m; this.kind = m.terrain || {}; this.any = false; this.levels = [0];
    for (const k of new Set(Object.values(this.kind))) if (HEIGHTS[k]) { this.any = true; this.levels.push(HEIGHTS[k].h); }
    this.levels = [...new Set(this.levels)].sort((a, b) => b - a);
  }
  at(x, y) { return this.kind[x + "," + y]; }
  /** Which way a ramp climbs: from the floor toward the platform beside it. */
  up(x, y) { return WAYS.find(([a, b]) => ["platform", "railing"].includes(this.at(x + a, y + b)) ) || WAYS.find(([a, b]) => this.at(x + a, y + b) === "dais") || [0, -1]; }
  /** The way into a stairwell: from a side that isn't a wall. */
  into(x, y) { const open = (a, b) => { const k = this.at(x + a, y + b); return k && !/wall|bulkhead|hull|rock|stairs/.test(k); }; return WAYS.find(([a, b]) => open(a, b)) || [0, 1]; }
  /** How high the ground is at a spot. */
  height(x, z) {
    if (!this.any) return 0;
    const cx = Math.floor(x), cz = Math.floor(z), k = this.at(cx, cz), H = HEIGHTS[k]; if (!H) return 0;
    const u = x - cx, v = z - cz;
    if (H.ramp) { const [a, b] = this.up(cx, cz), top = HEIGHTS[this.at(cx + a, cz + b)]; return (top ? top.h : 0.5) * (a ? (a > 0 ? u : 1 - u) : b > 0 ? v : 1 - v); }
    if (k === "stairs") { const [a, b] = this.into(cx, cz), q = a ? (a > 0 ? 1 - u : u) : b > 0 ? 1 - v : v; return -0.9 * Math.min(1, Math.ceil(q * 5) / 5); }
    if (H.cut) return H.h;
    const same = (a, b) => { const o = this.at(cx + a, cz + b); return o === k || (HEIGHTS[o] && HEIGHTS[o].fill && H.fill); }; let e = 9;
    for (const [a, b] of WAYS) if (!same(a, b)) e = Math.min(e, a ? (a > 0 ? 1 - u : u) : b > 0 ? 1 - v : v);
    for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) if (!same(a, b) && same(a, 0) && same(0, b)) e = Math.min(e, Math.hypot(a > 0 ? 1 - u : u, b > 0 ? 1 - v : v));
    const s = Math.min(1, e / H.slope); return H.h * s * s * (3 - 2 * s);
  }
  /** Where a piece of this size stands: the ground under its middle. */
  stand(x, y, size) { return this.any ? this.height(x + size / 2, y + size / 2) : 0; }
  /** Feet above or below the table, for the ruler. */
feet(x, y) { const H = HEIGHTS[this.at(Math.floor(x), Math.floor(y))]; return H && H.ft ? H.ft * ((this.m.scale_value || 5) / 5) : 0; }
  fluid(x, z) { const H = HEIGHTS[this.at(Math.floor(x), Math.floor(z))]; return H && H.fill ? H : null; }
  /** Follow a line of sight down to the ground: the highest level it really meets. */
  meet(ray, plane, out) {
    for (const h of this.levels) {
      plane.constant = -h; if (!ray.intersectPlane(plane, out)) continue;
      const g = this.height(out.x, out.z); if (Math.abs(g - h) < 0.02) { plane.constant = 0; return out; }
      const k = HEIGHTS[this.at(Math.floor(out.x), Math.floor(out.z))];
      if (k && !k.cut && g > h - 0.02 && g < h + 0.6) { // a slope: close in on it
        for (let i = 0; i < 6; i++) { plane.constant = -this.height(out.x, out.z); if (!ray.intersectPlane(plane, out)) break; }
        plane.constant = 0; return out;
      }
    }
    plane.constant = 0; return ray.intersectPlane(plane, out);
  }
  /** The ground as a mesh. uv: a spot's place in the floor picture. Returns { ground, sides, water, lava }. */
  build(uv, lit) {
    const m = this.m, G = { p: [], u: [], g: [] }, S = { p: [], c: [] }, F = { water: [], lava: [] }, col = new T.Color();
    const quad = (o, a, b, c, d) => { o.p.push(...a, ...b, ...c, ...a, ...c, ...d); };
    const run = (x0, x1, y) => { quad(G, [x0, 0, y], [x0, 0, y + 1], [x1, 0, y + 1], [x1, 0, y]); for (const [a, b] of [[x0, y], [x0, y + 1], [x1, y + 1], [x0, y], [x1, y + 1], [x1, y]]) { G.u.push(...uv(a, b)); G.g.push(a / m.cols, 1 - b / m.rows); } };
    for (let y = 0; y < m.rows; y++) {
      let from = 0;
      for (let x = 0; x <= m.cols; x++) {
        const k = x < m.cols ? this.at(x, y) : null, H = x < m.cols ? HEIGHTS[k] : null;
        if (x === m.cols || H) { if (x > from) run(from, x, y); from = x + 1; }
        if (!H) continue;
        const n = H.cut && k !== "stairs" ? 1 : H.ramp ? 2 : 5, e = 1e-4, hh = (i, j) => (k === "stairs" ? -0.9 : this.height(x + Math.min(1 - e, Math.max(e, i / n)), y + Math.min(1 - e, Math.max(e, j / n))));
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
          const P = (a, b) => [x + a / n, hh(a, b), y + b / n]; quad(G, P(i, j), P(i, j + 1), P(i + 1, j + 1), P(i + 1, j));
          for (const [a, b] of [[i, j], [i, j + 1], [i + 1, j + 1], [i, j], [i + 1, j + 1], [i + 1, j]]) { G.u.push(...uv(x + a / n, y + b / n)); G.g.push((x + a / n) / m.cols, 1 - (y + b / n) / m.rows); }
        }
        if (H.fill) { F[H.fill].push(...[[x, y], [x, y + 1], [x + 1, y + 1], [x, y], [x + 1, y + 1], [x + 1, y]].flatMap(([a, b]) => [a, H.at, b])); }
      }
    }
    // the straight sides, wherever two squares meet at different heights
    const edge = (x, y, u, v) => { const k = this.at(x, y), H = HEIGHTS[k]; return !H ? 0 : k === "stairs" ? -0.9 : H.cut ? H.h : H.ramp ? this.height(x + u, y + v) : 0; };
    const E = 1e-3, side = (x, y, a, b, ends) => {
      const mine = ends.map(([u, v]) => edge(x, y, u, v)), other = ends.map(([u, v]) => { const ix = x + a, iy = y + b; return ix < 0 || iy < 0 || ix >= m.cols || iy >= m.rows ? 0 : edge(ix, iy, a ? 1 - u : u, b ? 1 - v : v); });
      if (mine.every((h, i) => h <= other[i] + 0.01)) return; // the higher square draws it
      const [p, q] = ends.map(([u, v]) => [x + Math.round(u), y + Math.round(v)]), kind = this.at(x, y), low = this.at(x + a, y + b), made = /platform|railing|ramp|dais/.test(kind || ""), steel = /void|shaft|breach/.test(low || "") || /metal|deck|grate|catwalk|hull/.test(kind || "");
      quad(S, [p[0], mine[0], p[1]], [p[0], other[0], p[1]], [q[0], other[1], q[1]], [q[0], mine[1], q[1]]);
      col.set(kind === "dais" ? "#7a3036" : made ? "#8d857a" : steel ? "#4f565f" : low === "pit" || low === "stairs" ? "#5b5046" : "#6f5a40").multiplyScalar(lit(x, y));
      const fade = (h) => Math.max(0.12, 1 + Math.min(0, h) * 0.42); for (const h of [mine[0], other[0], other[1], mine[0], other[1], mine[1]]) S.c.push(col.r * fade(h), col.g * fade(h), col.b * fade(h));
    };
    if (this.any) for (let y = -1; y <= m.rows; y++) for (let x = -1; x <= m.cols; x++) {
      if (!HEIGHTS[this.at(x, y)] && !WAYS.some(([a, b]) => HEIGHTS[this.at(x + a, y + b)])) continue;
      side(x, y, 0, 1, [[E, 1 - E], [1 - E, 1 - E]]); side(x, y, 0, -1, [[1 - E, E], [E, E]]); side(x, y, 1, 0, [[1 - E, 1 - E], [1 - E, E]]); side(x, y, -1, 0, [[E, E], [E, 1 - E]]);
    }
    const geo = (p, extra) => { if (!p.length) return null; const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(p, 3)); for (const [n, a, k] of extra || []) g.setAttribute(n, new T.Float32BufferAttribute(a, k)); g.computeVertexNormals(); return g; };
    return { ground: geo(G.p, [["uv", G.u, 2]]), sheet: geo(G.p.slice(), [["uv", G.g, 2]]), sides: geo(S.p, [["color", S.c, 3]]), water: geo(F.water), lava: geo(F.lava) };
  }
}
