/* The mood of a 3D map: how bright and what color its light is, its fog, its lamps and what's in the air.
   Saved with the map (maps.lighting) and picked in Map & grid settings. {} goes by the kind of
   place, which the server works out (mood_of in app/maps.py) so every screen agrees. To add a mood, add a line here and its name to LIGHTING_PRESETS in app/maps.py.

   ambient: light from everywhere  sun: the one big light (and its shadows)  lamps: torches, lava, screens
   glow: how bright lit things look  flicker: how much flames waver  fog: 0..1  hour: the time of day (outdoors)
   decor: what hangs on the walls (torch, panel, warning)  air: what drifts about  */
export const PRESETS = {
  tabletop: { label: "Bright tabletop", ambient: 1.55, sky: "#fff4e0", ground: "#6b6258", sun: 2.1, sunColor: "#ffe9c8", shadows: 0.8, fog: 0, fogColor: "#0e0b08", lamps: 1, glow: 1, flicker: 0.3, decor: "", air: "" },
  dungeon: { label: "Torchlit dungeon", ambient: 0.62, sky: "#8d9bb8", ground: "#3a342e", sun: 0.75, sunColor: "#a9b8d8", shadows: 0.9, fog: 0.45, fogColor: "#0b0d12", lamps: 1.35, glow: 1.1, flicker: 0.6, decor: "torch", air: "dust" },
  prison: { label: "Dark prison", ambient: 0.5, sky: "#8398ad", ground: "#2e3236", sun: 0.7, sunColor: "#9db4cc", shadows: 0.9, fog: 0.55, fogColor: "#0a0e12", lamps: 1.3, glow: 1.15, flicker: 0.45, decor: "warning", air: "smoke" },
  facility: { label: "Bunker or lab", ambient: 0.85, sky: "#cfe0ea", ground: "#40454a", sun: 1.05, sunColor: "#dbe9f2", shadows: 0.75, fog: 0.2, fogColor: "#0d1114", lamps: 1.1, glow: 1.15, flicker: 0.15, decor: "panel", air: "steam" },
  space: { label: "Space deck", ambient: 0.72, sky: "#b5ccf0", ground: "#2a3040", sun: 1.35, sunColor: "#d8e6ff", shadows: 0.95, fog: 0.12, fogColor: "#04060c", lamps: 1.2, glow: 1.25, flicker: 0.1, decor: "panel", air: "sparks" },
  day: { label: "Outdoors", ambient: 1.25, sky: "#cfe2f7", ground: "#6f6a4c", sun: 3.0, sunColor: "#fff0d2", shadows: 1, fog: 0.22, fogColor: "#a9bccb", lamps: 0.8, glow: 1, flicker: 0.4, hour: 13, decor: "", air: "leaves" },
  fire: { label: "Firelit", ambient: 0.5, sky: "#b07a5a", ground: "#4a2616", sun: 0.55, sunColor: "#ff9d5c", shadows: 0.9, fog: 0.5, fogColor: "#1a0b06", lamps: 1.6, glow: 1.25, flicker: 0.75, decor: "torch", air: "embers" },
  night: { label: "Moonlit night", ambient: 0.55, sky: "#7f95c4", ground: "#262b33", sun: 1.0, sunColor: "#a9c1f0", shadows: 0.9, fog: 0.35, fogColor: "#0a101c", lamps: 1.4, glow: 1.15, flicker: 0.6, decor: "", air: "dust" },
};
const blend = (a, b, k) => { const p = (c, i) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16); return "#" + [0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * k).toString(16).padStart(2, "0")).join(""); };

/** Everything the 3D map needs, from what's saved with the map. */
export function resolve(m) {
  const saved = m.lighting || {}, name = PRESETS[saved.preset] ? saved.preset : PRESETS[m.mood] ? m.mood : "tabletop", L = Object.assign({ name }, PRESETS[name]);
  for (const [k, v] of Object.entries(saved)) if (k !== "preset" && v !== null && v !== "") L[k] = v;
  L.angle = [-0.5, 1, 0.42]; // where the sun is, seen from the middle of the map
  if (L.hour !== undefined && L.hour !== null) { // outdoors: the sun crosses the sky, warm at both ends of the day
    const h = Math.max(0, Math.min(24, L.hour)), up = Math.sin((h - 6) / 12 * Math.PI), day = Math.max(0, Math.min(1, up * 2.2));
    if (up > 0.02) {
      L.angle = [-Math.cos((h - 6) / 12 * Math.PI) * 1.3, 0.3 + up * 1.1, 0.45];
      L.sunColor = blend("#ff9a55", L.sunColor, day); L.sky = blend("#d9a48c", L.sky, day); L.fogColor = blend("#a8705a", L.fogColor, day); L.sun *= 0.55 + 0.45 * day; L.ambient *= 0.62 + 0.38 * day;
    } else { const n = PRESETS.night; Object.assign(L, { sunColor: n.sunColor, sky: n.sky, ground: n.ground, fogColor: n.fogColor }); L.sun *= 0.33; L.ambient *= 0.45; L.lamps *= 1.6; }
  }
  return L;
}
