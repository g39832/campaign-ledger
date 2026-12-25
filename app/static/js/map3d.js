/* The battle map as a 3D tabletop. It sits under MapView (mapview.js) and only changes how things are
   drawn and which square is under the pointer, so every tool works the same in 2D and 3D.

   It gets the same data as the 2D map. What a player isn't allowed to see never reached this device,
   so turning the camera can't show it.

   The floor is the 2D map's own picture laid flat. Walls rise from the marked squares, and MODELS
   builds the doors, furniture, trees and machines out of simple shapes. One square is 1 unit; y is up.
   Enemies are miniatures sculpted in figures3d.js; heroes stand as their pictures. */
import * as T from "./vendor/three-188.js";

const TERRAIN = window.MapView.TERRAIN;
const WALL_H = 0.8;
const WALLS = new Set(["wall", "bulkhead", "concretewall", "hull", "sealed", "panel", "redlight", "camera", "viewport", "beacon"]);
const DOORS = new Set(["door", "blastdoor", "silodoor", "hatch", "airlock", "forcefield"]);
// several squares side by side make one big model
const JOINED = new Set(["table", "missile", "tent", "reactor", "fueltank", "engine", "gallows", "helm", "bunk", "berth", "barricade"]);
const FLAT_TOKENS = new Set(["trap", "marker", "object"]);
const FLAT_FX = new Set(["float", "word"]); // drawn on the glass instead of on the table
const isDown = (t) => t.status === "dead" || t.status === "defeated" || t.health === "down";

/* Models: (w, d, rnd) -> parts. A part is [shape, x, y, z, width, height, depth, color, look, turn],
   measured from the middle of the squares it covers, with y at the part's own middle. */
