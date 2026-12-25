/* Table effects: hit and heal flashes, floating numbers, turn banners, crit
   bursts and little sounds. Purely for show — nothing here changes game data.
   Each device chooses its own settings (Settings → Effects & sounds). Sounds are
   made in the browser with the Web Audio API, so there are no files to download.
   Motion is toned down when the device asks for reduced motion. */
(function () {
  "use strict";
  const KEY = "cl-fx";
  const DEFAULTS = { effects: true, sounds: true, volume: 0.5, detail: "auto" }; // detail: how much the 3D map draws (auto, low, medium, high)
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
    whoosh: (a) => { noise(a, { dur: 0.16, vol: 0.13, freq: 1500 }); noise(a, { dur: 0.1, vol: 0.1, freq: 2600, delay: 0.05 }); },
    fire: (a) => { noise(a, { dur: 0.45, vol: 0.2, freq: 620 }); noise(a, { dur: 0.3, vol: 0.12, freq: 1500, delay: 0.06 }); },
    ice: (a) => { [2100, 2700, 3300].forEach((f, i) => tone(a, { type: "sine", from: f, to: f * 0.8, dur: 0.18, vol: 0.06, delay: i * 0.05 })); noise(a, { dur: 0.16, vol: 0.18, freq: 4200, delay: 0.05 }); },
    zap: (a) => { for (let i = 0; i < 4; i++) noise(a, { dur: 0.05, vol: 0.24, freq: 2200 + i * 500, delay: i * 0.055 }); tone(a, { type: "sawtooth", from: 900, to: 120, dur: 0.22, vol: 0.09 }); },
    beam: (a) => { tone(a, { type: "sawtooth", from: 340, to: 210, dur: 0.5, vol: 0.07 }); tone(a, { type: "sine", from: 680, to: 420, dur: 0.5, vol: 0.09 }); },
    splash: (a) => { noise(a, { dur: 0.28, vol: 0.2, freq: 900 }); noise(a, { dur: 0.2, vol: 0.12, freq: 2400, delay: 0.08 }); },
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
    buzz: (a) => { tone(a, { type: "sawtooth", from: 100, to: 100, dur: 0.9, vol: 0.035 }); tone(a, { type: "square", from: 200, dur: 0.5, vol: 0.012 }); noise(a, { dur: 0.05, vol: 0.12, freq: 4000 }); },
    pop: (a) => { noise(a, { dur: 0.08, vol: 0.45, freq: 5000 }); tone(a, { type: "square", from: 900, to: 90, dur: 0.12, vol: 0.08 }); for (let i = 0; i < 5; i++) noise(a, { dur: 0.03, vol: 0.15, freq: 6000, delay: 0.1 + i * 0.07 }); },
    click: (a) => { noise(a, { dur: 0.025, vol: 0.4, freq: 7000 }); tone(a, { type: "square", from: 2400, to: 1800, dur: 0.03, vol: 0.06 }); },
    stinger: (a) => { // the flash: a hard low hit and a scrape of metal
      tone(a, { type: "sine", from: 70, to: 30, dur: 1.1, vol: 0.6 }); noise(a, { dur: 0.35, vol: 0.5, freq: 260 });
      tone(a, { type: "sawtooth", from: 1100, to: 700, dur: 0.6, vol: 0.05 }); tone(a, { type: "sawtooth", from: 1170, to: 740, dur: 0.6, vol: 0.04 }); },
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

  /** The hallway chase (2026-12-19, redrawn the same day): a short horror beat, drawn on a canvas. One failing
     fluorescent tube lights a maintenance hall. The ceiling panel past it rattles; the tube dies; something
     lands in the dark. When the light stutters back, a broken machine is crouched under the hole, head down.
     It holds still. Its head snaps up and one small red lens comes on. Dark again, then a single flash: it's
     standing right in front of you. Subtitles (and, with sounds on, its voice): "You can run... but you can't
     hide." About nine seconds; tap to skip. opts: {line} */
  function hunterDrop(opts) {
    opts = opts || {};
    const old = document.querySelector(".fx-hunter"); if (old) old.remove();
    const calmNow = calm() || !prefs.effects;
    const el = document.createElement("div");
    el.className = "fx-hunter";
    el.setAttribute("role", "status");
    const line = String(opts.line || "You can run... but you can't hide.");
    const brk = line.indexOf("...") > 0 ? line.indexOf("...") + 3 : line.indexOf(",") > 0 ? line.indexOf(",") + 1 : Math.ceil(line.length / 2), cut = brk;
    const first = line.slice(0, cut).trim(), second = "..." + line.slice(cut).trim().replace(/^\.+\s*/, "");
    el.setAttribute("aria-label", "A broken hunter robot drops from the ceiling. It says: " + line);
    const cv = document.createElement("canvas");
    const sub = document.createElement("div"); sub.className = "hu-sub";
    el.append(cv, sub);
    document.body.append(el);
    const ctx = cv.getContext("2d");
    let W = 0, H = 0, dpr = 1;
    const size = () => { dpr = Math.min(2, window.devicePixelRatio || 1); W = innerWidth; H = innerHeight; cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + "px"; cv.style.height = H + "px"; };
    size(); addEventListener("resize", size);
    let done = false, raf = 0;
    const timers = [];
    const later = (ms, fn) => timers.push(setTimeout(() => { if (!done) fn(); }, ms));
    const close = () => { if (done) return; done = true; timers.forEach(clearTimeout); cancelAnimationFrame(raf); removeEventListener("resize", size);
      try { if (window.speechSynthesis) speechSynthesis.cancel(); } catch (e) { /* ignore */ }
      el.classList.add("is-out"); setTimeout(() => el.remove(), 700); };
    later(700, () => el.addEventListener("click", close));
    const say = (text, ms) => { sub.textContent = text; sub.classList.add("is-on"); later(ms, () => sub.classList.remove("is-on")); };

    // ---- the world: a hall seen from inside it, x across, y down (floor +1.55, ceiling -1.35), z ahead
    const FLOOR = 1.55, CEIL = -1.35, WALL = 1.4, TUBE = [3.0, 3.9], HOLE = [4.8, 5.6], ROBOT_Z = 5.25;
    const f = () => Math.max(W * 0.5, H * 0.56);
    const cy = () => H * 0.44;
    const P = (x, y, z) => [W / 2 + x * f() / z, cy() + y * f() / z];
    let L = 0, shake = [0, 0];
    const lightAt = (z) => L * (0.04 + 0.96 / (1 + Math.pow(z - (TUBE[0] + TUBE[1]) / 2, 2) * 0.55)) / (1 + z * 0.06);
    let back = 0; // a red emergency lamp far down the hall, behind it (the close-up is lit only by this)
    const shade = (rgb, b) => `rgb(${Math.round(rgb[0] * b)},${Math.round(rgb[1] * b)},${Math.round(rgb[2] * b)})`;
    const quad = (pts, fill) => { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo : ctx.moveTo).call(ctx, p[0], p[1])); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); };

    // a little film grain, made once
    const grain = document.createElement("canvas"); grain.width = grain.height = 160;
    { const g = grain.getContext("2d"), d = g.createImageData(160, 160);
      for (let i = 0; i < d.data.length; i += 4) { const v = Math.random() * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
      g.putImageData(d, 0, 0); }

    // the lights: [ms, level], held until the next one (a dead tube doesn't fade, it cuts)
    const LIGHT = [[0, 0], [380, 0.85], [430, 0], [560, 1], [610, 0.15], [660, 1], [1880, 0], [2560, 0.55], [2610, 0], [2740, 1], [2790, 0.25],
      [2850, 0.95], [3720, 0.7], [3770, 0.95], [4750, 0], [6320, 1], [6440, 0], [6520, 0.6], [6580, 0]];
    const lightNow = (t) => { let v = 0; for (const [ms, lv] of LIGHT) { if (t >= ms) v = lv; else break; } return v ? v * (0.94 + 0.06 * Math.sin(t * 0.31)) : 0; };

    // ---- the hall --------------------------------------------------------------------------------
    function hall(t) {
      if (!L) return; // the tube's out: nothing to see
      const zs = []; for (let z = 0.55; z < 18; z *= 1.07) zs.push(z);
      for (let i = zs.length - 2; i >= 0; i--) {
        const a = zs[i], b = zs[i + 1], m = (a + b) / 2, lt = lightAt(m);
        quad([P(-WALL, FLOOR, a), P(WALL, FLOOR, a), P(WALL, FLOOR, b), P(-WALL, FLOOR, b)], shade([52, 52, 50], lt));
        quad([P(-WALL, CEIL, a), P(WALL, CEIL, a), P(WALL, CEIL, b), P(-WALL, CEIL, b)], shade([60, 61, 58], lt * 0.7));
        quad([P(-WALL, CEIL, a), P(-WALL, FLOOR, a), P(-WALL, FLOOR, b), P(-WALL, CEIL, b)], shade([84, 86, 80], lt));
        quad([P(WALL, CEIL, a), P(WALL, FLOOR, a), P(WALL, FLOOR, b), P(WALL, CEIL, b)], shade([80, 82, 77], lt));
      }
      ctx.lineWidth = 1;
      // wall panel seams, floor grating, a kick rail along each wall
      for (let z = 1.2; z < 18; z += 1.6) {
        const lt = lightAt(z);
        ctx.strokeStyle = shade([30, 31, 29], 0.4 + lt);
        for (const x of [-WALL, WALL]) { const [ax, ay] = P(x, CEIL, z), [bx, by] = P(x, FLOOR, z); ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); }
      }
      for (let z = 0.8; z < 18; z += 0.45) {
        const [ax, ay] = P(-WALL, FLOOR, z), [bx] = P(WALL, FLOOR, z);
        ctx.strokeStyle = shade([22, 23, 21], 0.5 + lightAt(z)); ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, ay); ctx.stroke();
      }
      for (const x of [-WALL, WALL]) {
        ctx.strokeStyle = shade([150, 150, 136], lightAt(3.5) * 0.7); ctx.lineWidth = Math.max(1, f() * 0.012);
        const [ax, ay] = P(x, FLOOR - 0.35, 0.6), [bx, by] = P(x, FLOOR - 0.35, 18); ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      }
      // two pipes running along the ceiling
      for (const x of [-1.05, 1.15]) {
        for (let z = 0.7; z < 17; z += 0.35) {
          const [ax, ay] = P(x, CEIL + 0.14, z), [bx, by] = P(x, CEIL + 0.14, z + 0.36);
          ctx.strokeStyle = shade([60, 58, 52], 0.25 + lightAt(z) * 0.9); ctx.lineWidth = 0.16 * f() / z;
          ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
          ctx.strokeStyle = shade([170, 168, 150], lightAt(z) * 0.6); ctx.lineWidth = 0.03 * f() / z;
          ctx.beginPath(); ctx.moveTo(ax, ay - 0.06 * f() / z); ctx.lineTo(bx, by - 0.06 * f() / (z + 0.36)); ctx.stroke();
        }
      }
      // the tube itself
      quad([P(-0.09, CEIL + 0.02, TUBE[0]), P(0.09, CEIL + 0.02, TUBE[0]), P(0.09, CEIL + 0.02, TUBE[1]), P(-0.09, CEIL + 0.02, TUBE[1])],
        L ? `rgba(238,244,228,${0.55 + 0.45 * L})` : "rgb(34,35,33)");
      // the ceiling panel over there: rattling, then gone, hanging off one hinge
      const burst = t >= 1880, rattle = t > 900 && t < 1880 ? (Math.random() - 0.5) * 0.03 : 0;
      const hx = 0.55, lt = lightAt(HOLE[0]);
      if (!burst) quad([P(-hx, CEIL + rattle, HOLE[0]), P(hx, CEIL + rattle, HOLE[0]), P(hx, CEIL + rattle, HOLE[1]), P(-hx, CEIL + rattle, HOLE[1])], shade([110, 112, 104], lt * 0.85));
      else {
        quad([P(-hx, CEIL, HOLE[0]), P(hx, CEIL, HOLE[0]), P(hx, CEIL, HOLE[1]), P(-hx, CEIL, HOLE[1])], "rgb(3,3,3)");
        const sw = Math.sin(t / 380) * 0.06, len = HOLE[1] - HOLE[0];
        quad([P(-hx, CEIL, HOLE[1]), P(hx, CEIL, HOLE[1]), P(hx + sw, CEIL + len * 0.97, HOLE[1] - len * 0.2), P(-hx + sw, CEIL + len * 0.97, HOLE[1] - len * 0.2)], shade([96, 98, 90], lt * 0.75));
        ctx.lineWidth = Math.max(1, f() * 0.004);
        [[-0.3, 0.9], [0.1, 1.25], [0.38, 0.7]].forEach(([x, drop], i) => { // cables hanging out of the hole
          const s = Math.sin(t / (300 + i * 90) + i) * 0.05, [ax, ay] = P(x, CEIL, HOLE[0] + 0.3), [bx, by] = P(x + s, CEIL + drop, HOLE[0] + 0.3);
          ctx.strokeStyle = shade([40, 40, 38], 0.3 + lt); ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo(ax + (bx - ax) * 0.2, (ay + by) / 2, bx, by); ctx.stroke();
        });
      }
    }

    function glow() {
      if (back > 0) { const [x, y] = P(0, 0.2, 16), g = ctx.createRadialGradient(x, y, 0, x, y, Math.max(W, H) * 0.55);
        g.addColorStop(0, `rgba(150,104,52,${0.5 * back})`); g.addColorStop(0.25, `rgba(60,40,20,${0.25 * back})`); g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
    }
    function vignette() {
      const g = ctx.createRadialGradient(W / 2, H * 0.46, Math.min(W, H) * 0.2, W / 2, H * 0.46, Math.hypot(W, H) * 0.6);
      g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,.88)"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }

    // ---- the machine -------------------------------------------------------------------------------
    // Poses in its own metres (u across, v up from the floor). Reverse-jointed legs, a long clamp arm on its
    // left that drags, a right arm torn off at the elbow with cables hanging out, a long head on a thin neck.
    const CROUCH = { pel: [0, 0.5], chest: [0.02, 0.98], neck: [0.06, 1.08], head: [0.08, 0.98], rot: 1.15,
      hipL: [-0.2, 0.52], kneeL: [-0.55, 0.78], ankL: [-0.44, 0.2], footL: [-0.62, 0],
      hipR: [0.2, 0.52], kneeR: [0.56, 0.82], ankR: [0.47, 0.22], footR: [0.66, 0],
      shL: [-0.36, 1.0], elL: [-0.78, 0.62], wrL: [-0.74, 0.07], shR: [0.38, 1.02], elR: [0.62, 0.74], clampOpen: 0.25 };
    const STAND = { pel: [0, 1.0], chest: [0.04, 1.62], neck: [0.1, 1.86], head: [0.16, 2.02], rot: -0.32,
      hipL: [-0.2, 1.0], kneeL: [-0.36, 0.62], ankL: [-0.24, 0.26], footL: [-0.38, 0],
      hipR: [0.2, 1.0], kneeR: [0.36, 0.66], ankR: [0.27, 0.28], footR: [0.4, 0],
      shL: [-0.42, 1.68], elL: [-0.9, 1.92], wrL: [-1.02, 1.42], shR: [0.44, 1.7], elR: [0.66, 1.42], clampOpen: 0.7 };
    const sparks = [];
    function robot(pose, rx, rz, t, eyeOn) {
      const k = f() / rz, ox = W / 2 + rx * k, oy = cy() + FLOOR * k;
      const S = (p) => [ox + p[0] * k, oy - p[1] * k];
      const lt = lightAt(rz), rim = Math.max(1, k * 0.014);
      const body = "rgb(11,11,13)", hi = `rgba(214,218,200,${Math.min(1, lt * 1.1)})`, warm = `rgba(196,150,96,${0.55 * back})`;
      // Its parts are gathered first and filled as one shape: the light catching its edges (pale from the tube
      // above, red from the lamp behind) as a slightly shifted copy, then the dark body over it. Details last.
      const parts = [], after = [];
      const draw = (path) => parts.push(path);
      const limb = (a, b, w1, w2) => draw(() => {
        const A = S(a), B = S(b), dx = B[0] - A[0], dy = B[1] - A[1], n = Math.hypot(dx, dy) || 1, nx = -dy / n, ny = dx / n;
        ctx.beginPath(); ctx.moveTo(A[0] + nx * w1 * k, A[1] + ny * w1 * k); ctx.lineTo(B[0] + nx * w2 * k, B[1] + ny * w2 * k);
        ctx.lineTo(B[0] - nx * w2 * k, B[1] - ny * w2 * k); ctx.lineTo(A[0] - nx * w1 * k, A[1] - ny * w1 * k); ctx.closePath();
        ctx.moveTo(B[0] + w2 * k, B[1]); ctx.arc(B[0], B[1], w2 * k, 0, Math.PI * 2);
      });
      const poly = (pts) => draw(() => { ctx.beginPath(); pts.forEach((p, i) => { const q = S(p); (i ? ctx.lineTo : ctx.moveTo).call(ctx, q[0], q[1]); }); ctx.closePath(); });
      // legs (back to front): thigh, shin, the long reversed foot, three toes
      for (const s of ["L", "R"]) {
        limb(pose["hip" + s], pose["knee" + s], 0.11, 0.08);
        limb(pose["knee" + s], pose["ank" + s], 0.07, 0.05);
        limb(pose["ank" + s], pose["foot" + s], 0.04, 0.025);
        const ft = pose["foot" + s], d = s === "L" ? -1 : 1;
        [[0.16, 0.0], [0.12, 0.04], [0.06, 0.07]].forEach(([a, b]) => limb(ft, [ft[0] + d * a, b * 0.2], 0.018, 0.008));
      }
      // the pelvis block and the torso: wide shoulders, a pinched waist, a plate missing on its right side
      const p = pose.pel, c = pose.chest;
      poly([[p[0] - 0.24, p[1] + 0.02], [p[0] + 0.22, p[1]], [p[0] + 0.16, p[1] - 0.14], [p[0] - 0.18, p[1] - 0.12]]);
      poly([[c[0] - 0.44, c[1] + 0.06], [c[0] - 0.1, c[1] + 0.12], [c[0] + 0.46, c[1] + 0.04], [c[0] + 0.3, c[1] - 0.2], [c[0] + 0.2, c[1] - 0.18],
        [p[0] + 0.12, p[1] + 0.12], [p[0] - 0.14, p[1] + 0.1], [c[0] - 0.3, c[1] - 0.22]]);
      // ribs and a piston showing through where the plate's gone
      after.push(() => { ctx.strokeStyle = `rgba(214,218,200,${lt * 0.3})`; ctx.strokeStyle = back > 0 ? `rgba(196,150,96,${0.18 * back})` : ctx.strokeStyle; ctx.lineWidth = Math.max(1, k * 0.012);
      for (let i = 0; i < 3; i++) { const v = p[1] + 0.16 + i * ((c[1] - p[1]) * 0.22); const A = S([-0.12 + c[0] * 0.5, v]), B = S([0.16 + c[0] * 0.5, v + 0.02]); ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.stroke(); } });
      limb([p[0] - 0.16, p[1] + 0.1], [c[0] - 0.24, c[1] - 0.1], 0.025, 0.02);
      // heavy shoulder plates
      [[pose.shL, -1], [pose.shR, 1]].forEach(([sp, d]) => poly([[sp[0] - 0.16 * d, sp[1] + 0.1], [sp[0] + 0.14 * d, sp[1] + 0.16], [sp[0] + 0.2 * d, sp[1] - 0.04], [sp[0] - 0.04 * d, sp[1] - 0.14]]));
      // the clamp arm (its left, our right of centre... it's facing us, so on screen left)
      limb(pose.shL, pose.elL, 0.1, 0.075); limb(pose.elL, pose.wrL, 0.085, 0.05);
      const w = pose.wrL, ang = Math.atan2(w[1] - pose.elL[1], w[0] - pose.elL[0]);
      [-1, 0, 1].forEach((side) => { const a = ang + side * pose.clampOpen, mid = [w[0] + Math.cos(a) * 0.14, w[1] + Math.sin(a) * 0.14];
        limb(w, mid, 0.03, 0.022); limb(mid, [mid[0] + Math.cos(a - side * 0.6) * 0.12, mid[1] + Math.sin(a - side * 0.6) * 0.12], 0.022, 0.006); });
      // the torn-off arm: a stump, cables hanging out of it, now and then a spark
      limb(pose.shR, pose.elR, 0.1, 0.085);
      const e = S(pose.elR);
      after.push(() => { ctx.strokeStyle = `rgba(30,30,32,1)`; ctx.lineWidth = Math.max(1, k * 0.012);
      [[0.32, -0.02], [0.45, 0.05], [0.26, 0.09]].forEach(([drop, dx], i) => { const s = Math.sin(t / (240 + i * 70) + i) * 0.04 * k;
        ctx.beginPath(); ctx.moveTo(e[0] + dx * k, e[1]); ctx.quadraticCurveTo(e[0] + dx * k + s, e[1] + drop * k * 0.6, e[0] + dx * k * 1.6 + s, e[1] + drop * k); ctx.stroke(); }); });
      if (Math.random() < 0.06) for (let i = 0; i < 5; i++) sparks.push({ x: e[0] + 0.05 * k, y: e[1] + 0.1 * k, vx: (Math.random() - 0.3) * k * 0.02, vy: -Math.random() * k * 0.015, life: 1, k });
      // the neck: two thin rods
      limb([pose.chest[0] - 0.05, pose.chest[1] + 0.08], pose.neck, 0.02, 0.016); limb([pose.chest[0] + 0.08, pose.chest[1] + 0.08], pose.neck, 0.016, 0.014);
      // the head: long and narrow, a cracked faceplate, one lens off-centre
      const n = S(pose.neck);
      const H2 = (u, v) => [u * k * 1.35, -v * k * 1.35];
      const headPath = () => { ctx.beginPath(); [[-0.13, 0.2], [0.14, 0.22], [0.16, 0.02], [0.06, -0.2], [-0.03, -0.22], [-0.14, 0.0]].forEach(([u, v], i) => { const q = H2(u, v + 0.16); (i ? ctx.lineTo : ctx.moveTo).call(ctx, q[0], q[1]); }); ctx.closePath(); };
      draw(() => { ctx.save(); ctx.translate(n[0], n[1]); ctx.rotate(pose.rot); headPath(); ctx.restore(); });
      const lit = (rgb, a) => back > 0 ? `rgba(196,150,96,${a * 0.5 * back})` : `rgba(${rgb},${a * lt})`;
      // the passes (in the dark, only the lens shows)
      const seen = back > 0 || lt > 0.001;
      if (back > 0) for (const [dx, dy] of [[1.2, -0.3]]) { ctx.save(); ctx.translate(dx * rim * 1.5, dy * rim * 1.5); ctx.fillStyle = `rgba(196,150,96,${0.55 * back})`; parts.forEach((q) => { q(); ctx.fill(); }); ctx.restore(); }
      if (lt > 0.02) { ctx.save(); ctx.translate(0, -rim); ctx.fillStyle = hi; parts.forEach((q) => { q(); ctx.fill(); }); ctx.restore(); }
      if (seen) { ctx.fillStyle = body; parts.forEach((q) => { q(); ctx.fill(); }); after.forEach((q) => q()); }
      ctx.save(); ctx.translate(n[0], n[1]); ctx.rotate(pose.rot);
      if (!seen) ctx.globalAlpha = 0;
      ctx.strokeStyle = lit("214,218,200", 0.45); ctx.lineWidth = Math.max(1, k * 0.008);
      ctx.beginPath(); const c1 = H2(-0.08, 0.34), c2 = H2(-0.02, 0.24), c3 = H2(-0.07, 0.14); ctx.moveTo(c1[0], c1[1]); ctx.lineTo(c2[0], c2[1]); ctx.lineTo(c3[0], c3[1]); ctx.stroke();
      ctx.globalAlpha = 1;
      const eye = H2(0.05, 0.2);
      if (eyeOn) {
        const r = Math.max(1.6, k * 0.022);
        // a plain work lamp in its face, not a glowing eye: a small off-white disc, a little bloom, a dirty lens
        ctx.shadowColor = "rgba(255,244,214,.8)"; ctx.shadowBlur = Math.max(3, k * 0.03);
        ctx.fillStyle = "#efe6cf"; ctx.beginPath(); ctx.arc(eye[0], eye[1], r, 0, Math.PI * 2); ctx.fill();
        ctx.shadowBlur = 0; ctx.fillStyle = "rgba(90,80,60,.35)"; ctx.beginPath(); ctx.arc(eye[0] + r * 0.3, eye[1] - r * 0.2, r * 0.45, 0, Math.PI * 2); ctx.fill();
      } else if (seen) { ctx.fillStyle = "rgb(30,29,26)"; ctx.beginPath(); ctx.arc(eye[0], eye[1], Math.max(1.4, k * 0.02), 0, Math.PI * 2); ctx.fill(); }
      ctx.restore();
    }
    function debris(rz) { // bits of the ceiling panel round where it landed
      const lt = lightAt(rz);
      [[-0.9, 0.3, 0.22], [0.75, -0.2, 0.3], [-0.3, 0.55, 0.14], [1.0, 0.45, 0.18], [0.2, -0.45, 0.12]].forEach(([x, dz, s]) => {
        const z = rz + dz; quad([P(x - s, FLOOR, z - s * 0.4), P(x + s, FLOOR, z - s * 0.2), P(x + s * 0.7, FLOOR, z + s * 0.5), P(x - s * 0.8, FLOOR, z + s * 0.3)], shade([96, 98, 90], lt * 0.8));
      });
    }

    // ---- the cut ------------------------------------------------------------------------------------
    const t0 = performance.now();
    function frame(now) {
      if (done) return;
      const t = calmNow ? 3300 : now - t0;
      L = calmNow ? 0.9 : lightNow(t);
      back = calmNow ? 0 : t >= 6320 ? Math.min(1, (t - 6320) / 120) * (0.85 + 0.15 * Math.sin(t / 90)) : 0;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const sh = t > 2000 && t < 2400 ? (2400 - t) / 400 : t > 6320 && t < 6600 ? (6600 - t) / 280 : 0;
      shake = sh ? [(Math.random() - 0.5) * 14 * sh, (Math.random() - 0.5) * 10 * sh] : [0, 0];
      ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
      ctx.save(); ctx.translate(shake[0], shake[1]);
      hall(t);
      const close = t >= 6320, landed = t >= 2000;
      if (landed && !close) {
        debris(ROBOT_Z);
        const snapped = t >= 4300;
        const pose = Object.assign({}, CROUCH, snapped ? { rot: -0.42, head: [0.1, 1.16] } : {});
        robot(pose, 0.05 + (t > 3300 && t < 3330 ? 0.01 : 0), ROBOT_Z, t, t >= 4380);
      }
      if (close) { glow(); robot(STAND, W > H ? 0.55 : 0.3, 1.75, t, true); }
      for (const s of sparks) { s.x += s.vx; s.y += s.vy; s.vy += s.k * 0.0016; s.life -= 0.04; }
      for (let i = sparks.length - 1; i >= 0; i--) if (sparks[i].life <= 0) sparks.splice(i, 1);
      ctx.strokeStyle = "rgba(255,214,150,.9)"; ctx.lineWidth = 1.2;
      sparks.forEach((s) => { ctx.globalAlpha = Math.max(0, s.life); ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - s.vx * 2, s.y - s.vy * 2); ctx.stroke(); });
      ctx.globalAlpha = 1;
      ctx.restore();
      vignette();
      // grain over everything
      ctx.globalAlpha = 0.07; ctx.globalCompositeOperation = "overlay";
      const gx = -Math.random() * 160, gy = -Math.random() * 160;
      for (let x = gx; x < W; x += 160) for (let y = gy; y < H; y += 160) ctx.drawImage(grain, x, y);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
      if (!calmNow) raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);

    const speak = (text) => {
      if (!prefs.sounds || !window.speechSynthesis) return;
      try { const u = new SpeechSynthesisUtterance(text); u.pitch = 0.1; u.rate = 0.62; u.volume = Math.min(1, prefs.volume * 1.4); speechSynthesis.speak(u); } catch (e) { /* ignore */ }
    };
    if (calmNow) {
      say(line, 4200); speak(line);
      later(4600, close);
      return { close };
    }
    // the sounds, on the cut
    later(370, () => sound("buzz")); later(650, () => sound("buzz"));
    later(950, () => sound("clank")); later(1250, () => sound("clank")); later(1500, () => sound("servo")); later(1700, () => sound("clank"));
    later(1880, () => { sound("pop"); for (let i = 0; i < 14; i++) { const [x, y] = P(0, CEIL + 0.02, 3.45); sparks.push({ x, y, vx: (Math.random() - 0.5) * 6, vy: Math.random() * 2, life: 1, k: f() / 3.4 }); } });
    later(2000, () => sound("thud"));
    later(2740, () => sound("buzz"));
    later(3300, () => sound("servo"));
    later(4300, () => { sound("click"); sound("servo"); });
    later(5000, () => { say(first, 1250); speak(first.replace(/\.+$/, "")); });
    later(6320, () => sound("stinger"));
    later(6650, () => { say(second, 2100); speak(second.replace(/^\.+/, "")); });
    later(9100, close);
    return { close };
  }

  /** The hunter says something on its turn: a subtitle along the bottom of the screen (and its voice). */
  function hunterSays(text) {
    if (!text) return;
    const old = document.querySelector(".fx-hunter-says"); if (old) old.remove();
    const el = document.createElement("div");
    el.className = "fx-hunter-says";
    el.setAttribute("role", "status");
    const t = document.createElement("span"); t.textContent = text;
    el.append(t);
    document.body.append(el);
    sound("servo");
    if (prefs.sounds && window.speechSynthesis) {
      try { const u = new SpeechSynthesisUtterance(text); u.pitch = 0.1; u.rate = 0.66; u.volume = Math.min(1, prefs.volume * 1.2); speechSynthesis.speak(u); } catch (e) { /* ignore */ }
    }
    setTimeout(() => el.classList.add("is-out"), 3600);
    setTimeout(() => el.remove(), 4200);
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
