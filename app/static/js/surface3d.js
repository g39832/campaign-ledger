/* What things on the 3D map are made of. make() gives a lit material with its own grain (stone blocks, steel
   plates, wood, earth, clay), worked out in the shader so there are no picture files. Every one of them also
   reads the light map: one small picture of the whole map with the light of every torch, lamp and lava square
   in it, and in its alpha how closed-in each spot is. That is what makes many lamps cheap. */
import * as T from "./vendor/three-188-2.js?v=216";

/** One small picture of noise for every material: red is the noise, green is the same noise one layer up. (Working
 *  it out in each shader looks the same but makes the first map on a device take many seconds to get ready.) */
function grain() {
  const N = 128, r = new Uint8Array(N * N), d = new Uint8Array(N * N * 4); let s = 90210;
  for (let i = 0; i < r.length; i++) { s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x6d2b79f5 | 0; r[i] = (s ^ (s >>> 13)) & 255; }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = (y * N + x) * 4; d[i] = r[y * N + x]; d[i + 1] = r[((y + 17) % N) * N + (x + 37) % N]; d[i + 3] = 255; }
  const t = new T.DataTexture(d, N, N); t.wrapS = t.wrapT = 1000; t.magFilter = t.minFilter = 1006; t.needsUpdate = true; return t; // 1000: repeat
}
export const U = { uTime: { value: 0 }, uNoise: { value: grain() }, uBake: { value: null }, uRect: { value: [0, 0, 1, 1] }, uLamps: { value: 1 }, uFlick: { value: 0.3 }, uGlow: { value: 1 } };
const KINDS = { clay: 0, stone: 1, metal: 2, concrete: 3, wood: 4, earth: 5, floor: 6, leaf: 7 };
const ROUGH = { clay: 0.72, stone: 0.92, metal: 0.42, concrete: 0.95, wood: 0.8, earth: 1, floor: 0.86, leaf: 0.95 }, METAL = { metal: 0.55, clay: 0.04 };

const NOISE = `
uniform sampler2D uNoise;
float h31(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float vn(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  vec2 c=textureLod(uNoise,(i.xy+vec2(37.,17.)*i.z+f.xy+.5)/128.,0.).xy; return mix(c.x,c.y,f.z); }`;
const HEIGHT = `
float seam(float v, float w){ float f=abs(fract(v)-.5); return smoothstep(.5,.5-w,f); }
float surf(vec3 p, vec3 n){
  vec2 q = abs(n.y)>.6 ? p.xz : abs(n.x)>abs(n.z) ? p.zy : p.xy;
#if SURF==1
  float row=floor(q.y/.2+.001); vec2 b=vec2(q.x/.42+mod(row,2.)*.5,q.y/.2); float j=seam(b.x+.5,.07)*seam(b.y+.5,.13);
  return .25+.5*j*(.75+.5*h31(vec3(floor(b),3.)))+.25*vn(p*17.);
#elif SURF==2
  vec2 b=q/vec2(.5,.4); float j=seam(b.x+.5,.03)*seam(b.y+.5,.035); vec2 r=abs(fract(b)-.5); float rv=1.-smoothstep(.02,.035,length(r-vec2(.42,.4)));
  return .3+.45*j+.25*rv*j+.12*vn(vec3(q.x*60.,q.y*4.,1.));
#elif SURF==3
  return .3+.4*vn(p*5.)+.3*vn(p*23.);
#elif SURF==4
  return .3+.5*vn(vec3(p.x*26.,p.y*3.,p.z*26.))+.2*vn(p*vec3(7.,2.,7.));
#elif SURF==5
  return .55*vn(p*4.5)+.3*vn(p*11.)+.15*vn(p*29.);
#elif SURF==6
  return .5*vn(p*7.)+.5*vn(p*27.);
#elif SURF==0
  return .5*vn(p*vGrain)+.5*vn(p*vGrain*2.4);
#else
  return .5*vn(p*22.)+.5*vn(p*55.);
#endif
}`;

/* What figures are made of (MATS in clay3d.js), all in one material: every point says which it is. Each row is
   how rough, how metallic, how deep its grain, how much its color varies; then how fine the grain is each way. */