const box = (x, y, z, w, h, d, c, look, turn) => ["box", x, y, z, w, h, d, c, look, turn];
const cyl = (x, y, z, w, h, c, look) => ["cyl", x, y, z, w, h, w, c, look];
const cone = (x, y, z, w, h, c) => ["cone", x, y, z, w, h, w, c];
const ball = (x, y, z, w, h, c, look) => ["ball", x, y, z, w, h, w, c, look];
const MODELS = {
  tree: (w, d, r) => { const s = 0.85 + r() * 0.35, g = ["#4d7338", "#587f3d", "#456a35"][Math.floor(r() * 3)];
    return [cyl(0, 0.2, 0, 0.16, 0.4, "#5d432b"), ball(0, 0.68 * s, 0, 0.88 * s, 0.72 * s, g), ball((r() - 0.5) * 0.3, 1.02 * s, (r() - 0.5) * 0.3, 0.55 * s, 0.5 * s, g)]; },
  foliage: (w, d, r) => [0, 1, 2].map(() => ball((r() - 0.5) * 0.5, 0.13, (r() - 0.5) * 0.5, 0.36 + r() * 0.16, 0.3, "#5f7d45")),
  rubble: (w, d, r) => [0, 1, 2, 3].map(() => ball((r() - 0.5) * 0.65, 0.07, (r() - 0.5) * 0.65, 0.16 + r() * 0.18, 0.17, "#857b6d")),
  rock: (w, d, r) => [ball(0, 0.28, 0, 1.08, 0.85, "#6b6156"), ball((r() - 0.5) * 0.4, 0.5, (r() - 0.5) * 0.4, 0.6, 0.55, "#776c60")],
  table: (w, d) => [box(0, 0.36, 0, w - 0.14, 0.07, d - 0.14, "#8a6640"), ...[-1, 1].flatMap((a) => [-1, 1].map((b) => box(a * (w / 2 - 0.16), 0.17, b * (d / 2 - 0.16), 0.08, 0.33, 0.08, "#5f442a")))],
  crate: (w, d, r) => [box(-0.06, 0.25, 0.04, 0.62, 0.5, 0.62, "#8b6d43", null, r() * 0.4), box(0.05, 0.62, -0.03, 0.38, 0.26, 0.38, "#9a7a4d", null, r())],
  cargo: (w, d, r) => { const c = ["#7a4b32", "#46607a", "#64704a"][Math.floor(r() * 3)]; return [box(0, 0.32, 0, 0.86, 0.64, 0.86, c), box(0, 0.32, 0, 0.9, 0.06, 0.9, "#c3a24d")]; },
  terminal: () => [box(0, 0.24, 0.08, 0.72, 0.48, 0.42, "#3b4651"), box(0, 0.6, -0.06, 0.62, 0.38, 0.06, "#1b2229"), box(0, 0.6, -0.02, 0.54, 0.3, 0.03, "#55d0c0", "glow")],
  console: () => [box(0, 0.22, 0.05, 0.9, 0.44, 0.5, "#4c4a44"), box(0, 0.56, -0.14, 0.86, 0.3, 0.06, "#23221f"), box(0, 0.56, -0.1, 0.78, 0.2, 0.03, "#f0a63a", "glow")],
  helm: (w, d) => [box(0, 0.22, 0, w - 0.2, 0.44, d - 0.3, "#48515f"), box(0, 0.47, 0, w - 0.32, 0.04, d - 0.42, "#64c8ff", "glow")],
  gunseat: () => [cyl(0, 0.12, 0, 0.5, 0.24, "#3a414d"), box(0, 0.4, 0.12, 0.4, 0.36, 0.1, "#59616e"), box(0, 0.4, -0.3, 0.1, 0.1, 0.5, "#8a929e")],
  machinery: (w, d, r) => [box(0, 0.32, 0, 0.88, 0.64, 0.8, "#565c63"), cyl(-0.2, 0.74, 0, 0.24, 0.24, "#7b828a"), box(0.24, 0.42, 0.41, 0.2, 0.12, 0.02, r() < 0.5 ? "#7be08a" : "#ffb347", "glow")],
  cryo: () => [cyl(0, 0.07, 0, 0.8, 0.14, "#4b5a64"), cyl(0, 0.5, 0, 0.42, 0.6, "#8fe3ff", "glow"), cyl(0, 0.5, 0, 0.64, 0.74, "#a8ecff", "glass"), cyl(0, 0.92, 0, 0.76, 0.1, "#4b5a64")],
  turret: () => [cyl(0, 0.16, 0, 0.6, 0.32, "#3b4047"), ball(0, 0.42, 0, 0.5, 0.36, "#5b626b"), box(0, 0.44, 0.34, 0.1, 0.1, 0.44, "#22252a"), box(0, 0.54, 0.2, 0.08, 0.05, 0.05, "#ff4a3d", "glow")],
  pipes: () => [-0.3, 0, 0.3].map((x, i) => cyl(x, 0.4, 0, 0.2, 0.8, ["#8a5b3c", "#777b7e", "#5e7a63"][i])),
  fueltank: (w, d) => { const s = Math.min(w, d); return [cyl(0, 0.45, 0, s * 0.8, 0.9, "#a7a295"), cyl(0, 0.5, 0, s * 0.82, 0.12, "#c44a32"), ball(0, 0.9, 0, s * 0.78, 0.3, "#b5b0a3")]; },
  missile: (w, d) => { const s = Math.min(w, d) * 0.62; return [cyl(0, 1.1, 0, s, 2.2, "#c9c7bf"), cone(0, 2.2 + s * 0.6, 0, s, s * 1.2, "#b23b2b"), cyl(0, 1.5, 0, s * 1.02, 0.14, "#2b2b2b"),
    box(0, 0.35, 0, s * 1.7, 0.7, 0.06, "#8c8a83"), box(0, 0.35, 0, 0.06, 0.7, s * 1.7, "#8c8a83")]; },
  reactor: (w, d) => { const s = Math.min(w, d); return [cyl(0, 0.1, 0, s * 0.92, 0.2, "#3a4047"), cyl(0, 0.65, 0, s * 0.42, 1, "#6dffb0", "glow"), cyl(0, 0.65, 0, s * 0.7, 1, "#9affcf", "glass"), cyl(0, 1.2, 0, s * 0.86, 0.14, "#3a4047")]; },
  engine: (w, d) => [box(0, 0.4, 0, w - 0.1, 0.8, d - 0.1, "#454c57"), box(0, 0.82, 0, w * 0.6, 0.05, d * 0.6, "#6bb8ff", "glow")],
  bunk: (w, d) => [box(0, 0.16, 0, w - 0.14, 0.12, d - 0.14, "#5b6b52"), box(0, 0.58, 0, w - 0.14, 0.1, d - 0.14, "#5b6b52"), ...[-1, 1].flatMap((a) => [-1, 1].map((b) => box(a * (w / 2 - 0.1), 0.4, b * (d / 2 - 0.1), 0.06, 0.8, 0.06, "#8d9094")))],
  berth: (w, d) => [box(0, 0.14, 0, w - 0.12, 0.28, d - 0.12, "#5a6473"), box(0, 0.31, 0, w - 0.22, 0.07, d - 0.22, "#8fa3bd")],
  rack: () => [box(0, 0.42, -0.2, 0.86, 0.84, 0.12, "#4d4a43"), ...[-0.28, -0.09, 0.1, 0.29].map((x) => box(x, 0.42, -0.08, 0.06, 0.66, 0.06, "#a4a7a9"))],
  weaponrack: () => [box(0, 0.55, 0, 0.86, 0.06, 0.08, "#6d4c2c"), box(-0.4, 0.3, 0, 0.06, 0.6, 0.3, "#6d4c2c"), box(0.4, 0.3, 0, 0.06, 0.6, 0.3, "#6d4c2c"), ...[-0.22, 0, 0.22].map((x) => box(x, 0.45, 0.07, 0.04, 0.86, 0.04, "#b9bdc0"))],
  target: () => [box(0, 0.25, 0, 0.08, 0.5, 0.08, "#6d4c2c"), box(0, 0.62, 0, 0.6, 0.6, 0.1, "#e3d3a4"), box(0, 0.62, 0.055, 0.34, 0.34, 0.02, "#b8402e"), box(0, 0.62, 0.07, 0.12, 0.12, 0.02, "#e8c04a")],
  banner: () => [cyl(0, 0.75, 0, 0.06, 1.5, "#6d4c2c"), box(0, 1.05, 0.05, 0.5, 0.72, 0.03, "#8d2430"), box(0, 1.1, 0.075, 0.18, 0.18, 0.02, "#e0bf5b", null, 0)],
  tent: (w, d) => [["tent", 0, 0.55, 0, w * 0.96, 1.1, d * 0.96, "#c9b48a"], cyl(0, 1.16, 0, 0.05, 0.2, "#6d4c2c")],
  barricade: (w, d) => [box(0, 0.25, 0, w - 0.08, 0.5, Math.min(d, 1) * 0.36, "#7b6547"), box(0, 0.42, 0, w - 0.02, 0.08, Math.min(d, 1) * 0.42, "#5b4932")],
  gallows: (w, d) => [box(0, 0.12, 0, w - 0.1, 0.24, d - 0.1, "#6b5338"), box(-w / 2 + 0.2, 0.95, 0, 0.12, 1.6, 0.12, "#5b452d"), box(0, 1.7, 0, w - 0.3, 0.1, 0.12, "#5b452d"), box(w / 2 - 0.35, 1.45, 0, 0.03, 0.45, 0.03, "#c9b48a")],
  stairs: () => [0, 1, 2, 3].map((i) => box(0, 0.05 + i * 0.05, -0.36 + i * 0.24, 0.9, 0.1 + i * 0.1, 0.24, "#b0a07c")),
  dais: () => [box(0, 0.05, 0, 1, 0.1, 1, "#6a262b")],
  redlight: () => [ball(0, WALL_H + 0.05, 0, 0.26, 0.2, "#ff4a33", "glow")],
  beacon: () => [cyl(0, WALL_H + 0.08, 0, 0.22, 0.16, "#ffae2b", "glow")],
  camera: () => [cyl(0, WALL_H + 0.08, 0, 0.08, 0.16, "#8a929b"), box(0, WALL_H + 0.18, 0.06, 0.14, 0.12, 0.28, "#aab1b8"), box(0, WALL_H + 0.18, 0.21, 0.07, 0.07, 0.02, "#ff4a33", "glow")],
};
const LAMPS = { redlight: "#ff3a22", beacon: "#ff9a1f", lava: "#ff6a1c", reactor: "#58ffa4", cryo: "#7fdcff", terminal: "#4fd0c0" };

const rndFor = (x, y) => { let s = (x * 73856093) ^ (y * 19349663) ^ 0x5bd1e995; return () => { s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x6d2b79f5 | 0; return ((s ^ (s >>> 13)) >>> 0) / 4294967296; }; };

