/* Sheet extras: leveling up, common gear, armor class from what's worn, and carrying capacity.
   sheet.js hands over what it needs, so everything saves the way the rest of the sheet does. */
window.SheetExtras = function (S) {
  "use strict";
  const { h, icon, $, boot, api, act, toast, signed, armed } = L;
  const { char, model, b, renderEquipment, renderAttacks, renderField, derive } = S;
  const gear = boot("boot-gear"), brew = boot("boot-brew"), clone = (v) => JSON.parse(JSON.stringify(v));
  const mod = (a) => Math.floor((((model.abilities || {})[a] ?? 10) - 10) / 2);
  const NAMES = { str: "Strength", dex: "Dexterity", con: "Constitution", int: "Intelligence", wis: "Wisdom", cha: "Charisma" };

  // ---- level up ---------------------------------------------------------------------
  const box = $("#level-up");
  const take = (d) => { b.refresh(d.character); ["level", "max_hp", "current_hp", "hit_dice", "abilities", "features"].forEach(renderField); derive(); };
  async function openLevel() {
    if (!box.hidden) { box.hidden = true; return; }
    b.later.flush(); box.hidden = false; box.replaceChildren(h("p", { class: "faint" }, "Loading…"));
    try { drawLevel(await api("GET", "/api/characters/" + char.id + "/level-up")); } catch (e) { box.replaceChildren(h("p", null, e.message)); }
  }
  function drawLevel({ preview: p, history }) {
    const last = history.find((x) => !x.undone);
    const undo = last ? h("button", { type: "button", class: "btn btn-sm btn-quiet" }, icon("undo-2", "sm"), " Undo level " + last.to) : null;
    if (undo) armed(undo, () => act("POST", "/api/characters/" + char.id + "/level-up/undo", {}, (d) => { take(d); drawLevel(d); toast("Back to level " + d.character.level + ".", "ok"); }), "Undo it? Click again");
    const past = history.length ? h("details", { class: "lv-past" }, h("summary", null, "Past level-ups"), h("ul", null, history.map((x) => h("li", { class: x.undone ? "faint" : "" }, "Level " + x.to + ": " + x.note + (x.undone ? " (undone)" : "")))), undo) : null;
    if (!p.next) { box.replaceChildren(h("p", null, "Level 20: there's nowhere higher to go."), past || ""); return; }
    let die = p.die;
    const avg = () => Math.max(1, die / 2 + 1 + p.con);
    const hp = h("input", { type: "number", min: 0, max: 100, value: avg(), "aria-label": "HP gained" });
    const sel = h("select", { "aria-label": "Hit die", onchange: (e) => { die = Number(e.target.value); hp.value = avg(); } }, [6, 8, 10, 12].map((d) => h("option", { value: d, selected: d === die }, "d" + d)));
    const pts = {}, feat = h("textarea", { class: "prose", rows: 4, placeholder: "New features or a feat (added to Features & traits)" });
    feat.value = p.features || "";
    const ab = (n) => h("select", { "aria-label": "Point " + n, onchange: (e) => { pts[n] = e.target.value; } }, h("option", { value: "" }, "—"), Object.entries(NAMES).map(([k, v]) => h("option", { value: k }, "+1 " + v)));
    const feats = brew.filter((x) => x.kind === "feat");
    const go = h("button", { type: "button", class: "btn btn-primary", onclick: () => {
      const abilities = {}; Object.values(pts).filter(Boolean).forEach((k) => { abilities[k] = (abilities[k] || 0) + 1; });
      go.disabled = true;
      act("POST", "/api/characters/" + char.id + "/level-up", { hp: Number(hp.value), die, abilities, feature: feat.value }, (d) => { take(d); drawLevel(d); toast(model.name + " is level " + d.character.level + ".", "ok"); }, { onError: (e) => { go.disabled = false; toast(e.message, "error"); } });
    } }, "Go to level " + p.next);
    box.replaceChildren(h("div", { class: "lv" }, h("div", null, h("b", null, "Level " + p.level + " → " + p.next), h("div", { class: "faint" }, p.xp.toLocaleString() + " of " + p.xp_needed.toLocaleString() + " XP" + (p.ready ? ", ready" : "") + (p.prof[0] !== p.prof[1] ? " · proficiency goes to " + signed(p.prof[1]) : ""))),
      h("div", { class: "row" }, h("label", { class: "field" }, h("span", null, "Hit die"), sel), h("label", { class: "field" }, h("span", null, "HP gained (die + Con " + signed(p.con) + ")"), hp),
        h("button", { type: "button", class: "btn btn-sm", onclick: async () => { const r = await window.Dice.roll({ expression: "1d" + die, label: "Hit points for level " + p.next, character_id: char.id }, null, { wait: true }); if (r) hp.value = Math.max(1, r.total + p.con); } }, icon("dice-5", "sm"), " Roll it")),
      h("div", { class: "row" }, h("label", { class: "field" }, h("span", null, p.asi ? "Ability score improvement" : "Ability points (not usual at this level)"), h("span", { class: "row lv-points" }, ab(1), ab(2)))),
      feats.length ? h("label", { class: "field" }, h("span", null, "Homebrew feat"), h("select", { onchange: (e) => { const f = feats.find((x) => x.id === Number(e.target.value)); if (f) feat.value = (feat.value ? feat.value + "\n" : "") + f.name + ". " + (f.data.text || ""); } }, h("option", { value: "" }, "—"), feats.map((f) => h("option", { value: f.id }, f.name)))) : null,
      feat, h("div", { class: "row" }, go, h("button", { type: "button", class: "btn btn-quiet", onclick: () => { box.hidden = true; } }, "Cancel")), past));
  }
  $("#level-up-btn").addEventListener("click", openLevel);

  // ---- armor class from what's worn ------------------------------------------------------
  $("#worn-ac").addEventListener("click", async () => {
    try {
      b.later.flush(); await L.settled();
      const d = await api("GET", "/api/characters/" + char.id + "/worn-ac"), how = d.parts.map((p) => p.what + " " + (p === d.parts[0] ? p.ac : signed(p.ac))).join(", ");
      if (d.ac === d.now) { toast("AC " + d.ac + " already matches: " + how + ".", null); return; }
      toast("Worn gear gives AC " + d.ac + " (" + how + "). It's " + d.now + " now.", null, { ms: 12000, action: { label: "Use " + d.ac, run: () => { b.set("ac", d.ac, true); renderField("ac"); } } });
    } catch (e) { toast(e.message, "error"); }
  });

  // ---- common gear -----------------------------------------------------------------------
  const own = brew.filter((x) => ["weapon", "armor", "item"].includes(x.kind)).map((x) => ({ group: "Homebrew", name: x.name, weight: x.data.weight ?? null, damage: x.data.damage, props: x.data.props || "", ability: /finesse/i.test(x.data.props || "") ? "fin" : /ammunition/i.test(x.data.props || "") ? "dex" : "str",
    notes: [x.kind === "armor" && x.data.ac != null ? "AC " + x.data.ac : "", x.data.damage, x.data.props, x.data.text].filter(Boolean).join(" · ") }));
  const all = own.concat(gear), list = $("#gear-list");
  function drawGear() {
    const q = $("#gear-q").value.trim().toLowerCase(), g = $("#gear-group").value;
    const shown = all.filter((x) => (!g || x.group === g) && (!q || (x.name + " " + x.notes).toLowerCase().includes(q)));
    list.replaceChildren(...(shown.length ? shown.map((x) => h("li", null, h("span", { class: "grow" }, h("b", null, x.name), " ", h("span", { class: "faint" }, [x.notes, x.weight ? x.weight + " lb" : ""].filter(Boolean).join(" · "))),
      h("button", { type: "button", class: "btn btn-sm", onclick: () => { b.set("equipment", clone(model.equipment || []).concat([{ qty: 1, name: x.name, weight: x.weight, notes: x.notes }]), true); renderEquipment(); toast(x.name + " added.", "ok"); } }, icon("plus", "sm"), " Add"),
      x.damage ? h("button", { type: "button", class: "btn btn-sm btn-quiet", title: "Also make an attack from it, using their modifiers", onclick: () => {
        const m = x.ability === "dex" ? mod("dex") : x.ability === "fin" ? Math.max(mod("str"), mod("dex")) : mod("str"), prof = S.derived().prof, parts = /^(\S+)\s*(.*)$/.exec(x.damage);
        b.set("attacks", clone(model.attacks || []).concat([{ name: x.name, bonus: signed(m + prof).replace("−", "-"), damage: parts[1] + (m ? (m > 0 ? "+" : "") + m : "") + (parts[2] ? " " + parts[2] : ""), notes: x.props, area: "", cooldown: null, condition: "", extra_moves: null, dmg_mult: null, hit_bonus: null }]), true);
        renderAttacks(); toast("Attack added, with proficiency. Change it if they aren't proficient.", "ok");
      } }, "Attack") : null)) : [h("li", { class: "faint" }, "No match.")]));
  }
  if (own.length) $("#gear-group").append(h("option", null, "Homebrew"));
  $("#gear-toggle").addEventListener("click", (e) => { const p = $("#gear-book"); p.hidden = !p.hidden; e.currentTarget.setAttribute("aria-expanded", String(!p.hidden)); if (!p.hidden) { drawGear(); $("#gear-q").focus(); } });
  $("#gear-q").addEventListener("input", drawGear); $("#gear-group").addEventListener("change", drawGear);
};
