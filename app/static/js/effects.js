/* Table effects: hit and heal flashes, floating numbers, turn banners, crit
   bursts and little sounds. Purely for show — nothing here changes game data.
   Each device chooses its own settings (Settings → Effects & sounds). Sounds are
   made in the browser with the Web Audio API, so there are no files to download.
   Motion is toned down when the device asks for reduced motion. */
(function () {
  "use strict";
  const KEY = "cl-fx";
  const DEFAULTS = { effects: true, sounds: true, volume: 0.5 };
  let prefs = Object.assign({}, DEFAULTS);
  try { Object.assign(prefs, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (e) { /* storage unavailable */ }
  const calm = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function save() { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (e) { /* ignore */ } }

  // ---- overlay for floating text, banners and particles -------------------------------
  let layer, canvas, ctx, parts = [], raf = 0;
  function ensureLayer() {
    if (layer) return;
    layer = document.createElement("div");
    layer.className = "fx-layer";
    layer.setAttribute("aria-hidden", "true");
    canvas = document.createElement("canvas");
    canvas.className = "fx-canvas";
    layer.append(canvas);
    document.body.append(layer);
    ctx = canvas.getContext("2d");
    const size = () => { const d = window.devicePixelRatio || 1; canvas.width = innerWidth * d; canvas.height = innerHeight * d; };
    size(); addEventListener("resize", size);
  }

  function centerOf(target) {
    if (!target) return [innerWidth / 2, innerHeight / 3];
    if (Array.isArray(target)) return target;
    const r = target.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + Math.min(r.height / 2, 40)];
  }

  const KIND_CLASS = { dmg: "fx-dmg", heal: "fx-heal", crit: "fx-crit", fumble: "fx-fumble", info: "fx-info", temp: "fx-temp", down: "fx-down", ac: "fx-ac" };

  /** Floating number or word rising from an element (or [x, y] on screen). */
  function float(target, text, kind) {
    if (!prefs.effects) return;
    ensureLayer();
    const [x, y] = centerOf(target);
    const el = document.createElement("div");
    el.className = "fx-float " + (KIND_CLASS[kind] || "fx-info");
    el.textContent = text;
    el.style.left = x + "px"; el.style.top = y + "px";
    el.style.setProperty("--drift", (Math.random() * 40 - 20).toFixed(0) + "px");
    layer.append(el);
    setTimeout(() => el.remove(), 1600);
  }

  /** Flash an element: "hit" (red shake), "heal" (green glow), "turn", "down", "ac". */
  function flash(el, kind) {
    if (!prefs.effects || !el) return;
    const cls = "fx-flash-" + kind;
    el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), 900);
  }

  /** Big banner across the top: turns, crits, start and end of combat. */
  let bannerTimer = 0;
  function banner(title, sub, kind) {
    if (!prefs.effects) return;
    ensureLayer();
    let el = layer.querySelector(".fx-banner");
    if (el) el.remove();
    el = document.createElement("div");
    el.className = "fx-banner " + (KIND_CLASS[kind] || "fx-info");
    const t = document.createElement("div"); t.className = "fx-banner-title"; t.textContent = title;
    el.append(t);
    if (sub) { const s = document.createElement("div"); s.className = "fx-banner-sub"; s.textContent = sub; el.append(s); }
    layer.append(el);
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => { el.classList.add("is-out"); setTimeout(() => el.remove(), 400); }, kind === "crit" || kind === "fumble" ? 2200 : 1700);
  }

  /** Particle burst at an element or point. */
  const COLORS = { crit: ["#f3d58a", "#ffb347", "#fff4d0", "#e0714f"], heal: ["#9fdc7a", "#d7f5b8", "#7da05a"],
    dmg: ["#e0714f", "#ff9b7a", "#b2402e"], fumble: ["#8b8273", "#5a5048", "#b9ab92"], ping: ["#8fd3ff", "#f3d58a"] };
  function burst(target, kind, count) {
    if (!prefs.effects || calm()) return;
    ensureLayer();
    const [x, y] = centerOf(target), colors = COLORS[kind] || COLORS.crit;
    const n = count || (kind === "crit" ? 70 : 28);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = (kind === "crit" ? 4 : 2.5) + Math.random() * 4;
      parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 2, life: 1, decay: 0.012 + Math.random() * 0.02,
        size: 2 + Math.random() * 4, color: colors[i % colors.length], spin: Math.random() * 6 });
    }
    if (!raf) raf = requestAnimationFrame(tick);
  }
  function tick() {
    const d = window.devicePixelRatio || 1;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    parts = parts.filter((p) => p.life > 0);
    for (const p of parts) {
      p.x += p.vx; p.y += p.vy; p.vy += 0.12; p.vx *= 0.99; p.life -= p.decay; p.spin += 0.2;
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.spin);
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    raf = parts.length ? requestAnimationFrame(tick) : 0;
  }

  // ---- sounds (synthesised, no files) --------------------------------------------------
  let audio = null;
  function ac() {
    if (!audio) {
      const A = window.AudioContext || window.webkitAudioContext;
      if (!A) return null;
      audio = new A();
    }
    if (audio.state === "suspended") audio.resume();
    return audio;
  }
  // Browsers only allow sound after the person has clicked or tapped once.
  addEventListener("pointerdown", () => { if (prefs.sounds) ac(); }, { once: true, capture: true });

  function tone(a, { type = "sine", from = 440, to = from, dur = 0.15, vol = 0.3, delay = 0 }) {
    const t0 = a.currentTime + delay, o = a.createOscillator(), g = a.createGain();
    o.type = type; o.frequency.setValueAtTime(from, t0); o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol * prefs.volume, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(a.destination); o.start(t0); o.stop(t0 + dur + 0.05);
  }
  function noise(a, { dur = 0.12, vol = 0.25, freq = 900, delay = 0 }) {
    const t0 = a.currentTime + delay, len = Math.floor(a.sampleRate * dur), buf = a.createBuffer(1, len, a.sampleRate), data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
    src.buffer = buf; f.type = "bandpass"; f.frequency.value = freq; g.gain.value = vol * prefs.volume;
    src.connect(f).connect(g).connect(a.destination); src.start(t0);
  }
  const SOUNDS = {
    hit: (a) => { noise(a, { dur: 0.14, vol: 0.5, freq: 700 }); tone(a, { type: "triangle", from: 180, to: 70, dur: 0.18, vol: 0.35 }); },
    heal: (a) => { [523, 659, 784].forEach((f, i) => tone(a, { type: "sine", from: f, dur: 0.35, vol: 0.18, delay: i * 0.07 })); },
    crit: (a) => { [392, 523, 659, 784, 1047].forEach((f, i) => tone(a, { type: "triangle", from: f, dur: 0.3, vol: 0.22, delay: i * 0.06 })); noise(a, { dur: 0.3, vol: 0.15, freq: 3000, delay: 0.2 }); },
    fumble: (a) => { tone(a, { type: "sawtooth", from: 220, to: 80, dur: 0.5, vol: 0.18 }); tone(a, { type: "sawtooth", from: 165, to: 60, dur: 0.6, vol: 0.12, delay: 0.1 }); },
    turn: (a) => { tone(a, { type: "sine", from: 660, dur: 0.12, vol: 0.18 }); tone(a, { type: "sine", from: 880, dur: 0.18, vol: 0.16, delay: 0.1 }); },
    yourturn: (a) => { [523, 784, 1047].forEach((f, i) => tone(a, { type: "triangle", from: f, dur: 0.22, vol: 0.22, delay: i * 0.09 })); },
    down: (a) => { tone(a, { type: "sine", from: 300, to: 60, dur: 0.8, vol: 0.3 }); noise(a, { dur: 0.3, vol: 0.2, freq: 300 }); },
    ping: (a) => { tone(a, { type: "sine", from: 1200, to: 900, dur: 0.25, vol: 0.15 }); },
    roll: (a) => { for (let i = 0; i < 4; i++) noise(a, { dur: 0.04, vol: 0.2, freq: 1800 + i * 300, delay: i * 0.05 }); },
    start: (a) => { [196, 262, 330].forEach((f, i) => tone(a, { type: "square", from: f, dur: 0.25, vol: 0.08, delay: i * 0.12 })); },
    bossintro: (a) => { // war drums, then a low horn
      for (let i = 0; i < 3; i++) { tone(a, { type: "sine", from: 90, to: 45, dur: 0.35, vol: 0.45, delay: i * 0.28 }); noise(a, { dur: 0.12, vol: 0.3, freq: 160, delay: i * 0.28 }); }
      tone(a, { type: "sawtooth", from: 110, to: 104, dur: 1.4, vol: 0.14, delay: 0.85 }); tone(a, { type: "sawtooth", from: 165, to: 156, dur: 1.4, vol: 0.09, delay: 0.85 }); },
    victory: (a) => { [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(a, { type: "triangle", from: f, dur: i === 5 ? 0.7 : 0.18, vol: 0.22, delay: i * 0.13 })); },
    quake: (a) => { // a deep rumble that rolls on, with rocks cracking over it
      tone(a, { type: "sawtooth", from: 55, to: 32, dur: 1.8, vol: 0.32 }); tone(a, { type: "triangle", from: 70, to: 40, dur: 1.4, vol: 0.3, delay: 0.05 });
      for (let i = 0; i < 6; i++) noise(a, { dur: 0.35, vol: 0.4, freq: 120 + i * 25, delay: i * 0.22 });
      for (let i = 0; i < 4; i++) noise(a, { dur: 0.06, vol: 0.3, freq: 1500 + i * 400, delay: 0.15 + i * 0.3 }); },
    boom: (a) => { // Fireball: a whoosh, then a big low boom with crackle
      noise(a, { dur: 0.25, vol: 0.18, freq: 2400 }); tone(a, { type: "sine", from: 140, to: 40, dur: 0.9, vol: 0.45, delay: 0.25 });
      noise(a, { dur: 0.7, vol: 0.4, freq: 400, delay: 0.25 }); for (let i = 0; i < 5; i++) noise(a, { dur: 0.04, vol: 0.12, freq: 3000, delay: 0.5 + i * 0.09 }); },
    dive: (a) => { // Flame Strike: a falling whistle, the impact, a bright holy chord
      tone(a, { type: "sine", from: 1800, to: 500, dur: 0.7, vol: 0.12 }); noise(a, { dur: 0.6, vol: 0.35, freq: 500, delay: 0.7 });
      [392, 523, 659, 784].forEach((f, i) => tone(a, { type: "triangle", from: f, dur: 0.8, vol: 0.13, delay: 0.72 + i * 0.03 })); },
    ac: (a) => { tone(a, { type: "triangle", from: 440, to: 880, dur: 0.25, vol: 0.18 }); },
    chest: (a) => { // a seal hisses, the lid clunks up, a bright chime
      noise(a, { dur: 0.35, vol: 0.28, freq: 4200 }); tone(a, { type: "square", from: 120, to: 70, dur: 0.12, vol: 0.18, delay: 0.3 });
      [784, 1175, 1568].forEach((f, i) => tone(a, { type: "sine", from: f, dur: 0.3, vol: 0.14, delay: 0.42 + i * 0.07 })); },
    drop: (a) => { noise(a, { dur: 0.08, vol: 0.3, freq: 900 }); tone(a, { type: "triangle", from: 660, to: 880, dur: 0.15, vol: 0.14, delay: 0.08 }); },
    door: (a) => { tone(a, { type: "sine", from: 880, to: 1320, dur: 0.12, vol: 0.14 }); noise(a, { dur: 0.6, vol: 0.22, freq: 300, delay: 0.12 });
      tone(a, { type: "sawtooth", from: 70, to: 55, dur: 0.6, vol: 0.12, delay: 0.12 }); },
    denied: (a) => { tone(a, { type: "square", from: 220, dur: 0.12, vol: 0.12 }); tone(a, { type: "square", from: 180, dur: 0.18, vol: 0.12, delay: 0.14 }); },
    descend: (a) => { // footsteps going down, then a low hum
      for (let i = 0; i < 6; i++) { tone(a, { type: "sine", from: 260 - i * 28, dur: 0.12, vol: 0.2, delay: i * 0.16 }); noise(a, { dur: 0.05, vol: 0.18, freq: 500 - i * 50, delay: i * 0.16 }); }
      tone(a, { type: "triangle", from: 98, to: 82, dur: 1.2, vol: 0.2, delay: 1.0 }); },
    // Steven Voss's Hollow Star Heart
    shardrise: (a) => { tone(a, { type: "sine", from: 330, to: 990, dur: 1.4, vol: 0.12 }); tone(a, { type: "sine", from: 495, to: 1485, dur: 1.4, vol: 0.06, delay: 0.05 }); },
    starheart: (a) => { // a heavy thud into the chest, a bright star chord, a low hum that stays
      tone(a, { type: "sine", from: 120, to: 40, dur: 0.6, vol: 0.5 }); noise(a, { dur: 0.4, vol: 0.4, freq: 240 });
      [523, 784, 1047, 1568].forEach((f, i) => tone(a, { type: "triangle", from: f, dur: 1.3, vol: 0.13, delay: 0.08 + i * 0.05 }));
      tone(a, { type: "sawtooth", from: 82, to: 78, dur: 2.2, vol: 0.1, delay: 0.2 }); },
    graft: (a) => { // a wet tearing snarl: a low growl sliding down, a hiss of spores over it
      tone(a, { type: "sawtooth", from: 140, to: 48, dur: 1.1, vol: 0.2 }); tone(a, { type: "sawtooth", from: 147, to: 52, dur: 1.0, vol: 0.12, delay: 0.04 });
      noise(a, { dur: 0.7, vol: 0.2, freq: 900, delay: 0.05 }); noise(a, { dur: 1.2, vol: 0.08, freq: 4200, delay: 0.3 }); },
    // the hallway chase's hunter robot
    servo: (a) => { tone(a, { type: "sawtooth", from: 150, to: 260, dur: 0.28, vol: 0.07 }); noise(a, { dur: 0.2, vol: 0.06, freq: 2600 }); },
    thud: (a) => { // something very heavy lands: a deep boom, a metal crash, grit falling after
      tone(a, { type: "sine", from: 90, to: 28, dur: 1.2, vol: 0.6 }); noise(a, { dur: 0.5, vol: 0.5, freq: 180 });
      tone(a, { type: "square", from: 340, to: 120, dur: 0.18, vol: 0.12 }); noise(a, { dur: 0.25, vol: 0.3, freq: 3800 });
      for (let i = 0; i < 6; i++) noise(a, { dur: 0.05, vol: 0.1, freq: 2000 + Math.random() * 3000, delay: 0.3 + i * 0.12 + Math.random() * 0.05 }); },
    glitch: (a) => { // broken speaker: stuttering square bursts and static
      for (let i = 0; i < 7; i++) tone(a, { type: "square", from: 120 + Math.random() * 900, dur: 0.03 + Math.random() * 0.04, vol: 0.07, delay: i * 0.055 });
      noise(a, { dur: 0.4, vol: 0.12, freq: 5200 }); },
    alarm: (a) => { for (let i = 0; i < 3; i++) { tone(a, { type: "sawtooth", from: 420, to: 600, dur: 0.38, vol: 0.06, delay: i * 0.8 }); tone(a, { type: "sawtooth", from: 600, to: 420, dur: 0.38, vol: 0.06, delay: i * 0.8 + 0.4 }); } },
    scrap: (a) => { for (let i = 0; i < 8; i++) noise(a, { dur: 0.05, vol: 0.18, freq: 2500 + Math.random() * 3000, delay: i * 0.11 + Math.random() * 0.05 }); },
    clank: (a) => { tone(a, { type: "square", from: 1400 + Math.random() * 600, to: 900, dur: 0.07, vol: 0.06 }); noise(a, { dur: 0.06, vol: 0.2, freq: 3200 }); },
    wingsweep: (a) => { // steel wings snap open: a rush of air and a ringing blade
      const t = a.currentTime, len = Math.floor(a.sampleRate * 0.8), buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * i / len);
      const src = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
      src.buffer = buf; f.type = "bandpass"; f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(2400, t + 0.6);
      g.gain.value = 0.45 * prefs.volume; src.connect(f).connect(g).connect(a.destination); src.start(t);
      [1760, 2637].forEach((fr, i) => tone(a, { type: "sine", from: fr, dur: 1.1, vol: 0.07, delay: 0.45 + i * 0.03 })); },
  };
  /** Going down to a new level (or a new map made): the screen sinks into darkness down a flight of
     steps, the level's name comes up, then it fades away. About two seconds; tap to skip. */
  function descend(title, sub) {
    if (!prefs.effects) { banner(title, sub, "crit"); return; }
    const el = document.createElement("div");
    el.className = "fx-descend" + (calm() ? " is-calm" : "");
    el.setAttribute("role", "status");
    const steps = document.createElement("div"); steps.className = "fx-steps";
    for (let i = 0; i < 7; i++) { const s = document.createElement("span"); s.style.setProperty("--i", i); steps.append(s); }
    const t = document.createElement("div"); t.className = "fx-descend-title"; t.textContent = title;
    el.append(steps, t);
    if (sub) { const s = document.createElement("div"); s.className = "fx-descend-sub"; s.textContent = sub; el.append(s); }
    const go = () => { el.classList.add("is-out"); setTimeout(() => el.remove(), 500); };
    el.addEventListener("click", go);
    document.body.append(el);
    sound("descend");
    setTimeout(go, calm() ? 1400 : 2400);
  }
  /** Steven Voss at half health ("Hollow Star Heart"): he lifts his shard of the Hollow Star and
     drives it into his chest, the star lights up inside him, scraps of metal flicker into being all
     round him, fly in and lock together into two folded steel wings, and the wings sweep open around
     him. About nine seconds; tap to skip. opts: {name, portrait (upload name)}. */
  const STAR = "50,4 61.2,34.6 93.7,35.8 68.1,55.9 77,87.2 50,69 23,87.2 31.9,55.9 6.3,35.8 38.8,34.6";
  const STAR_IN = "50,20 57.3,40 78.5,40.7 61.8,53.8 67.6,74.3 50,62.4 32.4,74.3 38.2,53.8 21.5,40.7 42.7,40";
  function starHeart(opts) {
    opts = opts || {};
    const old = document.querySelector(".fx-starheart"); if (old) old.remove();
    const mk = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
    const el = mk("div", "fx-starheart" + (calm() || !prefs.effects ? " is-calm" : ""));
    el.setAttribute("role", "status");
    el.setAttribute("aria-label", (opts.name || "Steven Voss") + " drives the Hollow Star shard into his chest and grows steel wings");
    const stage = mk("div", "sh-stage");
    const wings = mk("div", "sh-wings");
    const L = mk("div", "sh-wing is-left"), R = mk("div", "sh-wing is-right");
    wings.append(L, R);
    // three rows of steel feathers per wing: long blades at the back, shorter plates over them
    const TIERS = [{ n: 9, len: 0.52, h: 0.07, from: -78, to: 38 }, { n: 7, len: 0.36, h: 0.07, from: -66, to: 30 }, { n: 5, len: 0.2, h: 0.08, from: -50, to: 22 }];
    const plates = [];
    TIERS.forEach((t, ti) => {
      for (let k = 0; k < t.n; k++) {
        const f = k / (t.n - 1), a = t.from + (t.to - t.from) * f, len = t.len * (1 - 0.32 * f);
        [L, R].forEach((w) => {
          const p = mk("div", "sh-plate is-t" + ti);
          p.style.width = (len * 100) + "%"; p.style.height = (t.h * 100) + "%";
          w.append(p); plates.push({ p, a, ti, k, f });
        });
      }
    });
    const body = mk("div", "sh-body");
    if (opts.portrait) { const img = mk("img", "sh-pic"); img.src = "/api/uploads/" + opts.portrait; img.alt = ""; body.append(img); }
    else body.append(mk("div", "sh-pic sh-nopic", "SV"));
    const core = mk("div", "sh-core", `<svg viewBox="0 0 100 100" aria-hidden="true"><polygon points="${STAR}" class="sh-star"/><polygon points="${STAR_IN}" class="sh-star-in"/></svg>`);
    body.append(core);
    // the shard: one broken point of the Hollow Star
    const shard = mk("div", "sh-shard", `<svg viewBox="0 0 60 80" aria-hidden="true"><polygon points="30,2 44,44 38,48 33,41 27,52 21,45 14,49" class="sh-shard-out"/><polygon points="30,16 38,40 31,37 26,43 22,40" class="sh-shard-in"/></svg>`);
    const hand = mk("div", "sh-hand");
    const ring = mk("div", "sh-ring"), ring2 = mk("div", "sh-ring is-two"), flash = mk("div", "sh-flash");
    stage.append(wings, body, hand, shard, ring, ring2);
    const say = mk("div", "sh-words");
    const kicker = mk("div", "sh-kicker"); kicker.textContent = (opts.name || "Steven Voss") + " is at half health";
    const title = mk("div", "sh-title"); title.textContent = "Hollow Star Heart";
    const sub = mk("div", "sh-sub"); sub.textContent = "Phase 2 — steel wings, and the star burns in his chest";
    say.append(kicker, title, sub);
    el.append(flash, stage, say);
    document.body.append(el);
    let done = false;
    const timers = [];
    const later = (ms, fn) => timers.push(setTimeout(() => { if (!done) fn(); }, ms));
    ensureLayer(); layer.style.zIndex = "9700"; // the sparks go over the scene
    const go = () => { if (done) return; done = true; timers.forEach(clearTimeout); el.classList.add("is-out");
      setTimeout(() => { el.remove(); if (!document.querySelector(".fx-starheart")) layer.style.zIndex = ""; }, 600); };
    later(700, () => el.addEventListener("click", go));
    const finalT = (pl) => `translate(0px, 0px) rotate(${pl.a}deg) scale(1)`;
    if (el.classList.contains("is-calm")) { // no movement: the finished look, then the words
      plates.forEach((pl) => { pl.p.style.transform = finalT(pl); pl.p.style.opacity = 1; });
      el.classList.add("is-lit", "is-winged", "is-words");
      sound("starheart");
      later(4200, go);
      return { close: go };
    }
    const anim = (node, frames, o) => node.animate ? node.animate(frames, Object.assign({ fill: "forwards", easing: "ease-in-out" }, o)) : null;
    // 1) he lifts the shard (0.4 s - 1.9 s)
    sound("shardrise");
    anim(shard, [{ transform: "translate(-50%, 90%) scale(.5) rotate(-30deg)", opacity: 0 },
      { transform: "translate(-50%, 30%) scale(1.15) rotate(8deg)", opacity: 1, offset: 0.55 },
      { transform: "translate(-50%, 0%) scale(1.25) rotate(0deg)", opacity: 1 }], { duration: 1500, delay: 400, easing: "cubic-bezier(.2,.8,.3,1)" });
    anim(hand, [{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 1 }], { duration: 1500, delay: 400 });
    // 2) ... and drives it into his chest (2.2 s): a flash, rings, and the star lights inside him
    later(2200, () => {
      anim(shard, [{ transform: "translate(-50%, 0%) scale(1.25) rotate(0deg)", opacity: 1 },
        { transform: "translate(-50%, -40%) scale(1.5) rotate(0deg)", opacity: 1, offset: 0.35 },
        { transform: "translate(-50%, 155%) scale(.25) rotate(0deg)", opacity: 0 }], { duration: 520, easing: "cubic-bezier(.6,0,.9,.4)", fill: "forwards" });
      anim(hand, [{ opacity: 1 }, { opacity: 0 }], { duration: 400, delay: 300 });
    });
    later(2720, () => {
      el.classList.add("is-lit"); sound("starheart");
      anim(flash, [{ opacity: 0 }, { opacity: 0.95, offset: 0.12 }, { opacity: 0 }], { duration: 900, easing: "ease-out" });
      [ring, ring2].forEach((r, i) => anim(r, [{ transform: "translate(-50%,-50%) scale(.1)", opacity: 1 }, { transform: "translate(-50%,-50%) scale(3.4)", opacity: 0 }],
        { duration: 1100, delay: i * 180, easing: "cubic-bezier(.1,.7,.3,1)" }));
      anim(stage, [{ transform: "translate(0,0)" }, { transform: "translate(-6px,3px)" }, { transform: "translate(5px,-4px)" }, { transform: "translate(-3px,2px)" }, { transform: "translate(0,0)" }], { duration: 420 });
      burst(core, "crit", 46);
    });
    // 3) scraps of metal flicker into being all around him (3.3 s - 4.3 s) ...
    const W = stage.getBoundingClientRect().width || 400;
    plates.forEach((pl, i) => {
      const ang = Math.random() * Math.PI * 2, dist = W * (0.32 + Math.random() * 0.42);
      const dx = Math.cos(ang) * dist, dy = Math.sin(ang) * dist * 0.75, r0 = Math.round(Math.random() * 720 - 360);
      const start = `translate(${dx.toFixed(0)}px, ${dy.toFixed(0)}px) rotate(${r0}deg) scale(.55)`;
      const shown = 3300 + Math.random() * 1000;
      // ... then fly in and lock into place, the plates nearest his back first (4.5 s - 6.3 s)
      const fly = 4500 + pl.ti * 260 + pl.f * 900 + Math.random() * 160;
      pl.p.style.transform = start; pl.p.style.opacity = 0;
      anim(pl.p, [{ transform: start, opacity: 0, filter: "brightness(4)" }, { transform: start, opacity: 1, filter: "brightness(3)", offset: 0.35 },
        { transform: start, opacity: 0.25, offset: 0.55 }, { transform: start, opacity: 1, filter: "brightness(1.2)" }], { duration: 520, delay: shown, easing: "steps(6)" });
      anim(pl.p, [{ transform: start, opacity: 1, filter: "brightness(1.2)" },
        { transform: `translate(0px, 0px) rotate(${pl.a + 14}deg) scale(1.08)`, opacity: 1, filter: "brightness(2.2)", offset: 0.82 },
        { transform: finalT(pl), opacity: 1, filter: "brightness(1)" }], { duration: 760, delay: fly, easing: "cubic-bezier(.5,0,.2,1)" });
      if (i % 6 === 0) later(fly + 640, () => sound("clank"));
    });
    later(3300, () => sound("scrap"));
    // 4) the folded wings sweep open around him (6.5 s)
    later(6500, () => {
      el.classList.add("is-winged"); sound("wingsweep");
      anim(L, [{ transform: "scaleX(-1) rotate(62deg)" }, { transform: "scaleX(-1) rotate(-14deg)", offset: 0.6 }, { transform: "scaleX(-1) rotate(0deg)" }], { duration: 900, easing: "cubic-bezier(.3,1.3,.5,1)" });
      anim(R, [{ transform: "rotate(62deg)" }, { transform: "rotate(-14deg)", offset: 0.6 }, { transform: "rotate(0deg)" }], { duration: 900, easing: "cubic-bezier(.3,1.3,.5,1)" });
      anim(ring, [{ transform: "translate(-50%,-50%) scale(.6)", opacity: 0.8 }, { transform: "translate(-50%,-50%) scale(3)", opacity: 0 }], { duration: 900, easing: "ease-out" });
    });
    later(7000, () => el.classList.add("is-words"));
    later(11000, go);
    return { close: go };
  }

  /** The Director at half health ("Final Graft"): its mirrored mask cracks, shatters outward, and it drives
     every Project Chimera sample into itself at once: hooked claws, a serpent tail and spore tendrils tear out
     around it in a toxic green glow. About eight seconds; tap to skip. opts: {name, portrait (upload name)}. */
  function finalGraft(opts) {
    opts = opts || {};
    const old = document.querySelector(".fx-graft"); if (old) old.remove();
    const mk = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
    const el = mk("div", "fx-graft" + (calm() || !prefs.effects ? " is-calm" : ""));
    el.setAttribute("role", "status");
    el.setAttribute("aria-label", (opts.name || "The Director") + "'s mask shatters and it grafts every chimera sample into itself");
    const stage = mk("div", "fg-stage");
    // the grafts, drawn behind the body: six hooked claws, a serpent tail curling round, spore tendrils
    const claw = (a, len) => { const r = a * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r), x1 = 50 + c * 18, y1 = 50 + sn * 18, x2 = 50 + c * len, y2 = 50 + sn * len;
      const hx = x2 + Math.cos(r + 1.9) * 7, hy = y2 + Math.sin(r + 1.9) * 7;
      return `<path class="fg-claw" pathLength="1" d="M${x1.toFixed(1)},${y1.toFixed(1)} Q${(50 + c * len * 0.7 - sn * 6).toFixed(1)},${(50 + sn * len * 0.7 + c * 6).toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)} L${hx.toFixed(1)},${hy.toFixed(1)}"/>`; };
    const claws = [-150, -115, -65, -30, 205, 335].map((a, i) => claw(a, 40 + (i % 2) * 6)).join("");
    const tail = `<path class="fg-tail" pathLength="1" d="M58,66 C78,86 96,70 90,52 C86,40 72,40 72,50 C72,58 82,58 82,51"/><path class="fg-sting" d="M80,48 L86,46 L83,53 Z"/>`;
    const vines = [[-90, 44], [150, 38], [30, 40], [100, 36]].map(([a, len]) => { const r = a * Math.PI / 180;
      return `<path class="fg-vine" pathLength="1" d="M50,50 q${(Math.cos(r + 0.8) * 14).toFixed(1)},${(Math.sin(r + 0.8) * 14).toFixed(1)} ${(Math.cos(r) * len).toFixed(1)},${(Math.sin(r) * len).toFixed(1)}"/>`; }).join("");
    const grafts = mk("div", "fg-grafts", `<svg viewBox="0 0 100 100" aria-hidden="true">${vines}${tail}${claws}</svg>`);
    const body = mk("div", "fg-body");
    if (opts.portrait) { const img = mk("img", "fg-pic"); img.src = "/api/uploads/" + opts.portrait; img.alt = ""; body.append(img); }
    else body.append(mk("div", "fg-pic fg-nopic", "TD"));
    // the mirrored mask over its face, and the cracks that run across it
    const mask = mk("div", "fg-mask", `<svg viewBox="0 0 100 100" aria-hidden="true"><defs><linearGradient id="fg-mirror" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f2f6f8"/><stop offset=".45" stop-color="#8d9aa4"/><stop offset=".55" stop-color="#3b444c"/><stop offset="1" stop-color="#c9d3da"/></linearGradient></defs>
      <ellipse cx="50" cy="50" rx="34" ry="44" fill="url(#fg-mirror)" class="fg-face"/>
      <path class="fg-crack" pathLength="1" d="M50,8 L46,26 L55,38 L44,52 L52,66 L47,92"/><path class="fg-crack" pathLength="1" d="M46,26 L28,30 L18,44"/>
      <path class="fg-crack" pathLength="1" d="M55,38 L72,34 L82,50"/><path class="fg-crack" pathLength="1" d="M44,52 L24,62"/><path class="fg-crack" pathLength="1" d="M52,66 L74,72 L78,84"/></svg>`);
    body.append(mask);
    const shards = [];
    for (let i = 0; i < 9; i++) { const sh = mk("div", "fg-shard"); sh.style.setProperty("--a", (i * 40 + Math.random() * 20) + "deg"); body.append(sh); shards.push(sh); }
    const ring = mk("div", "fg-ring"), flash = mk("div", "fg-flash");
    stage.append(grafts, body, ring);
    const say = mk("div", "fg-words");
    const kicker = mk("div", "fg-kicker"); kicker.textContent = (opts.name || "The Director") + " is at half health";
    const title = mk("div", "fg-title"); title.textContent = "Final Graft";
    const sub = mk("div", "fg-sub"); sub.textContent = "Phase 2 — every Chimera sample at once";
    say.append(kicker, title, sub);
    el.append(flash, stage, say);
    document.body.append(el);
    let done = false;
    const timers = [];
    const later = (ms, fn) => timers.push(setTimeout(() => { if (!done) fn(); }, ms));
    ensureLayer(); layer.style.zIndex = "9700";
    const go = () => { if (done) return; done = true; timers.forEach(clearTimeout); el.classList.add("is-out");
      setTimeout(() => { el.remove(); if (!document.querySelector(".fx-graft")) layer.style.zIndex = ""; }, 600); };
    later(700, () => el.addEventListener("click", go));
    if (el.classList.contains("is-calm")) { // no movement: the finished look, then the words
      el.classList.add("is-cracked", "is-broken", "is-grafted", "is-words");
      sound("graft");
      later(4200, go);
      return { close: go };
    }
    const anim = (node, frames, o) => node.animate ? node.animate(frames, Object.assign({ fill: "forwards", easing: "ease-in-out" }, o)) : null;
    // 1) the mask cracks, line by line (0.6 s - 2 s)
    later(600, () => { el.classList.add("is-cracked"); sound("clank"); });
    later(1100, () => sound("clank"));
    later(1500, () => { sound("clank"); anim(body, [{ transform: "translate(-50%,-50%)" }, { transform: "translate(calc(-50% - 4px),-50%)" }, { transform: "translate(calc(-50% + 4px),-50%)" }, { transform: "translate(-50%,-50%)" }], { duration: 260 }); });
    // 2) it shatters outward in a toxic flash (2.2 s)
    later(2200, () => {
      el.classList.add("is-broken"); sound("graft");
      anim(flash, [{ opacity: 0 }, { opacity: 0.9, offset: 0.12 }, { opacity: 0 }], { duration: 900, easing: "ease-out" });
      anim(ring, [{ transform: "translate(-50%,-50%) scale(.1)", opacity: 1 }, { transform: "translate(-50%,-50%) scale(3.2)", opacity: 0 }], { duration: 1100, easing: "cubic-bezier(.1,.7,.3,1)" });
      shards.forEach((sh, i) => { const a = parseFloat(sh.style.getPropertyValue("--a")) * Math.PI / 180, d = 160 + Math.random() * 140;
        anim(sh, [{ transform: "translate(-50%,-50%) rotate(0deg)", opacity: 1 },
          { transform: `translate(calc(-50% + ${(Math.cos(a) * d).toFixed(0)}px), calc(-50% + ${(Math.sin(a) * d).toFixed(0)}px)) rotate(${(Math.random() * 720 - 360).toFixed(0)}deg)`, opacity: 0 }],
          { duration: 1000 + i * 40, easing: "cubic-bezier(.15,.8,.3,1)" }); });
      anim(stage, [{ transform: "translate(0,0)" }, { transform: "translate(-7px,3px)" }, { transform: "translate(6px,-4px)" }, { transform: "translate(-3px,2px)" }, { transform: "translate(0,0)" }], { duration: 420 });
      burst(body, "crit", 40);
    });
    // 3) the grafts tear out around it (3 s - 5 s): tendrils first, then the tail, then the claws
    later(3000, () => { el.classList.add("is-grafted"); sound("quake"); });
    later(4300, () => sound("graft"));
    later(5200, () => el.classList.add("is-words"));
    later(9500, go);
    return { close: go };
  }

  /** The hallway chase (2026-12-19): the lights die in the maintenance hall, a red alarm turns, the ceiling
     panel shakes, then bursts, and a broken hunter robot drops through it in a shower of sparks. It slams
     down, straightens up, one red eye flickers on, and it speaks: "YOU CAN RUN... BUT YOU CAN'T HIDE."
     About eight seconds; tap to skip. opts: {line, sub} */
  const HUNTER_SVG = `<svg viewBox="0 0 200 260" aria-hidden="true"><defs>
      <linearGradient id="hu-steel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4a3634"/><stop offset=".35" stop-color="#1c1d21"/><stop offset="1" stop-color="#060607"/></linearGradient>
      <linearGradient id="hu-dark" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2c2f34"/><stop offset="1" stop-color="#0d0e10"/></linearGradient></defs>
    <g class="hu-arm is-left"><path d="M58,92 L30,150 L36,206 L18,244 M36,206 L38,252 M36,206 L54,244" stroke="url(#hu-steel)" stroke-width="13" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
      <path d="M30,150 L36,206" stroke="#ff4b2b" stroke-width="2" opacity=".55" class="hu-wire"/></g>
    <g class="hu-arm is-right"><path d="M142,92 L172,146 L166,200 L186,240 M166,200 L162,250 M166,200 L146,242" stroke="url(#hu-steel)" stroke-width="13" stroke-linecap="round" stroke-linejoin="round" fill="none"/></g>
    <path d="M70,190 L62,250 M130,190 L140,250" stroke="url(#hu-dark)" stroke-width="18" stroke-linecap="round"/>
    <path d="M52,84 Q100,62 148,84 L140,150 Q100,176 60,150 Z" fill="url(#hu-steel)" stroke="#0b0c0e" stroke-width="3"/>
    <path d="M66,150 L134,150 L128,196 L72,196 Z" fill="url(#hu-dark)" stroke="#0b0c0e" stroke-width="3"/>
    <path d="M78,96 L92,118 L86,132 M120,100 L112,124" stroke="#0b0c0e" stroke-width="2.5" fill="none" opacity=".8"/>
    <circle cx="100" cy="128" r="9" fill="#1b0d0b" stroke="#0b0c0e" stroke-width="2"/><circle cx="100" cy="128" r="4" class="hu-core"/>
    <g class="hu-head"><path d="M76,40 Q100,22 124,40 L122,74 Q100,84 78,74 Z" fill="url(#hu-steel)" stroke="#0b0c0e" stroke-width="3"/>
      <path d="M80,52 L120,52 L116,62 L84,62 Z" fill="#050506"/>
      <circle cx="106" cy="57" r="5" class="hu-eye"/><path d="M80,38 L72,24 L88,33 M118,36 L130,20 L114,31" fill="#141518" stroke="#0b0c0e" stroke-width="2"/>
      <path d="M78,74 L84,84 L90,76 L96,86 L102,76 L108,86 L114,76 L120,84 L122,74" fill="none" stroke="#2a2b2f" stroke-width="3" stroke-linejoin="bevel"/></g>
  </svg>`;
  function hunterDrop(opts) {
    opts = opts || {};
    const old = document.querySelector(".fx-hunter"); if (old) old.remove();
    const mk = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
    const el = mk("div", "fx-hunter" + (calm() || !prefs.effects ? " is-calm" : ""));
    el.setAttribute("role", "status");
    const line = opts.line || "YOU CAN RUN... BUT YOU CAN'T HIDE.";
    el.setAttribute("aria-label", "A broken hunter robot drops from the ceiling: " + line);
    const hall = mk("div", "hu-hall", `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0,0 L36,34 L64,34 L100,0 M0,100 L36,70 L64,70 L100,100 M36,34 L36,70 M64,34 L64,70" class="hu-lines"/>
      <path d="M10,9 L10,91 M20,19 L20,82 M28,26 L28,76 M90,9 L90,91 M80,19 L80,82 M72,26 L72,76" class="hu-ribs"/></svg>`);
    const alarm = mk("div", "hu-alarm");
    const panel = mk("div", "hu-panel");
    const bits = [];
    for (let i = 0; i < 6; i++) { const b = mk("div", "hu-bit"); panel.append(b); bits.push(b); }
    const bot = mk("div", "hu-bot", HUNTER_SVG);
    const dust = mk("div", "hu-dust");
    const words = mk("div", "hu-words");
    const say = mk("div", "hu-say");
    const sub = mk("div", "hu-sub"); sub.textContent = opts.sub || "Hunter Unit VX-9 · RUN. Get to the blast door.";
    words.append(say, sub);
    el.append(hall, alarm, panel, bot, dust, words);
    document.body.append(el);
    let done = false;
    const timers = [];
    const later = (ms, fn) => timers.push(setTimeout(() => { if (!done) fn(); }, ms));
    ensureLayer(); layer.style.zIndex = "9700";
    const go = () => { if (done) return; done = true; timers.forEach(clearTimeout); el.classList.add("is-out");
      setTimeout(() => { el.remove(); if (!document.querySelector(".fx-hunter")) layer.style.zIndex = ""; }, 600); };
    later(700, () => el.addEventListener("click", go));
    const typeOut = (text, start, each) => { // the words come out of a broken speaker, a letter at a time, glitching
      for (let i = 0; i <= text.length; i++) later(start + i * each, () => {
        say.textContent = text.slice(0, i); say.setAttribute("data-text", say.textContent);
        if (i % 5 === 0) sound("glitch");
      });
    };
    if (el.classList.contains("is-calm")) { // no movement: it's just there, eye lit, and it says it
      el.classList.add("is-dropped", "is-eye", "is-words");
      say.textContent = line; say.setAttribute("data-text", line);
      sound("thud"); later(300, () => sound("glitch"));
      later(4500, go);
      return { close: go };
    }
    const anim = (node, frames, o) => node.animate ? node.animate(frames, Object.assign({ fill: "forwards", easing: "ease-in-out" }, o)) : null;
    // 1) the lights die, the alarm turns, something moves above the ceiling (0 - 1.9 s)
    sound("alarm");
    later(500, () => sound("servo"));
    later(900, () => { el.classList.add("is-shaking"); sound("clank"); });
    later(1300, () => { sound("clank"); sound("servo"); });
    later(1650, () => sound("clank"));
    // 2) the panel bursts and it drops (2 s)
    later(2000, () => {
      el.classList.remove("is-shaking"); el.classList.add("is-burst");
      bits.forEach((b, i) => { const a = (i / bits.length) * Math.PI + Math.PI * 0.08, d = 120 + Math.random() * 160;
        anim(b, [{ transform: "translate(0,0) rotate(0deg)", opacity: 1 },
          { transform: `translate(${(Math.cos(a) * d * (i % 2 ? 1 : -1)).toFixed(0)}px, ${(200 + Math.random() * 260).toFixed(0)}px) rotate(${(Math.random() * 900 - 450).toFixed(0)}deg)`, opacity: 0 }],
          { duration: 1100 + i * 60, easing: "cubic-bezier(.3,.1,.7,1)" }); });
      burst(panel, "crit", 34);
      anim(bot, [{ transform: "translate(-50%, -135%) scale(.9) rotate(-8deg)" }, { transform: "translate(-50%, 0%) scale(1.04, .92) rotate(0deg)", offset: 0.62 },
        { transform: "translate(-50%, -3%) scale(.98, 1.03)", offset: 0.8 }, { transform: "translate(-50%, 0%) scale(1)" }], { duration: 760, easing: "cubic-bezier(.55,0,.9,.5)" });
    });
    later(2470, () => {
      el.classList.add("is-dropped"); sound("thud");
      anim(el, [{ transform: "translate(0,0)" }, { transform: "translate(-9px,6px)" }, { transform: "translate(8px,-5px)" }, { transform: "translate(-5px,3px)" }, { transform: "translate(0,0)" }], { duration: 480 });
      anim(dust, [{ opacity: 0, transform: "translateX(-50%) scale(.4)" }, { opacity: 0.85, transform: "translateX(-50%) scale(1)", offset: 0.25 }, { opacity: 0, transform: "translateX(-50%) scale(1.5)" }], { duration: 1600, easing: "ease-out" });
    });
    // 3) it straightens up, twitching; the eye flickers on (3 - 4 s)
    later(3000, () => { el.classList.add("is-rising"); sound("servo"); });
    later(3500, () => { el.classList.add("is-eye"); sound("glitch"); });
    // 4) it speaks (4.2 s on)
    later(4200, () => el.classList.add("is-words"));
    typeOut(line, 4300, 70);
    later(4300 + line.length * 70 + 2600, go);
    return { close: go };
  }

  /** The hunter says something on its turn: a glitching red line across the top of the screen. */
  function hunterSays(text) {
    if (!text) return;
    const old = document.querySelector(".fx-hunter-says"); if (old) old.remove();
    const el = document.createElement("div");
    el.className = "fx-hunter-says" + (calm() || !prefs.effects ? " is-calm" : "");
    el.setAttribute("role", "status");
    const t = document.createElement("span");
    t.textContent = text; t.setAttribute("data-text", text);
    el.append(t);
    document.body.append(el);
    sound("glitch");
    setTimeout(() => el.classList.add("is-out"), 3200);
    setTimeout(() => el.remove(), 3800);
  }

  function sound(name) {
    if (!prefs.sounds || !SOUNDS[name]) return;
    const a = ac();
    if (!a || a.state !== "running") return;
    try { SOUNDS[name](a); } catch (e) { /* audio is a nicety */ }
  }

  window.FX = {
    float, flash, banner, burst, sound, descend, starHeart, finalGraft, hunterDrop, hunterSays,
    get prefs() { return Object.assign({}, prefs); },
    set(k, v) { prefs[k] = v; save(); if (k === "sounds" && v) { ac(); sound("ping"); } },
  };
})();
