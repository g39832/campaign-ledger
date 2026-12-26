/* The battle map as a 3D tabletop. It sits under MapView (mapview.js) and only changes how things are
   drawn and which square is under the pointer, so every tool works the same in 2D and 3D.

   It gets the same data as the 2D map. What a player isn't allowed to see never reached this device,
   so turning the camera can't show it.

   The floor is the 2D map's own picture laid over the land (terrain3d.js: pits, trenches, platforms,
   water). Walls rise from the marked squares, and MODELS builds the doors, furniture, trees and machines
   out of simple shapes. One square is 1 unit; y is up. Enemies are miniatures sculpted in figures3d.js;
   heroes stand as their pictures; anim3d.js moves both. effects3d.js draws spells, lighting3d.js holds the
   moods, surface3d.js the materials.

   What happens in the fight comes in through show() (an attack or spell, from MapView.attackFx) and
   hpChanged(). A hit's flinch, number, HP bar and fall all wait for the moment it lands. */
import * as T from "./vendor/three-188-2.js?v=215";
import { Actor, MOVES, DEATH_MS } from "./anim3d.js?v=215";
import { planAttack } from "./attacks3d.js?v=215";
import { Effects, SPELLS, auraKinds } from "./effects3d.js?v=215";
import { resolve as lightFor } from "./lighting3d.js?v=215";
import { Land } from "./terrain3d.js?v=215";
import { U, make, glow, water, lava, LightMap } from "./surface3d.js?v=215";

/* How much this device draws. fine: grain, shine and reflections; idle: breathing, drifting dust, flicker. */
const QUALITY = {
  low: { fine: false, lamps: 2, flashes: 1, shadow: 0, particles: 500, amount: 0.4, idle: false, dpr: 1.5, floor: 2048 },
  medium: { fine: true, lamps: 3, flashes: 2, shadow: 1024, particles: 1600, amount: 0.7, idle: true, dpr: 1.5, floor: 3072 },
  high: { fine: true, lamps: 5, flashes: 3, shadow: 2048, particles: 4500, amount: 1, idle: true, dpr: 2, floor: 4096 },
};
export function pickQuality() {
  const want = window.FX && FX.prefs.detail; if (QUALITY[want]) return want;
  let slow = null; try { slow = sessionStorage.getItem("map-3d-slow"); } catch (e) { /* private window */ }
  if (QUALITY[slow]) return slow; // it struggled earlier today
  const touch = matchMedia("(pointer: coarse)").matches, side = Math.min(screen.width, screen.height);
  return touch && side < 700 ? "low" : touch || (navigator.hardwareConcurrency || 8) <= 4 ? "medium" : "high";
}

const TERRAIN = window.MapView.TERRAIN;
const WALL_H = 0.8;
const WALLS = new Set(["wall", "bulkhead", "concretewall", "hull", "sealed", "panel", "redlight", "camera", "viewport", "beacon"]);
const DOORS = new Set(["door", "blastdoor", "silodoor", "hatch", "airlock", "forcefield"]);
// several squares side by side make one big model
const JOINED = new Set(["table", "missile", "tent", "reactor", "fueltank", "engine", "gallows", "helm", "bunk", "berth", "barricade"]);
const FLAT_TOKENS = new Set(["trap", "marker", "object"]);
const FLAT_FX = new Set(["float", "word"]); // drawn on the glass instead of on the table
const isDown = (t) => t.status === "dead" || t.status === "defeated" || t.status === "unconscious" || t.status === "stable" || t.health === "down"; // out cold counts: they lie where they fell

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
  machinery: (w, d, r) => [box(0, 0.32, 0, 0.88, 0.64, 0.8, "#565c63"), cyl(-0.2, 0.74, 0, 0.24, 0.24, "#7b828a"), box(0.24, 0.42, 0.41, 0.2, 0.12, 0.02, r() < 0.5 ? "#7be08a" : "#ffb347", "blink")],
  cryo: () => [cyl(0, 0.07, 0, 0.8, 0.14, "#4b5a64"), cyl(0, 0.5, 0, 0.42, 0.6, "#8fe3ff", "glow"), cyl(0, 0.5, 0, 0.64, 0.74, "#a8ecff", "glass"), cyl(0, 0.92, 0, 0.76, 0.1, "#4b5a64")],
  turret: () => [cyl(0, 0.16, 0, 0.6, 0.32, "#3b4047"), ball(0, 0.42, 0, 0.5, 0.36, "#5b626b"), box(0, 0.44, 0.34, 0.1, 0.1, 0.44, "#22252a"), box(0, 0.54, 0.2, 0.08, 0.05, 0.05, "#ff4a3d", "blink")],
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
  pillar: () => [box(0, 0.06, 0, 0.72, 0.12, 0.72, "#8f887c"), cyl(0, 0.78, 0, 0.5, 1.4, "#a19a8d"), box(0, 1.5, 0, 0.7, 0.12, 0.7, "#8f887c")],
  brazier: () => [cyl(0, 0.05, 0, 0.42, 0.1, "#3a3532"), cyl(0, 0.28, 0, 0.1, 0.42, "#3a3532"), ["bowl", 0, 0.56, 0, 0.56, 0.22, 0.56, "#4a433e"], cyl(0, 0.63, 0, 0.42, 0.05, "#ff8a3a", "glow")],
  barrel: (w, d, r) => { const a = r() * 6; return [cyl(0, 0.33, 0, 0.5, 0.66, "#7d5a36"), cyl(0, 0.16, 0, 0.53, 0.05, "#4c4a48", "metal"), cyl(0, 0.5, 0, 0.53, 0.05, "#4c4a48", "metal"), box(Math.cos(a) * 0.08, 0.665, Math.sin(a) * 0.08, 0.08, 0.02, 0.08, "#4a3420")]; },
  redlight: () => [ball(0, WALL_H + 0.05, 0, 0.26, 0.2, "#ff4a33", "blink")],
  beacon: () => [cyl(0, WALL_H + 0.08, 0, 0.22, 0.16, "#ffae2b", "blink")],
  camera: () => [cyl(0, WALL_H + 0.08, 0, 0.08, 0.16, "#8a929b"), box(0, WALL_H + 0.18, 0.06, 0.14, 0.12, 0.28, "#aab1b8"), box(0, WALL_H + 0.18, 0.21, 0.07, 0.07, 0.02, "#ff4a33", "blink")],
};
const LAMPS = { redlight: "#ff3a22", beacon: "#ff9a1f", lava: "#ff6a1c", reactor: "#58ffa4", cryo: "#7fdcff", terminal: "#4fd0c0", console: "#f0a63a", engine: "#6bb8ff", helm: "#64c8ff", brazier: "#ff9440" };
// what each thing is made of; anything not here is steel
const MADE = { tree: "leaf", foliage: "leaf", rubble: "stone", rock: "stone", pillar: "stone", stairs: "stone", table: "wood", crate: "wood", barrel: "wood", weaponrack: "wood", target: "wood", banner: "wood", barricade: "wood", gallows: "wood", fence: "wood", door: "wood", tent: "clay" };
const WALL_OF = { wall: "stone", concretewall: "concrete", beacon: "concrete" };
const DECOR = { torch: { every: 5, color: "#ff9a4a", power: 0.75, reach: 5 }, panel: { every: 4.5, color: "#d3e8ff", power: 0.8, reach: 4.2 }, warning: { every: 6, color: "#ff5a34", power: 0.45, reach: 3.8 } };
// looks that are a blow with something held, when they come from close by
const KIND_ONES = new Set(["heal", "shimmer", "ward", "blur", "cosmic", "totem", "rewind", "forge", "summon"]);
const FLAT_LOOKS = new Set(["totem", "rewind", "forge", "summon", "rocks", "mendground", "cosmic", "hug"]); // these also keep their drawing on the table

const rndFor = (x, y) => { let s = (x * 73856093) ^ (y * 19349663) ^ 0x5bd1e995; return () => { s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x6d2b79f5 | 0; return ((s ^ (s >>> 13)) >>> 0) / 4294967296; }; };

