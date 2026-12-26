/* Spell and weapon effects on the 3D map. SPELLS says how each look behaves; to add one, add a line there
   (and its name to fxStyle in mapview.js). The shapes below do the drawing. Particles are one buffer that is
   reused in a circle, meshes and lights are borrowed from a pool, so nothing is made or thrown away in play.

   shape: shot (flies there), beam, bolt (lightning), strike (from above), pour (a cone), ward (round someone),
          rise (from the ground), hit (a weapon landing)
   color/core: outer and inner color  speed: squares a second  arc: how high it lobs  size  trail: particles a second
   light: strength of its light  burst: particles when it lands  ring: a shock ring  mark: what it leaves on the
   ground  linger: ms that flames or frost stay  spikes: ice or rock pushed up  hold: ms a beam or ward lasts */
import * as T from "./vendor/three-188-2.js?v=215";

export const SPELLS = {
  fire: { shape: "shot", color: "#ff6a1f", core: "#ffd890", speed: 9, arc: 0.35, size: 0.15, trail: 150, look: "flame", light: 9, burst: 46, ring: 0.9, mark: "scorch", linger: 1700, sound: "fire" },
  fireball: { shape: "shot", color: "#ff6a1f", core: "#ffe3a8", speed: 8, arc: 1.1, size: 0.24, trail: 240, look: "flame", light: 16, burst: 170, ring: 1, blast: true, mark: "scorch", linger: 3200, sound: "boom" },
  ice: { shape: "shot", color: "#8ed4ff", core: "#f2fbff", speed: 12, arc: 0.1, size: 0.1, trail: 90, look: "frost", light: 6, burst: 50, ring: 0.8, mark: "frost", linger: 3600, spikes: 7, sound: "ice" },
  lightning: { shape: "bolt", color: "#9cc4ff", core: "#ffffff", hold: 420, width: 0.05, forks: 5, light: 16, burst: 40, look: "spark", mark: "scorch", sound: "zap" },
  laser: { shape: "beam", color: "#ff3a28", core: "#ffe0d8", hold: 520, width: 0.045, light: 8, burst: 34, look: "spark", mark: "scorch", sound: "beam" },
  radiant: { shape: "beam", color: "#ffd06a", core: "#fffbe8", hold: 760, width: 0.075, light: 9, burst: 40, look: "mote", ring: 0.7, sound: "beam" },
  arcane: { shape: "shot", color: "#a878ff", core: "#efe4ff", speed: 11, arc: 0.25, size: 0.11, trail: 110, look: "mote", light: 6, burst: 42, ring: 0.7, sound: "zap" },
  poison: { shape: "shot", color: "#6fbf3f", core: "#d8f5a0", speed: 9, arc: 0.6, size: 0.13, trail: 80, look: "drop", light: 3, burst: 46, cloud: "#6f9c40", mark: "acid", linger: 1500, sound: "splash" },
  wither: { shape: "beam", color: "#7d4bc0", core: "#1c1026", hold: 800, width: 0.07, light: 4, burst: 40, look: "smoke", sound: "beam" },
  arrow: { shape: "shot", color: "#cbb68a", core: "#e8dfc6", speed: 17, arc: 0.3, size: 0.03, long: 0.55, solid: true, light: 0, burst: 9, look: "chip", sound: "hit" },
  flamestrike: { shape: "strike", color: "#ffb347", core: "#fff3cf", hold: 1100, light: 18, burst: 150, ring: 1, look: "flame", mark: "scorch", linger: 2400, sound: "boom" },
  flamecone: { shape: "pour", color: "#ff6a1f", core: "#ffd890", hold: 900, light: 12, look: "flame", mark: "scorch", linger: 1200, sound: "fire" },
  heal: { shape: "rise", color: "#8fdc8a", core: "#f3ffd9", hold: 1500, light: 5, ring: 0.8, burst: 46, look: "mote", sound: "heal" },
  shimmer: { shape: "rise", color: "#f0cf7a", core: "#fffbe0", hold: 1300, light: 4, ring: 0.7, burst: 34, look: "mote", sound: "heal" },
  ward: { shape: "ward", color: "#ffdc8a", core: "#fffbe6", hold: 1900, light: 6, ring: 0.8, burst: 24, look: "mote", sound: "heal" },
  blur: { shape: "ward", color: "#a9d4ff", core: "#ffffff", hold: 1500, light: 3, burst: 20, look: "mote", sound: "heal" },
  cosmic: { shape: "ward", color: "#9d8cff", core: "#ffffff", hold: 1900, light: 6, ring: 0.9, burst: 60, look: "mote", sound: "heal" },
  earth: { shape: "rise", color: "#8b6f4c", core: "#c2a57a", hold: 1100, light: 0, burst: 40, look: "chip", spikes: 6, rock: true, cloud: "#a08a68", mark: "crack", linger: 2600, sound: "quake" },
  vine: { shape: "bolt", color: "#4f8a35", core: "#8fbf5a", hold: 700, width: 0.035, forks: 3, calm: true, light: 0, burst: 18, look: "chip", sound: "whoosh" },
  chain: { shape: "bolt", color: "#8f979f", core: "#dfe5ea", hold: 520, width: 0.035, forks: 0, calm: true, light: 0, burst: 16, look: "spark", sound: "hit" },
  slash: { shape: "hit", color: "#f2ead8", core: "#ffffff", burst: 16, look: "spark", light: 2 },
  greatsword: { shape: "hit", color: "#eef2f7", core: "#ffffff", burst: 26, look: "spark", light: 3, ring: 0.6 },
  bladestorm: { shape: "hit", color: "#eef2f7", core: "#ffffff", burst: 26, look: "spark", light: 3, ring: 1 },
  punch: { shape: "hit", color: "#d9c4a0", core: "#fff4dc", burst: 14, look: "chip", light: 1.5, cloud: "#a89a84" },
  bite: { shape: "hit", color: "#c9b8a4", core: "#ffffff", burst: 12, look: "chip", light: 0 },
  spear: { shape: "hit", color: "#e8edf2", core: "#ffffff", burst: 16, look: "spark", light: 2 },
  hammer: { shape: "hit", color: "#d9b98a", core: "#fff0d0", burst: 34, look: "chip", light: 4, ring: 0.9, cloud: "#a08a68", mark: "crack", linger: 1500 },
  hug: { shape: "hit", color: "#c9a57a", core: "#fff0d0", burst: 14, look: "chip", light: 0, cloud: "#a08a68" },
  parry: { shape: "hit", color: "#ffe2a8", core: "#ffffff", burst: 34, look: "spark", light: 6 },
};
/* The same few shapes in every sort of energy, so a frost breath, a shock grenade and a poisoned claw each look like
   what they are: pour-cold (a cone), boom-acid (a lobbed blast), sky-radiant (from above), pulse-fire (an energy
   shot), touch-lightning (a blow with it in). attacks3d.js picks one by the attack's name and damage type. */