export class Map3D {
  constructor(view, figures) {
    this.view = view; this.figures = figures; this.sculpts = new Map(); this.clays = {};
    this.small = matchMedia("(pointer: coarse)").matches || (navigator.hardwareConcurrency || 8) <= 4; // phones and tablets: a lighter picture
    this.gl = document.createElement("canvas");
    this.gl.className = "map-canvas map-3d";
    this.renderer = new T.WebGLRenderer({ canvas: this.gl, antialias: true, powerPreference: "high-performance" });
    this.renderer.shadowMap.enabled = !this.small;
    this.renderer.shadowMap.type = T.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    view.stage.prepend(this.gl);
    this.gl.addEventListener("webglcontextlost", (e) => { e.preventDefault(); if (this.onLost) this.onLost(); });
    this.scene = new T.Scene();
    this.scene.background = new T.Color("#0e0b08");
    this.camera = new T.PerspectiveCamera(38, 1, 0.1, 600);
    this.cam = { x: 0, z: 0, turn: 0, tilt: 0.72, dist: 20 }; // tilt: 0 looks straight down
    this.scene.add(new T.HemisphereLight("#fff4e0", "#6b6258", 2.3));
    this.sun = new T.DirectionalLight("#ffe9c8", 1.7);
    this.sun.castShadow = !this.small;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);
    this.lights = Array.from({ length: this.small ? 2 : 6 }, () => { const l = new T.PointLight("#fff", 0, 4.5, 1.3); this.scene.add(l); return l; });
    this.shapes = { box: new T.BoxGeometry(1, 1, 1), cyl: new T.CylinderGeometry(0.5, 0.5, 1, 16), cone: new T.ConeGeometry(0.5, 1, 16), ball: new T.IcosahedronGeometry(0.5, this.small ? 0 : 1), tent: new T.ConeGeometry(Math.SQRT1_2, 1, 4).rotateY(Math.PI / 4) };
    this.looks = { solid: new T.MeshLambertMaterial({ flatShading: true }), glow: new T.MeshBasicMaterial(), glass: new T.MeshBasicMaterial({ transparent: true, opacity: 0.28, depthWrite: false }) };
    this.world = new T.Group(); this.scene.add(this.world); // everything that's part of the map itself
    this.pieces = new Map();                                // token id -> its standing piece
    this.ray = new T.Raycaster(); this.floor = new T.Plane(new T.Vector3(0, 1, 0), 0);
    this.lamps = []; this.raf = 0;
    // the 2D map's own drawing code, pointed at another canvas
    this.flat = Object.create(view); this.flat.view = { s: 1, tx: 0, ty: 0 }; this.flat.layer = null;
    this.under = this.sheet(0.014, true, 1); this.over = this.sheet(0.06, false, 20);
  }
  /** A see-through sheet over the table, for areas, rulers and spell effects. */
  sheet(y, depthTest, order) {
    const canvas = document.createElement("canvas"), tex = new T.CanvasTexture(canvas);
    tex.colorSpace = T.SRGBColorSpace; tex.generateMipmaps = false; tex.minFilter = 1006; // linear
    const mesh = new T.Mesh(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, depthTest }));
    mesh.position.y = y; mesh.renderOrder = order; mesh.visible = false;
    this.scene.add(mesh);
    return { canvas, tex, mesh, used: false };
  }
  dispose() {
    cancelAnimationFrame(this.raf); this.gone = true;
    this.clearWorld(); for (const id of [...this.pieces.keys()]) this.dropPiece(id);
    this.gl.remove(); this.renderer.dispose(); this.renderer.forceContextLoss();
  }

  // ---- camera ------------------------------------------------------------------------
  place() {
    const c = this.cam, m = this.view.map, w = this.view.w || 1, h = this.view.h || 1;
    c.tilt = Math.max(0.02, Math.min(1.12, c.tilt)); // never down to eye level: this is a tabletop
    c.x = Math.max(0, Math.min(m.cols, c.x)); c.z = Math.max(0, Math.min(m.rows, c.z));
    c.dist = Math.max(5, Math.min(Math.max(m.cols, m.rows) * 4 + 10, c.dist));
    const r = Math.sin(c.tilt) * c.dist;
    this.camera.aspect = w / h;
    this.camera.position.set(c.x + Math.sin(c.turn) * r, Math.cos(c.tilt) * c.dist, c.z + Math.cos(c.turn) * r);
    this.camera.lookAt(c.x, 0, c.z);
    this.camera.updateProjectionMatrix(); this.camera.updateMatrixWorld();
  }
  fit() {
    const m = this.view.map, v = new T.Vector3();
    const mine = this.view.opts.role === "player" && m.fog_enabled && this.view.tokens.find((t) => t.own);
    Object.assign(this.cam, mine ? { x: mine.x + mine.size / 2, z: mine.y + mine.size / 2, dist: 15 } : { x: m.cols / 2, z: m.rows / 2 });
    if (!mine) {
      let lo = 5, hi = Math.max(m.cols, m.rows) * 4 + 10;
      const corners = () => { this.place(); return [[0, 0], [m.cols, 0], [0, m.rows], [m.cols, m.rows]].map(([x, z]) => { v.set(x, 0, z).project(this.camera); return [v.x, v.y]; }); };
      const middle = () => { // the far side looks smaller, so aim a little nearer to center what's on screen
        for (let i = 0; i < 4; i++) { const ys = corners().map((c) => c[1]), off = (Math.max(...ys) + Math.min(...ys)) / 2, by = off * this.cam.dist * 0.42; this.cam.x -= Math.sin(this.cam.turn) * by; this.cam.z -= Math.cos(this.cam.turn) * by; }
      };
      for (let i = 0; i < 14; i++) { // the closest that still shows all four corners
        Object.assign(this.cam, { x: m.cols / 2, z: m.rows / 2, dist: (lo + hi) / 2 }); middle();
        if (corners().every(([x, y]) => Math.abs(x) < 0.95 && Math.abs(y) < 0.86)) hi = this.cam.dist; else lo = this.cam.dist;
      }
      Object.assign(this.cam, { x: m.cols / 2, z: m.rows / 2, dist: hi }); middle();
    }
    this.invalidate();
  }
  zoom(f) { this.cam.dist /= f; this.invalidate(); }
  turn(by) { this.cam.turn += by; this.invalidate(); }
  /** Where the pointer's line of sight meets the table, in squares. */
  ground(px, py) {
    this.aimRay(px, py);
    const hit = this.ray.ray.intersectPlane(this.floor, new T.Vector3());
    return hit && [hit.x, hit.z];
  }
  aimRay(px, py) { this.place(); this.ray.setFromCamera(new T.Vector2(px / this.view.w * 2 - 1, 1 - py / this.view.h * 2), this.camera); }
  toCell(px, py) {
    if (["reveal", "conceal", "paint"].includes(this.view.tool) && this.walls) { // brushes: the wall you see, not the floor behind it
      this.aimRay(px, py);
      const hit = this.ray.intersectObject(this.walls)[0];
      if (hit) { const n = hit.face.normal; return [hit.point.x - n.x * 0.01, hit.point.z - n.z * 0.01]; }
    }
    return this.ground(px, py) || [-99, -99];
  }
  tokenAt(px, py) {
    this.aimRay(px, py);
    const cards = [...this.pieces.values()].map((p) => (p.fig ? p.fig.hit : p.card));
    for (const hit of this.ray.intersectObjects(cards)) if (hit.object.userData.figure || Math.hypot(hit.uv.x - 0.5, hit.uv.y - 0.5) < 0.24) return this.view.tokens.find((t) => t.id === hit.object.userData.id) || null;
    return undefined; // not on a piece: the square it's standing on decides
  }
  /** Dragging empty table: a mouse turns it (or slides it with the Pan tool or right button); a finger slides it. */
  drag(d, p, touch) {
    if (d.slide || touch) {
      if (!d.hold) d.hold = this.ground(...d.start);
      const now = this.ground(...p);
      if (d.hold && now) { const dx = d.hold[0] - now[0], dz = d.hold[1] - now[1], far = Math.hypot(dx, dz), most = this.cam.dist; const k = far > most ? most / far : 1; this.cam.x += dx * k; this.cam.z += dz * k; this.place(); }
    } else {
      const last = d.last || d.start;
      this.cam.turn -= (p[0] - last[0]) * 0.007; this.cam.tilt -= (p[1] - last[1]) * 0.005; d.last = p;
    }
    this.invalidate();
  }
  /** Two fingers: closer or farther, twist to turn, up and down together to tilt. */
  pinch(d, a, b) {
    const dist = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, ang = Math.atan2(b[1] - a[1], b[0] - a[0]), my = (a[1] + b[1]) / 2;
    if (d.p3) { let t = ang - d.p3.ang; if (t > Math.PI) t -= Math.PI * 2; if (t < -Math.PI) t += Math.PI * 2;
      this.cam.turn += t; this.cam.dist *= d.p3.dist / dist; this.cam.tilt -= (my - d.p3.my) * 0.004; }
    d.p3 = { dist, ang, my };
    this.invalidate();
  }

  // ---- the map itself ---------------------------------------------------------------------
  clearWorld() {
    for (const o of [...this.world.children]) { this.world.remove(o); if (o.isInstancedMesh) o.dispose(); else o.geometry.dispose(); if (o.userData.own) o.material.dispose(); }
    this.walls = null;
  }
  /** 1 lit, less for squares in the dark (the DM's view of fog) or seen before but out of sight. */
  lit(x, y) {
    const m = this.view.map, i = y * m.cols + x, dm = this.view.opts.role === "dm";
    if (!m.fog_enabled) return 1;
    if ((m.revealed || "")[i] !== "1") return dm ? 0.45 : 0.05;
    return !dm && m.visible && m.visible[i] !== "1" ? 0.4 : 1;
  }
  build() {
    const v = this.view, m = v.map, cp = m.cell_px, dm = v.opts.role === "dm";
    // the floor: the 2D map's own picture, with the fog on it
    const { W, H } = v.worldSize(), most = this.small ? 2048 : 4096, k = Math.min(1.5, most / Math.max(W, H));
    if (!this.floorCanvas) { this.floorCanvas = document.createElement("canvas"); }
    const fc = this.floorCanvas, w = Math.ceil(W * k), h = Math.ceil(H * k), g = fc.getContext("2d");
    if (fc.width !== w || fc.height !== h || !this.floorTex) {
      fc.width = w; fc.height = h;
      if (this.floorTex) this.floorTex.dispose();
      this.floorTex = new T.CanvasTexture(fc); this.floorTex.colorSpace = T.SRGBColorSpace; this.floorTex.anisotropy = this.small ? 2 : 8;
      if (this.floorMat) this.floorMat.dispose();
      this.floorMat = new T.MeshLambertMaterial({ map: this.floorTex });
    }
    const art = JSON.stringify([v.groundKey, !!v.bg, v.bg && v.bg.src, k]);
    if (art !== this.artKey) { this.artKey = art; this.flat.buildLayer(k); }
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = "#0e0b08"; g.fillRect(0, 0, w, h);
    if (v.bg) g.drawImage(v.bg, 0, 0, v.bg.naturalWidth * k, v.bg.naturalHeight * k);
    g.drawImage(this.flat.layer, m.offset_x * k, m.offset_y * k, m.cols * cp * k, m.rows * cp * k);
    if (m.fog_enabled) { g.imageSmoothingEnabled = false; g.drawImage(v.fogPicture(dm), m.offset_x * k, m.offset_y * k, m.cols * cp * k, m.rows * cp * k); g.imageSmoothingEnabled = true; }
    this.floorTex.needsUpdate = true;

    this.clearWorld();
    const x0 = -m.offset_x / cp, z0 = -m.offset_y / cp, sw = W / cp, sd = H / cp;
    const floor = new T.Mesh(new T.PlaneGeometry(sw, sd).rotateX(-Math.PI / 2), this.floorMat);
    floor.position.set(x0 + sw / 2, 0, z0 + sd / 2); floor.receiveShadow = true;
    const table = new T.Mesh(new T.BoxGeometry(sw + 1.6, 0.5, sd + 1.6), new T.MeshLambertMaterial({ color: "#3b2716" }));
    table.position.set(x0 + sw / 2, -0.27, z0 + sd / 2); table.userData.own = true;
    this.world.add(floor, table);
    if (!Object.keys(m.terrain || {}).length) { // a blank map: a raised wooden edge, so it still looks like a table
      for (const [x, z, a, b] of [[m.cols / 2, -0.2, m.cols + 0.8, 0.4], [m.cols / 2, m.rows + 0.2, m.cols + 0.8, 0.4], [-0.2, m.rows / 2, 0.4, m.rows], [m.cols + 0.2, m.rows / 2, 0.4, m.rows]]) {
        const edge = new T.Mesh(new T.BoxGeometry(a, 0.5, b), new T.MeshLambertMaterial({ color: "#5a3d24" }));
        edge.position.set(x, 0.1, z); edge.castShadow = edge.receiveShadow = true; edge.userData.own = true; this.world.add(edge);
      }
    }

    const kinds = new Map(Object.entries(m.terrain || {}).map(([key, kind]) => [key, kind])), at = (x, y) => kinds.get(x + "," + y), wallAt = (x, y) => WALLS.has(at(x, y));
    this.lamps = []; this.parts = {};
    this.buildWalls(kinds, wallAt, (x, z) => [(x - x0) / sw, 1 - (z - z0) / sd]);
    const done = new Set();
    for (const [key, kind] of kinds) {
      const c = key.indexOf(","), x = +key.slice(0, c), y = +key.slice(c + 1);
      if (done.has(key)) continue;
      const lit = this.lit(x, y);
      if (DOORS.has(kind)) { this.door(kind, x, y, wallAt, lit); continue; }
      if (kind === "fence") { // a post, and rails toward the fences beside it
        const parts = [box(0, 0.26, 0, 0.1, 0.52, 0.1, "#6d4c2c")], ways = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([a, b]) => at(x + a, y + b) === "fence");
        for (const [a, b] of ways.length ? ways : [[1, 0], [-1, 0]]) for (const h of [0.2, 0.42]) parts.push(box(a * 0.25, h, b * 0.25, a ? 0.5 : 0.05, 0.06, b ? 0.5 : 0.05, "#8a6640"));
        this.add(parts, x + 0.5, y + 0.5, lit, 0); continue;
      }
      let w1 = 1, d1 = 1;
      if (JOINED.has(kind)) {
        while (at(x + w1, y) === kind && !done.has(x + w1 + "," + y)) w1++;
        const row = (yy) => { for (let i = 0; i < w1; i++) if (at(x + i, yy) !== kind || done.has(x + i + "," + yy)) return false; return true; };
        if (at(x, y - 1) !== kind) while (row(y + d1)) d1++;
        for (let i = 0; i < w1; i++) for (let j = 0; j < d1; j++) done.add(x + i + "," + (y + j));
      }
      if (LAMPS[kind] && lit > 0.3) this.lamps.push({ x: x + w1 / 2, z: y + d1 / 2, y: kind === "lava" ? 0.4 : 1.1, color: LAMPS[kind] });
      const make = MODELS[kind];
      if (make) this.add(make(w1, d1, rndFor(x, y)), x + w1 / 2, y + d1 / 2, lit, 0);
    }
    for (const c of m.chests || []) this.chest(c);
    this.flushParts();

    this.sun.position.set(m.cols * 0.25, Math.max(m.cols, m.rows) * 0.9, m.rows * 0.1); this.sun.target.position.set(m.cols / 2, 0, m.rows / 2);
    const half = Math.hypot(m.cols, m.rows) / 2 + 2, s = this.sun.shadow.camera;
    Object.assign(s, { left: -half, right: half, top: half, bottom: -half, near: 0.5, far: half * 5 }); s.updateProjectionMatrix();
    for (const sheet of [this.under, this.over]) {
      const q = Math.min(1, (this.small ? 1024 : 1536) / Math.max(m.cols * cp, m.rows * cp));
      sheet.k = q; sheet.canvas.width = Math.ceil(m.cols * cp * q); sheet.canvas.height = Math.ceil(m.rows * cp * q); sheet.tex.dispose();
      sheet.mesh.scale.set(m.cols, 1, m.rows); sheet.mesh.position.x = m.cols / 2; sheet.mesh.position.z = m.rows / 2;
    }
  }
  /** Walls as one mesh: tops carry the 2D map's picture, sides only where there's open floor beside them. */
  buildWalls(kinds, wallAt, uv) {
    const top = { p: [], n: [], u: [] }, side = { p: [], n: [], c: [] }, col = new T.Color(), H = WALL_H;
    const quad = (o, a, b, c, d, n) => { o.p.push(...a, ...b, ...c, ...a, ...c, ...d); for (let i = 0; i < 6; i++) o.n.push(...n); };
    for (const [key, kind] of kinds) {
      if (!WALLS.has(kind)) continue;
      const i = key.indexOf(","), x = +key.slice(0, i), y = +key.slice(i + 1);
      quad(top, [x, H, y], [x, H, y + 1], [x + 1, H, y + 1], [x + 1, H, y], [0, 1, 0]);
      for (const [a, b] of [[x, y], [x, y + 1], [x + 1, y + 1], [x, y], [x + 1, y + 1], [x + 1, y]]) top.u.push(...uv(a, b));
      col.set(TERRAIN[kind].fill).lerp(new T.Color(kind === "viewport" ? "#3f6fb0" : "#8f8a82"), 0.42).multiplyScalar(this.lit(x, y));
      const face = (nx, nz, a, b) => {
        if (wallAt(x + nx, y + nz)) return;
        quad(side, [a[0], H, a[1]], [a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], H, b[1]], [nx, 0, nz]);
        for (const low of [0, 1, 1, 0, 1, 0]) { const s = low ? 0.5 : 1; side.c.push(col.r * s, col.g * s, col.b * s); } // darker toward the floor
      };
      face(0, 1, [x, y + 1], [x + 1, y + 1]); face(0, -1, [x + 1, y], [x, y]); face(1, 0, [x + 1, y + 1], [x + 1, y]); face(-1, 0, [x, y], [x, y + 1]);
    }
    const mesh = (o, mat) => { const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(o.p, 3)); g.setAttribute("normal", new T.Float32BufferAttribute(o.n, 3));
      if (o.u) g.setAttribute("uv", new T.Float32BufferAttribute(o.u, 2)); else g.setAttribute("color", new T.Float32BufferAttribute(o.c, 3));
      const x = new T.Mesh(g, mat); x.castShadow = x.receiveShadow = true; this.world.add(x); return x; };
    if (!top.p.length) return;
    this.sideMat = this.sideMat || new T.MeshLambertMaterial({ vertexColors: true });
    const sides = mesh(side, this.sideMat); this.walls = mesh(top, this.floorMat); // brushes aim at the tops
    sides.userData.sides = true;
  }
  door(kind, x, y, wallAt, lit) {
    const across = wallAt(x - 1, y) || wallAt(x + 1, y) || !(wallAt(x, y - 1) || wallAt(x, y + 1)), fill = "#" + new T.Color(TERRAIN[kind].fill).lerp(new T.Color("#9a9a96"), kind === "door" ? 0.1 : 0.35).getHexString();
    const parts = [box(0, WALL_H - 0.04, 0, 1, 0.1, 0.3, fill)];
    if (kind === "forcefield") parts.push(box(0, 0.38, 0, 0.98, 0.74, 0.04, "#58d8ff", "glass"));
    const ends = across ? [wallAt(x - 1, y), wallAt(x + 1, y)] : [wallAt(x, y + 1), wallAt(x, y - 1)];
    ends.forEach((on, i) => { if (on || !(ends[0] || ends[1])) parts.push(box((i ? 1 : -1) * 0.41, WALL_H / 2 - 0.04, 0, 0.18, WALL_H - 0.08, 0.2, fill)); });
    this.add(parts, x + 0.5, y + 0.5, lit, across ? 0 : Math.PI / 2);
  }
  chest(c) {
    if (["papers", "abort", "escape", "breach", "shutter", "pipe", "cables", "crates"].includes(c.kind)) return; // these stay as drawn on the floor
    const look = { medical: "#d9dcdc", military: "#59663f", experimental: "#4a5a75", legendary: "#b98a2e", vault: "#6c747d", drop: "#7a5a3a" }[c.kind] || "#7d5b34", light = c.locked_by ? "#ff3b30" : "#5fdc7a";
    const parts = [box(0, 0.16, 0, 0.66, 0.32, 0.44, look), box(0, 0.2, 0.225, 0.1, 0.1, 0.02, c.opened ? "#3a3a3a" : light, c.opened ? null : "glow")];
    parts.push(c.opened ? box(0, 0.42, -0.24, 0.68, 0.4, 0.07, look) : box(0, 0.37, 0, 0.68, 0.1, 0.46, look));
    this.add(parts, c.x + 0.5, c.y + 0.5, this.lit(Math.floor(c.x), Math.floor(c.y)) * (c.hidden ? 0.6 : 1), 0);
  }
  add(parts, x, z, lit, turn) { for (const p of parts) { const key = p[0] + "|" + (p[8] || "solid"); (this.parts[key] = this.parts[key] || []).push([p, x, z, lit, turn]); } }
  flushParts() {
    const M = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), pos = new T.Vector3(), size = new T.Vector3(), col = new T.Color();
    for (const [key, list] of Object.entries(this.parts)) {
      const [shape, look] = key.split("|"), mesh = new T.InstancedMesh(this.shapes[shape], this.looks[look], list.length);
      list.forEach(([p, x, z, lit, turn], i) => {
        const s = Math.sin(turn), c = Math.cos(turn);
        pos.set(x + p[1] * c + p[3] * s, p[2], z - p[1] * s + p[3] * c); size.set(p[4], p[5], p[6]); e.set(0, turn + (p[9] || 0), 0); q.setFromEuler(e);
        mesh.setMatrixAt(i, M.compose(pos, q, size)); mesh.setColorAt(i, col.set(p[7]).multiplyScalar(lit));
      });
      mesh.castShadow = look === "solid"; mesh.receiveShadow = look === "solid"; mesh.frustumCulled = false;
      this.world.add(mesh);
    }
  }

  // ---- pieces -----------------------------------------------------------------------------
  /** Paint for the miniatures: normal, knocked out (dull, lights off) or hidden from the players (see-through). */
  clay(look, down, hidden) {
    const key = look + (down ? "-down" : "") + (hidden ? "-hidden" : "");
    if (!this.clays[key]) {
      const o = { vertexColors: true, color: down ? (look === "glow" ? "#2c2a28" : "#c4beb6") : "#ffffff" };
      if (look === "glass" || hidden) Object.assign(o, { transparent: true, opacity: look === "glass" ? 0.42 : 0.5, depthWrite: look !== "glass" });
      this.clays[key] = look === "glow" ? new T.MeshBasicMaterial(o) : new T.MeshLambertMaterial(o);
    }
    return this.clays[key];
  }
  /** Give a piece its miniature, or take it away again. */
  setFigure(p, t, name) {
    const down = isDown(t), key = name && [name, down, !!(t.hidden || t.combatant_hidden)].join();
    if (key === p.figKey) return;
    p.figKey = key;
    if (p.fig) { p.group.remove(p.fig.turn); p.fig.hit.geometry.dispose(); p.fig.hit.material.dispose(); p.fig = null; }
    if (!name) return;
    if (!this.sculpts.has(name)) this.sculpts.set(name, this.figures.sculpt(name, this.small));
    const { geos, lo, hi, top } = this.sculpts.get(name), s = t.size, turn = new T.Group(), body = new T.Group();
    for (const [look, geo] of Object.entries(geos)) {
      const mesh = new T.Mesh(geo, this.clay(look, down, t.hidden || t.combatant_hidden));
      mesh.castShadow = look === "solid"; mesh.receiveShadow = look === "solid"; if (look === "glass") mesh.renderOrder = 4;
      body.add(mesh);
    }
    const hit = new T.Mesh(new T.BoxGeometry(Math.max(0.5, hi[0] - lo[0]), hi[1] - Math.min(lo[1], 0), Math.max(0.5, hi[2] - lo[2])), new T.MeshBasicMaterial());
    hit.position.set((lo[0] + hi[0]) / 2, (hi[1] + Math.min(lo[1], 0)) / 2, (lo[2] + hi[2]) / 2); hit.visible = false; hit.userData = { id: t.id, figure: true };
    body.add(hit); body.scale.setScalar(s);
    let height = top * s + 0.09;
    if (!down) body.position.y = 0.09; // on its base
    else { // beaten: it falls the way its body would
      const thick = Math.min(0.16, -lo[2]) * s;
      if (["ooze", "cube", "ratSwarm", "flames"].includes(name)) { body.scale.y = s * 0.22; height = top * s * 0.22; }
      else if (lo[1] > 0.2) { body.rotation.z = 0.45; body.position.y = -(lo[1] - 0.12) * s; height = (top - lo[1] + 0.12) * s; } // it drops out of the air
      else if (top > (hi[2] - lo[2]) * 0.95) { body.rotation.x = -Math.PI / 2; body.position.set(0, thick, top * s / 2); height = 0.4 * s; } // onto its back
      else { body.rotation.z = Math.PI / 2; body.position.set(top * s / 2, Math.min(0.2, -lo[0]) * s, 0); height = 0.4 * s; } // onto its side
    }
    turn.add(body); p.group.add(turn); p.fig = { turn, hit, height };
  }
  /** Enemies face the closest hero they could be fighting; with none on the map they face the near edge. */
  facing(t, x, y, now) {
    let best = null, far = 1e9;
    for (const h of this.view.tokens) {
      if (h.kind !== "pc" || isDown(h)) continue;
      const [hx, hy] = this.where(h, now), dx = hx + h.size / 2 - x - t.size / 2, dy = hy + h.size / 2 - y - t.size / 2, d = Math.hypot(dx, dy);
      if (d > 0.1 && d < far) { far = d; best = Math.atan2(dx, dy); }
    }
    return best === null ? 0 : best;
  }
  dropPiece(id) { const p = this.pieces.get(id); this.scene.remove(p.group); if (p.fig) { p.fig.hit.geometry.dispose(); p.fig.hit.material.dispose(); } p.tex.dispose(); p.card.material.dispose(); p.card.geometry.dispose(); p.base.material.dispose(); p.base.geometry.dispose(); p.ring.material.dispose(); p.ring.geometry.dispose(); this.pieces.delete(id); }
  piece(t) {
    let p = this.pieces.get(t.id);
    if (p && p.size !== t.size) { this.dropPiece(t.id); p = null; }
    if (!p) {
      const canvas = document.createElement("canvas"), tex = new T.CanvasTexture(canvas), s = t.size;
      canvas.width = canvas.height = this.small ? 192 : 320; tex.colorSpace = T.SRGBColorSpace;
      const card = new T.Mesh(new T.PlaneGeometry(2.2 * s, 2.2 * s), new T.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.04, side: T.DoubleSide }));
      const base = new T.Mesh(new T.CylinderGeometry(0.34 * s, 0.4 * s, 0.09, 28), new T.MeshLambertMaterial());
      const ring = new T.Mesh(new T.TorusGeometry(0.45 * s, 0.035, 8, 40).rotateX(Math.PI / 2), new T.MeshBasicMaterial());
      card.castShadow = base.castShadow = true; base.position.y = 0.045; ring.position.y = 0.04; card.renderOrder = 5; card.userData.id = t.id;
      const group = new T.Group(); group.add(base, card, ring); this.scene.add(group);
      p = { group, card, base, ring, canvas, tex, size: s, key: "" }; this.pieces.set(t.id, p);
    }
    const img = t.portrait ? this.view.portrait(t.portrait) : null, chase = this.view.map.chase && this.view.map.chase.robot_token === t.id;
    const key = JSON.stringify([t.portrait, img && img.complete && img.naturalWidth, t.color, t.kind, t.display, t.status, t.health, t.hidden, t.combatant_hidden, t.conditions, t.hp != null && t.hp * 2 <= t.max_hp, chase]);
    if (key !== p.key) { // the 2D token, drawn once onto the standing piece
      p.key = key;
      const N = p.canvas.width, cp = N / (2 * t.size), c = p.canvas.getContext("2d"), f = Object.create(this.view);
      c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, N, N);
      f.ctx = c; f.drag = null; f.selectedId = null; f.shownAt = () => [0, 0, 0]; f.opts = { showLabels: false }; f.view = { s: 1, tx: 0, ty: 0 };
      const hp = t.hp != null && t.max_hp ? { health: t.hp <= 0 ? "down" : t.hp * 2 <= t.max_hp ? "bloodied" : "" } : {}; // the HP bar is drawn on the glass, so it's always readable
      f.drawToken(Object.assign({}, t, hp, { hp: null, is_current: false, x: 0, y: 0 }), cp, N / 2 - t.size * cp / 2, N / 2 - t.size * cp / 2);
      p.tex.needsUpdate = true;
      p.base.material.color.set(t.color || window.MapView.KIND_COLOR[t.kind] || "#888").multiplyScalar(0.7);
    }
    this.setFigure(p, t, this.figures.modelFor(t, chase));
    return p;
  }
  where(t, now) {
    const d = this.view.drag;
    if (d && d.token && d.token.id === t.id && d.moved) return [d.at[0], d.at[1], 0.6];
    return this.view.shownAt(t, now);
  }
  movePieces(now) {
    const ids = new Set(this.view.tokens.map((t) => t.id));
    for (const id of [...this.pieces.keys()]) if (!ids.has(id)) this.dropPiece(id);
    let moved = "";
    for (const t of this.view.tokens) {
      const p = this.piece(t), [x, y, lift] = this.where(t, now), s = t.size, flat = FLAT_TOKENS.has(t.kind) || isDown(t);
      p.group.position.set(x + s / 2, lift * 0.3 + (this.view.map.terrain[Math.floor(x + s / 2) + "," + Math.floor(y + s / 2)] === "dais" ? 0.1 : 0), y + s / 2);
      p.base.visible = !flat; p.card.visible = !p.fig;
      if (p.fig && (p.face === undefined || !flat)) p.fig.turn.rotation.y = p.face = this.facing(t, x, y, now); else if (p.fig) p.fig.turn.rotation.y = p.face;
      const on = this.view.selectedId === t.id, aimed = this.view.aim && this.view.aim.hits && this.view.aim.hits.has(t.id);
      p.ring.visible = !!(t.is_current || on || aimed); p.ring.material.color.set(aimed ? "#ffd36b" : on ? "#f3d58a" : "#e0714f");
      if (flat) { p.card.position.y = 0.03; p.card.rotation.set(-Math.PI / 2, 0, 0); }
      else { p.card.position.y = 0.06 + 0.5 * s; p.card.rotation.set(-(Math.PI / 2 - this.cam.tilt) * 0.62, this.cam.turn, 0, "YXZ"); }
      moved += t.id + ":" + x.toFixed(2) + "," + y.toFixed(2) + "," + flat + (p.fig ? "," + p.figKey + "," + p.face.toFixed(2) : "") + ";";
    }
    return moved;
  }

  // ---- each frame ----------------------------------------------------------------------------
  invalidate() { if (!this.raf && !this.gone) this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); }); }
  drawSheet(sheet, wanted, paint) {
    if (!wanted) { sheet.mesh.visible = false; return; }
    const c = sheet.canvas.getContext("2d");
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, sheet.canvas.width, sheet.canvas.height); c.setTransform(sheet.k, 0, 0, sheet.k, 0, 0);
    this.flat.ctx = c; this.flat.view = { s: sheet.k, tx: 0, ty: 0 };
    paint(this.flat, this.view.map.cell_px, c);
    sheet.tex.needsUpdate = true; sheet.mesh.visible = true;
  }
  render() {
    const v = this.view, m = v.map, now = performance.now();
    if (!m || !v.w || !v.h || this.gone) return;
    const dpr = Math.min(window.devicePixelRatio || 1, this.small ? 1.5 : 2), size = v.w + "x" + v.h + "@" + dpr;
    if (size !== this.size) { this.size = size; this.renderer.setPixelRatio(dpr); this.renderer.setSize(v.w, v.h, false); }
    const key = [v.groundKey, m.revealed, m.visible, m.fog_enabled, !!v.bg, m.offset_x, m.offset_y, m.image_w].join("|");
    let fresh = key !== this.worldKey;
    if (fresh) { this.worldKey = key; this.build(); }
    if (this.mapId !== m.id) { this.mapId = m.id; this.fit(); }
    this.place();
    const moved = this.movePieces(now);
    if (moved !== this.moved) { this.moved = moved; fresh = true; }
    if (fresh) this.renderer.shadowMap.needsUpdate = true;
    // the lamps closest to where you're looking
    const near = this.lamps.map((l) => [Math.hypot(l.x - this.cam.x, l.z - this.cam.z), l]).sort((a, b) => a[0] - b[0]);
    this.lights.forEach((light, i) => { const l = near[i] && near[i][1]; light.intensity = l ? 5 : 0; if (l) { light.position.set(l.x, l.y, l.z); light.color.set(l.color); } });

    const d = v.drag, dragging = d && d.token && d.moved, shapes = m.shapes || [];
    this.drawSheet(this.under, shapes.length || v.areaDraft || v.aim || v.mark || dragging || v.preview.size || v.ruler || (v.zones && v.zones.length) || (v.chestAnim && v.chestAnim.size) || v.fx.some((f) => f.type === "quake"), (f, cp, c) => {
      for (const sh of shapes) f.drawShape(d && d.shape && d.shape.id === sh.id ? Object.assign({}, sh, { x: d.at[0], y: d.at[1] }) : sh, cp, 0, 0, false);
      if (v.areaDraft) f.drawShape(v.areaDraft, cp, 0, 0, true);
      if (v.aim) f.drawAim(cp, 0, 0);
      if (v.mark) { c.fillStyle = "rgba(140,200,255,.45)"; c.fillRect(v.mark[0] * cp, v.mark[1] * cp, cp, cp); }
      f.drawZones(cp, 0, 0); f.drawQuakes(cp, 0, 0);
      if (dragging) f.drawReach(d.token, cp, 0, 0);
      c.fillStyle = v.tool === "conceal" ? "rgba(10,8,6,.6)" : v.tool === "reveal" ? "rgba(255,240,200,.45)" : "rgba(199,162,94,.55)";
      for (const key2 of v.preview) { const [x, y] = key2.split(",").map(Number); c.fillRect(x * cp, y * cp, cp, cp); }
      if (v.ruler) { const [a, b] = v.ruler.map((q) => [(Math.floor(q[0]) + 0.5) * cp, (Math.floor(q[1]) + 0.5) * cp]); c.strokeStyle = "#e0714f"; c.lineWidth = cp * 0.1; c.setLineDash([cp * 0.2, cp * 0.15]); c.beginPath(); c.moveTo(...a); c.lineTo(...b); c.stroke(); c.setLineDash([]); }
    });
    const fx = v.fx.filter((f) => !FLAT_FX.has(f.type));
    this.drawSheet(this.over, fx.length, (f, cp) => { f.fx = fx; f.drawFx(cp, 0, 0); });
    const [jx, jy] = v.quakeShake();
    this.gl.style.transform = jx || jy ? "translate(" + jx.toFixed(1) + "px," + jy.toFixed(1) + "px)" : "";
    this.renderer.render(this.scene, this.camera);
    this.glass(now);
  }
  /** Names, HP bars and numbers, drawn on the 2D canvas in front so they're sharp at any angle. */
  glass(now) {
    const v = this.view, c = v.ctx, dpr = window.devicePixelRatio || 1, p = new T.Vector3(), m = v.map;
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, v.w, v.h);
    const spot = (x, y, z) => { p.set(x, y, z).project(this.camera); return p.z > 1 ? null : [(p.x + 1) / 2 * v.w, (1 - p.y) / 2 * v.h]; };
    const tag = (text, x, y, px, bg) => { c.font = `600 ${px}px 'Alegreya Sans', sans-serif`; const w = c.measureText(text).width + 8; c.fillStyle = bg || "rgba(20,16,12,.78)"; c.fillRect(x - w / 2, y, w, px + 4); c.fillStyle = "#f3ead6"; c.textAlign = "center"; c.textBaseline = "top"; c.fillText(text, x, y + 2); };
    for (const t of v.tokens) {
      const [x, y] = this.where(t, now), s = t.size, cx = x + s / 2, cz = y + s / 2, foot = spot(cx, 0, cz + 0), side = spot(cx + Math.cos(this.cam.turn), 0, cz - Math.sin(this.cam.turn));
      if (!foot || !side) continue;
      const cell = Math.hypot(side[0] - foot[0], side[1] - foot[1]), flat = FLAT_TOKENS.has(t.kind) || isDown(t), fig = (this.pieces.get(t.id) || {}).fig, head = spot(cx, fig ? fig.height + 0.04 : flat ? 0.1 : 1.08 * s, cz);
      if (t.hp != null && t.max_hp && head) { const w = cell * 0.76 * s, h = Math.max(3, cell * 0.09), k = Math.max(0, Math.min(1, t.hp / t.max_hp)); c.fillStyle = "rgba(0,0,0,.7)"; c.fillRect(head[0] - w / 2 - 1, head[1] - h - 1, w + 2, h + 2); c.fillStyle = k > 0.5 ? "#7da05a" : k > 0.25 ? "#c9a03c" : "#d0603f"; c.fillRect(head[0] - w / 2, head[1] - h, w * k, h); }
      if (fig && head) { // what the picture shows for heroes: hurt, and any conditions
        const r = Math.max(4, cell * 0.12), up = head[1] - r * (t.hp != null ? 2.4 : 1.2), conds = (t.conditions || []).map((q) => String(q).replace(/\s+[+\u2212-]\d+\s*AC$/, "")), n = Math.min(4, conds.length);
        if (t.hp == null && t.health === "bloodied") { c.fillStyle = "#b2402e"; c.strokeStyle = "rgba(0,0,0,.7)"; c.lineWidth = 1.5; c.beginPath(); c.arc(head[0], up, r * 0.75, 0, Math.PI * 2); c.fill(); c.stroke(); }
        for (let i = 0; i < n; i++) {
          const bx = head[0] + (i - (n - 1) / 2) * r * 2.2;
          c.fillStyle = window.MapView.COND_COLOR[conds[i]] || "#c7a25e"; c.strokeStyle = "rgba(0,0,0,.7)"; c.lineWidth = 1.5; c.beginPath(); c.arc(bx, up, r, 0, Math.PI * 2); c.fill(); c.stroke();
          c.fillStyle = "#fff"; c.font = `700 ${r * 1.3}px 'Alegreya Sans', sans-serif`; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(i === 3 && conds.length > 4 ? "+" : conds[i][0].toUpperCase(), bx, up + r * 0.05);
        }
      }
      if (v.opts.showLabels !== false && cell > 30) tag(String(t.display), foot[0], foot[1] + cell * 0.24, Math.max(11, Math.min(17, cell * 0.24)));
    }
    if (v.ruler && m) { const [a, b] = v.ruler, n = Math.max(Math.abs(Math.floor(b[0]) - Math.floor(a[0])), Math.abs(Math.floor(b[1]) - Math.floor(a[1]))), at = spot(b[0], 0, b[1]); if (at) tag(n * m.scale_value + " " + m.scale_unit, at[0] + 34, at[1] - 34, 16, "rgba(20,16,12,.9)"); }
    for (const f of v.fx) {
      const k = (now - f.start) / f.ms; if (k < 0 || k > 1 || !FLAT_FX.has(f.type)) continue;
      const t = f.token && v.tokens.find((q) => q.id === f.token); if (f.token && !t) continue;
      const [x, y] = t ? this.where(t, now) : [f.x, f.y], o = t ? t.size / 2 : 0, at = spot(x + o, 1.3 + k * 0.9, y + o); if (!at) continue;
      c.save(); c.globalAlpha = k < 0.75 ? 1 : (1 - k) * 4; c.font = `800 ${f.text === "CRIT!" ? 34 : 26}px 'Alegreya Sans', sans-serif`; c.textAlign = "center"; c.textBaseline = "middle"; c.lineWidth = 5; c.strokeStyle = "rgba(0,0,0,.85)"; c.strokeText(f.text, ...at); c.fillStyle = f.color; c.fillText(f.text, ...at); c.restore();
    }
  }
}