const BASE = 0.04; // how thick a piece's base is
/** The ring under a chosen piece: flat on the floor, with a small arrow at the front showing which way it faces. */
function ringShape(s) {
  const at = [], index = [], n = 48, quad = (a) => { const k = at.length / 3 - 2; if (a) index.push(k - 2, k + 1, k, k - 2, k - 1, k + 1); }, r0 = 0.425 * s, r1 = r0 + 0.045 * Math.sqrt(s), tip = r1 + 0.1 * Math.sqrt(s);
  for (let i = 0; i <= n; i++) { const a = i / n * Math.PI * 2; at.push(Math.sin(a) * r0, 0, Math.cos(a) * r0, Math.sin(a) * r1, 0, Math.cos(a) * r1); quad(i > 0); }
  const k = at.length / 3, w = 0.075 * Math.sqrt(s); at.push(-w, 0, r1 - 0.004, w, 0, r1 - 0.004, 0, 0, tip); index.push(k, k + 1, k + 2);
  const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(at, 3)); g.setIndex(index); return g;
}
export class Map3D {
  constructor(view, figures) {
    this.view = view; this.figures = figures; this.sculpts = new Map(); this.clays = {};
    this.level = pickQuality(); const q = this.quality = QUALITY[this.level]; this.small = this.level === "low"; // low: a lighter picture
    this.calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.gl = document.createElement("canvas");
    this.gl.className = "map-canvas map-3d";
    this.renderer = new T.WebGLRenderer({ canvas: this.gl, antialias: true, powerPreference: "high-performance" });
    this.renderer.shadowMap.enabled = !!q.shadow;
    this.renderer.shadowMap.type = T.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.toneMapping = q.fine ? 7 : T.NoToneMapping; // 7: Khronos neutral, which keeps the map's own colors
    view.stage.prepend(this.gl);
    this.gl.addEventListener("webglcontextlost", (e) => { e.preventDefault(); if (this.onLost) this.onLost(); });
    this.scene = new T.Scene();
    this.scene.background = new T.Color("#0e0b08"); this.scene.fog = new T.Fog("#0e0b08", 900, 1000);
    this.camera = new T.PerspectiveCamera(38, 1, 0.1, 600);
    this.cam = { x: 0, z: 0, turn: 0, tilt: 0.72, dist: 20 }; // tilt: 0 looks straight down
    this.soft = { x: 0, z: 0, turn: 0, dist: 0 };             // how far the picture still is from cam: it eases to nothing
    this.hemi = new T.HemisphereLight("#fff4e0", "#6b6258", 2.3); this.scene.add(this.hemi);
    this.sun = new T.DirectionalLight("#ffe9c8", 1.7);
    this.sun.castShadow = !!q.shadow;
    this.sun.shadow.mapSize.set(q.shadow || 512, q.shadow || 512);
    this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.03; this.sun.shadow.radius = 2.5;
    this.scene.add(this.sun, this.sun.target);
    this.lights = Array.from({ length: q.lamps }, () => { const l = new T.PointLight("#fff", 0, 5, 1.4); l.userData = { at: null, on: 0 }; this.scene.add(l); return l; });
    this.shapes = { box: new T.BoxGeometry(1, 1, 1), cyl: new T.CylinderGeometry(0.5, 0.5, 1, 18), cone: new T.ConeGeometry(0.5, 1, 18), ball: new T.IcosahedronGeometry(0.5, q.fine ? 2 : 0), tent: new T.ConeGeometry(Math.SQRT1_2, 1, 4).rotateY(Math.PI / 4), bowl: new T.CylinderGeometry(0.5, 0.28, 1, 18) };
    this.looks = { glow: glow({}), blink: glow({}, true), glass: new T.MeshBasicMaterial({ transparent: true, opacity: 0.28, depthWrite: false }), edge: new T.MeshLambertMaterial({ color: "#3b2716" }), dark: new T.MeshLambertMaterial({ color: "#0c0d10" }) };
    for (const k of ["stone", "metal", "wood", "leaf", "clay", "concrete", "earth"]) this.looks[k] = make(k, { flatShading: true }, q);
    this.wallMats = Object.fromEntries(["stone", "metal", "concrete"].map((k) => [k, make(k, { vertexColors: true }, q)]));
    this.landMat = make("earth", { vertexColors: true, side: T.DoubleSide }, q); this.waterMat = water(q); this.lavaMat = lava();
    if (q.fine) this.scene.environment = this.surroundings();
    this.world = new T.Group(); this.scene.add(this.world); // everything that's part of the map itself
    this.pieces = new Map();                                // token id -> its standing piece
    this.ray = new T.Raycaster(); this.floor = new T.Plane(new T.Vector3(0, 1, 0), 0);
    this.lamps = []; this.springs = []; this.raf = 0; this.dirty = true; this.last = 0; this.changes = []; this.later = []; this.shakes = []; this.slowFor = 0; this.touched = 0;
    this.land = new Land({ cols: 1, rows: 1 }); this.bake = new LightMap(); this.mood = lightFor({});
    this.fx = new Effects({ scene: this.scene, quality: q, wall: (x, z) => this.solidAt(Math.floor(x), Math.floor(z)), fluid: (x, z) => this.land.fluid(x, z) });
    // the 2D map's own drawing code, pointed at another canvas
    this.flat = Object.create(view); this.flat.view = { s: 1, tx: 0, ty: 0 }; this.flat.layer = null;
    this.under = this.sheet(0.016, true, 1); this.over = this.sheet(0.06, false, 20);
  }
  /** A soft room of light for steel and water to reflect. */
  surroundings() {
    const s = new T.Scene(), ball = new T.Mesh(new T.IcosahedronGeometry(10, 3), new T.MeshBasicMaterial({ side: T.BackSide, vertexColors: true })), p = ball.geometry.getAttribute("position"), c = [], a = new T.Color("#4a4238"), b = new T.Color("#c9d3de"), t = new T.Color();
    for (let i = 0; i < p.count; i++) { t.copy(a).lerp(b, Math.max(0, Math.min(1, p.getY(i) / 14 + 0.45))); c.push(t.r, t.g, t.b); }
    ball.geometry.setAttribute("color", new T.Float32BufferAttribute(c, 3)); s.add(ball);
    for (const [x, z, k] of [[5, -6, 5], [-6, 3, 3]]) { const m = new T.Mesh(new T.BoxGeometry(3, 0.3, 3), new T.MeshBasicMaterial({ color: new T.Color(k, k * 0.95, k * 0.85) })); m.position.set(x, 6.5, z); s.add(m); }
    const gen = new T.PMREMGenerator(this.renderer); this.envTarget = gen.fromScene(s, 0.06); gen.dispose(); s.traverse((o) => { if (o.geometry) { o.geometry.dispose(); o.material.dispose(); } });
    return this.envTarget.texture;
  }
  /** A see-through sheet over the table, for areas, rulers and drawn effects. It follows the land. */
  sheet(y, depthTest, order) {
    const canvas = document.createElement("canvas"), tex = new T.CanvasTexture(canvas), flat = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    tex.colorSpace = T.SRGBColorSpace; tex.generateMipmaps = false; tex.minFilter = 1006; // linear
    const mesh = new T.Mesh(flat, new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, depthTest, toneMapped: false, fog: false }));
    mesh.position.y = y; mesh.renderOrder = order; mesh.visible = false; mesh.frustumCulled = false;
    this.scene.add(mesh);
    return { canvas, tex, mesh, flat, used: false };
  }
  dispose() {
    cancelAnimationFrame(this.raf); clearTimeout(this.warmSoon); this.gone = true;
    this.clearWorld(); for (const id of [...this.pieces.keys()]) this.dropPiece(id);
    if (this.speck) this.speck.geometry.dispose(); if (this.warm) { this.warm.traverse((o) => { if (o.isInstancedMesh) o.dispose(); if (o.userData.sample) o.material.dispose(); if (o.skeleton) o.skeleton.dispose(); if (o.isMesh) o.geometry.dispose(); }); }
    this.fx.dispose(); this.bake.dispose(); if (this.envTarget) this.envTarget.dispose();
    if (this.baseTop) this.baseTop.dispose(); for (const s of this.sculpts.values()) [...Object.values(s.geos), ...Object.values(s.far)].forEach((g) => g.dispose());
    for (const g of Object.values(this.shapes)) g.dispose();
    for (const m of [...Object.values(this.looks), ...Object.values(this.wallMats), ...Object.values(this.clays), this.landMat, this.waterMat, this.lavaMat, this.floorMat]) if (m) m.dispose();
    for (const s of [this.under, this.over]) { s.tex.dispose(); s.flat.dispose(); s.mesh.material.dispose(); } if (this.floorTex) this.floorTex.dispose(); if (this.spot) this.spot.dispose();
    this.sun.shadow.dispose(); this.gl.remove(); this.renderer.dispose(); this.renderer.forceContextLoss();
  }

  // ---- camera ------------------------------------------------------------------------
  place() {
    const c = this.cam, o = this.soft, m = this.view.map, w = this.view.w || 1, h = this.view.h || 1;
    c.tilt = Math.max(0.02, Math.min(1.12, c.tilt)); // never down to eye level: this is a tabletop
    c.x = Math.max(0, Math.min(m.cols, c.x)); c.z = Math.max(0, Math.min(m.rows, c.z));
    c.dist = Math.max(5, Math.min(Math.max(m.cols, m.rows) * 4 + 10, c.dist));
    const dist = c.dist * Math.exp(o.dist), turn = c.turn + o.turn, x = c.x + o.x, z = c.z + o.z, r = Math.sin(c.tilt) * dist;
    this.camera.aspect = w / h;
    this.camera.position.set(x + Math.sin(turn) * r, Math.cos(c.tilt) * dist, z + Math.cos(turn) * r);
    this.camera.lookAt(x, 0, z);
    this.camera.updateProjectionMatrix(); this.camera.updateMatrixWorld();
    const f = this.mood.fog, fog = this.scene.fog; fog.near = f > 0.01 ? dist * 1.08 : 1e5; fog.far = f > 0.01 ? dist * (1.2 + 1.5 / f) : 2e5;
  }
  /** Change where the camera looks, and let the picture catch up smoothly. */
  ease(change) {
    const c = this.cam, o = this.soft, was = { x: c.x, z: c.z, turn: c.turn, dist: c.dist }; change(); this.place();
    if (this.calm || !this.mapId) return this.invalidate();
    o.x += was.x - c.x; o.z += was.z - c.z; o.turn += was.turn - c.turn; o.dist += Math.log(was.dist / c.dist); this.invalidate();
  }
  /** The closest view that still shows this rectangle of squares. */
  frame(x0, z0, x1, z1) {
    const v = new T.Vector3(), m = this.view.map, mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, keep = Object.assign({}, this.soft); Object.assign(this.soft, { x: 0, z: 0, turn: 0, dist: 0 });
    let lo = 5, hi = Math.max(m.cols, m.rows) * 4 + 10;
    const corners = () => { this.place(); return [[x0, z0], [x1, z0], [x0, z1], [x1, z1]].map(([x, z]) => { v.set(x, 0, z).project(this.camera); return [v.x, v.y]; }); };
    const middle = () => { // the far side looks smaller, so aim a little nearer to center what's on screen
      for (let i = 0; i < 4; i++) { const ys = corners().map((c) => c[1]), off = (Math.max(...ys) + Math.min(...ys)) / 2, by = off * this.cam.dist * 0.42; this.cam.x -= Math.sin(this.cam.turn) * by; this.cam.z -= Math.cos(this.cam.turn) * by; }
    };
    for (let i = 0; i < 14; i++) { // the closest that still shows all four corners
      Object.assign(this.cam, { x: mx, z: mz, dist: (lo + hi) / 2 }); middle();
      if (corners().every(([x, y]) => Math.abs(x) < 0.95 && Math.abs(y) < 0.86)) hi = this.cam.dist; else lo = this.cam.dist;
    }
    Object.assign(this.cam, { x: mx, z: mz, dist: hi }); middle(); Object.assign(this.soft, keep);
  }
  fit() {
    const m = this.view.map, mine = this.view.opts.role === "player" && m.fog_enabled && this.view.tokens.find((t) => t.own);
    const whole = Object.assign({}, this.cam), who = this.view.tokens.filter((t) => t.kind === "pc" || t.kind === "enemy");
    const again = this.asked; this.asked = false; // the button, not the map opening or the window changing size
    this.ease(() => {
      if (mine) { Object.assign(this.cam, { x: mine.x + mine.size / 2, z: mine.y + mine.size / 2, dist: 15 }); return; }
      this.frame(0, 0, m.cols, m.rows);
      // pressed again while the whole map already shows: come in on the fight
      if (who.length > 1 && Math.hypot(whole.x - this.cam.x, whole.z - this.cam.z) < 0.05 && Math.abs(whole.dist - this.cam.dist) < 0.05 && again) this.frame(Math.min(...who.map((t) => t.x)) - 1.5, Math.min(...who.map((t) => t.y)) - 1.5, Math.max(...who.map((t) => t.x + t.size)) + 1.5, Math.max(...who.map((t) => t.y + t.size)) + 1.5);
    });
  }
  zoom(f) { this.touched = performance.now(); this.ease(() => { this.cam.dist /= f; }); }
  turn(by) { this.touched = performance.now(); this.ease(() => { this.cam.turn += by; }); }
  /** The turn moved to someone who's off the screen: slide over to them, unless you're busy with the camera. */
  follow(t) {
    if (this.calm || performance.now() - this.touched < 5000 || this.view.drag) return;
    const v = new T.Vector3(t.x + t.size / 2, 0.4, t.y + t.size / 2).project(this.camera);
    if (Math.abs(v.x) > 0.82 || Math.abs(v.y) > 0.78) this.ease(() => { this.cam.x = t.x + t.size / 2; this.cam.z = t.y + t.size / 2; });
  }
  /** Where the pointer's line of sight meets the ground, in squares. */
  ground(px, py) {
    this.aimRay(px, py);
    const hit = this.land.meet(this.ray.ray, this.floor, new T.Vector3());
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
    this.touched = performance.now();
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
    this.touched = performance.now();
    const dist = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, ang = Math.atan2(b[1] - a[1], b[0] - a[0]), my = (a[1] + b[1]) / 2;
    if (d.p3) { let t = ang - d.p3.ang; if (t > Math.PI) t -= Math.PI * 2; if (t < -Math.PI) t += Math.PI * 2;
      this.cam.turn += t; this.cam.dist *= d.p3.dist / dist; this.cam.tilt -= (my - d.p3.my) * 0.004; }
    d.p3 = { dist, ang, my };
    this.invalidate();
  }

  // ---- the map itself ---------------------------------------------------------------------
  clearWorld() {
    for (const o of [...this.world.children]) { this.world.remove(o); if (o.isInstancedMesh) o.dispose(); else o.geometry.dispose(); }
    this.walls = null; if (this.sheetGeo) { this.sheetGeo.dispose(); this.sheetGeo = null; }
  }
  solidAt(x, y) { const k = this.view.map.terrain[x + "," + y]; return WALLS.has(k) || k === "rock"; }
  /** 1 lit, less for squares in the dark (the DM's view of fog) or seen before but out of sight. */
  lit(x, y) {
    const m = this.view.map, i = y * m.cols + x, dm = this.view.opts.role === "dm";
    if (!m.fog_enabled) return 1;
    if (x < 0 || y < 0 || x >= m.cols || y >= m.rows) return 0.3;
    if ((m.revealed || "")[i] !== "1") return dm ? 0.45 : 0.05;
    return !dm && m.visible && m.visible[i] !== "1" ? 0.4 : 1;
  }
  /** Set the lights for this map's mood. */
  relight() {
    const m = this.view.map, L = this.mood = lightFor(m), far = Math.max(m.cols, m.rows);
    this.hemi.color.set(L.sky); this.hemi.groundColor.set(L.ground); this.hemi.intensity = L.ambient * (this.quality.fine ? 1.25 : 1.6);
    if (this.quality.fine) this.scene.environmentIntensity = 0.16 + L.ambient * 0.22;
    this.sun.color.set(L.sunColor); this.sun.intensity = L.sun; this.sun.shadow.intensity = L.shadows;
    this.sun.target.position.set(m.cols / 2, 0, m.rows / 2); this.sun.position.set(m.cols / 2 + L.angle[0] * far, L.angle[1] * far + 2, m.rows / 2 + L.angle[2] * far);
    this.scene.background.set(L.fogColor).multiplyScalar(0.8); this.scene.fog.color.copy(this.scene.background);
    U.uLamps.value = L.lamps; U.uFlick.value = L.flicker; U.uGlow.value = 0.55 + 0.45 * L.glow;
    this.cardShade = 0.78 + 0.22 * Math.min(1, L.ambient);
    const half = Math.hypot(m.cols, m.rows) / 2 + 2, s = this.sun.shadow.camera;
    Object.assign(s, { left: -half, right: half, top: half, bottom: -half, near: 0.5, far: far * 4 + 20 }); s.updateProjectionMatrix();
  }
  build() {
    const v = this.view, m = v.map, cp = m.cell_px, dm = v.opts.role === "dm";
    // the floor: the 2D map's own picture, with the fog on it
    const { W, H } = v.worldSize(), k = Math.min(1.5, this.quality.floor / Math.max(W, H));
    if (!this.floorCanvas) { this.floorCanvas = document.createElement("canvas"); }
    const fc = this.floorCanvas, w = Math.ceil(W * k), h = Math.ceil(H * k), g = fc.getContext("2d");
    if (fc.width !== w || fc.height !== h || !this.floorTex) {
      fc.width = w; fc.height = h;
      if (this.floorTex) this.floorTex.dispose();
      this.floorTex = new T.CanvasTexture(fc); this.floorTex.colorSpace = T.SRGBColorSpace; this.floorTex.anisotropy = this.small ? 2 : 8;
      if (this.floorMat) this.floorMat.dispose();
      this.floorMat = make("floor", { map: this.floorTex }, this.quality);
    }
    const art = JSON.stringify([v.groundKey, !!v.bg, v.bg && v.bg.src, k]);
    if (art !== this.artKey) { this.artKey = art; this.flat.buildLayer(k); }
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = "#0e0b08"; g.fillRect(0, 0, w, h);
    if (v.bg) g.drawImage(v.bg, 0, 0, v.bg.naturalWidth * k, v.bg.naturalHeight * k);
    g.drawImage(this.flat.layer, m.offset_x * k, m.offset_y * k, m.cols * cp * k, m.rows * cp * k);
    if (m.fog_enabled) { g.imageSmoothingEnabled = false; g.drawImage(v.fogPicture(dm), m.offset_x * k, m.offset_y * k, m.cols * cp * k, m.rows * cp * k); g.imageSmoothingEnabled = true; }
    this.floorTex.needsUpdate = true;

    this.clearWorld(); this.relight();
    const land = this.land = new Land(m), x0 = -m.offset_x / cp, z0 = -m.offset_y / cp, sw = W / cp, sd = H / cp, uv = (x, z) => [(x - x0) / sw, 1 - (z - z0) / sd], put = (geo, mat, o) => { const x = new T.Mesh(geo, mat); x.receiveShadow = true; Object.assign(x, o); this.world.add(x); return x; };
    if (!land.any) put(new T.PlaneGeometry(sw, sd).rotateX(-Math.PI / 2), this.floorMat).position.set(x0 + sw / 2, 0, z0 + sd / 2);
    else {
      const made = land.build(uv, (x, y) => this.lit(x, y)); this.sheetGeo = made.sheet;
      put(made.ground, this.floorMat, { castShadow: true }); if (made.sides) put(made.sides, this.landMat, { castShadow: true });
      if (made.water) put(made.water, this.waterMat, { renderOrder: 3 }); if (made.lava) put(made.lava, this.lavaMat);
      const x1 = x0 + sw, z1 = z0 + sd; // the picture beyond the squares
      for (const [a, b, c, d] of [[x0, z0, x1, 0], [x0, m.rows, x1, z1], [x0, 0, 0, m.rows], [m.cols, 0, x1, m.rows]]) if (c - a > 0.01 && d - b > 0.01) { const e = new T.PlaneGeometry(c - a, d - b).rotateX(-Math.PI / 2), q = e.getAttribute("uv"), n = e.getAttribute("position"); for (let i = 0; i < q.count; i++) q.setXY(i, ...uv(n.getX(i) + (a + c) / 2, n.getZ(i) + (b + d) / 2)); put(e, this.floorMat).position.set((a + c) / 2, 0, (b + d) / 2); }
    }
    const deep = Math.min(0, ...land.levels), table = put(new T.BoxGeometry(sw + 1.6, 0.5, sd + 1.6), land.levels.some((l) => l < -1) ? this.looks.dark : this.looks.edge);
    table.position.set(x0 + sw / 2, -0.27 + deep, z0 + sd / 2);
    if (deep < 0) for (const [x, z, a, b] of [[x0 + sw / 2, z0 - 0.4, sw + 1.6, 0.8], [x0 + sw / 2, z0 + sd + 0.4, sw + 1.6, 0.8], [x0 - 0.4, z0 + sd / 2, 0.8, sd], [x0 + sw + 0.4, z0 + sd / 2, 0.8, sd]]) { const rim = put(new T.BoxGeometry(a, 0.5 - deep, b), this.looks.edge); rim.position.set(x, -0.27 + deep / 2, z); }
    if (!Object.keys(m.terrain || {}).length) { // a blank map: a raised wooden edge, so it still looks like a table
      for (const [x, z, a, b] of [[m.cols / 2, -0.2, m.cols + 0.8, 0.4], [m.cols / 2, m.rows + 0.2, m.cols + 0.8, 0.4], [-0.2, m.rows / 2, 0.4, m.rows], [m.cols + 0.2, m.rows / 2, 0.4, m.rows]]) put(new T.BoxGeometry(a, 0.5, b), this.looks.wood, { castShadow: true }).position.set(x, 0.1, z);
    }

    const kinds = new Map(Object.entries(m.terrain || {})), at = (x, y) => kinds.get(x + "," + y), wallAt = (x, y) => WALLS.has(at(x, y)), props = new Map();
    this.lamps = []; this.springs = []; this.parts = {};
    this.buildWalls(kinds, wallAt, uv);
    const done = new Set();
    for (const [key, kind] of kinds) {
      const c = key.indexOf(","), x = +key.slice(0, c), y = +key.slice(c + 1);
      if (done.has(key)) continue;
      const lit = this.lit(x, y), base = land.any ? land.height(x + 0.5, y + 0.5) : 0, stuff = MADE[kind] || "metal";
      if (DOORS.has(kind)) { this.door(kind, x, y, wallAt, lit); continue; }
      if (kind === "fence") { // a post, and rails toward the fences beside it
        const parts = [box(0, 0.26, 0, 0.1, 0.52, 0.1, "#6d4c2c")], ways = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([a, b]) => at(x + a, y + b) === "fence");
        for (const [a, b] of ways.length ? ways : [[1, 0], [-1, 0]]) for (const h2 of [0.2, 0.42]) parts.push(box(a * 0.25, h2, b * 0.25, a ? 0.5 : 0.05, 0.06, b ? 0.5 : 0.05, "#8a6640"));
        this.add(parts, x + 0.5, y + 0.5, lit, 0, "wood"); continue;
      }
      if (kind === "stairs") { // five steps down into the dark
        const [a, b] = land.into(x, y), parts = [0, 1, 2, 3].map((i) => box(0, -0.9 + (0.72 - i * 0.18) / 2, 0.4 - i * 0.2, 1, 0.72 - i * 0.18, 0.2, "#b0a07c"));
        this.add(parts, x + 0.5, y + 0.5, lit, Math.atan2(a, b), "stone"); continue;
      }
      if (kind === "railing" || kind === "catwalk") { // a rail along every open edge
        const parts = [], drop = (a, b) => { const o = at(x + a, y + b); return kind === "railing" ? !["platform", "railing", "ramp"].includes(o) && !WALLS.has(o) : ["shaft", "pit", "void"].includes(o); };
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (drop(a, b)) { for (const h2 of [0.24, 0.46]) parts.push(box(a * 0.46, h2, b * 0.46, a ? 0.04 : 1, 0.04, b ? 0.04 : 1, "#8b9097")); for (const e of [-0.46, 0]) parts.push(box(a * 0.46 + (a ? 0 : e), 0.23, b * 0.46 + (b ? 0 : e), 0.05, 0.46, 0.05, "#6d737b")); }
        if (parts.length) this.add(parts, x + 0.5, y + 0.5, lit, 0, "metal", base); continue;
      }
      let w1 = 1, d1 = 1;
      if (JOINED.has(kind)) {
        while (at(x + w1, y) === kind && !done.has(x + w1 + "," + y)) w1++;
        const row = (yy) => { for (let i = 0; i < w1; i++) if (at(x + i, yy) !== kind || done.has(x + i + "," + yy)) return false; return true; };
        if (at(x, y - 1) !== kind) while (row(y + d1)) d1++;
        for (let i = 0; i < w1; i++) for (let j = 0; j < d1; j++) done.add(x + i + "," + (y + j));
      }
      const cx = x + w1 / 2, cz = y + d1 / 2;
      if (LAMPS[kind] && lit > 0.3) this.lamps.push({ x: cx, z: cz, y: base + (kind === "lava" ? 0.45 : 1.1), color: LAMPS[kind], power: kind === "lava" ? 0.42 : kind === "brazier" ? 1.4 : ["terminal", "console", "helm"].includes(kind) ? 0.4 : 0.9, reach: kind === "lava" ? 3.4 : kind === "brazier" ? 5.5 : 4, hot: kind === "lava" });
      if (lit > 0.5 && ["lava", "brazier", "machinery", "reactor", "grate", "pipes", "coolant", "engine"].includes(kind)) this.springs.push({ kind, x: cx, y: base, z: cz, seed: (x * 7 + y * 13) % 17 });
      const model = MODELS[kind];
      if (model) { this.add(model(w1, d1, rndFor(x, y)), cx, cz, lit, 0, stuff, base); for (let i = 0; i < w1; i++) for (let j = 0; j < d1; j++) props.set(x + i + "," + (y + j), 1); }
    }
    for (const c of m.chests || []) this.chest(c);
    this.decorate(kinds, at, wallAt);
    this.flushParts(); this.bake.build(m, this.lamps, (x, y) => wallAt(x, y), props);

    for (const sheet of [this.under, this.over]) {
      const q = Math.min(1, (this.small ? 1024 : 1536) / Math.max(m.cols * cp, m.rows * cp));
      sheet.k = q; sheet.canvas.width = Math.ceil(m.cols * cp * q); sheet.canvas.height = Math.ceil(m.rows * cp * q); sheet.tex.dispose();
      if (this.sheetGeo) { sheet.mesh.geometry = this.sheetGeo; sheet.mesh.scale.set(1, 1, 1); sheet.mesh.position.x = sheet.mesh.position.z = 0; }
      else { sheet.mesh.geometry = sheet.flat; sheet.mesh.scale.set(m.cols, 1, m.rows); sheet.mesh.position.x = m.cols / 2; sheet.mesh.position.z = m.rows / 2; }
    }
  }
  /** Torches, light panels or warning lamps along the walls, if the mood calls for them. */
  decorate(kinds, at, wallAt) {
    const D = DECOR[this.mood.decor], put = []; if (!D) return;
    for (const [nx, nz] of [[0, 1], [1, 0], [-1, 0]]) for (const [key, kind] of kinds) {
      if (!["wall", "bulkhead", "concretewall", "hull"].includes(kind) || put.length > 70) continue;
      const i = key.indexOf(","), x = +key.slice(0, i), y = +key.slice(i + 1), o = at(x + nx, y + nz);
      if (!o || WALLS.has(o) || DOORS.has(o) || MODELS[o] || (this.land.any && this.land.height(x + nx + 0.5, y + nz + 0.5) < -0.1) || this.lit(x + nx, y + nz) < 0.35) continue;
      const wx = x + 0.5 + nx * 0.5, wz = y + 0.5 + nz * 0.5; if (put.some((p) => Math.hypot(p[0] - wx, p[1] - wz) < D.every)) continue;
      put.push([wx, wz]); const turn = Math.atan2(nx, nz), lit = this.lit(x + nx, y + nz), lx = wx + nx * 0.16, lz = wz + nz * 0.16;
      if (this.mood.decor === "torch") { this.add([box(0, 0.4, 0.04, 0.09, 0.12, 0.06, "#37322e"), ["cyl", 0, 0.5, 0.11, 0.05, 0.26, 0.05, "#5b3d22", "wood"], ["bowl", 0, 0.63, 0.13, 0.1, 0.07, 0.1, "#37322e"], ["ball", 0, 0.68, 0.13, 0.08, 0.1, 0.08, "#ffb45e", "glow"]], wx, wz, lit, turn, "metal"); this.springs.push({ kind: "torch", x: wx + nx * 0.13, y: 0.7, z: wz + nz * 0.13, seed: x + y }); }
      else if (this.mood.decor === "panel") this.add([box(0, 0.62, 0.015, 0.7, 0.1, 0.03, "#4b525b"), box(0, 0.62, 0.035, 0.6, 0.05, 0.02, "#dcecff", "glow")], wx, wz, lit, turn, "metal");
      else this.add([box(0, 0.6, 0.02, 0.2, 0.14, 0.04, "#3a3f45"), box(0, 0.6, 0.05, 0.12, 0.07, 0.04, "#ff6a3c", "blink")], wx, wz, lit, turn, "metal");
      this.lamps.push({ x: lx, z: lz, y: 0.78, color: D.color, power: D.power, reach: D.reach });
    }
  }
  /** Walls: tops carry the 2D map's picture, sides only where there's open floor beside them. */
  buildWalls(kinds, wallAt, uv) {
    const top = { p: [], n: [], u: [] }, sides = {}, col = new T.Color(), H = WALL_H;
    const quad = (o, a, b, c, d, n) => { o.p.push(...a, ...b, ...c, ...a, ...c, ...d); for (let i = 0; i < 6; i++) o.n.push(...n); };
    for (const [key, kind] of kinds) {
      if (!WALLS.has(kind)) continue;
      const i = key.indexOf(","), x = +key.slice(0, i), y = +key.slice(i + 1), of = WALL_OF[kind] || "metal", side = sides[of] = sides[of] || { p: [], n: [], c: [] }, lit = this.lit(x, y);
      quad(top, [x, H, y], [x, H, y + 1], [x + 1, H, y + 1], [x + 1, H, y], [0, 1, 0]);
      for (const [a, b] of [[x, y], [x, y + 1], [x + 1, y + 1], [x, y], [x + 1, y + 1], [x + 1, y]]) top.u.push(...uv(a, b));
      col.set(TERRAIN[kind].fill).lerp(new T.Color(kind === "viewport" ? "#3f6fb0" : "#8f8a82"), 0.42).multiplyScalar(lit);
      const trim = "#" + new T.Color(TERRAIN[kind].fill).lerp(new T.Color("#8f8a82"), 0.3).getHexString();
      const face = (nx, nz, a, b) => {
        if (wallAt(x + nx, y + nz)) return;
        quad(side, [a[0], H, a[1]], [a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], H, b[1]], [nx, 0, nz]);
        for (const low of [0, 1, 1, 0, 1, 0]) { const s = low ? 0.62 : 1; side.c.push(col.r * s, col.g * s, col.b * s); } // darker toward the floor
        if (this.quality.fine) this.add([box(0, H - 0.025, 0.012, 1.02, 0.07, 0.045, trim), box(0, 0.035, 0.008, 1, 0.07, 0.03, trim)], x + 0.5 + nx * 0.5, y + 0.5 + nz * 0.5, lit * 0.9, Math.atan2(nx, nz), of); // a lip along the top and a skirting
      };
      face(0, 1, [x, y + 1], [x + 1, y + 1]); face(0, -1, [x + 1, y], [x, y]); face(1, 0, [x + 1, y + 1], [x + 1, y]); face(-1, 0, [x, y], [x, y + 1]);
    }
    const mesh = (o, mat) => { const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(o.p, 3)); g.setAttribute("normal", new T.Float32BufferAttribute(o.n, 3));
      if (o.u) g.setAttribute("uv", new T.Float32BufferAttribute(o.u, 2)); else g.setAttribute("color", new T.Float32BufferAttribute(o.c, 3));
      const x = new T.Mesh(g, mat); x.castShadow = x.receiveShadow = true; this.world.add(x); return x; };
    if (!top.p.length) return;
    for (const [of, o] of Object.entries(sides)) if (o.p.length) mesh(o, this.wallMats[of]);
    this.walls = mesh(top, this.floorMat); // brushes aim at the tops
  }
  door(kind, x, y, wallAt, lit) {
    const across = wallAt(x - 1, y) || wallAt(x + 1, y) || !(wallAt(x, y - 1) || wallAt(x, y + 1)), fill = "#" + new T.Color(TERRAIN[kind].fill).lerp(new T.Color("#9a9a96"), kind === "door" ? 0.1 : 0.35).getHexString();
    const parts = [box(0, WALL_H - 0.04, 0, 1, 0.1, 0.3, fill)];
    if (kind === "forcefield") parts.push(box(0, 0.38, 0, 0.98, 0.74, 0.04, "#58d8ff", "glass"));
    const ends = across ? [wallAt(x - 1, y), wallAt(x + 1, y)] : [wallAt(x, y + 1), wallAt(x, y - 1)];
    ends.forEach((on, i) => { if (on || !(ends[0] || ends[1])) { parts.push(box((i ? 1 : -1) * 0.41, WALL_H / 2 - 0.04, 0, 0.18, WALL_H - 0.08, 0.2, fill)); if (kind !== "forcefield") parts.push(box((i ? 1 : -1) * 0.31, 0.44, 0.09, 0.03, 0.12, 0.05, "#b9a26a", "metal")); } });
    this.add(parts, x + 0.5, y + 0.5, lit, across ? 0 : Math.PI / 2, kind === "door" ? "wood" : "metal");
  }
  chest(c) {
    if (["papers", "abort", "escape", "breach", "shutter", "pipe", "cables", "crates"].includes(c.kind)) return; // these stay as drawn on the floor
    const look = { medical: "#d9dcdc", military: "#59663f", experimental: "#4a5a75", legendary: "#b98a2e", vault: "#6c747d", drop: "#7a5a3a" }[c.kind] || "#7d5b34", light = c.locked_by ? "#ff3b30" : "#5fdc7a";
    const parts = [box(0, 0.16, 0, 0.66, 0.32, 0.44, look), box(0, 0.2, 0.225, 0.1, 0.1, 0.02, c.opened ? "#3a3a3a" : light, c.opened ? null : "glow")];
    parts.push(c.opened ? box(0, 0.42, -0.24, 0.68, 0.4, 0.07, look) : box(0, 0.37, 0, 0.68, 0.1, 0.46, look));
    for (const x of [-0.24, 0.24]) parts.push(box(x, 0.17, 0, 0.06, 0.33, 0.46, "#4a443c", "metal"));
    this.add(parts, c.x + 0.5, c.y + 0.5, this.lit(Math.floor(c.x), Math.floor(c.y)) * (c.hidden ? 0.6 : 1), 0, ["vault", "medical", "experimental"].includes(c.kind) ? "metal" : "wood", this.land.any ? this.land.height(c.x + 0.5, c.y + 0.5) : 0);
  }
  add(parts, x, z, lit, turn, stuff, base) { for (const p of parts) { const key = p[0] + "|" + (p[8] || stuff || "metal"); (this.parts[key] = this.parts[key] || []).push([p, x, z, lit, turn, base || 0]); } }
  flushParts() {
    const M = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), pos = new T.Vector3(), size = new T.Vector3(), col = new T.Color();
    for (const [key, list] of Object.entries(this.parts)) {
      const [shape, look] = key.split("|"), mesh = new T.InstancedMesh(this.shapes[shape], this.looks[look], list.length), lit3 = !["glow", "blink", "glass"].includes(look);
      list.forEach(([p, x, z, lit, turn, base], i) => {
        const s = Math.sin(turn), c = Math.cos(turn);
        pos.set(x + p[1] * c + p[3] * s, p[2] + base, z - p[1] * s + p[3] * c); size.set(p[4], p[5], p[6]); e.set(0, turn + (p[9] || 0), 0); q.setFromEuler(e);
        mesh.setMatrixAt(i, M.compose(pos, q, size)); mesh.setColorAt(i, col.set(p[7]).multiplyScalar(lit));
      });
      mesh.castShadow = mesh.receiveShadow = lit3; mesh.frustumCulled = false;
      this.world.add(mesh);
    }
  }

  // ---- pieces -----------------------------------------------------------------------------
  /** Paint for the miniatures: normal, knocked out (dull, lights off), hidden from the players (see-through), or turned to ice or stone. */
  clay(look, down, hidden, tint) {
    const key = look + (down ? "-down" : "") + (hidden ? "-hidden" : "") + (tint || "");
    if (!this.clays[key]) {
      const o = { vertexColors: true, color: down ? (look === "glow" ? "#2c2a28" : "#b9b3ab") : tint && look !== "glow" ? tint : "#ffffff" };
      if (look === "glass" || hidden) Object.assign(o, { transparent: true, opacity: look === "glass" ? 0.42 : 0.5, depthWrite: look !== "glass" });
      if (tint && this.quality.fine && look !== "glow") o.roughness = 0.3;
      this.clays[key] = look === "glow" ? new T.MeshBasicMaterial(Object.assign(o, { toneMapped: false })) : make("clay", Object.assign(o, { own: true }), this.quality);
    }
    return this.clays[key];
  }
  dropFigure(p) { if (!p.fig) return; p.group.remove(p.fig.turn); p.fig.hit.geometry.dispose(); p.fig.hit.material.dispose(); if (p.fig.skeleton) p.fig.skeleton.dispose(); p.fig = null; p.actor.wear(null, null); }
  /** Give a piece its miniature, or take it away again. */
  setFigure(p, t, name, now) {
    const lying = p.down && p.actor.lying(now), hide = !!(t.hidden || t.combatant_hidden), kinds = p.auras || new Set(), tint = kinds.has("frozen") ? "#a9d6f5" : (t.conditions || []).some((c) => /petrif/i.test(c)) ? "#8d8a86" : "", key = name && [name, lying, hide, tint].join();
    if (key === p.figKey) return;
    p.figKey = key;
    const paint = () => { for (const mesh of p.fig.meshes) mesh.material = this.clay(mesh.userData.look, lying, hide, tint); };
    if (p.fig && p.fig.name === name) { paint(); return; } // the same body in other paint
    this.dropFigure(p); if (!name) return;
    if (!this.sculpts.has(name)) this.sculpts.set(name, this.figures.sculpt(name, this.small));
    const { geos, far, lo, hi, top, rig } = this.sculpts.get(name), s = t.size, turn = new T.Group(), lean = new T.Group(), body = new T.Group(), meshes = [];
    const bones = rig.bones.map(() => new T.Bone()); rig.bones.forEach((b, i) => { const up = b.parent < 0 ? null : rig.bones[b.parent]; bones[i].position.set(...b.at.map((q, n) => q - (up ? up.at[n] : 0))); (up ? bones[b.parent] : body).add(bones[i]); });
    body.updateMatrixWorld(true); const skeleton = new T.Skeleton(bones), still = new T.Matrix4();
    for (const [look, geo] of Object.entries(geos)) {
      const mesh = new T.SkinnedMesh(geo, this.clay(look, lying, hide, tint));
      mesh.bind(skeleton, still); mesh.frustumCulled = false; mesh.userData.look = look; // a lunge can carry it out of its own box
      mesh.castShadow = look === "solid"; mesh.receiveShadow = look === "solid"; if (look === "glass") mesh.renderOrder = 4;
      body.add(mesh); meshes.push(mesh);
    }
    const hit = new T.Mesh(new T.BoxGeometry(Math.max(0.5, hi[0] - lo[0]), hi[1] - Math.min(lo[1], 0), Math.max(0.5, hi[2] - lo[2])), new T.MeshBasicMaterial());
    hit.position.set((lo[0] + hi[0]) / 2, (hi[1] + Math.min(lo[1], 0)) / 2, (lo[2] + hi[2]) / 2); hit.visible = false; hit.userData = { id: t.id, figure: true };
    body.add(hit); body.scale.setScalar(s); lean.add(body); turn.add(lean); p.group.add(turn);
    p.fig = { name, turn, lean, body, hit, meshes, geos, far, away: false, skeleton, lo, hi, top, height: top * s + BASE }; p.actor.wear(rig, bones);
  }
  /** Stand it on its base, or lay it down the way its body would fall. f: 0 standing, 1 down. */
  poseFigure(p, t, out) {
    const F = p.fig, s = t.size, f = out.fall, { lo, hi, top, name } = F, b = F.body, thick = Math.min(0.16, -lo[2]) * s; let height = top * s + BASE;
    b.rotation.set(0, 0, 0); b.position.set(0, BASE * (1 - f), 0); b.scale.set(s, s, s);
    if (f > 0) {
      if (["ooze", "cube", "ratSwarm", "flames"].includes(name)) { b.scale.set(s * (1 + f * 0.25), s * (1 - 0.78 * f), s * (1 + f * 0.25)); height *= 1 - 0.75 * f; }
      else if (lo[1] > 0.2) { b.rotation.z = 0.45 * f; b.position.y -= (lo[1] - 0.12) * s * f; height = (top - (lo[1] - 0.12) * f) * s; } // it drops out of the air
      else if (top > (hi[2] - lo[2]) * 0.95) { b.rotation.x = -Math.PI / 2 * f; b.position.y += thick * f; b.position.z = top * s / 2 * f; height = top * s * (1 - f) + 0.4 * s * f; } // onto its back
      else { b.rotation.z = Math.PI / 2 * f; b.position.x = top * s / 2 * f; b.position.y += Math.min(0.2, -lo[0]) * s * f; height = top * s * (1 - f) + 0.4 * s * f; } // onto its side
    }
    const q = 1 + out.squash; b.scale.y /= q; b.scale.x *= 1 + out.squash * 0.5; b.scale.z *= 1 + out.squash * 0.5;
    F.lean.rotation.set(out.tip * (p.actor.rig.kind === "blob" || p.actor.rig.kind === "drone" ? 1 : 0.35), out.spin, out.roll, "YXZ"); F.lean.position.y = out.y; F.height = height;
    p.actor.apply(out);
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
  /** The figure they are right now: their own, or the same one with what this attack needs in hand. */
  held(p, name, now) {
    if (!p.hands || !name || p.down) return name;
    while (p.hands.length && now >= p.hands[0][1]) p.hands.shift(); if (!p.hands.length) { p.hands = null; return name; }
    return p.hands[0][0] && p.actor.rig && p.actor.rig.kind === "person" ? name + "\n" + p.hands[0][0] : name;
  }
  /** Where a shot or a breath leaves the body this moment, read off its bones. */
  muzzle(p, t, from, dir) {
    const by = p.actor.by || {}, rig = p.actor.rig, s = t.size; if (!rig) return null;
    const move = p.actor.acts.length ? p.actor.acts[p.actor.acts.length - 1].name : "", bone = from === "mouth" ? by.head : from === "bow" ? by.handL || by.handR : ["cast", "beam", "call", "reach"].includes(move) && by.handL && !rig.two ? by.handL : move === "brace" ? by.head : by.handR || by.foreR || by.head; if (!bone) return null;
    const q = bone.getWorldPosition(this.spare || (this.spare = new T.Vector3())), out = (from === "mouth" ? 0.2 : from === "bow" ? 0.12 : rig.gun ? 0.42 : rig.kind === "mech" ? 0.24 : 0.12) * s; if (from === "mouth") q.y += (rig.kind === "beast" ? 0.02 : 0.05) * s; else if (rig.gun && from !== "bow") q.y += 0.04 * s;
    return [q.x + dir[0] * out, q.y, q.z + dir[1] * out];
  }
  dropPiece(id) { const p = this.pieces.get(id); this.scene.remove(p.group); this.dropFigure(p); p.tex.dispose(); p.base.children[0].geometry.dispose(); for (const m of [p.card, p.base, p.ring, p.blob]) { m.material.dispose(); m.geometry.dispose(); } this.pieces.delete(id); }
  piece(t, now) {
    let p = this.pieces.get(t.id);
    if (p && p.size !== t.size) { this.dropPiece(t.id); p = null; }
    if (!p) {
      const canvas = document.createElement("canvas"), tex = new T.CanvasTexture(canvas), s = t.size;
      canvas.width = canvas.height = this.small ? 192 : 320; tex.colorSpace = T.SRGBColorSpace;
      const card = new T.Mesh(new T.PlaneGeometry(2.2 * s, 2.2 * s), new T.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.04, side: T.DoubleSide, forceSinglePass: true, toneMapped: false }));
      const base = new T.Mesh(new T.CylinderGeometry(0.385 * s, 0.4 * s, BASE - 0.012, 36), make("clay", { own: true }, this.quality)); // a thin disc in their color, dark in the middle so it's the figure you look at
      base.add(new T.Mesh(new T.CylinderGeometry(0.335 * s, 0.35 * s, BASE, 36), this.baseTop || (this.baseTop = make("clay", { own: true, color: "#4b463f" }, this.quality)))); base.children[0].position.y = 0.006; base.children[0].receiveShadow = true;
      const ring = new T.Mesh(ringShape(s), new T.MeshBasicMaterial({ transparent: true, toneMapped: false, side: T.DoubleSide, forceSinglePass: true }));
      const blob = new T.Mesh(new T.PlaneGeometry(1.25 * s, 1.25 * s).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ map: this.softSpot(), color: "#000000", transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false })); // the dark where it touches the floor
      card.castShadow = base.castShadow = true; base.position.y = BASE / 2 - 0.006; ring.position.y = 0.04; blob.position.y = 0.012; blob.renderOrder = 2; card.renderOrder = 5; card.userData.id = t.id;
      const group = new T.Group(); group.add(base, card, ring, blob); this.scene.add(group);
      p = { group, card, base, ring, blob, canvas, tex, size: s, key: "", actor: new Actor(t.id, s), strikes: [], hp: t.hp, floor: null, ring0: 0 }; this.pieces.set(t.id, p);
      if (isDown(t)) { p.down = true; p.actor.fell = now - 1e6; } // already down when we arrived
    }
    const falling = p.down && !p.actor.lying(now);
    const img = t.portrait ? this.view.portrait(t.portrait) : null, chase = this.view.map.chase && this.view.map.chase.robot_token === t.id;
    const key = JSON.stringify([t.portrait, img && img.complete && img.naturalWidth, t.color, t.kind, t.display, t.status, t.health, t.hidden, t.combatant_hidden, t.conditions, t.hp != null && t.hp * 2 <= t.max_hp, chase]);
    if (key !== p.key && !(falling && p.key)) { // the 2D token, drawn once onto the standing piece
      p.key = key; p.auras = isDown(t) ? new Set() : auraKinds(t.conditions);
      const N = p.canvas.width, cp = N / (2 * t.size), c = p.canvas.getContext("2d"), f = Object.create(this.view);
      c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, N, N);
      f.ctx = c; f.drag = null; f.selectedId = null; f.shownAt = () => [0, 0, 0]; f.opts = { showLabels: false }; f.view = { s: 1, tx: 0, ty: 0 };
      const hp = t.hp != null && t.max_hp ? { health: t.hp <= 0 ? "down" : t.hp * 2 <= t.max_hp ? "bloodied" : "" } : {}; // the HP bar is drawn on the glass, so it's always readable
      f.drawToken(Object.assign({}, t, hp, { hp: null, is_current: false, x: 0, y: 0 }), cp, N / 2 - t.size * cp / 2, N / 2 - t.size * cp / 2);
      p.tex.needsUpdate = true;
      p.base.material.color.set(t.color || window.MapView.KIND_COLOR[t.kind] || "#888").multiplyScalar(0.7);
    }
    this.setFigure(p, t, falling && p.figKey !== undefined ? (p.fig ? p.fig.name : null) : this.held(p, this.figures.modelFor(t, chase), now), now);
    return p;
  }
  softSpot() {
    if (this.spot) return this.spot;
    const c = document.createElement("canvas"), g = c.getContext("2d"), r = g.createRadialGradient(32, 32, 8, 32, 32, 32); c.width = c.height = 64; r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    return (this.spot = new T.CanvasTexture(c));
  }
  where(t, now) {
    const d = this.view.drag;
    if (d && d.token && d.token.id === t.id && d.moved) return [d.at[0], d.at[1], 0.6];
    return this.view.shownAt(t, now);
  }
  movePieces(now, dt) {
    const ids = new Set(this.view.tokens.map((t) => t.id)), idle = this.quality.idle && !this.calm;
    for (const id of [...this.pieces.keys()]) if (!ids.has(id)) this.dropPiece(id);
    let moved = ""; this.acting = false; const seen = this.gl.height / 2 / Math.tan(this.camera.fov * Math.PI / 360); // pixels a square takes up at one square away
    for (const t of this.view.tokens) {
      const p = this.piece(t, now), a = p.actor, [x, y, lift] = this.where(t, now), s = t.size, thing = FLAT_TOKENS.has(t.kind), held = lift === 0.6, cx = x + s / 2, cz = y + s / 2, down = isDown(t);
      if (down && !p.down && !thing) { const hit = p.strikes.find((q) => q.t > now - 200 && !q.miss); p.down = true; if (this.calm) a.fell = now - 1e6; else { a.fall(hit ? hit.t : now, hit && hit.dir); if (hit && ["radiant", "wither", "cosmic", "arcane"].includes(hit.style)) this.at(hit.t + DEATH_MS * 0.8, () => this.fx.spray(performance.now(), "mote", 36, cx, p.floor + 0.12, cz, { color: SPELLS[hit.style].color, core: "#ffffff", up: 1, speed: 0.7, spread: 0.5 * s, life: 1.8, size: 0.1, over: 0.6 })); } }
      else if (!down && p.down) { p.down = false; a.stand(now); }
      // where it is, how fast it's going, and the ground under it
      const stepped = p.x === undefined ? 0 : Math.hypot(x - p.x, y - p.y), vx = x - p.x, vy = y - p.y, cell = Math.floor(cx) + "," + Math.floor(cz), ground = this.land.stand(x, y, s), walking = !held && stepped > 0.0005 && this.view.glides.has(t.id);
      p.x = x; p.y = y; a.moved(walking ? stepped : 0, dt); a.pace += ((walking ? Math.min(1, stepped / Math.max(1, dt) * 1000 / 1.6) : 0) - a.pace) * Math.min(1, dt / 90);
      if (p.floor === null || held || this.calm) p.floor = ground; else p.floor += (ground - p.floor) * Math.min(1, dt / 80);
      if (p.cell !== undefined && cell !== p.cell && !held && !thing && !this.calm) { const f = this.land.fluid(cx, cz); if (f) { this.fx.splash(now, cx, f.at, cz, s, f.fill === "lava"); if (window.FX) FX.sound(f.fill === "lava" ? "fire" : "splash"); } else if (walking && s > 1) this.fx.spray(now, "smoke", 5 * s, cx, p.floor + 0.05, cz, { color: "#8d8270", up: 0.4, speed: 0.6, spread: 0.3 * s, life: 0.8, size: 0.3 * s, alpha: 0.6 }); }
      if (!held) p.cell = cell;
      // which way it looks: at who it's attacking, where it's walking, or at the closest hero
      let turning = 0;
      if (!p.down || p.face === undefined) {
        const want = p.look && now < p.look.until ? p.look.face : walking ? Math.atan2(vx, vy) : this.facing(t, x, y, now);
        if (p.face === undefined || this.calm) p.face = want;
        else { let d = want - p.face; d = Math.atan2(Math.sin(d), Math.cos(d)); turning = d; const step = d * Math.min(1, dt / 90), most = dt * 0.011; p.face = Math.abs(d) < 0.004 ? want : p.face + Math.max(-most, Math.min(most, step)); if (Math.abs(d) >= 0.004) this.acting = true; }
      }
      const out = a.pose(now, { idle: idle && !thing && !p.down, turning, hurt: !p.down && !thing && (t.hp != null && t.max_hp ? t.hp * 2 <= t.max_hp : t.health === "bloodied") }), busy = a.busy(now); if (busy) this.acting = true;
      const flat = thing || out.fall > 0.55;
      p.group.position.set(cx + out.x, p.floor + (held ? 0.18 : p.fig || walking ? 0 : lift * 0.3), cz + out.z);
      p.base.visible = !flat; p.card.visible = !p.fig; p.blob.material.opacity = held ? 0.25 : 0.5;
      if (p.fig) {
        const px = seen / Math.max(1, p.group.position.distanceTo(this.camera.position)) * s, away = px < (p.fig.away ? 115 : 100); if (away !== p.fig.away) { p.fig.away = away; for (const m of p.fig.meshes) m.geometry = (away ? p.fig.far : p.fig.geos)[m.userData.look]; } // small on the screen: a lighter shape nobody can tell apart
        p.fig.turn.rotation.y = p.face; this.poseFigure(p, t, out);
      }
      else if (thing) { p.card.position.set(0, 0.03, 0); p.card.rotation.set(-Math.PI / 2, 0, 0); }
      else { // a hero's picture leans into it, rocks back when hit, and falls over like a standee
        const ch = out.P.chest || [0, 0, 0], f = out.fall, up = 0.06 + 0.5 * s; p.card.position.set(0, up + (0.03 - up) * f + out.y + (out.P.off ? out.P.off[1] : 0), 0);
        p.card.rotation.set(-(Math.PI / 2 - this.cam.tilt) * 0.62 * (1 - f) - Math.PI / 2 * f + (ch[0] * 0.45 + out.tip * 0.4) * (1 - f), (this.cam.turn + this.soft.turn) * (1 - f) + (ch[1] * 0.35 + out.spin) * (1 - f), out.roll - ch[1] * 0.2 * (1 - f), "YXZ");
        p.card.scale.set(1 + out.squash * 0.4, 1 - out.squash * 0.6, 1);
        p.card.material.color.setScalar(this.cardShade); if (p.auras && p.auras.has("frozen")) p.card.material.color.setRGB(0.62, 0.8, 1);
      }
      const on = this.view.selectedId === t.id, aimed = this.view.aim && this.view.aim.hits && this.view.aim.hits.has(t.id);
      p.ring.visible = !!(t.is_current || on || aimed); p.ring.rotation.y = p.fig ? p.face : 0; p.ring.material.color.set(aimed ? "#ffd36b" : on ? "#f3d58a" : "#e0714f");
      if (p.ring.visible && idle) p.ring.material.opacity = t.is_current && !on ? 0.75 + 0.25 * Math.sin(now / 420) : 1;
      if (t.is_current && this.turnOf !== t.id) { if (this.turnOf !== undefined) this.follow(t); this.turnOf = t.id; }
      // HP slides to its new value once the blow has landed
      if (t.hp != null) { if (p.hp == null) p.hp = t.hp; if (p.hp !== t.hp && now >= (p.holdHp || 0)) { p.hp += (t.hp - p.hp) * Math.min(1, dt / 130); if (Math.abs(p.hp - t.hp) < 0.25 || this.calm) p.hp = t.hp; this.acting = true; } else if (p.hp !== t.hp) this.acting = true; }
      if (p.strikes.length && p.strikes[0].t < now - 1500) p.strikes.shift();
      if (p.auras && p.auras.size && !p.down && !this.calm) for (const kind of p.auras) this.fx.aura(now, dt, t.id, kind, cx + out.x, p.floor, cz + out.z, s);
      moved += t.id + ":" + x.toFixed(2) + "," + y.toFixed(2) + "," + flat + "," + p.floor.toFixed(2) + (p.fig ? "," + p.figKey + "," + p.face.toFixed(2) : "") + ";";
    }
    this.fx.sweep(now);
    return moved;
  }

  // ---- what happens in the fight ------------------------------------------------------------
  at(t, fn) { this.later.push({ t, fn }); }
  standing(spot) { // whose piece is on this spot (attacks say where, not who)
    if (!spot) return null; let best = null, far = 0.8;
    for (const t of this.view.tokens) { if (FLAT_TOKENS.has(t.kind)) continue; const d = Math.hypot(t.x + t.size / 2 - spot[0], t.y + t.size / 2 - spot[1]); if (d < Math.max(far, 0) && d <= t.size / 2 + 0.3) { far = d; best = t; } }
    return best;
  }
  /** An attack or spell, the moment the server says it happened. Returns false for one 3D has nothing for. */
  show(fx, style, info) {
    const v = this.view, now = performance.now(), hows = fx.how || [], me = this.standing(fx.from), P = me && this.piece(me, now), spots = fx.to && fx.to.length ? fx.to : [fx.from].filter(Boolean); if (!spots.length) return false;
    const mid = [0, 1].map((i) => spots.reduce((a, q) => a + q[i], 0) / spots.length), area = fx.area, cells = (n) => Math.max(0.5, (n || 3) * 5 / ((v.map && v.map.scale_value) || 5));
    const goal = area && area.at && fx.to && !fx.to.length ? area.at : mid, dx = fx.from ? goal[0] - fx.from[0] : 0, dz = fx.from ? goal[1] - fx.from[1] : 0, far = Math.hypot(dx, dz), dir = far > 0.05 ? [dx / far, dz / far] : [0, 0], first = this.standing(spots[0]), g = (x, z) => (this.land.any ? this.land.height(x, z) : 0);
    const reach = me ? me.size / 2 + (first ? first.size / 2 : 0.5) + 1.7 : 0, friendly = fx.kind === "heal" || fx.kind === "buff" || KIND_ONES.has(style);
    const plan = planAttack({ name: fx.name, type: fx.type, style, picked: info.picked, area: area && area.kind || "", near: far > 0.05 && far <= reach, friendly, rig: P ? P.actor.rig : null, n: P ? P.actor.n : 0 }), melee = plan.melee;
    if (this.calm) { this.recordHits(fx, style, spots, hows, dir, () => now, friendly); return false; } // still pictures: the drawn effects do
    let hit = now + 60, heavy = false;
    if (P) {
      const name = plan.move; heavy = !!MOVES[name].heavy;
      if (far > 0.05) P.look = { face: Math.atan2(dx, dz), until: now + MOVES[name].ms };
      hit = P.actor.play(name, now, dir, melee ? Math.max(0.12, Math.min(1.5, far - (me.size + (first ? first.size : 1)) * 0.4 - 0.22)) : 0);
      if (plan.hold || plan.throws || plan.move === "draw") { // the right thing in their hands for this one; a thrown one leaves them empty
        const own = P.fig && P.fig.name, ends = now + MOVES[name].ms; P.hands = plan.hold || plan.move !== "draw" ? [[plan.hold, plan.throws || plan.move === "draw" ? hit : ends]] : []; if (plan.throws) P.hands.push(["none", ends]); else if (plan.move === "draw") P.hands = [["bow", hit], ["loosed", ends]];
        for (const [, t] of P.hands) this.at(t + 20, () => this.invalidate()); if (own && P.actor.rig) this.setFigure(P, me, this.held(P, own.split("\n")[0], now), now);
      }
      if (melee && !["punch", "bite", "hug"].includes(style) && ["slash", "slashDown", "overhead", "heavy", "sweep", "claw", "spin", "rise", "tailspin", "paw"].includes(name)) this.fx.swing(now, hit - 110, fx.from[0] + dir[0] * Math.max(0.1, far - 0.9 * me.size), (P.floor || 0) + 0.62 * me.size, fx.from[1] + dir[1] * Math.max(0.1, far - 0.9 * me.size), Math.atan2(dx, dz), 0.95 * me.size + 0.15, ["slash", "greatsword", "chain", "hammer"].includes(style) ? "#f4efe2" : (SPELLS[style] || SPELLS.slash).color, name === "overhead" || name === "slashDown" ? 0.55 : name === "rise" ? -1.1 : 0);
      if (melee && window.FX) this.at(hit - 130, () => FX.sound("whoosh"));
    }
    const size = me ? me.size : 1, hand = fx.from ? [fx.from[0] + dir[0] * 0.38 * size, (P ? P.floor : g(...fx.from)) + (P && P.actor.rig && P.actor.rig.gun ? 0.74 : 0.68) * size, fx.from[1] + dir[1] * 0.38 * size] : null;
    const origin = P && fx.from ? () => this.muzzle(P, me, plan.from, dir) : null;
    const chest = (spot) => { const t = this.standing(spot), y = g(...spot); return [spot[0], y + 0.55 * (t ? t.size : 1), spot[1]]; }, noise = (n, t) => { if (window.FX && n) this.at(t, () => FX.sound(n)); };
    if (info.quake) { hit += 60; info.quake.start = hit; v.addFx(info.quake); for (let i = 0; i < 7; i++) { const a = i / 7 * 6.283, r = info.quake.r * (0.25 + 0.6 * ((i * 0.37) % 1)), x = info.quake.x + Math.cos(a) * r, z = info.quake.y + Math.sin(a) * r; this.fx.cast("earth", { from: null, to: [x, g(x, z) + 0.1, z], floor: g(x, z), start: hit + i * 70, size: 1 }); } noise("quake", hit); this.jolt(hit, 0.16); }

    // the big ones that cover an area come down once, then each one caught in it feels it
    const circle = area && area.kind === "circle", cone = area && area.kind === "cone"; let when = null;
    if (plan.cone && fx.from) { // a breath, a scream, a sprayer
      const d = SPELLS[plan.cone]; this.fx.cast(plan.cone, { from: hand, origin, to: chest(mid), floor: g(...mid), dir: Math.atan2(dz, dx), len: cells(area.squares), r: 1, start: hit }); noise(d.sound, hit); when = (spot) => hit + 180 + Math.hypot(spot[0] - fx.from[0], spot[1] - fx.from[1]) * 60;
    } else if (plan.boom && (circle || plan.fly === plan.boom) && style !== "bladestorm") { // grenades, rockets, and spells that burst: one thing goes there and goes off
      const at = (area && area.at) || mid, r = circle ? cells(area.squares) : 0.9, floor = g(...at), own = fx.from && Math.hypot(at[0] - fx.from[0], at[1] - fx.from[1]) < 0.6, land = this.fx.cast(plan.boom, { from: hand && !own && !plan.burstHere ? hand : null, origin, to: [at[0], floor + 0.25, at[1]], floor, r, start: hit });
      if (plan.burstHere && hand && !own) this.fx.cast("missile", { from: hand, origin, to: [at[0], floor + 0.4, at[1]], floor, r: 1, start: hit - 60, quiet: true });
      noise(plan.boom === "rocket" ? "fire" : "whoosh", hit - 60); noise("boom", land); this.jolt(land, plan.fly ? 0.1 : 0.06); when = (spot) => land + 30 + Math.hypot(spot[0] - at[0], spot[1] - at[1]) * 45;
    } else if (plan.sky && circle && plan.fly && plan.fly !== "lightning") { // a column of light, or hail all over
      const at = area.at || mid, r = cells(area.squares), floor = g(...at);
      if (plan.fly === "hail") for (let i = 0; i < 9; i++) { const a = i * 2.4, q = r * Math.sqrt((i + 0.5) / 9) * 0.9, x = at[0] + Math.cos(a) * q, z = at[1] + Math.sin(a) * q; this.fx.cast("hail", { from: [x + 0.4, g(x, z) + 4.5, z - 0.4], to: [x, g(x, z) + 0.1, z], floor: g(x, z), start: hit + i * 70, r: 1 }); }
      else this.fx.cast(plan.fly, { from: null, to: [at[0], floor + 0.3, at[1]], floor, r: Math.max(0.8, r), start: hit }); noise(SPELLS[plan.fly].sound, hit); when = () => hit + 300;
    } else if (style === "fireball" || style === "flamestrike" || (style === "fire" && circle)) {
      const at = (area && area.at) || mid, r = circle ? cells(area.squares) : 2, floor = g(...at), land = this.fx.cast(style === "flamestrike" ? "flamestrike" : "fireball", { from: hand && Math.hypot(at[0] - fx.from[0], at[1] - fx.from[1]) > 0.4 ? hand : null, to: [at[0], floor + 0.3, at[1]], floor, r, start: hit });
      noise("fire", hit); noise("boom", land); this.jolt(land, 0.14); this.punch(land); when = (spot) => land + 40 + Math.hypot(spot[0] - at[0], spot[1] - at[1]) * 45;
    } else if ((style === "bladestorm" || style === "hammer") && circle) {
      const at = area.at || fx.from || mid, r = cells(area.squares), n = Math.min(10, Math.ceil(r * 3)); for (let i = 0; i < n; i++) { const a = i / n * 6.283, x = at[0] + Math.cos(a) * r * 0.7, z = at[1] + Math.sin(a) * r * 0.7; this.fx.cast(style, { from: [at[0], 0, at[1]], to: [x, g(x, z) + 0.35, z], floor: g(x, z), start: hit + (style === "hammer" ? i * 12 : i * 45) }); }
      if (style === "bladestorm") for (let i = 0; i < 4; i++) this.fx.swing(now, hit + i * 170, at[0], g(...at) + 0.6, at[1], i * 1.7, r, "#f4efe2", 0); noise(style === "hammer" ? "quake" : "whoosh", hit); this.jolt(hit, style === "hammer" ? 0.13 : 0.04); when = () => hit + 120;
    } else if (style === "rocks" || style === "mendground") {
      const at = (area && area.at) || mid, r = area ? cells(area.squares) / 2 : 1; for (let i = 0; i < 5; i++) { const a = i * 1.257, x = at[0] + Math.cos(a) * r * 0.6, z = at[1] + Math.sin(a) * r * 0.6; this.fx.cast(style === "rocks" ? "earth" : "heal", { from: null, to: [x, g(x, z) + 0.1, z], floor: g(x, z), start: hit + i * 60, size: 1 }); }
      v.addFx({ type: "attack", style, color: info.color, to: at, r: area ? r : 1.5, how: "auto", ms: 1800, start: hit }); // the pillars bursting up, or the ground smoothing over
      noise(style === "rocks" ? "quake" : "heal", hit); return true;
    }
    if (style === "slash" && cone && fx.from) { this.fx.swing(now, hit - 60, fx.from[0], g(...fx.from) + 0.6, fx.from[1], Math.atan2(dx, dz), Math.max(1.5, area.squares || 3), "#f4efe2", 0); when = () => hit; }

    const flat = FLAT_LOOKS.has(style), def = SPELLS[style] ? style : friendly ? "shimmer" : "slash";
    const lands = spots.map((spot, i) => {
      const how = hows[i] || "hit", missed = how === "miss", crit = how === "crit", to = chest(spot), floor = g(...spot), who = this.standing(spot); let t = when ? when(spot) : hit + i * 110;
      if (when) { if (style !== "slash" && style !== "bladestorm") { /* the blast itself is what they see */ } else this.fx.cast("slash", { from: hand, to, floor, start: t, miss: missed, crit }); }
      else if (info.quake) { /* the ground did it */ }
      else {
        const shot = !melee && !friendly && hand && far > 0.05, base = SPELLS[def], look = friendly ? def : melee ? (base.calm ? def : plan.touch && base.shape === "hit" ? def : plan.touch || (base.shape === "hit" ? def : "slash")) : plan.fly || (base.shape === "hit" ? "arrow" : def), d = SPELLS[look]; // (nothing that hits up close flies, except a whip)
        const o = { from: plan.sky ? null : shot || d.shape === "hit" || (melee && d.calm) ? hand : null, to, floor, start: t, miss: missed, crit, r: 1, size: who ? who.size : 1 }; if (shot && !plan.sky) o.origin = origin; if (melee && d.calm) o.origin = origin;
        const every = d.solid ? 95 : 130, land = this.fx.cast(look, o); if (melee && plan.touch && look !== plan.touch) this.fx.cast(plan.touch, Object.assign({}, o, { origin: null })); // steel, and what's burning on it
        for (let k = 1; k < plan.rounds && !melee; k++) { const w = plan.spread || 0.12, a = k * 2.4; this.fx.cast(look, Object.assign({}, o, { from: o.from && o.from.slice(), to: [to[0] + Math.cos(a) * w, to[1] + Math.sin(a) * w, to[2] + Math.sin(a * 1.7) * w], start: t + (plan.spread === 0.16 ? 0 : k * every) })); }
        if (look === "frostray") this.fx.cast("ice", { from: null, to, floor, start: t + 120, miss: missed, r: 1 });
        if (shot && d.sound && !["arrow", "javelin", "knife", "axe", "rock"].includes(look)) noise(d.sound === "hit" ? "zap" : d.sound, t); else if (shot) noise("whoosh", t); t = land;
      }
      if (flat) v.addFx({ type: "attack", style, color: info.color, from: null, to: spot, how, ms: 1300, start: t });
      const word = crit ? "CRIT!" : missed ? "Miss" : how === "saved" ? "Saved" : ""; if (word) v.addFx({ type: "word", x: spot[0], y: spot[1], text: word, color: crit ? "#ffd36b" : "#d8d2c4", ms: 1500, start: t });
      if (i === 0) noise(friendly ? "heal" : crit ? "crit" : missed ? "fumble" : when ? null : heavy ? "thud" : "hit", t);
      if (crit && !friendly) { this.jolt(t, 0.09); this.punch(t); } else if (heavy && !missed && i === 0) this.jolt(t, 0.045);
      return t;
    });
    this.recordHits(fx, style, spots, hows, dir, (i) => lands[i], friendly, heavy); this.invalidate();
    return true;
  }
  /** Remember who gets hit and when, so their flinch, number, HP bar and fall wait for it. */
  recordHits(fx, style, spots, hows, dir, when, friendly, heavy) {
    const now = performance.now();
    spots.forEach((spot, i) => {
      const t = this.standing(spot); if (!t) return; const p = this.piece(t, now), how = hows[i] || "hit", missed = how === "miss", self = fx.from && Math.hypot(spot[0] - fx.from[0], spot[1] - fx.from[1]) < 0.05;
      const away = dir[0] || dir[1] ? dir : [0, 0], b = { t: when(i), style, dir: away, miss: missed, friendly, crit: how === "crit", heavy }; p.strikes.push(b);
      if (friendly || self || this.calm || p.down) return;
      if (missed) p.actor.hurt(b.t - 60, [away[1] * 1.6, -away[0] * 1.6], false); // it sways aside
      else { b.felt = p.actor.hurt(b.t, away, how === "crit" || heavy); }
    });
  }
  /** Someone's HP changed. The numbers floating up belong to it. */
  hpChanged(t, was, floats) { this.changes.push({ id: t.id, was, now: t.hp, max: t.max_hp, floats }); this.invalidate(); }
  settle(now) {
    for (const c of this.changes.splice(0)) {
      const p = this.pieces.get(c.id), t = this.view.tokens.find((q) => q.id === c.id); if (!p || !t) continue;
      const b = p.strikes.find((q) => q.t > now - 250 && !q.miss && !q.used), when = b ? Math.max(b.t, now) : now, lost = c.was - c.now; if (b) b.used = true;
      p.holdHp = when; c.floats.forEach((f, i) => { f.start = when + i * 300; });
      if (this.calm) continue;
      if (lost > 0 && !b && !isDown(t)) { p.actor.hurt(now, [0, 0], c.max && lost >= c.max * 0.25); this.fx.cast("punch", { from: null, to: [t.x + t.size / 2, p.floor + 0.55 * t.size, t.y + t.size / 2], floor: p.floor, start: now }); }
      else if (lost > 0 && b && !b.crit && !b.heavy && c.max && lost >= c.max * 0.25) p.actor.hurt(when, b.dir, true); // it hit harder than it looked
      if (lost < 0 && !p.strikes.some((q) => q.friendly && q.t > now - 2500)) this.fx.cast("heal", { from: null, to: [t.x + t.size / 2, p.floor + 0.55 * t.size, t.y + t.size / 2], floor: p.floor, start: now, size: t.size });
    }
    for (let i = this.later.length - 1; i >= 0; i--) if (now >= this.later[i].t) this.later.splice(i, 1)[0].fn();
  }
  jolt(t, amp) { if (!this.calm) this.shakes.push({ t, amp }); }
  /** A small push in on a big moment. */
  punch(t) { this.at(t, () => { if (!this.view.drag && Math.abs(this.soft.dist) < 0.03) this.soft.dist = -0.045; }); }

  // ---- the air ------------------------------------------------------------------------------------
  /** Torches, embers, steam and whatever drifts through this kind of place, near where you're looking. */
  breathe(now, dt) {
    const c = this.cam, far = Math.min(26, c.dist * 0.85 + 3), m = this.view.map, fx = this.fx; let n = 0;
    for (const s of this.springs) {
      if (Math.abs(s.x - c.x) > far || Math.abs(s.z - c.z) > far || ++n > (this.small ? 8 : 34)) continue; const key = "s" + s.x + "," + s.z;
      if (s.kind === "torch") { fx.stream(now, dt, key, 24, "flame", s.x, s.y, s.z, { color: "#ff8a30", core: "#ffd98f", up: 1, speed: 0.35, spread: 0.03, life: 0.42, size: 0.15, fall: -0.7 }); fx.stream(now, dt, key + "k", 1.2, "smoke", s.x, s.y + 0.2, s.z, { color: "#3b3530", up: 1, speed: 0.35, life: 1.5, size: 0.2, fall: -0.1, alpha: 0.5 }); }
      else if (s.kind === "brazier") { fx.stream(now, dt, key, 46, "flame", s.x, 0.62, s.z, { color: "#ff7d28", core: "#ffd98f", up: 1, speed: 0.6, spread: 0.16, life: 0.55, size: 0.24, fall: -0.8 }); fx.stream(now, dt, key + "e", 2, "spark", s.x, 0.8, s.z, { color: "#ff9a3c", up: 1, speed: 0.8, life: 1.3, size: 0.035, fall: -0.2 }); }
      else if (s.kind === "lava") { fx.stream(now, dt, key, 0.9, "spark", s.x, -0.05, s.z, { color: "#ff7a28", core: "#ffd890", up: 1, speed: 0.7, spread: 0.5, life: 1.8, size: 0.045, fall: -0.12 }); fx.stream(now, dt, key + "b", 0.1, "drop", s.x + Math.sin(now) * 0.3, -0.05, s.z + Math.cos(now * 1.3) * 0.3, { color: "#ff6a1c", core: "#ffc25a", up: 1, speed: 1.5, life: 0.6, size: 0.1, fall: 5 }); }
      else if (s.kind === "reactor") fx.stream(now, dt, key, 6, "mote", s.x, 0.3, s.z, { color: "#7dffb8", up: 1, speed: 0.4, spread: 0.5, life: 1.8, size: 0.07 });
      else if (Math.sin(now / 1900 + s.seed) > 0.86) fx.stream(now, dt, key, 9, "smoke", s.x, s.kind === "grate" ? 0.02 : 0.6, s.z, { color: "#b9c1c6", up: 1, speed: 0.7, spread: 0.12, life: 1.3, size: 0.34, fall: -0.1, alpha: 0.45 }); // a puff of steam now and then
    }
    const air = this.mood.air; if (!air || this.small) return;
    const x = c.x + (Math.random() - 0.5) * far * 1.5, z = c.z + (Math.random() - 0.5) * far * 1.5, cx = Math.floor(x), cz = Math.floor(z); if (cx < 0 || cz < 0 || cx >= m.cols || cz >= m.rows || this.lit(cx, cz) < 0.9 || this.solidAt(cx, cz)) return;
    if (air === "dust") fx.stream(now, dt, "air", 7, "mote", x, 0.3 + Math.random() * 0.8, z, { color: "#cbbf9f", speed: 0.08, life: 4, size: 0.035, alpha: 0.5 });
    else if (air === "smoke") fx.stream(now, dt, "air", 1.6, "smoke", x, 0.15, z, { color: "#7f8a92", up: 0.2, speed: 0.12, spread: 0.6, life: 5, size: 1.5, alpha: 0.16, dx: 0.05 });
    else if (air === "steam") fx.stream(now, dt, "air", 1, "smoke", x, 0.1, z, { color: "#aeb8be", up: 0.4, speed: 0.15, spread: 0.5, life: 4, size: 1.1, alpha: 0.14 });
    else if (air === "embers") fx.stream(now, dt, "air", 8, "spark", x, 0.1, z, { color: "#ff8a3a", core: "#ffd08a", up: 1, speed: 0.3, life: 3, size: 0.035, fall: -0.08 });
    else if (air === "leaves") fx.stream(now, dt, "air", 0.9, "chip", x, 1.6, z, { color: "#7f9150", core: "#c2a255", up: -0.4, speed: 0.12, life: 5, size: 0.075, fall: 0.06, dx: 0.35, dz: 0.12 });
    else if (air === "sparks" && Math.random() < 0.004) { const kind = m.terrain[cx + "," + cz]; if (["machinery", "patch", "engine", "terminal", "deck"].includes(kind)) fx.spray(now, "spark", 12, x, 0.35, z, { color: "#bcd8ff", core: "#ffffff", up: 1, speed: 1.4, life: 0.5, size: 0.04, fall: 5 }); }
  }

  // ---- each frame ----------------------------------------------------------------------------
  /** Something changed: draw again at the next chance. */
  invalidate() { this.dirty = true; this.wake(); }
  wake() { if (!this.raf && !this.gone) this.raf = requestAnimationFrame((t) => this.frameTick(t)); }
  frameTick() {
    this.raf = 0; if (this.gone) return;
    const now = performance.now(), gap = now - (this.beat || now); this.beat = now;
    const v = this.view, o = this.soft, covered = document.querySelector(".fx-hunter, .fx-descend, .boss-moment, .fx-starheart, .fx-graft"), idle = this.quality.idle && !this.calm && !document.hidden && !covered; // (a full-screen scene is playing: leave it the graphics chip)
    const lively = this.dirty || this.acting || this.fx.busy || this.later.length || this.shakes.length || v.glides.size || v.fx.length || Math.abs(o.x) + Math.abs(o.z) + Math.abs(o.turn) + Math.abs(o.dist) > 0.002;
    if (lively || (idle && now - this.last >= (this.level === "high" ? 30 : 45))) this.render();
    if (idle || covered || lively || this.acting || this.fx.busy) this.wake(); else this.beat = 0;
    // a device that can't keep up gets a lighter picture
    if (gap > 0 && gap < 400) { this.slowFor = gap > 46 ? this.slowFor + 1 : Math.max(0, this.slowFor - 2); if (this.slowFor > 70 && !this.small && this.onSlow && !(window.FX && QUALITY[FX.prefs.detail])) { this.slowFor = 0; this.onSlow(this.level === "high" ? "medium" : "low"); } }
  }
  /** Build the map and its programs without holding the page up. The flat map stays in use until this is done. */
  async prepare() {
    const v = this.view, wait = (ms) => new Promise((r) => setTimeout(r, ms)); while (!this.gone && !(v.map && v.w && v.h)) await wait(30);
    if (this.gone) return;
    this.worldKey = this.keyOf(); this.build(); this.movePieces(performance.now(), 16); this.place();
    await Promise.race([this.renderer.compileAsync(this.scene, this.camera).catch(() => {}), wait(15000)]);
  }
  keyOf() { const v = this.view, m = v.map; return [v.groundKey, m.revealed, m.visible, m.fog_enabled, !!v.bg, m.offset_x, m.offset_y, m.image_w, JSON.stringify(m.lighting || 0), m.mood].join("|"); }
  /** Get the graphics chip's programs ready in the background, so the first spell, or an enemy made of something
   *  new, doesn't freeze the picture while they're built. */
  warmUp() {
    if (this.warm || this.gone) return;
    const geo = new T.BoxGeometry(0.01, 0.01, 0.01), n = geo.getAttribute("position").count, set = this.warm = new T.Group(), skeleton = new T.Skeleton([new T.Bone()]);
    geo.setAttribute("color", new T.Float32BufferAttribute(new Array(n * 3).fill(1), 3)); geo.setAttribute("aMat", new T.Float32BufferAttribute(new Array(n).fill(0), 1)); geo.setAttribute("skinIndex", new T.Uint16BufferAttribute(new Array(n * 4).fill(0), 4)); geo.setAttribute("skinWeight", new T.Float32BufferAttribute(Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)), 4));
    for (const look of ["solid", "glow", "glass"]) for (const hidden of [false, true]) { const m = new T.SkinnedMesh(geo, this.clay(look, false, hidden, "")); m.bind(skeleton, new T.Matrix4()); set.add(m); }
    if (this.quality.shadow) { const m = new T.SkinnedMesh(geo.clone(), this.clay("solid", false, false, "")); m.bind(skeleton, new T.Matrix4()); m.castShadow = true; m.frustumCulled = false; m.scale.setScalar(0.01); this.scene.add(m); this.renderer.shadowMap.needsUpdate = true; this.speck = m; } // a speck nobody sees, so shadows of jointed figures are ready too
    for (const [k, look] of Object.entries(this.looks)) { if (k === "edge" || k === "dark") continue; const m = new T.InstancedMesh(geo, look, 1); m.setColorAt(0, new T.Color("#fff")); set.add(m); }
    for (const m of [...Object.values(this.wallMats), this.landMat, this.waterMat, this.lavaMat]) set.add(new T.Mesh(geo, m));
    set.add(new T.Mesh(geo, this.under.mesh.material)); set.add(...this.fx.samples(geo, this.under.tex));
    this.renderer.compileAsync(set, this.camera, this.scene).catch(() => {}); // (it only saves time: nothing depends on it)
  }
  drawSheet(sheet, wanted, again, paint) {
    if (!wanted) { sheet.mesh.visible = false; return; }
    if (sheet.mesh.visible && !again) return; // nothing on it changed
    const c = sheet.canvas.getContext("2d");
    c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, sheet.canvas.width, sheet.canvas.height); c.setTransform(sheet.k, 0, 0, sheet.k, 0, 0);
    this.flat.ctx = c; this.flat.view = { s: sheet.k, tx: 0, ty: 0 };
    paint(this.flat, this.view.map.cell_px, c);
    sheet.tex.needsUpdate = true; sheet.mesh.visible = true;
  }
  render() {
    const v = this.view, m = v.map, now = performance.now(), dt = Math.min(100, this.last ? now - this.last : 16), asked = this.dirty;
    if (!m || !v.w || !v.h || this.gone) return;
    this.last = now; this.dirty = false;
    const dpr = Math.min(window.devicePixelRatio || 1, this.quality.dpr), size = v.w + "x" + v.h + "@" + dpr;
    if (size !== this.size) { this.size = size; this.renderer.setPixelRatio(dpr); this.renderer.setSize(v.w, v.h, false); }
    const key = this.keyOf();
    let fresh = key !== this.worldKey;
    if (fresh) { this.worldKey = key; this.build(); }
    if (this.mapId !== m.id) { this.mapId = null; this.fx.clear(); this.later = []; this.shakes = []; this.fit(); this.mapId = m.id; this.turnOf = undefined; }
    this.settle(now);
    const soft = Math.exp(-dt / 95); for (const k of ["x", "z", "turn", "dist"]) { this.soft[k] *= soft; if (Math.abs(this.soft[k]) < 0.0008) this.soft[k] = 0; }
    this.place();
    this.shakes = this.shakes.filter((s) => now < s.t + 420); for (const s of this.shakes) if (now >= s.t) { const a = s.amp * Math.pow(1 - (now - s.t) / 420, 2) * Math.min(1.6, this.cam.dist / 16); this.camera.position.x += Math.sin(now / 17) * a; this.camera.position.y += Math.cos(now / 13) * a; this.camera.updateMatrixWorld(); }
    U.uTime.value = this.calm ? 0 : now / 1000 % 3600;
    const moved = this.movePieces(now, dt), idle = this.quality.idle && !this.calm;
    if (moved !== this.moved) { this.moved = moved; fresh = true; }
    if (idle || this.fx.busy) this.breathe(now, dt);
    if (fresh || this.acting || (idle && this.level === "high" && now - (this.shadowAt || 0) > 110)) { this.renderer.shadowMap.needsUpdate = true; this.shadowAt = now; }
    // the lamps closest to where you're looking get a real light; the light map covers the rest
    const L = this.mood, near = this.lamps.map((l) => [Math.hypot(l.x - this.cam.x, l.z - this.cam.z), l]).sort((a, b) => a[0] - b[0]), pick = [];
    for (const [, l] of near) { if (pick.length >= this.lights.length) break; if (!l.hot || !pick.some((q) => q.hot && Math.hypot(q.x - l.x, q.z - l.z) < 3)) pick.push(l); }
    for (const light of this.lights) { const u = light.userData; if (u.at && !pick.includes(u.at)) { u.on -= dt / 200; if (u.on <= 0 || !idle) u.at = null; } if (!u.at) { u.at = pick.find((l) => !this.lights.some((q) => q.userData.at === l)) || null; u.on = idle ? 0 : 1; } else if (pick.includes(u.at)) u.on = Math.min(1, u.on + dt / 250);
      const l = u.at; if (!l) { light.intensity = 0; continue; } light.position.set(l.x, l.y, l.z); light.color.set(l.color); light.distance = (l.reach || 4.5) * 1.15; light.intensity = Math.max(0, u.on) * (l.power || 1) * 2.4 * L.lamps * (1 + L.flicker * 0.22 * (idle ? Math.sin(now / 71 + l.x * 3) * Math.sin(now / 43 + l.z * 5) : 0)); }
    this.fx.update(now, dt, v.h * dpr / (2 * Math.tan(this.camera.fov * Math.PI / 360)));

    const d = v.drag, dragging = d && d.token && d.moved, shapes = m.shapes || [], quake = v.fx.some((f) => f.type === "quake"), chests = v.chestAnim && v.chestAnim.size, zones = v.zones && v.zones.length, picked = !dragging && v.selectedId && v.tokens.find((t) => t.id === v.selectedId && t.is_current);
    this.drawSheet(this.under, shapes.length || v.areaDraft || v.aim || v.mark || dragging || v.preview.size || v.ruler || zones || chests || quake || picked, asked || fresh || quake || chests || zones || this.acting, (f, cp, c) => {
      if (picked) { c.save(); f.drawReach(picked, cp, 0, 0); c.restore(); } // how far whoever's turn it is can still go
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
    this.drawSheet(this.over, fx.length, true, (f, cp) => { f.fx = fx; f.drawFx(cp, 0, 0); });
    const [jx, jy] = v.quakeShake();
    this.gl.style.transform = jx || jy ? "translate(" + jx.toFixed(1) + "px," + jy.toFixed(1) + "px)" : "";
    this.renderer.render(this.scene, this.camera);
    if (!this.warmSoon) this.warmSoon = setTimeout(() => this.warmUp(), 80);
    if (asked || fresh || this.acting || v.fx.length || this.glassDirty || Object.values(this.soft).some(Boolean) || this.shakes.length) { this.glass(now); this.glassDirty = v.fx.length > 0 || this.acting; }
  }
  /** Names, HP bars and numbers, drawn on the 2D canvas in front so they're sharp at any angle. */
  glass(now) {
    const v = this.view, c = v.ctx, dpr = window.devicePixelRatio || 1, p = new T.Vector3(), m = v.map;
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, v.w, v.h);
    const spot = (x, y, z) => { p.set(x, y, z).project(this.camera); return p.z > 1 ? null : [(p.x + 1) / 2 * v.w, (1 - p.y) / 2 * v.h]; };
    const tag = (text, x, y, px, bg) => { c.font = `600 ${px}px 'Alegreya Sans', sans-serif`; const w = c.measureText(text).width + 8; c.fillStyle = bg || "rgba(20,16,12,.78)"; c.fillRect(x - w / 2, y, w, px + 4); c.fillStyle = "#f3ead6"; c.textAlign = "center"; c.textBaseline = "top"; c.fillText(text, x, y + 2); };
    for (const t of v.tokens) {
      const [x, y] = this.where(t, now), s = t.size, cx = x + s / 2, cz = y + s / 2, piece = this.pieces.get(t.id) || {}, low = piece.floor || 0, foot = spot(cx, low, cz), side = spot(cx + Math.cos(this.cam.turn), low, cz - Math.sin(this.cam.turn));
      if (!foot || !side) continue;
      const cell = Math.hypot(side[0] - foot[0], side[1] - foot[1]), flat = FLAT_TOKENS.has(t.kind) || isDown(t), fig = piece.fig, at = fig ? piece.group.position : null, head = spot(at ? at.x : cx, low + (fig ? fig.height + 0.06 : flat ? 0.1 : 1.08 * s), at ? at.z : cz); // (over the figure, wherever a lunge has taken it)
      if (t.hp != null && t.max_hp && head) { const w = Math.min(cell * 0.7 * s, 64 + 26 * s), h = Math.max(3, Math.min(8, cell * 0.085)), shown = piece.hp == null ? t.hp : piece.hp, k = Math.max(0, Math.min(1, shown / t.max_hp)), real = Math.max(0, Math.min(1, t.hp / t.max_hp)); c.fillStyle = "rgba(0,0,0,.7)"; c.fillRect(head[0] - w / 2 - 1, head[1] - h - 1, w + 2, h + 2); c.fillStyle = k > 0.5 ? "#7da05a" : k > 0.25 ? "#c9a03c" : "#d0603f"; c.fillRect(head[0] - w / 2, head[1] - h, w * k, h);
        if (k > real + 0.004 && now >= (piece.holdHp || 0)) { c.fillStyle = "#f6e3c0"; c.fillRect(head[0] - w / 2 + w * real, head[1] - h, w * (k - real), h); } }
      if (fig && head) { // what the picture shows for heroes: hurt, and any conditions
        const r = Math.max(4, cell * 0.12), up = head[1] - r * (t.hp != null ? 2.4 : 1.2), conds = (t.conditions || []).map((q) => String(q).replace(/\s+[+\u2212-]\d+\s*AC$/, "")), n = Math.min(4, conds.length);
        if (t.hp == null && t.health === "bloodied") { c.fillStyle = "#b2402e"; c.strokeStyle = "rgba(0,0,0,.7)"; c.lineWidth = 1.5; c.beginPath(); c.arc(head[0], up, r * 0.75, 0, Math.PI * 2); c.fill(); c.stroke(); }
        for (let i = 0; i < n; i++) {
          const bx = head[0] + (i - (n - 1) / 2) * r * 2.2;
          c.fillStyle = window.MapView.COND_COLOR[conds[i]] || "#c7a25e"; c.strokeStyle = "rgba(0,0,0,.7)"; c.lineWidth = 1.5; c.beginPath(); c.arc(bx, up, r, 0, Math.PI * 2); c.fill(); c.stroke();
          c.fillStyle = "#fff"; c.font = `700 ${r * 1.3}px 'Alegreya Sans', sans-serif`; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(i === 3 && conds.length > 4 ? "+" : conds[i][0].toUpperCase(), bx, up + r * 0.05);
        }
      }
      if (v.opts.showLabels !== false && cell > 30) tag(String(t.display), foot[0], foot[1] + cell * (0.12 + 0.3 * s * Math.sin(Math.max(0.35, this.cam.tilt))), Math.max(11, Math.min(17, cell * 0.24)));
    }
    if (v.ruler && m) { const [a, b] = v.ruler, n = Math.max(Math.abs(Math.floor(b[0]) - Math.floor(a[0])), Math.abs(Math.floor(b[1]) - Math.floor(a[1]))), up = this.land.feet(b[0], b[1]) - this.land.feet(a[0], a[1]), at = spot(b[0], 0, b[1]); if (at) tag(n * m.scale_value + " " + m.scale_unit + (up ? ", " + Math.abs(up) + (up > 0 ? " up" : " down") : ""), at[0] + 34, at[1] - 34, 16, "rgba(20,16,12,.9)"); }
    for (const f of v.fx) {
      const k = (now - f.start) / f.ms; if (k < 0 || k > 1 || !FLAT_FX.has(f.type)) continue;
      const t = f.token && v.tokens.find((q) => q.id === f.token); if (f.token && !t) continue;
      const [x, y] = t ? this.where(t, now) : [f.x, f.y], o = t ? t.size / 2 : 0, at = spot(x + o, (this.land.any ? this.land.height(x + o, y + o) : 0) + 0.7 + 0.6 * (t ? t.size : 1) + (f.type === "word" ? 0.42 : 0) + k * 0.9, y + o), pop = 1 + 0.45 * Math.max(0, 1 - k * 7); if (!at) continue;
      c.save(); c.globalAlpha = k < 0.75 ? 1 : (1 - k) * 4; c.font = `800 ${Math.round((f.text === "CRIT!" ? 36 : 26) * pop)}px 'Alegreya Sans', sans-serif`; c.textAlign = "center"; c.textBaseline = "middle"; c.lineWidth = 5; c.strokeStyle = "rgba(0,0,0,.85)"; c.strokeText(f.text, ...at); c.fillStyle = f.color; c.fillText(f.text, ...at); c.restore();
    }
  }
}