const ENERGY = {
  fire: { color: "#ff6a1f", core: "#ffd890", look: "flame", mark: "scorch", sound: "fire" }, cold: { color: "#8ed4ff", core: "#f2fbff", look: "frost", mark: "frost", sound: "ice" }, lightning: { color: "#8fbaff", core: "#ffffff", look: "spark", mark: "scorch", sound: "zap" },
  thunder: { color: "#b9c6e6", core: "#ffffff", look: "mote", sound: "boom", cloud: "#a7adb8" }, acid: { color: "#a4c936", core: "#eaf7a0", look: "drop", mark: "acid", sound: "splash", cloud: "#8fae3a" }, poison: { color: "#6fae3f", core: "#c9ec8f", look: "smoke", mark: "acid", sound: "splash", cloud: "#6f9c40" },
  radiant: { color: "#ffd06a", core: "#fffbe8", look: "mote", sound: "beam" }, necrotic: { color: "#7d4bc0", core: "#2a1738", look: "smoke", sound: "beam" }, psychic: { color: "#e06ad0", core: "#ffe3fb", look: "mote", sound: "zap" }, force: { color: "#a878ff", core: "#efe4ff", look: "mote", sound: "zap" },
};
for (const [name, e] of Object.entries(ENERGY)) Object.assign(SPELLS, {
  ["pour-" + name]: Object.assign({}, e, { shape: "pour", hold: 950, light: 10, burst: 0, linger: e.mark ? 1300 : 0 }),
  ["boom-" + name]: Object.assign({}, e, { shape: "shot", speed: 7, arc: 1.3, size: 0.07, solid: true, long: 0.1, thick: 0.045, spin: 1, body: "#3b423d", light: 13, burst: 120, ring: 1, blast: true, linger: e.mark ? 2200 : 700, sound: "boom" }),
  ["sky-" + name]: Object.assign({}, e, { shape: "strike", hold: 1200, light: 14, burst: 70, ring: 1, linger: e.mark ? 1600 : 0 }),
  ["pulse-" + name]: Object.assign({}, e, { shape: "shot", speed: 26, arc: 0, size: 0.05, solid: true, glow: true, long: 0.42, thick: 0.026, muzzle: true, light: 6, burst: 16, look: "spark", linger: 0, cloud: null }),
  ["touch-" + name]: Object.assign({}, e, { shape: "hit", light: 7, burst: 30, ring: 0.5, mark: null, linger: 0, crackle: name === "lightning" }),
});
Object.assign(SPELLS, {
  bullet: { shape: "shot", color: "#ffe2a0", core: "#fff6dc", speed: 42, arc: 0, size: 0.02, solid: true, glow: true, long: 0.5, thick: 0.009, muzzle: true, light: 3, burst: 9, look: "spark", sound: "hit" },
  knifelet: { shape: "shot", color: "#dfe5ea", core: "#ffffff", speed: 24, arc: 0, size: 0.02, solid: true, long: 0.16, thick: 0.007, light: 0, burst: 6, look: "chip", sound: "hit" },
  javelin: { shape: "shot", color: "#9a7446", core: "#dfe5ea", speed: 13, arc: 0.45, size: 0.03, solid: true, long: 0.82, thick: 0.014, light: 0, burst: 14, look: "chip", sound: "hit" },
  knife: { shape: "shot", color: "#d5dbe0", core: "#ffffff", speed: 14, arc: 0.22, size: 0.03, solid: true, long: 0.24, thick: 0.016, spin: 3, light: 0, burst: 10, look: "spark", sound: "hit" },
  axe: { shape: "shot", color: "#a7adb2", core: "#ffffff", speed: 11, arc: 0.4, size: 0.04, solid: true, long: 0.36, thick: 0.032, spin: 2.4, light: 0, burst: 16, look: "spark", sound: "hit" },
  rock: { shape: "shot", color: "#8a7f70", core: "#b5a994", speed: 11, arc: 0.6, size: 0.06, solid: true, long: 0.14, thick: 0.075, spin: 1.4, light: 0, burst: 22, look: "chip", cloud: "#a08a68", sound: "hit" },
  feather: { shape: "shot", color: "#aab3bc", core: "#ffffff", speed: 20, arc: 0.15, size: 0.03, solid: true, long: 0.3, thick: 0.02, light: 0, burst: 8, look: "spark", sound: "hit" },
  rocket: { shape: "shot", color: "#ff7a2a", core: "#ffe0a0", speed: 10, arc: 0.7, size: 0.09, solid: true, long: 0.28, thick: 0.032, body: "#5b6168", muzzle: true, trail: 170, look: "flame", light: 14, burst: 120, ring: 1, blast: true, mark: "scorch", linger: 2200, sound: "boom" },
  missile: { shape: "shot", color: "#a878ff", core: "#f5edff", speed: 10, arc: 0.55, size: 0.075, trail: 120, look: "mote", light: 5, burst: 24, ring: 0.5, sound: "zap" },
  frostray: { shape: "beam", color: "#8ed4ff", core: "#f2fbff", hold: 560, width: 0.045, light: 7, burst: 20, look: "frost", sound: "ice" },
  moonbeam: { shape: "strike", color: "#b9cdf5", core: "#f4f8ff", hold: 1500, light: 9, burst: 40, ring: 0.8, look: "mote", sound: "beam" },
  web: { shape: "shot", color: "#e6e4da", core: "#ffffff", speed: 11, arc: 0.3, size: 0.11, trail: 90, look: "smoke", light: 0, burst: 24, cloud: "#e6e4da", sound: "splash" },
  steelarm: { shape: "bolt", color: "#434a51", core: "#87919a", hold: 620, width: 0.075, forks: 0, calm: true, light: 0, burst: 18, look: "spark", sound: "hit" },
  arc: { shape: "bolt", color: "#8fbaff", core: "#ffffff", hold: 220, width: 0.009, forks: 0, light: 3, burst: 0, look: "spark" },
  hail: { shape: "shot", color: "#a9dcff", core: "#ffffff", speed: 9, arc: 0, size: 0.09, trail: 60, look: "frost", light: 5, burst: 40, ring: 0.6, mark: "frost", linger: 2600, spikes: 5, cloud: "#dcecf4", sound: "ice" },
});
const MODE = { flame: 0, spark: 1, mote: 2, smoke: 3, frost: 4, drop: 5, chip: 6 };
const ADD = new Set(["flame", "spark", "mote", "frost"]);
const rnd = (a, b) => a + Math.random() * (b - a);