const PARTS = `
const vec4 PART[10]=vec4[10](vec4(.72,.04,.006,.2),vec4(.6,0.,.0012,.05),vec4(.97,0.,.0014,.09),vec4(.62,0.,.0022,.12),vec4(.36,.62,.0006,.07),vec4(.78,0.,.004,.3),vec4(.6,0.,.003,.18),vec4(.09,0.,0.,0.),vec4(.95,0.,.012,.36),vec4(.52,.5,.003,.14));
const vec3 GRAIN[10]=vec3[10](vec3(22.),vec3(34.),vec3(95.,80.,95.),vec3(27.),vec3(16.,30.,16.),vec3(34.,5.,34.),vec3(46.,12.,46.),vec3(9.),vec3(40.,17.,40.),vec3(24.));`;
/** kind: one of KINDS. o: material settings; o.own: the grain belongs to the thing and moves with it; q: the quality. */
export function make(kind, o, q) {
  const own = o.own, sway = kind === "leaf", parts = kind === "clay" && q.fine; o = Object.assign({}, o); delete o.own;
  const flat = kind === "leaf" || kind === "stone" || kind === "earth" ? o.flatShading : false; delete o.flatShading;
  const mat = q.fine ? new T.MeshStandardMaterial(Object.assign({ roughness: ROUGH[kind], metalness: METAL[kind] || 0 }, o)) : new T.MeshLambertMaterial(o);
  if (flat) mat.flatShading = true;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW; varying vec3 vP; uniform float uTime;" + (parts ? "\nattribute float aMat; varying vec4 vPart; varying vec3 vGrain;" + PARTS : ""))
      .replace("#include <project_vertex>", (sway ? `#ifdef USE_INSTANCING\n { vec3 ip=instanceMatrix[3].xyz; float a=uTime*1.1+ip.x*1.7+ip.z*2.3; transformed.xz+=vec2(sin(a),cos(a*.8))*.035*(position.y+.5); }\n#endif\n` : "") + `#include <project_vertex>
      vec4 wq=vec4(transformed,1.);\n#ifdef USE_INSTANCING\n wq=instanceMatrix*wq;\n#endif\n wq=modelMatrix*wq; vW=wq.xyz; vP=${own ? "position*1.3" : "vW"};${parts ? " { int k=int(aMat+.5); vPart=PART[k]; vGrain=GRAIN[k]; }" : ""}`);
    let f = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vW; varying vec3 vP; uniform sampler2D uBake; uniform vec4 uRect; uniform float uTime,uLamps,uFlick;\n#define SURF " + KINDS[kind] + "\n" + (parts ? "varying vec4 vPart; varying vec3 vGrain;\n" : "") + NOISE + (q.fine ? HEIGHT : ""));
    f = f.replace("#include <color_fragment>", `#include <color_fragment>
      vec3 gN=normalize(cross(dFdx(vW),dFdy(vW))); if(dot(gN,cameraPosition-vW)<0.) gN=-gN;
      ${q.fine ? `float sH=surf(vP,gN); diffuseColor.rgb*=${kind === "floor" ? ".93+.14*sH" : kind === "clay" ? "1.+vPart.w*(sH-.5)" : ".68+.55*sH"};` : ""}`);
    if (q.fine) f = f.replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n roughnessFactor=clamp(" + (parts ? "min(roughnessFactor*1.39,vPart.x)+(.5-sH)*vPart.w" : "roughnessFactor+(.5-sH)*.3") + ",.06,1.);")
      .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>" + (parts ? "\n metalnessFactor=vPart.y;" : ""))
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
      { vec3 px=dFdx(vP), py=dFdy(vP), sx=dFdx(-vViewPosition), sy=dFdy(-vViewPosition); float near=clamp(1.-length(fwidth(vP))*${kind === "stone" || kind === "metal" ? "14." : "9."},0.,1.);
        if(near>0.){ float dx=surf(vP+px,gN)-sH, dy=surf(vP+py,gN)-sH; vec3 r1=cross(sy,normal), r2=cross(normal,sx); float det=dot(sx,r1);
          vec3 g=sign(det)*(dx*r1+dy*r2); normal=normalize(abs(det)*normal-g*${{ stone: ".035", metal: ".02", concrete: ".014", wood: ".016", earth: ".05", floor: ".012", clay: "vPart.z", leaf: ".02" }[kind]}*near); } }`);
    f = f.replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
      { vec2 at=(vW.xz+gN.xz*.35-uRect.xy)*uRect.zw; vec4 bk=texture2D(uBake,at);
        float wav=1.+uFlick*.32*(vn(vec3(floor(vW.x*.25),floor(vW.z*.25),uTime*5.))-.5+.5*sin(uTime*9.+vW.x*.4)*vn(vec3(vW.xz*.2,uTime*2.)));
        float low=clamp(1.-(vW.y+.02)/.7,0.,1.), ao=mix(1.,bk.a,low*${kind === "clay" ? ".55" : "1."});
        reflectedLight.indirectDiffuse*=ao; reflectedLight.directDiffuse*=mix(1.,ao,.55);
        reflectedLight.indirectDiffuse+=bk.rgb*bk.rgb*uLamps*wav*2.6*diffuseColor.rgb*(.55+.45*clamp(gN.y*.5+.6,0.,1.)); ${kind === "clay" ? "reflectedLight.indirectDiffuse+=diffuseColor.rgb*.16;" : ""} }`);
    sh.fragmentShader = f;
  };
  mat.customProgramCacheKey = () => kind + (q.fine ? "f" : "s") + (own ? "o" : "");
  return mat;
}
/** Lit parts: screens and lamps. blink makes them wink, each in its own time. */
export function glow(o, blink) {
  const mat = new T.MeshBasicMaterial(Object.assign({ toneMapped: false }, o));
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying float vSeed; uniform float uTime;").replace("#include <project_vertex>", "#include <project_vertex>\n vSeed=0.;\n#ifdef USE_INSTANCING\n vSeed=fract(dot(instanceMatrix[3].xyz,vec3(1.37,2.1,3.71)));\n#endif");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vSeed; uniform float uTime,uGlow;")
      .replace("#include <color_fragment>", "#include <color_fragment>\n diffuseColor.rgb*=uGlow" + (blink ? "*(.28+.72*smoothstep(-.1,.25,sin(uTime*(1.5+vSeed*2.)+vSeed*40.)))" : "*(.93+.07*sin(uTime*3.+vSeed*30.))") + ";");
  };
  mat.customProgramCacheKey = () => "glow" + (blink ? "b" : "");
  return mat;
}
/** Water: see-through, moving ripples, catching the light. Lava: a dark crust with molten cracks. */
export function water(q) {
  const mat = new T[q.fine ? "MeshStandardMaterial" : "MeshLambertMaterial"](Object.assign({ color: "#4f8296", transparent: true, opacity: 0.72, depthWrite: false }, q.fine ? { roughness: 0.12, metalness: 0.1 } : {}));
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;").replace("#include <project_vertex>", "#include <project_vertex>\n vW=(modelMatrix*vec4(transformed,1.)).xyz;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vW; uniform sampler2D uBake; uniform vec4 uRect; uniform float uTime,uLamps;" + NOISE + `
      float wv(vec2 p){ return vn(vec3(p*2.1+uTime*.22,uTime*.35))+.5*vn(vec3(p*4.7-uTime*.31,uTime*.5+9.)); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
      float wH=wv(vW.xz); diffuseColor.rgb=mix(diffuseColor.rgb*.62,diffuseColor.rgb*1.25,smoothstep(.35,1.05,wH)); diffuseColor.rgb+=.16*smoothstep(1.02,1.2,wH); diffuseColor.a*=.82+.25*wH*.6;`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
      { float e=.06; vec3 wn=normalize(vec3(-(wv(vW.xz+vec2(e,0.))-wH)*1.1,1.,-(wv(vW.xz+vec2(0.,e))-wH)*1.1)); normal=normalize((viewMatrix*vec4(wn,0.)).xyz); }`)
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>\n { vec4 bk=texture2D(uBake,(vW.xz-uRect.xy)*uRect.zw); reflectedLight.indirectDiffuse+=bk.rgb*bk.rgb*uLamps*2.*(diffuseColor.rgb+.25*smoothstep(.8,1.1,wH)); }`);
  };
  mat.customProgramCacheKey = () => "water" + q.fine;
  return mat;
}
export function lava() {
  const mat = new T.MeshBasicMaterial({ toneMapped: false });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;").replace("#include <project_vertex>", "#include <project_vertex>\n vW=(modelMatrix*vec4(transformed,1.)).xyz;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vW; uniform float uTime,uGlow;" + NOISE)
      .replace("#include <color_fragment>", `#include <color_fragment>
      vec2 p=vW.xz*1.35; float t=uTime*.07; vec2 w=vec2(vn(vec3(p*1.4+t,t)),vn(vec3(p*1.4-t+7.,t+3.)))-.5;
      float a=abs(vn(vec3(p*1.7+w*1.6,t*1.5))-.5)*2., b=abs(vn(vec3(p*3.9-w,t*2.+5.))-.5)*2.; float crack=pow(1.-min(a,1.),6.)+.45*pow(1.-min(b,1.),7.); float pool=smoothstep(.62,.86,vn(vec3(p*.8+w,t)));
      float heat=clamp(crack*(.8+.2*sin(uTime*1.3+p.x))+pool*.75,0.,1.);
      vec3 crust=vec3(.075,.028,.018)*(.7+.8*vn(vec3(p*9.,1.))); diffuseColor.rgb=mix(crust,mix(vec3(.62,.07,.01),vec3(1.,.58,.14),heat),smoothstep(.12,.7,heat))*(.55+.45*uGlow);`);
  };
  mat.customProgramCacheKey = () => "lava";
  return mat;
}

/** The light map: every lamp's pool of light (walls stop it) and, in alpha, the soft dark where things meet the floor. */
export class LightMap {
  constructor() { this.tex = null; }
  build(m, lamps, solid, props) {
    const per = Math.max(2, Math.min(6, Math.floor(512 / Math.max(m.cols, m.rows)))), pad = 1, w = (m.cols + pad * 2) * per, h = (m.rows + pad * 2) * per, d = new Uint8Array(w * h * 4), sum = new Float32Array(w * h * 3), dark = new Float32Array(w * h).fill(1), c = new T.Color(), stops = new Uint8Array(m.cols * m.rows);
    for (let y = 0; y < m.rows; y++) for (let x = 0; x < m.cols; x++) stops[y * m.cols + x] = solid(x, y) ? 1 : 0;
    const shut = (x, y) => x >= 0 && y >= 0 && x < m.cols && y < m.rows && stops[y * m.cols + x];
    for (const L of lamps) {
      const R = L.reach || 4.5, k = L.power || 1; c.set(L.color);
      for (let j = Math.max(0, Math.floor((L.z - R + pad) * per)); j < Math.min(h, (L.z + R + pad) * per); j++) for (let i = Math.max(0, Math.floor((L.x - R + pad) * per)); i < Math.min(w, (L.x + R + pad) * per); i++) {
        const x = (i + 0.5) / per - pad, z = (j + 0.5) / per - pad, dx = x - L.x, dz = z - L.z, far = Math.hypot(dx, dz); if (far >= R) continue;
        const n = Math.ceil(far * 2.5); let open = 1; // does a wall stand in between?
        for (let s = 1; s < n; s++) if (shut(Math.floor(L.x + dx * s / n), Math.floor(L.z + dz * s / n))) { open = 0; break; }
        if (!open) continue;
        const f = (1 - far / R), v = f * f * (1 / (1 + far * far * 0.35)) * k * 1.7, o = (j * w + i) * 3; sum[o] += c.r * v; sum[o + 1] += c.g * v; sum[o + 2] += c.b * v;
      }
    }
    for (let y = 0; y < m.rows; y++) for (let x = 0; x < m.cols; x++) {
      const here = solid(x, y), near = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]].filter(([a, b]) => solid(x + a, y + b)), p = props.get(x + "," + y);
      if (here || (!near.length && !p)) continue;
      for (let j = 0; j < per; j++) for (let i = 0; i < per; i++) {
        const u = (i + 0.5) / per, v = (j + 0.5) / per; let a = 1;
        for (const [q, r] of near) { const ex = q < 0 ? u : q > 0 ? 1 - u : 0, ez = r < 0 ? v : r > 0 ? 1 - v : 0, e = Math.hypot(ex, ez); a *= 1 - 0.42 * Math.pow(Math.max(0, 1 - e / 0.75), 1.6); }
        if (p) { const e = Math.hypot(u - 0.5, v - 0.5); a *= 1 - 0.4 * Math.max(0, 1 - Math.max(0, e - 0.25) / 0.4); }
        dark[((y + pad) * per + j) * w + (x + pad) * per + i] = a;
      }
    }
    for (let i = 0; i < w * h; i++) { for (let q = 0; q < 3; q++) d[i * 4 + q] = Math.min(255, Math.sqrt(sum[i * 3 + q] / 2.6) * 255); d[i * 4 + 3] = dark[i] * 255; }
    if (this.tex) this.tex.dispose();
    this.tex = new T.DataTexture(d, w, h); this.tex.magFilter = this.tex.minFilter = 1006; this.tex.needsUpdate = true;
    U.uBake.value = this.tex; U.uRect.value = [-pad, -pad, 1 / (m.cols + pad * 2), 1 / (m.rows + pad * 2)];
  }
  dispose() { if (this.tex) this.tex.dispose(); this.tex = null; U.uBake.value = null; }
}