/** Every particle on the map: two buffers (glowing, and solid or smoky). The graphics chip moves them. */
class Particles {
  constructor(scene, max, additive) {
    this.max = max; this.next = 0; this.until = 0; this.live = 0;
    const g = new T.BufferGeometry(), a = (n, k) => { const b = new T.BufferAttribute(new Float32Array(max * k), k); b.setUsage(T.DynamicDrawUsage); g.setAttribute(n, b); return b; };
    this.pos = a("position", 3); this.vel = a("vel", 4); this.col = a("tint", 4); this.info = a("info", 4); // info: born, life, size, mode
    this.info.array.fill(-99);
    this.mat = new T.ShaderMaterial({ transparent: true, depthWrite: false, blending: additive ? T.AdditiveBlending : 1, uniforms: { uNow: { value: 0 }, uPx: { value: 800 } },
      vertexShader: `attribute vec4 vel; attribute vec4 tint; attribute vec4 info; uniform float uNow,uPx; varying vec4 vC; varying float vM,vK,vR;
        void main(){ float t=uNow-info.x, k=t/info.y; vM=info.w; vK=k; vR=fract(info.x*7.13+position.x*3.1+position.z*5.7)*6.283;
          if(k<0.||k>=1.){ gl_Position=vec4(2.,2.,2.,1.); gl_PointSize=0.; return; }
          float drag=info.w<.5?1.6:info.w<1.5?2.2:info.w<3.5?1.3:1.; float m=(1.-exp(-drag*t))/drag; vec3 p=position+vel.xyz*m; p.y+=-.5*vel.w*t*t;
          if(info.w<.5||(info.w>1.5&&info.w<3.5)) p.xz+=vec2(sin(t*3.1+vR),cos(t*2.7+vR*1.7))*.05*t;
          float s=info.z*(info.w<.5?(1.-k*.65):info.w>2.5&&info.w<3.5?(.5+k*1.6):info.w<1.5?(1.-k*.5):(info.w<2.5?sin(k*3.14):1.-k*.3));
          vC=tint; vec4 v=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*v; gl_PointSize=clamp(s*uPx/-v.z,1.,220.); }`,
      fragmentShader: `varying vec4 vC; varying float vM,vK,vR; void main(){ vec2 q=gl_PointCoord-.5; float c=cos(vR+vK*1.5), s=sin(vR+vK*1.5); vec2 u=mat2(c,-s,s,c)*q; float d=length(q)*2., a;
          if(vM<.5){ float w=.5+.5*sin(u.x*7.+vR*5.+vK*4.)*cos(u.y*6.-vR*3.); a=pow(max(0.,1.-d*(1.+.35*w)),1.5)*(1.-vK)*.85; gl_FragColor=vec4(mix(vC.rgb,vC.rgb*vec3(.75,.2,.08),smoothstep(.15,.95,vK)),a*vC.a); }
          else if(vM<1.5){ a=smoothstep(1.,.0,d); a=a*a*(1.-vK*vK); gl_FragColor=vec4(vC.rgb*(1.+a),a*vC.a); }
          else if(vM<2.5){ a=pow(max(0.,1.-d),1.8)*sin(min(1.,vK*1.02)*3.14); gl_FragColor=vec4(vC.rgb,a*vC.a); }
          else if(vM<3.5){ a=smoothstep(1.,.0,d+.18*sin(u.x*9.)*sin(u.y*11.))*sin(vK*3.14); a*=a; gl_FragColor=vec4(vC.rgb,a*vC.a*.55); }
          else if(vM<4.5){ float x=min(abs(u.x),abs(u.y)); a=smoothstep(.09,.0,x)*smoothstep(1.,.2,d)*(1.-vK); gl_FragColor=vec4(vC.rgb,a*vC.a); }
          else if(vM<5.5){ a=smoothstep(1.,.75,d); gl_FragColor=vec4(vC.rgb*(1.15-.6*length(q-vec2(-.15))),a*vC.a*(1.-vK*vK)); }
          else { a=step(abs(u.x)*1.5+abs(u.y),.42); gl_FragColor=vec4(vC.rgb*(.75+.5*u.x),a*vC.a*(1.-smoothstep(.75,1.,vK))); }
          if(gl_FragColor.a<.004) discard; #include <colorspace_fragment>
        }`.replace("discard; #include", "discard;\n#include") });
    this.points = new T.Points(g, this.mat); this.points.frustumCulled = false; this.points.renderOrder = additive ? 9 : 8; scene.add(this.points);
  }
  add(now, x, y, z, vx, vy, vz, fall, r, g, b, a, life, size, mode) {
    const i = this.next; this.next = (i + 1) % this.max; const p = this.pos.array, v = this.vel.array, c = this.col.array, n = this.info.array, i3 = i * 3, i4 = i * 4;
    p[i3] = x; p[i3 + 1] = y; p[i3 + 2] = z; v[i4] = vx; v[i4 + 1] = vy; v[i4 + 2] = vz; v[i4 + 3] = fall; c[i4] = r; c[i4 + 1] = g; c[i4 + 2] = b; c[i4 + 3] = a; n[i4] = now; n[i4 + 1] = life; n[i4 + 2] = size; n[i4 + 3] = mode;
    this.until = Math.max(this.until, now + life); this.dirty = true;
  }
  tick(now, px) { this.mat.uniforms.uNow.value = now; this.mat.uniforms.uPx.value = px; this.points.visible = now < this.until; if (this.dirty) { this.dirty = false; for (const a of [this.pos, this.vel, this.col, this.info]) a.needsUpdate = true; } }
  dispose() { this.points.removeFromParent(); this.points.geometry.dispose(); this.mat.dispose(); }
}

const FRESNEL = { vertexShader: "varying vec3 vN,vV,vL; void main(){ vec4 p=modelViewMatrix*vec4(position,1.); vN=normalMatrix*normal; vV=-p.xyz; vL=position; gl_Position=projectionMatrix*p; }",
  fragmentShader: `uniform vec3 uC; uniform float uA,uT,uMode; varying vec3 vN,vV,vL; void main(){ float f=1.-abs(dot(normalize(vN),normalize(vV))); float a;
    if(uMode<.5) a=pow(f,2.2)*.95+.05; else if(uMode<1.5) a=pow(1.-f,2.)*(.75+.25*sin(vL.y*18.-uT*16.)); else a=pow(1.-f,1.3)*(.65+.35*sin(vL.x*21.+uT*9.)*sin(vL.y*19.-uT*13.)*sin(vL.z*23.+uT*7.));
    gl_FragColor=vec4(uC,a*uA);\n#include <colorspace_fragment>\n}` };

/** host: { scene, quality, height(x, z), wall(x, z), sound(name) } */
export class Effects {
  constructor(host) {
    this.host = host; const q = host.quality, s = host.scene; this.q = q; this.runs = []; this.pool = {}; this.t0 = performance.now(); this.auras = new Map(); this.marks = {}; this.owed = {};
    this.glow = new Particles(s, q.particles, true); this.matter = new Particles(s, Math.ceil(q.particles * 0.6), false); this.c = new T.Color(); this.c2 = new T.Color();
    // these lights are always there, at zero, because adding one would make the graphics chip rebuild every material
    this.flashes = Array.from({ length: q.flashes }, () => { const l = new T.PointLight("#fff", 0, 7, 1.4); s.add(l); return { l, by: null, was: 0 }; });
    this.geo = { ball: new T.IcosahedronGeometry(1, 3), tube: new T.CylinderGeometry(1, 1, 1, 12, 1, true), ring: new T.RingGeometry(0.9, 1, 56).rotateX(-Math.PI / 2), disc: new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), spike: new T.ConeGeometry(0.5, 1, 5), arrow: new T.CylinderGeometry(1, 1, 1, 5), arc: new T.RingGeometry(0.62, 1, 32, 1, 0, 2.3).rotateX(-Math.PI / 2) };
  }
  time(now) { return (now - this.t0) / 1000; }
  get busy() { return this.runs.length > 0 || Math.max(this.glow.until, this.matter.until) > this.time(performance.now()); }
  take(kind, geo, make) { const list = this.pool[kind] = this.pool[kind] || []; let m = list.pop(); if (!m) { m = new T.Mesh(this.geo[geo], make()); m.frustumCulled = false; m.userData.kind = kind; } m.visible = true; this.host.scene.add(m); return m; }
  give(m) { if (!m) return; m.visible = false; m.removeFromParent(); (this.pool[m.userData.kind] = this.pool[m.userData.kind] || []).push(m); }
  shell(geo, mode) { const m = this.take("shell-" + geo, geo, () => new T.ShaderMaterial(Object.assign({ transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, uniforms: { uC: { value: new T.Color() }, uA: { value: 1 }, uT: { value: 0 }, uMode: { value: 0 } } }, FRESNEL))); m.material.uniforms.uMode.value = mode; m.renderOrder = 7; m.rotation.set(0, 0, 0); return m; }
  plain(kind, geo, add) { const m = this.take(kind, geo, () => new T.MeshBasicMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide, forceSinglePass: true, toneMapped: false, blending: add ? T.AdditiveBlending : 1 })); m.renderOrder = 6; m.rotation.set(0, 0, 0); return m; }
  /** Borrow a light. key: who's using it; the same user keeps the same one. */
  light(key, x, y, z, color, power, reach) {
    if (!power) return; let f = this.flashes.find((q) => q.by === key) || this.flashes.find((q) => !q.by) || this.flashes.reduce((a, b) => (a.was < b.was ? a : b));
    f.by = key; f.was = power; f.used = true; f.l.color.set(color); f.l.intensity = power; f.l.distance = reach || 7; f.l.position.set(x, y, z);
  }
  spray(now, look, n, x, y, z, o) {
    const p = ADD.has(look) ? this.glow : this.matter, t = this.time(now), a = this.c.set(o.color), b = this.c2.set(o.core || o.color), many = Math.max(1, Math.round(n * this.q.amount));
    for (let i = 0; i < many; i++) {
      const w = Math.random(), u = Math.random() * Math.PI * 2, up = o.up === undefined ? rnd(-0.3, 1) : rnd(o.up * 0.3, o.up), v = (o.speed || 1) * rnd(0.35, 1), flat = Math.sqrt(Math.max(0, 1 - Math.min(1, up * up))), r = o.spread ? Math.sqrt(Math.random()) * o.spread : 0, e = Math.random() * 6.283;
      p.add(t + (o.over ? Math.random() * o.over : 0), x + Math.cos(e) * r, y + (o.tall ? Math.random() * o.tall : 0), z + Math.sin(e) * r, Math.cos(u) * flat * v + (o.dx || 0), up * v + (o.dy || 0), Math.sin(u) * flat * v + (o.dz || 0), o.fall || 0,
        a.r + (b.r - a.r) * w, a.g + (b.g - a.g) * w, a.b + (b.b - a.b) * w, o.alpha || 1, (o.life || 0.7) * rnd(0.6, 1.2), (o.size || 0.1) * rnd(0.6, 1.3), MODE[look]);
    }
  }
  /** so many a second, whatever the frame rate */
  stream(now, dt, key, rate, look, x, y, z, o) { const n = (this.owed[key] || 0) + rate * this.q.amount * Math.min(dt, 100) / 1000, k = Math.floor(n); this.owed[key] = n - k; if (k) this.spray(now, look, k / this.q.amount, x, y, z, o); }
  mark(kind) { // a soft-edged stain, painted once
    if (this.marks[kind]) return this.marks[kind];
    const c = document.createElement("canvas"), g = c.getContext("2d"); c.width = c.height = 128;
    const ink = { scorch: ["18,12,9", 0.8], frost: ["222,240,250", 0.75], acid: ["88,120,40", 0.6], crack: ["30,22,15", 0.35] }[kind], gr = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    gr.addColorStop(0, `rgba(${ink[0]},${ink[1]})`); gr.addColorStop(0.55, `rgba(${ink[0]},${ink[1] * 0.55})`); gr.addColorStop(1, `rgba(${ink[0]},0)`); g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = kind === "frost" ? "rgba(255,255,255,.8)" : `rgba(${ink[0]},.85)`; g.lineWidth = kind === "crack" ? 3 : 1.4;
    for (let i = 0; i < (kind === "acid" || kind === "scorch" ? 0 : 11); i++) { let a = i / 11 * 6.283 + Math.random() * 0.4, x = 64, y = 64; g.beginPath(); g.moveTo(x, y); for (let j = 0; j < 6; j++) { a += rnd(-0.35, 0.35); x += Math.cos(a) * rnd(5, 11); y += Math.sin(a) * rnd(5, 11); g.lineTo(x, y); } g.stroke(); }
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return (this.marks[kind] = t);
  }

  /** Show a spell. o: from [x, y, z] or null, to [x, y, z], miss, crit, r (blast radius), start, size. Returns when it lands. */
  cast(style, o) {
    const d = SPELLS[style]; if (!d) return o.start;
    const from = o.from && o.from.slice(), to = o.to.slice(), far = from ? Math.hypot(to[0] - from[0], to[2] - from[2]) : 0, run = { d, style, o, from, to, start: o.start, seed: Math.random() * 99, k: o.crit ? 1.45 : 1, meshes: {}, key: style + ":" + Math.random() };
    if (o.miss && from && far > 0.1) { const s = Math.random() < 0.5 ? 1 : -1; to[0] += (to[2] - from[2]) / far * 0.7 * s + (to[0] - from[0]) / far * 0.9; to[2] += -(to[0] - from[0]) / far * 0.7 * s + (to[2] - from[2]) / far * 0.9; to[1] += 0.12; }
    if (from && ["beam", "bolt", "shot"].includes(d.shape) && !d.calm) { // a miss can end on the wall behind them
      const n = Math.ceil(Math.hypot(to[0] - from[0], to[2] - from[2]) * 6), near = o.miss ? 0 : 1; for (let i = 2; i < n * near + n * (1 - near); i++) { const x = from[0] + (to[0] - from[0]) * i / n, z = from[2] + (to[2] - from[2]) * i / n; if (o.miss && this.host.wall(x, z)) { to[0] = x; to[2] = z; run.wall = true; break; } }
    }
    run.travel = d.shape === "shot" && from ? Math.max(140, Math.min(1000, far / d.speed * 1000)) : d.shape === "strike" ? 260 : 0;
    run.land = o.start + run.travel; run.end = run.land + Math.max(d.hold || 0, d.linger || 0, 650);
    this.runs.push(run); return run.land;
  }
  update(now, dt, px) {
    for (const f of this.flashes) f.used = false;
    for (let i = this.runs.length - 1; i >= 0; i--) { const r = this.runs[i]; if (now < r.start) continue; if (now >= r.end) { this.finish(r); this.runs.splice(i, 1); continue; } this.step(r, now, dt); }
    for (const f of this.flashes) if (!f.used) { f.by = null; f.was = 0; f.l.intensity = 0; }
    const t = this.time(now); this.glow.tick(t, px); this.matter.tick(t, px);
  }
  /** One of each kind of material the effects use, for the graphics chip to get ready ahead of time. */
  samples(geo, picture) {
    const bare = geo.clone(); bare.deleteAttribute("normal"); // (lightning has no normals)
    const add = T.AdditiveBlending, see = { transparent: true, depthWrite: false, side: T.DoubleSide, forceSinglePass: true, toneMapped: false }, one = (m) => { const x = new T.Mesh(geo, m); x.userData.sample = true; return x; };
    return [one(new T.ShaderMaterial(Object.assign({ transparent: true, depthWrite: false, blending: add, side: T.DoubleSide, uniforms: { uC: { value: new T.Color() }, uA: { value: 1 }, uT: { value: 0 }, uMode: { value: 0 } } }, FRESNEL))),
      one(new T.MeshBasicMaterial(see)), one(new T.MeshBasicMaterial(Object.assign({ map: picture }, see))), Object.assign(one(new T.MeshBasicMaterial(Object.assign({ vertexColors: true }, see))), { geometry: bare }),
      one(new T.MeshLambertMaterial({ flatShading: true })), one(new T.MeshLambertMaterial({ flatShading: true, transparent: true }))];
  }
  finish(r) { for (const m of Object.values(r.meshes)) (Array.isArray(m) ? m : [m]).forEach((x) => this.give(x)); r.meshes = {}; }
  drop(r, name) { const m = r.meshes[name]; if (m) { (Array.isArray(m) ? m : [m]).forEach((x) => this.give(x)); delete r.meshes[name]; } }
  step(r, now, dt) {
    const { d, o, from, to } = r; if (o.origin && from && (!r.left || d.shape !== "shot")) { const q = o.origin(); if (q) { from[0] = q[0]; from[1] = q[1]; from[2] = q[2]; } if (!r.left && d.muzzle) { const n = Math.hypot(to[0] - from[0], to[2] - from[2]) || 1; this.spray(now, "spark", 12, from[0], from[1], from[2], { color: d.color, core: "#fff6dc", speed: 0.8, life: 0.14, size: 0.09, dx: (to[0] - from[0]) / n * 2.4, dz: (to[2] - from[2]) / n * 2.4 }); this.light(r.key + "z", from[0], from[1], from[2], d.color, 6, 4); } }
    r.left = true; const M = r.meshes, L = r.land, S = this.shell.bind(this), tint = (m, c, a) => { const u = m.material.uniforms; if (u) { u.uC.value.set(c); u.uA.value = a; u.uT.value = now / 1000; } else { m.material.color.set(c); m.material.opacity = a; } };
    const tube = (m, a, b, w) => { const v = new T.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), n = v.length() || 0.01; m.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2); m.quaternion.setFromUnitVectors(UP, v.divideScalar(n)); m.scale.set(w, n, w); };

    if (d.shape === "shot" && now < L && from) {
      const k = (now - r.start) / r.travel, at = (q) => [from[0] + (to[0] - from[0]) * q, from[1] + (to[1] - from[1]) * q + Math.sin(q * Math.PI) * d.arc * Math.min(1.6, r.travel / 420), from[2] + (to[2] - from[2]) * q], p = at(k), z = d.size * r.k;
      if (d.solid) {
        M.shaft = M.shaft || this.plain(d.glow ? "tracer" : "shaft", "arrow", !!d.glow); tint(M.shaft, d.body || d.color, 1); const b = at(Math.min(1.05, k + 0.03)), n = Math.hypot(b[0] - p[0], b[1] - p[1], b[2] - p[2]) || 1; let v = [(b[0] - p[0]) / n, (b[1] - p[1]) / n, (b[2] - p[2]) / n];
        if (d.spin) { const h = Math.hypot(v[0], v[2]) || 1, a = -(now - r.start) / 1000 * Math.PI * 2 * d.spin; v = [v[0] / h * Math.cos(a), Math.sin(a), v[2] / h * Math.cos(a)]; } // end over end
        const half = d.spin ? d.long / 2 : 0; tube(M.shaft, [p[0] - v[0] * half, p[1] - v[1] * half, p[2] - v[2] * half], [p[0] + v[0] * (d.long - half), p[1] + v[1] * (d.long - half), p[2] + v[2] * (d.long - half)], d.thick || 0.013);
        if (d.trail) { this.stream(now, dt, r.key, d.trail, d.look, p[0], p[1], p[2], { color: d.color, core: d.core, speed: 0.4, spread: 0.03, life: 0.35, size: 0.16, fall: -0.4 }); this.stream(now, dt, r.key + "s", 60, "smoke", p[0], p[1], p[2], { color: "#6a655f", speed: 0.2, life: 1.2, size: 0.24, fall: -0.2, alpha: 0.7 }); }
        if (d.glow || d.trail) this.light(r.key, p[0], p[1], p[2], d.color, d.light * 0.6, 5); return;
      }
      M.core = M.core || S("ball", 2); M.halo = M.halo || S("ball", 1); tint(M.core, d.core, 1); tint(M.halo, d.color, 0.55);
      M.core.position.set(...p); M.halo.position.set(...p); const w = 1 + Math.sin(now / 37 + r.seed) * 0.08; M.core.scale.setScalar(z * w); M.halo.scale.setScalar(z * 2 * w);
      const back = [(from[0] - to[0]) / r.travel * 250, 0, (from[2] - to[2]) / r.travel * 250];
      this.stream(now, dt, r.key, d.trail, d.look, p[0], p[1], p[2], { color: d.color, core: d.core, speed: 0.5, spread: z * 0.7, life: 0.5, size: z * (d.look === "flame" ? 1.7 : 0.9), fall: d.look === "drop" ? 3 : d.look === "flame" ? -0.8 : 0.2, dx: back[0], dz: back[2] });
      if (d.look === "flame") this.stream(now, dt, r.key + "s", 26, "smoke", p[0], p[1] + 0.05, p[2], { color: "#3a332f", speed: 0.2, life: 1.1, size: z * 2, fall: -0.4, alpha: 0.6 });
      this.light(r.key, p[0], p[1], p[2], d.color, d.light * 0.7 * w, 6); return;
    }
    if (now >= L && !r.landed) { r.landed = true; this.impact(r, now); }
    const a = now - L; // ms since it landed

    if (d.shape === "beam" && from && a < d.hold) {
      const k = a / d.hold, on = k < 0.12 ? k / 0.12 : k > 0.6 ? (1 - k) / 0.4 : 1, w = d.width * r.k * (0.85 + 0.15 * Math.sin(now / 21)) * Math.max(0.15, on);
      M.core = M.core || S("tube", 1); M.halo = M.halo || S("tube", 1); tint(M.core, d.core, Math.min(1, on * 1.2)); tint(M.halo, d.color, on * 0.6); tube(M.core, from, to, w * 0.5); tube(M.halo, from, to, w * 2.1);
      const n = Math.hypot(to[0] - from[0], to[2] - from[2]); for (let i = 0; i < 2; i++) { const q = Math.random(); this.stream(now, dt, r.key + i, n * 9, d.look === "smoke" ? "smoke" : "mote", from[0] + (to[0] - from[0]) * q, from[1] + (to[1] - from[1]) * q, from[2] + (to[2] - from[2]) * q, { color: d.look === "smoke" ? "#3b2752" : d.color, speed: 0.3, life: 0.5, size: 0.07 }); }
      this.stream(now, dt, r.key + "e", 70, d.look, to[0], to[1], to[2], { color: d.color, core: d.core, speed: 1.6, life: 0.4, size: 0.06, fall: d.look === "spark" ? 5 : 0 });
      this.light(r.key, to[0] + (from[0] - to[0]) * 0.12, to[1] + 0.15, to[2] + (from[2] - to[2]) * 0.12, d.color, d.light * on, 6); this.light(r.key + "m", (from[0] + to[0]) / 2, from[1] + 0.2, (from[2] + to[2]) / 2, d.color, d.light * 0.55 * on, Math.max(5, n)); return;
    }
    if ((d.shape === "beam" || d.shape === "bolt") && a >= (d.hold || 0)) { this.drop(r, "core"); this.drop(r, "halo"); this.drop(r, "bolt"); }
    if (d.shape === "bolt" && a < d.hold) {
      const k = a / d.hold, start = from || [to[0], to[1] + 3.2, to[2]], flash = d.calm ? 1 - k * k : Math.pow(1 - k, 0.7) * (Math.random() < 0.25 ? 0.35 : 1);
      if (!M.bolt) { M.bolt = this.take(d.calm ? "cord" : "bolt", "ball", () => new T.MeshBasicMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide, forceSinglePass: true, toneMapped: false, vertexColors: true, blending: d.calm ? 1 : T.AdditiveBlending })); if (!M.bolt.userData.own) { const g = new T.BufferGeometry(); g.setAttribute("position", new T.BufferAttribute(new Float32Array(BOLT * 36), 3)); g.setAttribute("color", new T.BufferAttribute(new Float32Array(BOLT * 36), 3)); M.bolt.geometry = g; M.bolt.userData.own = true; M.bolt.renderOrder = 9; } M.bolt.position.set(0, 0, 0); r.redraw = 0; }
      if (now >= r.redraw) { r.redraw = d.calm ? Infinity : now + 48; this.weave(M.bolt.geometry, start, to, d, r); }
      M.bolt.material.opacity = Math.max(0, flash);
      if (d.light) { this.light(r.key, to[0], to[1] + 0.3, to[2], d.color, d.light * flash, 9); this.light(r.key + "m", (start[0] + to[0]) / 2, start[1] + 0.3, (start[2] + to[2]) / 2, d.color, d.light * 0.6 * flash, 9); }
      return;
    }
    if (d.shape === "strike") { // a column of fire from above
      if (now < L) { const k = (now - r.start) / r.travel; M.pillar = M.pillar || S("tube", 1); tint(M.pillar, d.core, k * 0.7); M.pillar.position.set(to[0], o.floor + 4 - k * 1.2, to[2]); M.pillar.scale.set(0.12, 5, 0.12); this.light(r.key, to[0], o.floor + 1.5, to[2], d.color, d.light * 0.4 * k, 8); return; }
      if (a < d.hold) { const k = a / d.hold, on = k < 0.1 ? k * 10 : k > 0.55 ? (1 - k) / 0.45 : 1, R = o.r * 0.62 * (0.4 + 0.6 * Math.min(1, k * 7)); M.pillar = M.pillar || S("tube", 1); M.wide = M.wide || S("tube", 1); const thin = d.look === "flame" ? 1 : 0.62; tint(M.pillar, d.core, on * 0.75 * thin); tint(M.wide, d.color, on * 0.45 * thin); /* light you can see them through */ for (const [m, w] of [[M.pillar, 0.45], [M.wide, 1]]) { m.position.set(to[0], o.floor + 2.4, to[2]); m.scale.set(R * w, 4.8, R * w); }
        this.stream(now, dt, r.key, d.look === "flame" ? 210 : 45, d.look, to[0], o.floor + 0.1, to[2], { color: d.color, core: d.core, up: 1, speed: d.look === "flame" ? 4 : 1.6, spread: R * 0.9, life: 0.7, size: d.look === "flame" ? 0.4 : 0.12, fall: -1 }); this.light(r.key, to[0], o.floor + 1.2, to[2], d.color, d.light * on, o.r * 3.2); }
      else { this.drop(r, "pillar"); this.drop(r, "wide"); }
    }
    if (d.shape === "pour" && a < d.hold && from) { const k = a / d.hold, on = Math.sin(k * Math.PI), len = o.len || 3, ang = o.dir, v = len * 2.6; for (let i = 0; i < 3; i++) { const q = ang + rnd(-0.42, 0.42); this.stream(now, dt, r.key + i, d.look === "smoke" ? 60 : d.look === "flame" ? 340 : 130, d.look, from[0] + Math.cos(q) * 0.25, from[1], from[2] + Math.sin(q) * 0.25, { color: d.color, core: d.core, speed: 0.5, life: 0.62, size: d.look === "flame" ? 0.34 : d.look === "smoke" ? 0.55 : d.look === "frost" ? 0.2 : d.look === "mote" ? 0.17 : 0.09, fall: d.look === "flame" ? -0.7 : d.look === "drop" ? 1.6 : 0, dx: Math.cos(q) * v, dy: ((o.floor + 0.35) - from[1]) / len * v, dz: Math.sin(q) * v }); } this.light(r.key, from[0] + Math.cos(ang) * len * 0.55, from[1] + 0.3, from[2] + Math.sin(ang) * len * 0.55, d.color, d.light * on, len * 2.6); }
    if ((d.shape === "ward" || d.shape === "rise") && a < d.hold) {
      const k = a / d.hold, on = Math.min(1, k * 5) * (k > 0.7 ? (1 - k) / 0.3 : 1), z = o.size || 1;
      if (d.shape === "ward") { M.shell = M.shell || S("ball", 0); tint(M.shell, d.color, on * 0.75); M.shell.position.set(to[0], o.floor + 0.55 * z, to[2]); M.shell.scale.set(0.62 * z, 0.78 * z, 0.62 * z); M.shell.scale.multiplyScalar(0.7 + 0.3 * Math.min(1, k * 6)); }
      if (!d.rock) { M.rings = M.rings || [0, 1].map(() => this.plain("halo", "ring", true)); M.rings.forEach((m, i) => { const q = (k * 1.6 + i * 0.5) % 1; tint(m, d.color, on * Math.sin(q * Math.PI) * 0.7); m.position.set(to[0], o.floor + 0.06 + q * 1.15 * z, to[2]); m.scale.setScalar(0.5 * z * (1 - q * 0.25)); });
        this.stream(now, dt, r.key, 38, "mote", to[0], o.floor + 0.05, to[2], { color: d.color, core: d.core, up: 1, speed: 0.8, spread: 0.45 * z, life: 1.1, size: 0.1, fall: -0.15 }); }
      if (d.light) this.light(r.key, to[0], o.floor + 0.8 * z, to[2], d.color, d.light * on, 5);
    } else { this.drop(r, "shell"); this.drop(r, "rings"); }

    // what's left after it lands
    if (a >= 0) {
      if (d.ring || d.blast) { const k = Math.min(1, a / (d.blast ? 480 : 380)), R = (d.blast ? o.r : 0.95 * r.k) * (1 - Math.pow(1 - k, 3)); if (k < 1) { M.wave = M.wave || this.plain("halo", "ring", true); tint(M.wave, d.color, (1 - k) * (1 - k) * (d.blast ? 0.5 : 0.7) * (d.ring || 1)); M.wave.position.set(to[0], o.floor + 0.05, to[2]); M.wave.scale.setScalar(Math.max(0.01, R)); } else this.drop(r, "wave"); }
      if (d.blast) { const k = a / 620; if (k < 1) { M.ball = M.ball || S("ball", 2); M.hot = M.hot || S("ball", 1); const R = o.r * 0.82 * (1 - Math.pow(1 - k, 4)); tint(M.ball, d.color, Math.pow(1 - k, 1.4) * 0.9); tint(M.hot, d.core, Math.pow(Math.max(0, 1 - k * 1.7), 1.2)); for (const [m, w] of [[M.ball, 1], [M.hot, 0.7]]) { m.position.set(to[0], o.floor + 0.25, to[2]); m.scale.set(R * w, R * w * 0.72, R * w); } } else { this.drop(r, "ball"); this.drop(r, "hot"); } }
      const flash = Math.max(0, 1 - a / (d.blast ? 700 : 320)); if (flash && d.light && !["ward", "rise", "strike", "pour"].includes(d.shape)) this.light(r.key, to[0], to[1] + 0.35, to[2], d.color, d.light * r.k * flash * (0.85 + Math.random() * 0.15), d.blast ? o.r * 3.4 : 6);
      if (d.linger) {
        const k = a / d.linger, area = d.blast || d.shape === "strike" ? o.r * 0.8 : 0.45 * r.k;
        if (d.mark && !o.miss) { M.stain = M.stain || this.plain("stain-" + d.mark, "disc", false); if (M.stain.material.map !== this.mark(d.mark)) { M.stain.material.map = this.mark(d.mark); M.stain.material.needsUpdate = true; } M.stain.renderOrder = 2; tint(M.stain, "#ffffff", Math.min(1, a / 200) * (k > 0.6 ? (1 - k) / 0.4 : 1)); M.stain.position.set(to[0], o.floor + 0.022, to[2]); M.stain.rotation.y = r.seed; M.stain.scale.setScalar(area * 1.35); }
        if (d.look === "flame" && k < 0.8 && !r.wet) { this.stream(now, dt, r.key + "f", Math.min(170, 40 + area * area * 34) * (1 - k), "flame", to[0], o.floor + 0.04, to[2], { color: d.color, core: d.core, up: 1, speed: 0.9, spread: area, life: 0.55, size: 0.24, fall: -0.9 }); this.stream(now, dt, r.key + "k", 10 + area * 4, "smoke", to[0], o.floor + 0.35, to[2], { color: "#2f2a27", up: 1, speed: 0.7, spread: area * 0.8, life: 1.7, size: 0.45, fall: -0.2, alpha: 0.7 }); if (a > 320) this.light(r.key + "g", to[0], o.floor + 0.5, to[2], d.color, (2.5 + area * 1.3) * (1 - k) * (0.8 + 0.2 * Math.sin(now / 47) * Math.sin(now / 29)), area * 2 + 3); }
        if (d.look === "frost" && k < 0.7) this.stream(now, dt, r.key + "f", 14, "mote", to[0], o.floor + 0.05, to[2], { color: "#dff4ff", up: 1, speed: 0.25, spread: area, life: 1.4, size: 0.07, alpha: 0.6 });
        if (d.spikes && !o.miss) { M.spikes = M.spikes || Array.from({ length: d.spikes }, () => this.take(d.rock ? "rock" : "icicle", "spike", () => (d.rock ? new T.MeshLambertMaterial({ color: "#7b6a55", flatShading: true }) : new T.MeshLambertMaterial({ color: "#cfeaf8", emissive: "#1c4258", flatShading: true, transparent: true, opacity: 0.86 }))));
          const up = Math.min(1, a / 130) * (k > 0.72 ? (1 - k) / 0.28 : 1); M.spikes.forEach((m, i) => { const q = i / d.spikes * 6.283 + r.seed, e = 0.3 + 0.16 * Math.sin(i * 5.1 + r.seed), h = (0.3 + 0.2 * Math.sin(i * 3.7 + r.seed)) * r.k; m.position.set(to[0] + Math.cos(q) * e, o.floor + h * up * 0.42 - 0.02, to[2] + Math.sin(q) * e); m.scale.set(0.15, Math.max(0.01, h * up), 0.15); m.rotation.set(Math.sin(q) * 0.5, 0, -Math.cos(q) * 0.5); }); }
      }
    }
  }
  impact(r, now) {
    const { d, o, to } = r, hot = d.look === "flame", n = d.burst * r.k * (o.miss ? 0.4 : 1), y = d.blast || d.shape === "strike" ? o.floor + 0.25 : to[1];
    for (const m of ["core", "halo", "shaft"]) if (d.shape === "shot") this.drop(r, m);
    if (o.quiet) return;
    if (d.shape === "ward" || (d.shape === "rise" && !d.rock)) { this.spray(now, d.look, n, to[0], o.floor + 0.05, to[2], { color: d.color, core: d.core, up: 1, speed: 1.2, spread: 0.45 * (o.size || 1), life: 1.3, size: 0.11, over: 0.7, fall: -0.1 }); return; }
    const wide = d.blast || d.shape === "strike" ? o.r : 0; r.wet = !!this.host.fluid(to[0], to[2]);
    if (d.shape === "hit") { // sparks and dust knocked off, away from the blow
      const f = r.from, dx = f ? to[0] - f[0] : 0, dz = f ? to[2] - f[2] : 0, q = Math.hypot(dx, dz) || 1; this.spray(now, d.look, n, to[0] - dx / q * 0.12, y, to[2] - dz / q * 0.12, { color: d.color, core: d.core, speed: 2.4 * r.k, life: 0.38, size: d.look === "spark" ? 0.07 : 0.055, fall: 6, dx: dx / q * 1.3, dz: dz / q * 1.3 });
    } else this.spray(now, d.look, n, to[0], y, to[2], { color: d.color, core: d.core, speed: wide ? wide * 1.9 : hot ? 1.8 : 2.4, life: wide ? 0.8 : 0.5, size: wide ? (hot || d.look === "smoke" ? 0.75 : 0.2) : hot ? 0.24 : d.look === "frost" ? 0.14 : 0.075, spread: wide * 0.25, fall: hot ? -0.8 : d.look === "mote" ? 0 : 5 });
    if (hot || d.look === "spark") this.spray(now, "spark", wide ? 60 : 14, to[0], y, to[2], { color: hot ? "#ff9a3c" : d.color, core: "#fff1cf", speed: wide ? wide * 2.4 : 2.6, life: wide ? 1.1 : 0.5, size: 0.055, fall: 4 });
    if (hot && wide) this.spray(now, "smoke", 34, to[0], o.floor + 0.4, to[2], { color: "#332d29", up: 1, speed: 1.3, spread: wide * 0.6, life: 2.1, size: 0.8, fall: -0.25 });
    if (d.crackle) for (let i = 0; i < 3; i++) { const a = i * 2.1 + r.seed, z = o.size || 1; this.runs.push({ d: SPELLS.arc, style: "arc", o: { floor: o.floor, quiet: true }, from: [to[0] + Math.cos(a) * 0.3 * z, to[1] + 0.3 * z, to[2] + Math.sin(a) * 0.3 * z], to: [to[0] - Math.cos(a) * 0.22 * z, to[1] - 0.35 * z, to[2] - Math.sin(a) * 0.22 * z], start: now + i * 70, land: now + i * 70, end: now + i * 70 + 280, travel: 0, seed: Math.random() * 99, k: 1, meshes: {}, key: "arc" + Math.random() }); }
    if (d.spikes && !d.rock) this.spray(now, "chip", 14 * r.k, to[0], y, to[2], { color: "#cfeaf8", core: "#ffffff", speed: 2.6, life: 0.7, size: 0.06, fall: 7 });
    if (d.cloud) this.spray(now, "smoke", 9 * r.k, to[0], o.floor + 0.12, to[2], { color: d.cloud, up: 0.5, speed: 0.9, spread: 0.3, life: 0.9, size: 0.42 });
    if (d.shape === "bolt" && !d.calm) this.spray(now, "spark", 24, to[0], o.floor + 0.05, to[2], { color: d.color, core: "#fff", up: 0.4, speed: 3, life: 0.35, size: 0.05 });
    if (r.wet && hot) this.spray(now, "smoke", 22, to[0], o.floor + 0.2, to[2], { color: "#d9e2e6", up: 1, speed: 1, spread: 0.4, life: 1.6, size: 0.5, fall: -0.3 }); // fire on water: steam
  }
  /** Draw a jagged line, with forks, into a mesh made for it. */
  weave(g, a, b, d, r) {
    const P = g.getAttribute("position"), C = g.getAttribute("color"), p = P.array, c = C.array; let n = 0; const out = this.c.set(d.color).clone(), core = this.c2.set(d.core).clone();
    const strip = (u, v, w, col) => { if (n + 36 > p.length) return; const dx = v[0] - u[0], dy = v[1] - u[1], dz = v[2] - u[2], L = Math.hypot(dx, dz) || 0.001; for (const s of [[-dz / L * w, 0, dx / L * w], [0, L > 0.05 ? w : 0, 0]]) { const q = L > 0.05 || s[1] === 0 ? s : [w, 0, 0]; for (const [e, m] of [[u, -1], [u, 1], [v, 1], [u, -1], [v, 1], [v, -1]]) { p[n] = e[0] + q[0] * m; p[n + 1] = e[1] + q[1] * m; p[n + 2] = e[2] + q[2] * m; c[n] = col.r; c[n + 1] = col.g; c[n + 2] = col.b; n += 3; } } };
    const line = (u, v, w, depth) => { const len = Math.hypot(v[0] - u[0], v[1] - u[1], v[2] - u[2]), k = Math.max(3, Math.min(14, Math.round(len * (d.calm ? 3 : 2.6)))), amp = d.calm ? 0.07 : 0.17; let last = u; for (let i = 1; i <= k; i++) { const q = i / k, e = i === k ? 0 : amp * (d.calm ? Math.sin(q * 9 + r.seed) : 1), at = [u[0] + (v[0] - u[0]) * q + rnd(-e, e), u[1] + (v[1] - u[1]) * q + rnd(-e, e) + (d.calm ? Math.sin(q * 3.14) * 0.1 : 0), u[2] + (v[2] - u[2]) * q + rnd(-e, e)]; strip(last, at, w * 1.9, out); strip(last, at, w * 0.7, core); last = at; if (depth < 1 && Math.random() < d.forks / k) { const f = rnd(0.35, 0.95); line(at, [at[0] + rnd(-f, f), at[1] + rnd(-f, f * 0.4), at[2] + rnd(-f, f)], w * 0.55, depth + 1); } } };
    line(a, b, d.width * r.k, 0); p.fill(0, n); P.needsUpdate = C.needsUpdate = true;
  }
  /** The sweep of a weapon through the air. */
  swing(now, start, x, y, z, face, reach, color, tilt) { const m = this.plain("arc", "arc", true); this.runs.push({ d: { shape: "swing" }, o: {}, start, land: Infinity, end: start + 260, meshes: { arc: m }, key: "swing" }); m.position.set(x, y, z); m.rotation.set(tilt || 0, face - Math.PI / 2 - 1.15, 0, "YXZ"); m.scale.setScalar(reach); m.material.color.set(color); m.material.opacity = 0; m.visible = false; const r = this.runs[this.runs.length - 1]; r.tick = (t) => { const k = (t - start) / 260; m.visible = true; m.material.opacity = Math.sin(k * Math.PI) * 0.42; m.rotation.y = face - Math.PI / 2 - 1.15 + (k - 0.4) * 1.5; }; }

  // ---- things that go on: conditions, torches, water ------------------------------------------------
  /** A condition on a piece, drawn every frame it lasts. */
  aura(now, dt, id, kind, x, floor, z, s) {
    const key = id + kind, h = floor + 0.5 * s, look = AURAS[kind]; if (!look) return;
    if (look.rate) this.stream(now, dt, key, look.rate * s, look.look, x, floor + (look.y || 0.1) * s, z, { color: look.color, core: look.core, up: look.up, speed: look.speed, spread: 0.3 * s, tall: (look.tall || 0) * s, life: look.life, size: look.size, fall: look.fall || 0, alpha: look.alpha });
    if (look.light) this.light(key, x, h, z, look.color, look.light * (0.85 + 0.15 * Math.sin(now / 61) * Math.sin(now / 37)), 3.6);
    let a = this.auras.get(key); if (!a) this.auras.set(key, a = { meshes: [] }); a.seen = now;
    if (look.shell) { if (!a.meshes.length) a.meshes.push(this.shell("ball", 0)); const m = a.meshes[0], u = m.material.uniforms; u.uC.value.set(look.color); u.uA.value = look.shell * (0.85 + 0.15 * Math.sin(now / 700)); u.uT.value = now / 1000; m.position.set(x, floor + 0.55 * s, z); m.scale.set(0.58 * s, 0.74 * s, 0.58 * s); }
    if (look.stars) { while (a.meshes.length < 3) a.meshes.push(this.plain("star", "spike", false)); a.meshes.forEach((m, i) => { const q = now / 420 + i * 2.094; m.material.color.set(look.color); m.material.opacity = 0.95; m.position.set(x + Math.cos(q) * 0.24 * s, floor + 1.2 * s + Math.sin(q * 2) * 0.03, z + Math.sin(q) * 0.24 * s); m.scale.setScalar(0.085 * s); m.rotation.set(q, q * 1.3, 0); }); }
    if (look.ring) { if (!a.meshes.length) a.meshes.push(this.plain("halo", "ring", true)); const m = a.meshes[0]; m.material.color.set(look.color); m.material.opacity = look.ring * (0.7 + 0.3 * Math.sin(now / 480)); m.position.set(x, floor + 0.05, z); m.scale.setScalar(0.52 * s); }
  }
  /** Put away the shells and stars of conditions that ended. */
  sweep(now) { for (const [key, a] of this.auras) if (a.seen !== now) { a.meshes.forEach((m) => this.give(m)); this.auras.delete(key); } }
  splash(now, x, y, z, s, hot) { const R = this.plain("halo", "ring", !!hot), r = { d: { shape: "swing" }, o: {}, start: now, land: Infinity, end: now + 700, meshes: { ring: R }, key: "splash" }; r.tick = (t) => { const k = (t - now) / 700; R.material.color.set(hot ? "#ff8a3a" : "#dcecf2"); R.material.opacity = (1 - k) * 0.6; R.position.set(x, y + 0.01, z); R.scale.setScalar(0.2 + k * 0.75 * s); }; this.runs.push(r);
    this.spray(now, hot ? "spark" : "drop", 20 * s, x, y, z, { color: hot ? "#ff8a3a" : "#a9cbd8", core: hot ? "#ffe2a0" : "#eef8fb", up: 1, speed: 1.9, spread: 0.18 * s, life: 0.6, size: 0.055, fall: 7 }); if (hot) this.spray(now, "smoke", 6, x, y, z, { color: "#4a413c", up: 1, speed: 0.7, life: 1, size: 0.35 }); }
  clear() { for (const r of this.runs) this.finish(r); this.runs = []; for (const a of this.auras.values()) a.meshes.forEach((m) => this.give(m)); this.auras.clear(); this.owed = {}; }
  dispose() {
    this.clear(); this.glow.dispose(); this.matter.dispose(); for (const f of this.flashes) f.l.removeFromParent();
    for (const list of Object.values(this.pool)) for (const m of list) { m.material.dispose(); if (m.userData.own) m.geometry.dispose(); }
    for (const g of Object.values(this.geo)) g.dispose(); for (const t of Object.values(this.marks)) t.dispose(); this.pool = {};
  }
}
const UP = new T.Vector3(0, 1, 0), BOLT = 170;
const stepOf = Effects.prototype.step;
Effects.prototype.step = function (r, now, dt) { if (r.tick) r.tick(now); else stepOf.call(this, r, now, dt); };

/** What lasting conditions look like. */
export const AURAS = {
  burning: { look: "flame", color: "#ff7a24", core: "#ffd890", rate: 46, y: 0.15, tall: 0.6, up: 1, speed: 0.7, life: 0.5, size: 0.2, fall: -0.8, light: 3.2 },
  frozen: { look: "mote", color: "#dff4ff", core: "#ffffff", rate: 9, tall: 0.9, up: 0.3, speed: 0.15, life: 1.3, size: 0.06, shell: 0.42 },
  poisoned: { look: "mote", color: "#8fce58", core: "#c9ec8f", rate: 10, tall: 0.7, up: 1, speed: 0.3, life: 1.2, size: 0.09, alpha: 0.75 },
  stunned: { stars: true, color: "#f5d76a" },
  blessed: { look: "mote", color: "#ffd98a", core: "#fffbe6", rate: 8, tall: 0.3, up: 1, speed: 0.35, life: 1.6, size: 0.08, ring: 0.5 },
  shielded: { shell: 0.36, color: "#9cc8ff" },
  held: { ring: 0.55, color: "#8fae5a", look: "chip", core: "#5f7d45", rate: 3, up: 0.4, speed: 0.3, life: 0.6, size: 0.05, fall: 3 },
  cursed: { look: "smoke", color: "#4a2f63", core: "#2a1c38", rate: 7, tall: 0.6, up: 1, speed: 0.3, life: 1.3, size: 0.3, alpha: 0.7 },
};
const WORDS = [[/burn|on fire|ablaze|ignit/, "burning"], [/frozen|freez|frost|chill/, "frozen"], [/poison|venom|acid/, "poisoned"], [/stun|daze|paraly|incapac/, "stunned"], [/bless|inspir|guidance|heroism/, "blessed"], [/shield|ward|aegis|arsenal|armou?r|\+\d+ ?ac|barrier|sanctuary/, "shielded"], [/restrain|entangl|grappl|web/, "held"], [/hex|curse|fright|bane|doom/, "cursed"]];
/** The lasting looks for a piece's conditions. */
export function auraKinds(conditions) { const out = new Set(); for (const c of conditions || []) { const t = String(c).toLowerCase(), hit = WORDS.find(([re]) => re.test(t)); if (hit) out.add(hit[1]); } return out; }
