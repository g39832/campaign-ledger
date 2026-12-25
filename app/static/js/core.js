/* Shared browser code: DOM helpers, the save queue and field binders.

   The save queue runs one request at a time, in order, so writes can never
   land out of sequence. Network failures and server errors keep the request
   at the head of the queue and retry with backoff; the indicator in the top
   bar only says "saved" once the server has confirmed every pending write. */
(function () {
  "use strict";

  // ---- DOM ------------------------------------------------------------------
  // replaceChildren() would print null as the text "null"; views pass optional
  // pieces (cond ? el : null) and arrays, so skip empties and flatten lists.
  const nativeReplace = Element.prototype.replaceChildren;
  Element.prototype.replaceChildren = function (...kids) {
    return nativeReplace.apply(this, kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false));
  };
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === "class") el.className = v;
        else if (k === "text") el.textContent = v;
        else if (k === "html") el.innerHTML = v;
        else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
        else if (k === "dataset") Object.assign(el.dataset, v);
        else if (k === "value") el.value = v;
        else if (v === true) el.setAttribute(k, "");
        else el.setAttribute(k, v);
      }
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid === null || kid === undefined || kid === false) continue;
      el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  // A one-line text box that wraps and grows instead of hiding long text past its edge.
  // Enter doesn't add a line (it's still one value); pasted line breaks become spaces.
  const growObserver = window.ResizeObserver ? new ResizeObserver((entries) => entries.forEach((e) => grow(e.target))) : null;
  function grow(el) {
    if (!el.isConnected || !el.offsetWidth) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + (el.offsetHeight - el.clientHeight) + "px";
  }
  // The same for a textarea that's already in the page (e.g. a fight's or a map's name).
  function wrapUp(el) {
    if (!el) return el;
    el.classList.add("wrap-input");
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); el.blur(); } });
    el.addEventListener("input", () => {
      if (/[\r\n]/.test(el.value)) { const at = el.selectionStart; el.value = el.value.replace(/[\r\n]+/g, " "); el.setSelectionRange(at, at); }
      grow(el);
    }, true);
    if (growObserver) growObserver.observe(el);
    requestAnimationFrame(() => grow(el));
    return el;
  }
  function wrapText(attrs) {
    const a = Object.assign({}, attrs);
    a.class = ((a.class || "") + " wrap-input").trim();
    delete a.type;
    const el = h("textarea", Object.assign({ rows: 1 }, a));
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); el.blur(); } });
    el.addEventListener("input", () => {
      if (/[\r\n]/.test(el.value)) { const at = el.selectionStart; el.value = el.value.replace(/[\r\n]+/g, " "); el.setSelectionRange(at, at); }
      grow(el);
    }, true);
    if (growObserver) growObserver.observe(el); else requestAnimationFrame(() => grow(el));
    return el;
  }
  // List tables stack into cards on phones; each cell is labelled with its column heading.
  function labelTables(root) {
    (root || document).querySelectorAll("table.ledger").forEach((t) => {
      const heads = [...t.querySelectorAll("thead th")].map((th) => th.textContent.trim());
      if (!heads.length) return;
      t.querySelectorAll("tbody tr").forEach((tr) => [...tr.children].forEach((td, i) => { if (heads[i] && !td.dataset.label) td.dataset.label = heads[i]; }));
    });
  }
  labelTables();
  if (window.MutationObserver) new MutationObserver(() => labelTables()).observe(document.body, { childList: true, subtree: true });

  // Sticky bars sit under the top bar, whose height changes when the menu wraps.
  const topbar = document.querySelector(".topbar");
  if (topbar && window.ResizeObserver) new ResizeObserver(() => document.documentElement.style.setProperty("--head-h", topbar.offsetHeight + "px")).observe(topbar);

  // Same rule as rules.is_healing on the server: a sheet attack row that restores HP.
  function isHealing(row) {
    return /\b(heal|heals|healing|cure|cures)\b/i.test([row && row.name, row && row.damage, row && row.notes].filter(Boolean).join(" "));
  }
  // ---- spells -----------------------------------------------------------------------------
  // Same rules as rules.spell_info / spell_helps on the server. Older sheet rows say "effect";
  // they're a buff when they need no save (or raise AC), otherwise a debuff.
  const HELP_EXCEPTIONS = { sleep: false, sanctuary: true };
  function spellKind(s) {
    if (!s) return "";
    if (s.kind) return s.kind;
    if (s.effect === "effect") {
      const k = String(s.name || "").toLowerCase();
      return (k in HELP_EXCEPTIONS ? HELP_EXCEPTIONS[k] : (Number(s.ac) > 0 || !s.hit)) ? "buff" : "debuff";
    }
    return s.effect || "";
  }
  const spellHelps = (s) => ["heal", "buff"].includes(spellKind(s));
  const KIND_WORD = { damage: "Damage", heal: "Healing", buff: "Buff", debuff: "Debuff" };
  const KIND_ICON = { damage: "wand-sparkles", heal: "heart", buff: "shield-plus", debuff: "zap" };
  const ADV_WORD = { attacks_adv: "advantage on its attacks", attacks_dis: "disadvantage on its attacks",
    attacked_adv: "attacks against it have advantage", attacked_dis: "attacks against it have disadvantage" };
  const ABIL_SHORT = { str: "Str", dex: "Dex", con: "Con", int: "Int", wis: "Wis", cha: "Cha" };
  function duration(r) {
    if (!r) return "";
    if (r >= 4800 && r % 600 === 0) return (r / 600) + " hr";
    if (r >= 600 && r % 600 === 0) return (r / 600) + " hr";
    if (r >= 10 && r % 10 === 0) return (r / 10) + " min";
    return r + (r === 1 ? " round" : " rounds");
  }
  // What a spell does to whoever it lands on, in a few words.
  function spellWhat(s, amount) {
    const k = spellKind(s), bits = [];
    if (Number(s.dmg_mult) > 1) bits.push((s.dmg_mult == 2 ? "double" : "×" + s.dmg_mult) + " damage on a hit");
    if (Number(s.speed_mult) > 1) bits.push((s.speed_mult == 2 ? "double" : "×" + s.speed_mult) + " speed");
    if (s.zone) bits.push(((s.area && s.area.size) || 15) + " ft all around the caster for " + (s.rounds || 3) + " rounds, enemies only" + (Number(s.zone_speed) < 1 ? ": they move at " + (Number(s.zone_speed) === 0.5 ? "half" : Math.round(s.zone_speed * 100) + "%") + " speed in it" : ""));
    if (s.aura) bits.push("for allies within " + ((s.area && s.area.size) || 60) + " ft, until switched off");
    if (s.summon) bits.push("summons " + (s.summon_count > 1 ? s.summon_count + "× " : "") + s.summon + ", who acts right after you"
      + (s.summon_ac != null && s.summon_ac !== "" || s.summon_hp ? " (" + [s.summon_ac != null && s.summon_ac !== "" ? s.summon_ac + " AC" : "", s.summon_hp ? s.summon_hp + " HP" : ""].filter(Boolean).join(", ") + ")" : "")
      + (Number(s.summon_max) ? "; " + s.summon_max + " out at once at most" : "")
      + (s.relay ? "; relay drones: they cast your spells again on anyone it hits within 30 ft of them, and copy spells others cast near them" : "")
      + (s.on_death ? "; when one is destroyed, enemies within " + (s.on_death.reach || 5) + " ft make a " + (ABIL_SHORT[s.on_death.save] || "Dex") + " save DC " + (s.on_death.dc || 10) + " or lose an action" : ""));
    if (s.copied) bits.push("copied by a drone" + (s.copied_from ? " from " + s.copied_from : "") + " · can be cast back once");
    if (s.reaction === "deflect") bits.push("reaction: when you're hit, cut the damage by " + (s.reduce || "1d10+dex+level") + (s.redirect !== false ? "; cut to 0, send it at an enemy (10 ft, or 60 ft for a projectile)" : ""));
    if (s.reaction === "absorb") bits.push((s.prime ? "cast it first on your turn; then " : "reaction: ") + "hit by acid, cold, fire, lightning or thunder, +" + (s.bonus_dice || "1d12") + " of it on your next hit");
    else if (s.prime && s.reaction) bits.push("cast it first on your turn");
    if (s.reaction === "sentinel") bits.push("reaction: an enemy next to you attacks someone else, and you strike it");
    if (s.resist_all) bits.push("resistance to all damage except psychic (half damage) for the whole fight");
    if (s.self_only) bits.push("only on you: one tap and it's on");
    if (s.no_action) bits.push("doesn't use an action");
    if (s.per_rest && Number(s.rest_uses) > 1) bits.push(Math.max(0, Number(s.rest_uses) - (Number(s.spent) || 0)) + " of " + s.rest_uses + " uses left before a long rest");
    if (s.death_ward) bits.push("the first time they'd drop to 0 HP, they drop to 1 instead (then it ends)");
    if (s.clone_swap) bits.push("teleport to one of your clones: you swap places with it (15 ft of movement, no action)");
    if (s.rewind) bits.push("right after a creature within 60 ft ends its turn: it goes back to where that turn began, its HP and what it spent restored, and takes the turn again" + (s.per_rest ? " · once per long rest" : ""));
    if (Number(s.extra_moves)) bits.push("+" + s.extra_moves + " action" + (Number(s.extra_moves) === 1 ? "" : "s") + " this turn");
    if (s.parry) bits.push("parry: when you're hit, roll off d20 vs the DM; win and you take half");
    if (s.terrain === "rock") bits.push("raises solid rock that blocks movement");
    if (s.terrain === "mend") bits.push("mends rock, rubble and pits back to plain ground");
    if (k === "damage" && s.dice) bits.push((amount != null ? amount : s.dice) + (s.damage_type ? " " + s.damage_type : "") + " damage");
    if (k === "heal" && s.dice) bits.push("heals " + (amount != null ? amount : s.dice));
    if (s.temp_hp) bits.push(s.temp_hp + " temp HP");
    if (s.condition) bits.push(s.condition);
    if (Number(s.ac)) bits.push(signed(Number(s.ac)) + " AC");
    if (s.roll_mod) bits.push((/^[-+]/.test(s.roll_mod) ? s.roll_mod : "+" + s.roll_mod) + " to attacks & saves");
    if (s.dmg_mod) bits.push((/^[-+]/.test(s.dmg_mod) ? s.dmg_mod : "+" + s.dmg_mod) + " damage on hits");
    if (s.adv) bits.push(ADV_WORD[s.adv]);
    if (Number(s.max_hp)) bits.push("+" + s.max_hp + " max HP");
    if (s.ongoing) bits.push((s.ongoing_kind === "heal" ? "heals " + s.ongoing : s.ongoing_kind === "temp" ? s.ongoing + " temp HP" : s.ongoing + " " + (s.ongoing_type || s.damage_type || "") + " damage").replace("  ", " ") + " each turn");
    if (s.repeat_save && s.hit && s.hit !== "attack") bits.push(ABIL_SHORT[s.hit] + " save each turn to end it");
    if (s.escape) bits.push("can't move until it breaks free (" + ABIL_SHORT[s.escape] + " save" + (s.dc ? " DC " + s.dc : "") + ")");
    if (s.rounds && (s.condition || Number(s.ac) || s.roll_mod || s.dmg_mod || s.adv || s.ongoing || Number(s.max_hp))) bits.push(duration(s.rounds));
    return bits.join(" · ");
  }
  // How it lands: "spell attack +7", "Dex save DC 15", or nothing for spells that just work.
  function spellLands(s, sc, rule) {
    if (spellHelps(s) || s.terrain || s.summon || s.aura) return "";
    const atk = sc && sc.attack != null ? " " + signed(sc.attack) : s.attack_bonus != null ? " " + signed(Number(s.attack_bonus)) : "";
    if (s.hit === "attack" || (rule && s.hit && !s.force_save)) return (s.move ? "attack" : "spell attack") + atk + (s.hit !== "attack" ? " (house rule)" : "");
    if (s.hit) return ABIL_SHORT[s.hit] + " save" + (s.dc ? " DC " + s.dc : sc && sc.dc ? " DC " + sc.dc : "") + (spellKind(s) === "damage" ? (s.save_half === false || (s.save_half == null && !s.level) ? "" : ", half on a save") : "");
    return spellKind(s) === "damage" ? "always hits" : "no save";
  }
  const levelWord = (s) => s.move ? "" : !Number(s.level) ? "Cantrip" : "Level " + s.level; // a move (Grapple) isn't a spell
  // The spell list the server sent (sheet, combat, map). bookSpell("Hold person DC 13") -> Hold Person.
  function bookSpell(name) {
    const list = (window.SPELL_BOOK && window.SPELL_BOOK.spells) || [];
    const key = String(name || "").trim().toLowerCase();
    let hit = list.find((s) => s.name.toLowerCase() === key);
    if (!hit) hit = list.slice().sort((a, b) => b.name.length - a.name.length).find((s) => [" ", ":", "("].some((c) => key.startsWith(s.name.toLowerCase() + c)));
    return hit || null;
  }
  // Fill in what a spell row leaves out, close enough to the server's spell_info for showing it.
  function spellView(s) {
    const v = Object.assign({ level: 0, dice: "", hit: "", condition: "", rounds: null, ac: 0 }, s);
    v.kind = spellKind(s);
    v.level = Number(v.level) || 0;
    if (v.concentration == null) v.concentration = /\bconcentration\b/i.test(v.notes || "");
    if (!v.area) v.area = parseArea(v.notes || "");
    else if (typeof v.area === "string") v.area = parseArea(v.area);
    return v;
  }
  /* A monster's Spells box -> spells to cast. A line naming a book spell ("Fireball",
     "Hold person DC 13", "Cure wounds 2d8+3") gets the book's details, with the line's own
     dice, +to hit and DC on top. Other lines are read like attacks:
       "Fire bolt +5 2d10" · "Healing word heal 1d4+2" · "Web: Restrained 10 rounds" */
  function monsterSpells(text) {
    const out = [];
    String(text || "").split(/\n+/).forEach((raw) => {
      const line = raw.trim();
      if (!line) return;
      const p = parseAttack(line) || {};
      // "Deploy Drones: summon 2 Voss Drone, relay, 3 at once, 2 turn cooldown" -> brings creatures from the library
      const sm = /\bsummons?\s+(?:(\d+)\s*[x×]?\s+)?([a-z][\w' -]*?)\s*(?=,|\(|$)/i.exec(line);
      if (sm && !p.dmg) {
        const cdM = /(\d+)\s*-?\s*(?:turns?|rounds?|rds?)\s*(?:of\s*)?cool\s*-?\s*down|cool\s*-?\s*down\s*(?:of\s*|:\s*)?(\d+)/i.exec(line);
        const maxM = /(\d+)\s*at once/i.exec(line);
        const sname = ((line.match(/^\s*([^.:]{1,40})[.:]/) || [])[1] || "Summon").trim();
        const spec = { name: sname, effect: "buff", summon: sm[2].trim(), summon_count: sm[1] ? Number(sm[1]) : 1, notes: line };
        if (maxM) spec.summon_max = Number(maxM[1]);
        if (/\brelay\b/i.test(line)) spec.relay = true;
        if (cdM) spec.cooldown = Math.min(20, Number(cdM[1] || cdM[2]));
        out.push(spellView(spec));
        return;
      }
      // "Metal Bend: steel wall, 30 ft line, range 60" -> a straight steel wall on the battle map (he can move it by bending another)
      if (/\b(?:steel|metal)\s+wall\b/i.test(line)) {
        const wcd = /(\d+)\s*-?\s*(?:turns?|rounds?|rds?)\s*(?:of\s*)?cool\s*-?\s*down/i.exec(line);
        const wspec = { name: ((line.match(/^\s*([^.:]{1,40})[.:]/) || [])[1] || "Steel wall").trim(), effect: "buff", terrain: "steel", area: line, notes: line };
        if (wcd) wspec.cooldown = Math.min(20, Number(wcd[1]));
        if (lookOf(line)) wspec.look = lookOf(line);
        out.push(spellView(wspec));
        return;
      }
      const book = bookSpell(line);
      const dc = /\bDC\s*(\d+)/i.exec(line);
      let spec;
      if (book) {
        spec = Object.assign({}, book);
        if (p.dmg && p.dmg !== book.dice) spec.dice = p.dmg;
        if (p.hit) { spec.hit = "attack"; spec.attack_bonus = Number(p.hit); }
      } else if (p.dmg || p.condition) {
        const kind = p.heal ? "heal" : p.dmg ? "damage" : "debuff";
        spec = { name: p.name, effect: kind, dice: p.dmg || "", hit: kind === "heal" ? "" : "attack", condition: p.condition || "", rounds: p.rounds || null,
          notes: line };
        if (p.hit) spec.attack_bonus = Number(p.hit);
      } else return;
      if (dc) spec.dc = Number(dc[1]);
      if (p.cooldown) spec.cooldown = p.cooldown;
      if (p.look) spec.look = p.look;
      out.push(spellView(spec));
    });
    return out;
  }
  // Spells a relay drone copied (Steven Voss): each can be cast back once
  const copiedSpells = (sb) => ((sb || {}).copied || []).filter((s) => s && s.name).map((s) => spellView(s));

  /* The one way to cast, on every screen: tap who it's on (tap again to take them off), pick
     the slot for a levelled spell, then Cast. The server rolls everything and applies it.
     people: [{ id, name, info, ally }] · chosen: Set of ids · slots: { "1": {max, used} } or null
     result: the server's cast result, shown underneath with an Undo for the HP. */
  function castPanel(o) {
    const s = o.spell, k = spellKind(s), helps = spellHelps(s), max = s.targets || null;
    const chip = (p) => {
      const on = o.chosen.has(p.id);
      return h("button", { type: "button", class: "cast-chip" + (on ? " is-done" : "") + (p.ally ? " is-ally" : " is-foe"), "aria-pressed": on ? "true" : "false",
        disabled: o.busy || (!on && max && o.chosen.size >= max), "aria-label": (on ? "Take off " : "Cast on ") + p.name, onclick: () => o.onToggle(p) },
        on ? icon("check", "sm") : null, h("b", null, p.name), p.info ? h("span", { class: "num" }, p.info) : null);
    };
    const groups = [["Your side", o.people.filter((p) => p.ally)], ["Other side", o.people.filter((p) => !p.ally)]];
    if (!helps) groups.reverse();
    const lvls = s.level && o.slots ? Object.keys(o.slots).map(Number).filter((n) => n >= s.level).sort((a, b) => a - b) : [];
    const slotPick = s.level ? h("div", { class: "cast-slot row" },
      lvls.length ? h("label", { class: "field", style: "flex:0 0 auto" }, h("span", null, "Spell slot"),
        h("select", { "aria-label": "Spell slot level", disabled: o.free, onchange: (e) => o.onSlot(Number(e.target.value)) },
          lvls.map((n) => { const v = o.slots[n] || o.slots[String(n)], left = v.max - v.used;
            return h("option", { value: n, selected: n === (o.slot || s.level) }, "Level " + n + " — " + left + " left" + (n > s.level ? " (upcast)" : "")); }))) : null,
      !lvls.length ? h("label", { class: "field", style: "flex:0 0 auto" }, h("span", null, "Cast at level"),
        h("select", { "aria-label": "Cast at level", onchange: (e) => o.onSlot(Number(e.target.value)) },
          [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => n >= s.level).map((n) => h("option", { value: n, selected: n === (o.slot || s.level) }, "Level " + n + (n > s.level ? " (upcast)" : ""))))) : null,
      o.allowFree && lvls.length ? h("label", { class: "check", style: "font-size:.9rem" }, h("input", { type: "checkbox", checked: !!o.free, onchange: (e) => o.onFree(e.target.checked) }), "Don't use a slot") : null) : null;
    const n = o.chosen.size;
    const res = o.result;
    return h("div", { class: "cast-picker is-" + (k === "heal" ? "heal" : helps ? "help" : "harm"), role: "group", "aria-label": "Cast " + s.name },
      h("div", { class: "cast-head" }, icon(KIND_ICON[k] || "zap", "sm"), h("b", null, s.name),
        levelWord(s) ? h("span", { class: "tag" }, levelWord(s)) : null, s.concentration ? h("span", { class: "tag", title: "Concentration: casting another concentration spell ends it, and damage can break it" }, "Concentration") : null,
        h("span", { class: "cast-what" }, [spellWhat(s), o.lands].filter(Boolean).join(" · "))),
      s.notes ? h("p", { class: "faint cast-notes" }, s.notes) : null,
      res ? castResult(res, o.onUndo, o.onTakeBack) : null,
      res || !s.summon ? null : o.place
        ? h("p", { class: "cast-ask summon-ask" }, icon("map-pin", "sm"), " Tap the square on the map where " + s.summon + " appears — it appears there straight away. It acts right after " + (o.casterName || "you") + ".")
        : h("p", { class: "cast-ask" }, s.summon + " appears next to " + (o.casterName || "the caster") + " and acts right after them. Press Cast."),
      res || s.summon ? null : h("p", { class: "cast-ask" }, n ? "Casting on " + n + (max ? " of up to " + max : "") + ". Tap anyone else it reaches, then Cast." : max === 1 ? "Who is it on? Tap them." : "Who does it reach? Tap each one" + (max ? " (up to " + max + ")" : "") + "."),
      res || s.summon ? null : groups.filter(([, list]) => list.length).map(([label, list]) => h("div", { class: "cast-group" },
        groups.filter(([, l]) => l.length).length > 1 ? h("div", { class: "lbl" }, label) : null,
        h("div", { class: "cast-chips" }, list.map(chip)))),
      res || o.people.length || s.summon ? null : h("p", { class: "faint", style: "margin:0" }, "No one to cast it on."),
      res ? null : slotPick,
      h("div", { class: "row", style: "margin-top:10px;gap:8px" },
        res ? null : h("button", { type: "button", class: "btn cast-go " + (helps ? "btn-heal" : "btn-dmg"), disabled: o.busy || (!n && !s.concentration && !s.summon && !s.zone), onclick: o.onCast },
          icon(KIND_ICON[k] || "zap", "sm"), o.busy ? " Casting…" : s.zone ? " Cast around " + (o.casterName || "them") : s.summon && o.place ? " Or: next to " + (o.casterName || "me")
            : " Cast" + (n && !s.summon ? " on " + n : "")),
        h("button", { type: "button", class: "btn btn-sm" + (res ? " btn-primary" : ""), onclick: o.onCancel }, res ? "Done" : "Cancel")));
  }
  /* A monster's attacks or spells as a form, like a hero's attack rows: one card per move (name, to hit,
     damage, what it does, area, reach, cooldown). It writes the same lines the fight reads ("Claw: +4 to
     hit, 1d6+2 slashing"), so nothing else changes; a card nobody touched keeps its line exactly as it was.
     o: {text, kind: "attacks" | "spells", onChange(text)} */
  const DMG_TYPES = ["", "acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"];
  const SHAPES = [["cone", "cone"], ["line", "line"], ["square", "cube"], ["circle", "radius"]];
  function rowFromLine(raw, kind) {
    const p = parseAttack(raw), line = unLook(raw);
    if (!p || p.note) return { raw, note: true, text: raw };
    const type = DMG_TYPES.find((t) => t && new RegExp("\\b" + t + "\\b", "i").test(line)) || "";
    const ar = parseArea(line), dc = /\bDC\s*(\d+)/i.exec(line);
    // damage: the dice and the base damage (the flat number every hit deals, added to the dice) in their own boxes
    const split = p.dmg && !p.heal && !p.check ? /^(\d*d\d+)([+-]\d+)?$/i.exec(p.dmg) : null;
    return { raw, look: p.look || "", name: p.name, hit: p.hit || "", dice: split ? split[1] : p.dmg || p.check || "", base: split && split[2] ? String(Number(split[2])) : "", type,
      does: p.check ? "check" : p.heal ? "heal" : p.condition && !p.dmg ? "condition" : "damage",
      condition: p.condition || "", rounds: p.rounds || "", beat: p.beat != null ? p.beat : p.check && p.dc != null ? p.dc : "",
      dc: dc && !p.check ? Number(dc[1]) : "", area: ar ? ar.size : "", shape: ar ? ar.kind : "cone", range: ar ? ar.range || "" : "",
      reach: kind === "attacks" && !ar && lineReach(line, p) != null ? lineReach(line, p) : "", ranged: kind === "attacks" && !ar && !p.heal && !p.check && lineReach(line, p) == null,
      cooldown: p.cooldown || "" };
  }
  /* "2d6" + base 10 -> "2d6+10"; "1d6+2" + base 3 -> "1d6+5" (the fight reads one number after the dice). */
  function withBase(dice, base) {
    const m = /^(\d*d\d+)([+-]\d+)?$/i.exec(dice), b = parseInt(String(base ?? "").replace(/\s/g, ""), 10) || 0;
    if (!m) return dice;
    const n = (m[2] ? Number(m[2]) : 0) + b;
    return m[1] + (n > 0 ? "+" + n : n < 0 ? String(n) : "");
  }
  function lineFromRow(r, kind) {
    if (r.note) return String(r.text || "").trim();
    const name = String(r.name || "").replace(/[.:\n]/g, " ").trim() || (kind === "spells" ? "Spell" : "Attack");
    const parts = [];
    const dice = String(r.dice || "").replace(/\s+/g, "");
    const hit = String(r.hit || "").trim();
    if (r.does === "check") {
      parts.push((dice || "1d20") + (r.beat !== "" && r.beat != null ? " must beat " + r.beat : ""));
    } else if (r.does === "heal") {
      parts.push("heal " + (dice || "1d4"));
    } else {
      if (hit) parts.push((/^[+-]/.test(hit) ? hit : "+" + hit) + " to hit");
      if (r.dc !== "" && r.dc != null) parts.push("DC " + r.dc);
      if (dice && r.does !== "condition") parts.push((r.does === "damage" ? withBase(dice, r.base) : dice) + (r.type ? " " + r.type : "") + " damage"); // "damage": a lone 1d20 isn't a check
      if (r.condition) parts.push(r.condition + (r.rounds ? " " + r.rounds + " rounds" : ""));
    }
    if (r.area) parts.push(r.area + " ft " + (SHAPES.find(([k]) => k === r.shape) || SHAPES[0])[1] + (r.range ? ", range " + r.range : ""));
    if (r.cooldown) parts.push(r.cooldown + " turn cooldown");
    let line = name + ": " + parts.join(", ");
    if (kind === "attacks" && !r.area && r.does !== "heal" && r.does !== "check") { // say the reach whenever the line wouldn't read that way by itself (a "Javelin" sounds ranged)
      const want = r.ranged ? null : r.reach === "" || r.reach == null ? 5 : Number(r.reach);
      const p = parseAttack(line), got = p && !p.note ? lineReach(line, p) : want;
      if (got !== want) line += want == null ? ", ranged" : ", reach " + want + " ft";
    }
    if (r.look) line += ", look " + r.look;
    return line;
  }
  // "2d6+10" -> "10 base damage + 2d6 on a hit"
  const dmgWords = (d) => { const m = /^(\d*d\d+)([+-]\d+)$/i.exec(d || "");
    return m && Number(m[2]) > 0 ? Number(m[2]) + " base damage + " + m[1] + " on a hit" : d + " damage"; };
  function attackRows(o) {
    const kind = o.kind === "spells" ? "spells" : "attacks";
    const rows = String(o.text || "").split(/\n+/).map((l) => l.trim()).filter(Boolean).map((l) => rowFromLine(l, kind));
    const out = () => rows.map((r) => (r.raw != null && !r.dirty ? r.raw : lineFromRow(r, kind))).filter(Boolean).join("\n");
    let asText = false;
    const wrap = h("div", { class: "mrows" });
    const changed = () => { o.onChange(out()); };
    const fight = (r) => { // what the fight will show for this card
      const line = r.raw != null && !r.dirty ? r.raw : lineFromRow(r, kind);
      const p = parseAttack(line);
      if (!p || p.note) return "a note (not a button in the fight)";
      if (kind === "spells" && bookSpell(line)) { const b = bookSpell(line); return "the rulebook's " + b.name + (p.dmg && p.dmg !== b.dice ? " with " + p.dmg : "") + (spellWhat(b) ? " · " + spellWhat(b) : ""); }
      return [p.check ? "rolls " + p.check + (p.beat != null ? ", must beat " + p.beat : p.dc != null ? ", DC " + p.dc : "") : "",
        p.heal ? "heals " + p.dmg : "", !p.check && !p.heal && p.hit ? p.hit + " to hit" : !p.check && !p.heal && (p.dmg || p.condition) ? "d20 to hit" : "",
        !p.check && !p.heal && p.dmg ? dmgWords(p.dmg) : "", p.condition ? p.condition + (p.rounds ? " for " + p.rounds + " rounds" : "") : "",
        p.aimArea ? p.aimArea.size + " ft " + p.aimArea.kind + " (aimed on the map)" : "", kind === "attacks" && !p.aimArea && !p.heal && !p.check ? (lineReach(line, p) ? "reaches " + lineReach(line, p) + " ft" : "any distance") : "",
        p.cooldown ? p.cooldown + "-turn cooldown" : "", p.look ? "looks like " + (LOOKS.find(([k]) => k === p.look) || ["", p.look])[1].toLowerCase() : ""].filter(Boolean).join(" · ");
    };
    function card(r, i) {
      const set = (k, v) => { r[k] = v; r.dirty = true; changed(); prev.textContent = "In a fight: " + fight(r); };
      const inp = (k, attrs) => h("input", Object.assign({ value: r[k] ?? "", oninput: (e) => set(k, e.target.value) }, attrs));
      const sel = (k, opts, attrs) => h("select", Object.assign({ onchange: (e) => { set(k, e.target.value); draw(); } }, attrs),
        opts.map(([v, label]) => h("option", { value: v, selected: String(r[k] ?? "") === String(v) }, label)));
      const fld = (label, el, cls) => h("label", { class: "field mr-f" + (cls ? " " + cls : "") }, h("span", null, label), el);
      const prev = h("div", { class: "mr-fight faint" }, "In a fight: " + fight(r));
      const del = h("button", { type: "button", class: "icon-btn", "aria-label": "Remove " + (r.name || "this"), title: "Remove",
        onclick: () => { rows.splice(i, 1); changed(); draw(); } }, icon("trash-2", "sm"));
      if (r.note) return h("div", { class: "mrow is-note" }, h("div", { class: "mr-head" }, h("span", { class: "tag" }, "Note"), del),
        h("textarea", { rows: 2, class: "prose", "aria-label": "Note", oninput: (e) => { r.text = e.target.value; r.dirty = true; changed(); } }, r.text || ""), prev);
      const does = r.does || "damage";
      // folded: one line with its name and what it does in a fight; the arrow or the line opens it
      const fold = h("button", { type: "button", class: "icon-btn sm mr-fold", "aria-expanded": String(!!r.open),
        "aria-label": (r.open ? "Fold up " : "Open ") + (r.name || "this"), title: r.open ? "Fold it up" : "Open it to edit",
        onclick: () => { r.open = !r.open; draw(); } }, icon(r.open ? "chevron-down" : "chevron-right", "sm"));
      if (!r.open) return h("div", { class: "mrow is-folded" },
        h("div", { class: "mr-head" }, fold,
          h("button", { type: "button", class: "fold-text", title: "Open it to edit", onclick: () => { r.open = true; draw(); } },
            h("b", null, (r.name || "").trim() || "Unnamed"), h("span", { class: "faint" }, fight(r))), del));
      return h("div", { class: "mrow" },
        h("div", { class: "mr-head" }, fold, inp("name", { class: "mr-name", placeholder: kind === "spells" ? "Spell name (Fireball, Web…)" : "Attack name (Claw, Bite…)", "aria-label": "Name", maxlength: 40 }), del),
        h("div", { class: "mr-grid" },
          fld("What it does", sel("does", [["damage", "Damage"], ["condition", "Puts on a condition"], ["heal", "Heals"], ["check", "Roll to beat a number"]], { "aria-label": "What it does" })),
          does === "damage" || does === "condition" ? fld("To hit", inp("hit", { placeholder: "+4", "aria-label": "To hit", inputmode: "numeric", class: "mr-short" })) : null,
          does === "check" ? fld("Must beat", inp("beat", { placeholder: "5", "aria-label": "Must beat", inputmode: "numeric", class: "mr-short" })) : null,
          does !== "condition" ? fld(does === "heal" ? "Heals" : does === "check" ? "Roll" : "Damage dice", inp("dice", { placeholder: does === "check" ? "1d20" : does === "damage" ? "2d6" : "1d6+2", "aria-label": "Dice", class: "mr-short" })) : null,
          does === "damage" ? fld("Base damage", inp("base", { placeholder: "0", "aria-label": "Base damage", inputmode: "numeric", class: "mr-short",
            title: "Every hit deals this much, then the damage dice are added on top" })) : null,
          does === "damage" ? fld("Damage type", sel("type", DMG_TYPES.map((t) => [t, t ? t.charAt(0).toUpperCase() + t.slice(1) : "—"]), { "aria-label": "Damage type" })) : null,
          does === "damage" || does === "condition" ? fld("Condition on a hit", sel("condition", [["", "—"]].concat(CONDITION_WORDS.map((c) => [c, c])), { "aria-label": "Condition" })) : null,
          (does === "damage" || does === "condition") && r.condition ? fld("For rounds", inp("rounds", { placeholder: "1", "aria-label": "Rounds", inputmode: "numeric", class: "mr-short" })) : null,
          kind === "spells" && (does === "damage" || does === "condition") ? fld("Save DC", inp("dc", { placeholder: "13", "aria-label": "Save DC", inputmode: "numeric", class: "mr-short" })) : null,
          does !== "check" ? fld("Area", h("span", { class: "mr-area" }, inp("area", { placeholder: "—", "aria-label": "Area size in feet", inputmode: "numeric", class: "mr-tiny" }), h("span", { class: "faint" }, "ft"),
            sel("shape", SHAPES.map(([k, w]) => [k, w]), { "aria-label": "Area shape" }))) : null,
          does !== "check" && r.area ? fld("Range", inp("range", { placeholder: "0", "aria-label": "Area range in feet", inputmode: "numeric", class: "mr-short" })) : null,
          kind === "attacks" && does !== "heal" && does !== "check" && !r.area ? fld("Reach", h("span", { class: "mr-area" },
            inp("reach", { placeholder: "5", "aria-label": "Reach in feet", inputmode: "numeric", class: "mr-tiny", disabled: !!r.ranged }), h("span", { class: "faint" }, "ft"),
            h("label", { class: "check", style: "font-size:.85rem" }, h("input", { type: "checkbox", checked: !!r.ranged, onchange: (e) => { set("ranged", e.target.checked); draw(); } }), "Ranged"))) : null,
          fld("Cooldown", h("span", { class: "mr-area" }, inp("cooldown", { placeholder: "0", "aria-label": "Cooldown in turns", inputmode: "numeric", class: "mr-tiny" }), h("span", { class: "faint" }, "turns"))),
          does !== "check" ? fld("Looks like", sel("look", LOOKS, { "aria-label": "Looks like", title: "How it looks on the battle map" })) : null),
        prev);
    }
    function draw() {
      if (asText) {
        const ta = h("textarea", { rows: 5, class: "prose", "aria-label": kind === "spells" ? "Spells as text" : "Attacks as text",
          oninput: (e) => { o.onChange(e.target.value); } }, out());
        wrap.replaceChildren(ta, h("small", { class: "faint" }, kind === "spells" ? SPELL_HELP : ATTACK_HELP),
          h("button", { type: "button", class: "btn btn-sm btn-quiet", onclick: () => {
            rows.splice(0, rows.length, ...ta.value.split(/\n+/).map((l) => l.trim()).filter(Boolean).map((l) => rowFromLine(l, kind))); asText = false; draw(); } }, icon("list-ordered", "sm"), " Back to the form"));
        return;
      }
      const none = !rows.some((r) => !r.note), cards = rows.filter((r) => !r.note), anyOpen = cards.some((r) => r.open);
      wrap.replaceChildren(
        none && kind === "attacks" ? h("p", { class: "mr-warn" }, icon("circle-alert", "sm"), " No attacks yet — it can't hit anyone in a fight. ",
          h("button", { type: "button", class: "btn btn-sm", onclick: () => { rows.push({ name: "Strike", hit: "+2", dice: "1d6", type: "bludgeoning", does: "damage", dirty: true, open: true }); changed(); draw(); } }, "Add a basic attack")) : null,
        ...rows.map(card),
        h("div", { class: "row", style: "gap:8px;flex-wrap:wrap" },
          h("button", { type: "button", class: "btn btn-sm", onclick: () => { rows.push({ name: "", hit: kind === "attacks" ? "+3" : "", dice: "1d6", does: "damage", dirty: true, open: true }); changed(); draw();
            const n = wrap.querySelectorAll(".mr-name"); if (n.length) n[n.length - 1].focus(); } }, icon("plus", "sm"), kind === "spells" ? " Add a spell" : " Add an attack"),
          h("button", { type: "button", class: "btn btn-sm btn-quiet", onclick: () => { rows.push({ note: true, text: "", dirty: true }); draw(); } }, icon("pencil", "sm"), " Add a note"),
          cards.length > 1 ? h("button", { type: "button", class: "btn btn-sm btn-quiet", style: "margin-left:auto",
            onclick: () => { cards.forEach((r) => { r.open = !anyOpen; }); draw(); } }, icon(anyOpen ? "chevron-right" : "chevron-down", "sm"), anyOpen ? " Fold all" : " Open all") : null,
          h("button", { type: "button", class: "btn btn-sm btn-quiet", style: cards.length > 1 ? null : "margin-left:auto", onclick: () => { asText = true; draw(); } }, "Edit as text")));
    }
    draw();
    return wrap;
  }
  /* Dice colors: ready-made sets, or any die and number color. o: {style: {body, ink} | null, onChange(style | null)}. */
  const DICE_SETS = [["Classic", null], ["Blood red", "#8e1b1b", "#fbe9d0"], ["Royal purple", "#4b2a6b", "#f2e6ff"], ["Forest", "#2f5d34", "#f1ecd8"],
    ["Ocean", "#1f4e79", "#e8f4ff"], ["Gold & black", "#1b1712", "#e6c45a"], ["Bone", "#e8dcc2", "#2b2118"], ["Ice", "#bfe3f2", "#12324a"], ["Ember", "#c2571a", "#1d0f05"]];
  function diceColors(o) {
    const st = o.style && o.style.body ? o.style : null;
    const canvas = h("canvas", { class: "dc-preview", "aria-hidden": "true" });
    const pick = (style) => { o.onChange(style); };
    const same = (a, b) => (!a && !b) || (a && b && a.body === b.body && a.ink === b.ink);
    const box = h("div", { class: "dice-colors" },
      h("div", { class: "dc-row" },
        h("div", { class: "dc-sets", role: "group", "aria-label": "Dice color sets" }, DICE_SETS.map(([name, body, ink]) => {
          const style = body ? { body, ink } : null;
          return h("button", { type: "button", class: "dc-set" + (same(style, st) ? " is-on" : ""), "aria-pressed": String(!!same(style, st)), title: name,
            onclick: () => pick(style) }, h("span", { class: "dc-swatch", style: body ? "background:" + body + ";color:" + ink : "" }, body ? "20" : "★"), h("span", null, name));
        })),
        h("div", { class: "dc-own" },
          h("label", { class: "dc-color" }, h("input", { type: "color", value: (st && st.body) || "#a5382a", "aria-label": "Die color",
            onchange: (e) => pick({ body: e.target.value, ink: (st && st.ink) || "#ffffff" }) }), h("span", null, "Die")),
          h("label", { class: "dc-color" }, h("input", { type: "color", value: (st && st.ink) || "#fbf1de", "aria-label": "Number color",
            onchange: (e) => pick({ body: (st && st.body) || "#a5382a", ink: e.target.value }) }), h("span", null, "Numbers")),
          canvas)));
    // roll the preview die once it's on the page
    requestAnimationFrame(() => { if (canvas.isConnected && window.Dice && Dice.preview) Dice.preview(canvas, st); });
    return box;
  }
  const HOW_CLASS = { hit: "hits", crit: "hits", failed: "hits", auto: "hits", miss: "misses", saved: "misses" };
  function castResult(r, onUndo, onTakeBack) {
    return h("div", { class: "cast-result", role: "status" },
      h("div", { class: "cast-res-head" }, h("b", null, r.caster + (r.move ? " used " : " cast ") + r.spell), r.spent ? h("span", { class: "tag" }, "level " + r.slot + " slot used") : null),
      r.targets.length ? h("ul", { class: "cast-res-list" }, r.targets.map((t) => h("li", { class: HOW_CLASS[t.how] || "" }, t.text)))
        : h("p", { style: "margin:4px 0" }, (r.summary || "").split(": ").slice(1).join(": ") || (r.concentration ? "Concentrating on it." : "Done.")),
      onTakeBack && r.undo ? h("button", { type: "button", class: "btn btn-sm btn-quiet take-back", title: "A misclick? Undo the whole cast: damage, effects, cooldown and the action", onclick: () => onTakeBack(r) }, icon("undo-2", "sm"), " Take it back")
        : onUndo && r.targets.some((t) => t.amount != null) ? h("button", { type: "button", class: "btn btn-sm btn-quiet", onclick: onUndo }, icon("undo-2", "sm"), " Undo last HP change") : null);
  }
  /* Take back the DM's cast (a misclick): the fight goes back to how it was before it. */
  function takeBack(eid, castId, done) {
    act("POST", "/api/encounters/" + eid + "/casts/" + castId + "/undo", {}, (d) => {
      if (d && d.taken_back) toast(d.taken_back + " was taken back.", "ok");
      if (done) done(d);
    }, { onError: (err) => toast(err.message, "error") });
  }
  /* An aura (Moni's magic item): one button that says whether it's on, and flips it. */
  function auraButton(s, url, done) {
    if (s.used && !s.aura_on) return h("span", { class: "tag", title: "Switched on once already; a long rest brings it back" }, icon("hourglass", "sm"), " Used · back after a long rest");
    return h("button", { type: "button", class: "btn btn-sm aura-btn" + (s.aura_on ? " is-on btn-heal" : ""), "aria-pressed": String(!!s.aura_on),
      title: s.aura_on ? "On for allies in range. Click to switch it off." : "Click to switch it on for allies in range",
      onclick: () => act("POST", url, { index: s.index, on: !s.aura_on }, (d) => {
        const a = d && d.aura;
        if (a) toast(a.name + (a.on ? " is on" + (a.who.length ? ": " + a.who.join(", ") : " (everyone in range already had it)") : " is off" + (a.who.length ? " for " + a.who.join(", ") : "")) + ".", "ok");
        if (done) done(d);
      }) }, icon(s.aura_on ? "check" : "zap", "sm"), s.aura_on ? " On · switch off" : " Switch on");
  }

  /* Parry: roll off against the DM for the last hit on them. done(response) after. */
  function parry(cid, done) {
    act("POST", "/api/combatants/" + cid + "/parry", {}, (d) => {
      const p = d && d.parry;
      if (p) {
        toast(p.won ? "Parried! " + p.me + " vs DM " + p.dm + " — takes " + p.taken + " instead of " + p.amount + "." : "Parry failed: " + p.me + " vs DM " + p.dm + " — the full " + p.amount + " stands.", p.won ? "ok" : "error", { ms: 7000 });
        if (window.FX) { FX.banner(p.won ? "Parried!" : "Parry failed", p.me + " vs " + p.dm, p.won ? "heal" : "dmg"); FX.sound(p.won ? "ac" : "hit"); }
        if (window.Dice && Dice.poll) Dice.poll();
      }
      if (done) done(d);
    }, { onError: (err) => { toast(err.message, "error"); if (done) done(null); } });
  }
  // after a hit lands: offer the parry to anyone who just took it and can
  function offerParry(state, before, run) {
    if (!state || !state.combatants) return;
    for (const c of state.combatants) {
      const p = c.parry && c.parry.pending, was = before && before.find((x) => x.id === c.id);
      if (!p || !was || (was.parry && was.parry.pending && was.parry.pending.change === p.change)) continue;
      toast(c.name + " takes " + p.amount + " — " + c.parry.name + "?", "ok", { ms: 12000, action: { label: c.parry.name + " (roll-off)", run: () => run(c.id) } });
    }
  }

  /* Send a cast to the server: { caster_id, spell | book, targets, slot, free }. done(response)
     after it lands (null if it didn't). Out of slots: the toast offers to cast it without one. */
  function castSpell(eid, body, done) {
    act("POST", "/api/encounters/" + eid + "/cast", body, (d) => {
      if (d && d.cast && window.Dice && Dice.showAll) Dice.showAll(d.cast.rolls || []).then(() => done(d)); // the result after the dice land
      else done(d);
    }, { onError: (err) => {
      done(null);
      toast(err.message, "error", err.data && err.data.needs_free
        ? { ms: 12000, action: { label: "Cast without a slot", run: () => castSpell(eid, Object.assign({}, body, { free: true, op_id: uid() }), done) } } : undefined);
    } });
  }
  /* One stat-block line -> something to roll. Understands the book style and quick shorthand:
       "Scimitar. Melee Weapon Attack: +4 to hit ... Hit: 5 (1d6 + 2)" -> { name, hit: "+4", dmg: "1d6+2" }
       "Bite 1d4" / "Snipe shot - 1d20 damage"                         -> { name, dmg }
       "Spread 1d20 must beat a 5" / "Entangle 1d20"                    -> { name, check: "1d20", beat: 5 }  (a roll, not damage)
       "can summon a mad mushroom"                                      -> { note }                          (no dice)
     and for spells:
       "Fire bolt +5 2d10"                                              -> { name, hit: "+5", dmg: "2d10" }
       "Healing word heal 1d4+2"                                        -> { name, heal: true, dmg: "1d4+2" }
       "Web: Restrained 10 rounds"                                      -> { name, condition: "Restrained", rounds: 10 } */
  /* How a move looks on the map: picked on the attack form, written at the end of its line
     (", look quake"). None of these words is a damage type or a reach word, so the tag never changes
     what the move does. Empty = guessed from its name. */
  const LOOKS = [["", "Auto (from its name)"], ["slash", "Slash"], ["punch", "Punch"], ["bite", "Bite"], ["arrow", "Arrow"],
    ["flames", "Fire"], ["frost", "Ice"], ["sparks", "Lightning"], ["holy", "Radiant"], ["venom", "Poison"], ["arcane", "Magic"],
    ["rock", "Earth"], ["quake", "Earthquake"], ["laser", "Laser"], ["hug", "Bear hug"], ["vine", "Thorn whip"], ["parry", "Parry clang"], ["totem", "Spirit bear"],
    ["rewind", "Time rewind"], ["cosmic", "Cosmic stars"], ["rocks", "Rocks rising"], ["mendground", "Ground mending"],
    ["forge", "Weapon forging"], ["greatsword", "Greatsword chop"], ["hammer", "Hammer smash"], ["chain", "Chain lash"], ["spear", "Spear throw"], ["bladestorm", "Blade storm"]];
  const LOOK_RE = new RegExp("\\s*,?\\s*\\blook\\s+(" + LOOKS.map(([v]) => v).filter(Boolean).join("|") + ")\\b", "i");
  const lookOf = (line) => { const m = LOOK_RE.exec(String(line || "")); return m ? m[1].toLowerCase() : ""; };
  const unLook = (line) => String(line || "").replace(LOOK_RE, "");
  const CONDITION_WORDS = ["Blinded", "Charmed", "Deafened", "Frightened", "Grappled", "Incapacitated", "Invisible",
    "Paralyzed", "Petrified", "Poisoned", "Prone", "Restrained", "Stunned", "Unconscious", "Shocked"];  // Shocked: loses an action next turn (Steven Voss)
  function parseAttack(raw) {
    const look = lookOf(raw), line = unLook(raw).trim();
    if (!line) return null;
    const hitM = line.match(/([+-]\s*\d+)\s*to hit/i) || line.match(/(?:^|\s)([+-]\d+)(?=\s+\d*d\d)/i);
    const diceM = line.match(/(\d*d\d+(?:\s*[+-]\s*\d+)?)/i);
    const cond = CONDITION_WORDS.find((w) => new RegExp("\\b" + w + "\\b", "i").test(line));
    const cdPhrase = /(\d+)\s*-?\s*(?:turns?|rounds?|rds?)\s*(?:of\s*)?cool\s*-?\s*down|cool\s*-?\s*down\s*(?:of\s*|:\s*)?(\d+)/i;
    const roundsM = line.replace(cdPhrase, "").match(/(\d+)\s*(?:rounds?|rds?)\b/i); // "Poisoned 2 rounds, 3 turn cooldown": both count
    if (!diceM && !hitM && !cond) return /[a-z]/i.test(line) ? { note: line } : null;
    let name = (line.match(/^\s*([^.:]{1,40})[.:]/) || [])[1] || line.split(/\s+[-–—:]\s*|\s*:\s*|\s*\d*d\d|\s*[+-]\s*\d/i)[0];
    name = name.replace(/\d*d\d+(?:\s*[+-]\s*\d+)?/gi, "").replace(/\bDC\s*\d+/gi, "").replace(/\d+\s*(?:rounds?|rds?)\b/gi, "");
    if (cond) name = name.replace(new RegExp("\\b" + cond + "\\b", "i"), "");
    name = name.replace(/[\s\-–—:,]+$/, "").trim();
    if (/\s/.test(name)) name = name.replace(/\s+heal(?:s|ing)?$/i, "");
    name = name || cond || "Attack";
    name = name.charAt(0).toUpperCase() + name.slice(1);
    const expr = diceM ? diceM[1].replace(/\s/g, "").replace(/^d/i, "1d") : null;
    const hit = hitM ? hitM[1].replace(/\s/g, "") : null;
    const heal = /\bheal(?:s|ing)?\b/i.test(line) && !!expr;
    if (expr && /^1d20([+-]\d+)?$/i.test(expr) && !hit && !heal && !cond && !/damage|dmg/i.test(line)) {
      const dc = line.match(/\b(?:beat|beats)\s+(?:a\s+)?(\d+)/i), dcM = line.match(/\bDC\s*(\d+)/i);
      return { name, check: expr, beat: dc ? Number(dc[1]) : null, dc: dcM ? Number(dcM[1]) : null, look };
    }
    // breath weapons and other areas reach several creatures
    const area = /\b(?:breath|cone|radius|cube|sphere|each creature|every creature|line that is)\b/i.test(line);
    const cd = /(\d+)\s*-?\s*(?:turns?|rounds?|rds?)\s*(?:of\s*)?cool\s*-?\s*down|cool\s*-?\s*down\s*(?:of\s*|:\s*)?(\d+)/i.exec(line);
    // "push 20 ft" / "pull 30 ft": on a hit the target is shoved away from (or dragged toward) the attacker
    const pushM = /\b(push|shove|pull)\w*\s+(\d+)\s*(?:ft|feet|foot)\b/i.exec(line);
    // "pull all the way": dragged right up to the attacker (-999), flying into any player character in the way
    const push = /\bpull\w*\s+all\s+the\s+way\b/i.test(line) ? -999 : pushM ? Number(pushM[2]) * (/^pull/i.test(pushM[1]) ? -1 : 1) : 0;
    return { name, hit, dmg: expr, heal, condition: cond || "", rounds: roundsM ? Number(roundsM[1]) : null, area, aimArea: parseArea(line.replace(/\b(?:push|shove|pull)\w*\s+\d+\s*(?:ft|feet|foot)\b/gi, "").replace(/\bpull\w*\s+all\s+the\s+way\b/gi, "")),
      cooldown: cd ? Math.min(20, Number(cd[1] || cd[2])) : 0, look, push };
  }
  /* "15 ft cone", "20-foot radius", "10 ft cone, range 20" -> { kind, size, range } to aim on the map.
     Same rule as rules.parse_area on the server; without a range the area starts at the attacker. */
  const AREA_KINDS = { cone: "cone", line: "line", cube: "square", square: "square", radius: "circle", sphere: "circle",
    circle: "circle", cylinder: "circle", emanation: "circle" };
  function parseArea(text) {
    text = String(text || "");
    const m = /(\d+)\s*-?\s*(?:ft|foot|feet)\.?\s*(cone|line|cube|square|radius|sphere|circle|cylinder|emanation)\b/i.exec(text);
    if (!m) return null;
    const r = /\brange\s*(?:of\s*)?(\d+)/i.exec(text);
    let range = r ? Number(r[1]) : 0;
    if (!r) {
      const re = /(\d+)\s*-?\s*(?:ft|foot|feet)\b/gi;
      let f;
      while ((f = re.exec(text))) if (f.index < m.index || f.index >= m.index + m[0].length) { range = Number(f[1]); break; }
    }
    return { kind: AREA_KINDS[m[2].toLowerCase()], size: Math.max(5, Number(m[1])), range };
  }
  // how far a monster's physical attack reaches: "reach 10 ft", else 5; ranged lines and areas aren't limited
  function lineReach(line, a) {
    if (!a || a.area || a.aimArea || a.heal || a.check) return null;
    const m = /\breach\s*(\d+)/i.exec(line);
    if (m) return Number(m[1]);
    if (/\b(ranged?|bows?|crossbows?|longbow|shortbow|slings?|darts?|thrown|throws?|javelins?)\b/i.test(line) && !/\bmelee\b/i.test(line)) return null;
    return 5;
  }
  const attackLines = (text) => String(text || "").split(/\n+/).map((l) => { const a = parseAttack(l); if (a && !a.note) a.reach = lineReach(unLook(l), a); return a; }).filter((a) => a && !a.note);
  const attackNotes = (text) => String(text || "").split(/\n+/).map(parseAttack).filter((a) => a && a.note).map((a) => a.note);
  // "Spread: 7 — beats 5" for a roll with a target number
  function checkVerdict(a, total) {
    if (a.beat != null) return total > a.beat ? "beats " + a.beat : "doesn't beat " + a.beat;
    if (a.dc != null) return total >= a.dc ? "makes DC " + a.dc : "fails DC " + a.dc;
    return "";
  }
  /* Panels that redraw when the game changes (the map's side panel, the combat details)
     would snap every folded section shut. Each <details> remembers whether it was open,
     by its data-key or its summary's text, and restoreOpen() puts it back after a redraw. */
  const openState = new Map();
  const detailsKey = (d) => d.dataset.key || ((d.querySelector(":scope > summary") || {}).textContent || "").trim();
  document.addEventListener("toggle", (e) => {
    const d = e.target;
    if (d && d.tagName === "DETAILS" && detailsKey(d)) openState.set(detailsKey(d), d.open);
  }, true);
  function restoreOpen(root) {
    root.querySelectorAll("details").forEach((d) => { const k = detailsKey(d); if (k && openState.has(k)) d.open = openState.get(k); });
  }
  // what's been typed in a monster's attacks & spells boxes but not saved yet, so a redraw doesn't lose it
  const drafts = new Map();
  const ATTACK_HELP = "One per line. Bite 1d6 · Claw +4 to hit 1d6+2 (2 base damage + 1d6 on a hit) · Spread 1d20 must beat a 5";
  const SPELL_HELP = "One per line. Fire bolt +5 2d10 · Fireball 8d6 · Healing word heal 1d4+2 · Web: Restrained 10 rounds";
  /* Write an enemy's attacks and spells in the middle of a fight. With "all like it" ticked, every
     enemy of the same kind in the fight and the creature in the library change too. */
  function monsterEditor(c, onSaved) {
    const sb = c.statblock || {};
    const dk = (f) => c.id + ":" + f;
    const box = (f, label, placeholder) => h("textarea", { rows: 3, class: "prose", "aria-label": label, placeholder, "data-keep": "mon-" + dk(f),
      oninput: (e) => drafts.set(dk(f), e.target.value) }, drafts.has(dk(f)) ? drafts.get(dk(f)) : sb[f] || "");
    const atk = box("attacks", "Attacks", "Bite 1d6\nClaw +4 to hit 1d6+2");
    const spl = box("spells", "Spells", "Fire bolt +5 2d10\nWeb: Restrained 10 rounds");
    atk.hidden = true; spl.hidden = true; // the form below writes into these
    const form = (f, ta) => attackRows({ text: ta.value, kind: f, onChange: (t) => { ta.value = t; drafts.set(dk(f), t); } });
    const base = sb.base_name || c.name;
    const all = h("input", { type: "checkbox", checked: true });
    const save = h("button", { type: "button", class: "btn btn-sm btn-primary" }, icon("check", "sm"), " Save attacks & spells");
    save.addEventListener("click", () => act("POST", "/api/combatants/" + c.id + "/statblock", { attacks: atk.value, spells: spl.value, all_like_it: all.checked },
      (d) => { drafts.delete(dk("attacks")); drafts.delete(dk("spells")); toast("Saved. The new buttons are ready.", "ok"); if (onSaved) onSaved(d); },
      { onError: (e) => toast(e.message, "error") }));
    return h("details", { class: "mon-edit", "data-key": "mon-edit-" + c.id, open: !(sb.attacks || sb.spells) || drafts.has(dk("attacks")) || drafts.has(dk("spells")) ? true : null },
      h("summary", { class: "lbl" }, (sb.attacks || sb.spells) ? "Change attacks & spells" : "Write attacks & spells"),
      h("div", { class: "field" }, h("span", null, "Attacks"), atk, form("attacks", atk)),
      h("div", { class: "field" }, h("span", null, "Spells"), spl, form("spells", spl)),
      h("label", { class: "check" }, all, "Every " + base + " in this fight" + (c.creature_id ? ", and in the creature library" : "")),
      save);
  }
  function icon(name, cls) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "ico " + (cls || ""));
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(ns, "use");
    use.setAttribute("href", "#i-" + name);
    svg.append(use);
    return svg;
  }
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const signed = (n) => (n >= 0 ? "+" + n : "−" + Math.abs(n));
  const boot = (id) => JSON.parse(document.getElementById(id).textContent);
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random()).replace(/-/g, "");
  function debounce(fn, ms) {
    let t;
    const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
    d.flush = (...a) => { clearTimeout(t); fn(...a); };
    return d;
  }
  function fmtTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  function fmtDate(iso) {
    if (!iso) return "";
    const d = new Date(iso.length <= 10 ? iso + "T12:00:00" : iso);
    return d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
  }
  function initials(name) {
    return (name || "?").split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  }

  // ---- toasts ---------------------------------------------------------------
  function toast(message, kind, opts) {
    opts = opts || {};
    const box = h("div", { class: "toast" + (kind ? " is-" + kind : ""), role: kind === "error" ? "alert" : "status" },
      h("div", { class: "grow" }, message),
      opts.action ? h("button", { class: "link-btn", type: "button", onclick: () => { opts.action.run(); box.remove(); } }, opts.action.label) : null,
      h("button", { class: "icon-btn sm", type: "button", "aria-label": "Dismiss", onclick: () => box.remove() }, icon("x", "sm")));
    $("#toasts").append(box);
    setTimeout(() => box.remove(), opts.ms || (kind === "error" ? 9000 : 4500));
    return box;
  }

  // ---- HTTP -------------------------------------------------------------------
  class HttpError extends Error {
    constructor(status, data) {
      super((data && data.error) || "Request failed (" + status + ")");
      this.status = status;
      this.data = data || {};
      this.retryable = status >= 500 || status === 0 || status === 408 || status === 429;
    }
  }
  async function api(method, url, body, opts) {
    opts = opts || {};
    let resp;
    try {
      const init = { method, headers: {}, cache: "no-store", keepalive: !!opts.keepalive };
      if (document.body && document.body.dataset.role === "player") init.headers["X-Ledger-As"] = "player"; // the player's screen acts as the player even in the DM's browser
      if (body instanceof FormData) init.body = body;
      else if (body !== undefined) { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(body); }
      resp = await fetch(url, init);
    } catch (e) {
      throw new HttpError(0, { error: "Can't reach the server. Is it still running?" });
    }
    let data = null;
    try { data = await resp.json(); } catch (e) { data = null; }
    if (!resp.ok) throw new HttpError(resp.status, data);
    return data;
  }

  // ---- save queue -------------------------------------------------------------
  const Save = {
    items: [],
    running: false,
    attempt: 0,
    timer: null,
    invalid: new Map(),   // key -> message
    conflicts: new Map(), // key -> message
    lastSaved: null,

    push(item) {
      // item: {key, run: async () => any}. Pending items with the same key coalesce.
      if (item.key && this.items.some((x, i) => x.key === item.key && !(i === 0 && this.running))) return;
      this.items.push(item);
      this.render();
      this.pump();
    },
    async pump() {
      if (this.running || !this.items.length) return;
      clearTimeout(this.timer);
      this.running = true;
      this.render();
      const item = this.items[0];
      try {
        const value = await item.run();
        this.items.shift();
        this.attempt = 0;
        this.lastSaved = new Date();
        // Follow-ups (like opening a page) run only once the queue no longer
        // counts this write as pending, so navigating away isn't blocked.
        if (item.done) { this.running = false; this.render(); try { item.done(value); } catch (e) { console.error(e); } }
      } catch (err) {
        if (err instanceof HttpError && err.retryable) {
          this.attempt += 1;
          const wait = [1, 2, 4, 8, 15, 30][Math.min(this.attempt - 1, 5)];
          this.retryAt = Date.now() + wait * 1000;
          this.lastError = err.message;
          this.running = false;
          this.render();
          this.timer = setTimeout(() => this.pump(), wait * 1000);
          this.tick();
          return;
        }
        // Not retryable: drop it; the item's own handler reports the problem.
        this.items.shift();
        this.attempt = 0;
        if (item.fail) item.fail(err);
        else toast(err.message, "error");
      }
      this.running = false;
      this.render();
      if (this.items.length) this.pump();
    },
    retryNow() { this.attempt = Math.max(0, this.attempt - 1); clearTimeout(this.timer); this.pump(); },
    tick() {
      clearInterval(this._tick);
      this._tick = setInterval(() => { if (!this.attempt) clearInterval(this._tick); this.render(); }, 1000);
    },
    busy() { return this.items.length > 0 || Binder.anyPending(); },
    render() {
      const el = $("#save-status");
      if (!el) return;
      const text = $(".save-text", el), retry = $(".save-retry", el);
      let state = "saved", msg = "All changes saved";
      if (this.attempt && this.items.length) {
        state = "error";
        const secs = Math.max(0, Math.ceil((this.retryAt - Date.now()) / 1000));
        msg = "Not saved — " + (this.lastError || "server unreachable") + (this.running ? " Retrying…" : " Retrying in " + secs + "s");
      } else if (this.conflicts.size) {
        state = "conflict"; msg = "Changed elsewhere — choose a version";
      } else if (this.invalid.size) {
        state = "invalid"; msg = "Not saved: " + Array.from(this.invalid.values())[0];
      } else if (this.items.length || Binder.anyPending()) {
        state = "saving"; msg = "Saving…";
      } else if (this.lastSaved) {
        msg = "All changes saved";
      }
      el.dataset.state = state;
      text.textContent = msg;
      el.title = msg;
      retry.hidden = state !== "error";
    },
  };
  window.addEventListener("beforeunload", (e) => {
    Binder.flushAll();
    if (Save.busy() || Save.invalid.size) { e.preventDefault(); e.returnValue = ""; }
  });
  window.addEventListener("online", () => Save.retryNow());

  // ---- binders: autosave for one record ------------------------------------
  /* A Binder owns a record's last *confirmed* server values (baseline) and
     the set of fields edited locally. Saving sends {field: {from: baseline,
     to: current}} so the server can refuse to overwrite a newer value. */
  const allBinders = new Set();
  class Binder {
    constructor(opts) {
      this.url = opts.url;
      this.model = opts.model;                 // live values the page edits
      this.baseline = JSON.parse(JSON.stringify(opts.model));
      this.pending = new Set();
      this.inflight = null;
      this.onSaved = opts.onSaved || (() => {});
      this.onRemote = opts.onRemote || (() => {});
      this.label = opts.label || ((f) => f.replace(/_/g, " "));
      this.extract = opts.extract || ((data) => data[Object.keys(data)[0]]);
      this.key = "binder:" + this.url;
      this.delay = opts.delay ?? 600;
      this.later = debounce(() => this.queue(), this.delay);
      this.inputs = new Map();
      allBinders.add(this);
    }
    static anyPending() { for (const b of allBinders) if (b.pending.size) return true; return false; }
    static flushAll() { for (const b of allBinders) if (b.pending.size) b.queue(); }

    set(field, value, immediate) {
      this.model[field] = value;
      if (JSON.stringify(value) === JSON.stringify(this.baseline[field])) this.pending.delete(field);
      else this.pending.add(field);
      Save.render();
      if (immediate) this.later.flush(); else this.later();
    }
    queue() {
      if (!this.pending.size) { Save.render(); return; }
      Save.push({ key: this.key, run: () => this.send() });
    }
    async send() {
      const fields = Array.from(this.pending).filter((f) => !Save.conflicts.has(this.key + ":" + f));
      if (!fields.length) return;
      const changes = {};
      const sent = {};
      for (const f of fields) {
        sent[f] = JSON.parse(JSON.stringify(this.model[f]));
        changes[f] = { from: this.baseline[f], to: sent[f] };
      }
      try {
        const data = await api("PATCH", this.url, { changes });
        const rec = this.extract(data);
        for (const f of fields) {
          this.baseline[f] = rec[f];
          Save.invalid.delete(this.key + ":" + f);
          this.mark(f, null);
          // Only clear "pending" if nothing new was typed while saving.
          if (JSON.stringify(this.model[f]) === JSON.stringify(sent[f])) {
            this.pending.delete(f);
            if (JSON.stringify(rec[f]) !== JSON.stringify(sent[f])) { this.model[f] = rec[f]; this.onRemote(f, rec[f]); }
          }
        }
        this.onSaved(rec, fields);
        if (this.pending.size) this.queue();
      } catch (err) {
        if (err.status === 409 && err.data.conflicts) {
          for (const [f, theirs] of Object.entries(err.data.conflicts)) this.conflict(f, theirs);
          // fields that did not conflict are retried on their own
          if (Array.from(this.pending).some((f) => !Save.conflicts.has(this.key + ":" + f))) this.queue();
          return;
        }
        if (err.status === 400) {
          const bad = fields.length === 1 ? fields[0] : guessField(err.message, fields);
          Save.invalid.set(this.key + ":" + bad, err.message);
          this.mark(bad, err.message);
          this.pending.delete(bad);
          for (const f of fields) if (f !== bad && this.pending.has(f)) { setTimeout(() => this.queue(), 0); break; }
          Save.render();
          return;
        }
        throw err;
      }
    }
    conflict(field, theirs) {
      const ckey = this.key + ":" + field;
      if (Save.conflicts.has(ckey)) return;
      const show = (v) => (v === null || v === undefined || v === "" ? "empty" : typeof v === "object" ? "a different version" : "“" + String(v).slice(0, 60) + "”");
      const box = h("div", { class: "conflict", role: "alert" },
        h("div", null, h("b", null, cap(this.label(field))), " was changed somewhere else (now ", show(theirs), "). Your version is ", show(this.model[field]), "."),
        h("div", { class: "row" },
          h("button", { class: "btn btn-sm", type: "button", onclick: () => { resolve(false); } }, "Use the other version"),
          h("button", { class: "btn btn-sm btn-primary", type: "button", onclick: () => { resolve(true); } }, "Keep mine")));
      const resolve = (keepMine) => {
        box.remove();
        Save.conflicts.delete(ckey);
        this.baseline[field] = theirs;
        if (keepMine) { this.pending.add(field); this.queue(); }
        else { this.model[field] = theirs; this.pending.delete(field); this.onRemote(field, theirs); }
        Save.render();
      };
      Save.conflicts.set(ckey, field);
      $("#conflicts").append(box);
      Save.render();
    }
    mark(field, message) {
      const el = this.inputs.get(field);
      if (!el) return;
      if (message) { el.setAttribute("aria-invalid", "true"); el.title = message; }
      else { el.removeAttribute("aria-invalid"); el.removeAttribute("title"); }
    }
    /* Merge a fresher server copy (from polling) without touching fields the
       user is editing or has not saved yet. */
    refresh(rec) {
      for (const [f, v] of Object.entries(rec)) {
        if (!(f in this.baseline)) continue;
        if (this.pending.has(f) || Save.conflicts.has(this.key + ":" + f)) continue;
        const el = this.inputs.get(f);
        if (el && document.activeElement === el) continue;
        if (JSON.stringify(v) !== JSON.stringify(this.baseline[f])) {
          this.baseline[f] = v;
          this.model[f] = JSON.parse(JSON.stringify(v));
          this.onRemote(f, v);
          if (el && el.classList && el.classList.contains("wrap-input")) requestAnimationFrame(() => grow(el));
        }
      }
    }
    /* Wire a plain input/select/textarea/checkbox to a scalar field. */
    bind(el, field, opts) {
      opts = opts || {};
      const kind = el.type === "checkbox" ? "bool" : (el.type === "number" || opts.int) ? "int" : "text";
      this.inputs.set(field, el);
      const write = (v) => {
        if (kind === "bool") el.checked = !!v; else el.value = v === null || v === undefined ? "" : v;
        if (el.classList && el.classList.contains("wrap-input")) requestAnimationFrame(() => grow(el));
      };
      write(this.model[field]);
      const read = () => {
        if (kind === "bool") return el.checked;
        if (kind === "int") {
          const t = el.value.trim();
          if (t === "") return opts.nullable ? null : el.value;
          const n = Number(t);
          return Number.isInteger(n) ? n : t;
        }
        return el.value;
      };
      const onInput = () => {
        if (Save.invalid.has(this.key + ":" + field)) { Save.invalid.delete(this.key + ":" + field); this.mark(field, null); }
        this.set(field, read());
        if (opts.onInput) opts.onInput(read());
      };
      el.addEventListener(kind === "bool" || el.tagName === "SELECT" ? "change" : "input", onInput);
      el.addEventListener("blur", () => { if (this.pending.has(field)) this.later.flush(); });
      el._write = write;
      return el;
    }
  }
  function guessField(msg, fields) {
    const m = String(msg).toLowerCase();
    return fields.find((f) => m.startsWith(f.toLowerCase())) || fields.find((f) => m.includes(f.replace(/_/g, " "))) || fields[0];
  }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  // Run an action through the queue (combat buttons, creating records...).
  // op_id makes a retried request safe if the first one actually succeeded.
  function act(method, url, body, onOk, opts) {
    opts = opts || {};
    body = Object.assign({ op_id: uid() }, body || {});
    return new Promise((resolve) => {
      Save.push({
        run: () => api(method, url, body),
        done: (d) => { if (onOk) onOk(d); resolve(d); },
        fail: (err) => { if (opts.onError) opts.onError(err); else toast(err.message, "error"); resolve(null); },
      });
    });
  }

  // Resolves once everything typed so far has been saved (or has stopped trying).
  function settled() {
    return new Promise((resolve) => { const t = Date.now(); (function look() { if ((!Save.items.length && !Save.running) || Date.now() - t > 5000) resolve(); else setTimeout(look, 40); })(); });
  }

  // Two-step destructive buttons: first click arms, second confirms.
  function armed(btn, run, label) {
    let t;
    const original = btn.innerHTML;
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      if (btn.classList.contains("is-armed")) { clearTimeout(t); btn.classList.remove("is-armed"); btn.innerHTML = original; run(); return; }
      btn.classList.add("is-armed");
      btn.textContent = label || "Click again to confirm";
      t = setTimeout(() => { btn.classList.remove("is-armed"); btn.innerHTML = original; }, 3500);
    });
  }

  /* A button on a screen that redraws itself: first tap arms, second confirms. The first tap is kept
     out here, not on the button, because a live update can rebuild the button between the two taps. */
  const tapped = { key: null, timer: null, live: {} };
  function twoTapBtn(key, attrs, idle, armedText, run) {
    const paint = (el, on) => {
      if (!el) return;
      el.classList.toggle("is-armed", on);
      if (on) el.textContent = armedText; else el.replaceChildren(...el._idle());
    };
    const btn = h("button", Object.assign({ type: "button" }, attrs, { onclick: () => {
      clearTimeout(tapped.timer);
      const was = tapped.key;
      tapped.key = null;
      if (was === key) { paint(tapped.live[key], false); run(); return; }
      if (was) paint(tapped.live[was], false);
      tapped.key = key;
      paint(tapped.live[key], true);
      tapped.timer = setTimeout(() => { tapped.key = null; paint(tapped.live[key], false); }, 4000);
    } }), idle());
    btn._idle = idle;
    if (tapped.key === key) { btn.classList.add("is-armed"); btn.textContent = armedText; }
    tapped.live[key] = btn;
    return btn;
  }

  // ---- page chrome --------------------------------------------------------------
  document.addEventListener("DOMContentLoaded", () => {
    const retry = $("#save-status .save-retry");
    if (retry) retry.addEventListener("click", () => Save.retryNow());
    const tt = $("#theme-toggle");
    if (tt) tt.addEventListener("click", () => {
      const root = document.documentElement;
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      root.dataset.theme = next;
      tt.setAttribute("aria-label", "Switch to " + (next === "dark" ? "light" : "dark") + " mode");
      Save.push({ key: "theme", run: () => api("PATCH", "/api/settings", { theme: next }) });
    });
    $$("[data-activate]").forEach((b) => b.addEventListener("click", async () => {
      try { await api("POST", "/api/campaigns/" + b.dataset.activate + "/activate"); location.href = "/"; }
      catch (e) { toast(e.message, "error"); }
    }));
    document.addEventListener("click", (e) => {
      $$("details[data-menu][open]").forEach((d) => { if (!d.contains(e.target)) d.removeAttribute("open"); });
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") $$("details[data-menu][open]").forEach((d) => d.removeAttribute("open"));
    });
    Save.render();
    watchForUpdates();
  });

  // a boss in the fight, as the DM's screens hand it to the boss bar
  const dmBoss = (c) => ({ id: c.id, name: c.name, frac: c.max_hp ? Math.max(0, c.hp) / c.max_hp : 0, text: "", phase: c.boss.phase, portrait: c.portrait,
    tagline: c.boss.tagline || "", fresh: c.hp >= c.max_hp, down: c.hp <= 0 || ["dead", "defeated"].includes(c.status), loot: c.boss.has_loot });
  /* A boss's big moments, once on each screen: its entrance (the first time this screen sees it in
     a running fight, still untouched) and its defeat (when this screen sees it go down). The DM's
     screen also sends its loot then (the server sends it only once). */
  const bossSeen = new Map(); // id -> was it standing, on this page
  const once = (key) => { try { if (localStorage.getItem(key)) return false; localStorage.setItem(key, "1"); } catch (e) { /* still show it */ } return true; };
  function bossMoment(b, kind) {
    if (window.FX && !FX.prefs.effects) return;
    const old = document.querySelector(".boss-moment"); if (old) old.remove();
    const el = h("div", { class: "boss-moment is-" + kind, role: "status", onclick: () => el.remove() },
      h("div", { class: "bm-card" },
        b.portrait ? h("img", { class: "bm-pic", src: "/api/uploads/" + b.portrait, alt: "" }) : h("div", { class: "bm-pic bm-crown" }, icon("crown")),
        h("div", { class: "bm-kicker" }, kind === "intro" ? "A boss appears" : "Victory"),
        h("div", { class: "bm-name" }, b.name),
        kind === "intro" ? (b.tagline ? h("div", { class: "bm-tag" }, b.tagline) : null) : h("div", { class: "bm-tag" }, "Defeated!")));
    document.body.append(el);
    if (window.FX) FX.sound(kind === "intro" ? "bossintro" : "victory");
    if (kind === "down" && window.FX) FX.burst(el.querySelector(".bm-card"), "crit", 60);
    setTimeout(() => { el.classList.add("is-out"); setTimeout(() => el.remove(), 500); }, kind === "intro" ? 4200 : 3800);
  }
  function bossMoments(items) {
    for (const b of items) {
      const was = bossSeen.get(b.id);
      bossSeen.set(b.id, !b.down);
      if (!b.down && b.fresh && once("boss-intro-" + b.id)) bossMoment(b, "intro");
      if (b.down && was === true && once("boss-down-" + b.id)) bossMoment(b, "down");
      if (b.down && b.loot && once("boss-loot-" + b.id)) api("POST", "/api/combatants/" + b.id + "/loot", {}).catch(() => {
        try { localStorage.removeItem("boss-loot-" + b.id); } catch (e) { /* ignore */ } });
    }
  }
  /* The boss bar: across the top of the page while a boss is in the fight. items: [{id, name,
     frac (0-1), text (written on it; empty, so nobody sees its HP), phase, portrait, tagline,
     fresh (untouched), down, loot (DM: it has loot to send)}]. Down bosses aren't drawn, but
     their defeat is shown. Phase 2 gets a banner the first time each screen sees it. */
  function bossBar(all) {
    bossMoments(all || []);
    const items = (all || []).filter((b) => !b.down);
    let bar = document.getElementById("boss-bar");
    if (!items || !items.length) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = h("div", { id: "boss-bar", class: "boss-bar", role: "status", "aria-label": "Boss" });
      const main = document.querySelector("main") || document.body;
      main.prepend(bar);
    }
    bar.replaceChildren(...items.map((b) => h("div", { class: "boss-row" + (b.phase === 2 ? " is-phase2" : "") + (b.frac <= 0 ? " is-down" : "") },
      b.portrait ? h("img", { class: "boss-pic", src: "/api/uploads/" + b.portrait + "?w=96", alt: "" }) : h("span", { class: "boss-crown" }, icon("crown", "sm")),
      h("div", { class: "boss-main" },
        h("div", { class: "boss-name" }, h("b", null, b.name), b.phase === 2 ? h("span", { class: "tag is-bad" }, "Phase 2") : null, b.text ? h("span", { class: "boss-num" }, b.text) : null),
        h("div", { class: "boss-track" }, h("div", { class: "boss-fill", style: "width:" + Math.max(0, Math.min(100, Math.round((b.frac || 0) * 100))) + "%" }))))));
    items.forEach((b) => {
      if (b.phase !== 2) return;
      const key = "boss-phase2-" + b.id;
      let seen = false;
      try { seen = sessionStorage.getItem(key) === "1"; sessionStorage.setItem(key, "1"); } catch (e) { /* ignore */ }
      if (seen || !window.FX) return;
      const scene = phase2Scene(b.name);
      if (scene) scene(b);
      else { FX.banner("Phase 2!", b.name + " grows stronger", "crit"); FX.sound && FX.sound("crit"); }
    });
  }
  /* A boss's own phase 2 moment, instead of the plain banner: Steven Voss drives his shard of the
     Hollow Star into his chest and grows steel wings (effects.js FX.starHeart); the Director's mask
     shatters and the chimera grafts tear out (FX.finalGraft). null = the banner. */
  function phase2Scene(name) {
    if (!window.FX || !FX.starHeart) return null;
    if (/^\s*steven\s+voss\b/i.test(String(name || ""))) return (b) => FX.starHeart({ name: "Steven Voss", portrait: b.portrait });
    if (/^\s*the\s+director\b/i.test(String(name || "")) && FX.finalGraft) return (b) => FX.finalGraft({ name: "The Director", portrait: b.portrait });
    return null;
  }

  /* Instant updates: one connection per page (server-sent events). on(fn) runs fn the moment
     anything changes anywhere; recent() says whether the connection is up, so the pages' regular
     checks can slow down to a fallback (they keep going in case it drops). */
  const live = { es: null, up: false, fns: [], t: null };
  function liveStart() {
    if (live.es || !window.EventSource) return;
    try { live.es = new EventSource("/api/play/events"); } catch (e) { return; }
    let everOpen = false;
    live.es.onopen = () => {
      live.up = true;
      // reconnected (wi-fi blip, locked phone): catch up on whatever happened during the gap
      if (everOpen) live.fns.forEach((fn) => { try { fn(); } catch (e) { /* one page part failing mustn't stop the rest */ } });
      everOpen = true;
    };
    live.es.onerror = () => { live.up = false; }; // the browser reconnects by itself
    live.es.addEventListener("change", () => {
      live.up = true;
      clearTimeout(live.t);
      live.t = setTimeout(() => live.fns.forEach((fn) => { try { fn(); } catch (e) { /* one page part failing mustn't stop the rest */ } }), 40);
    });
  }
  const Live = {
    on(fn) { live.fns.push(fn); liveStart(); },
    get connected() { return live.up; },
    // a regular check can skip itself while the connection is up, but still runs every `every` ms
    due(state, every) { const now = Date.now(); if (live.up && now - (state.last || 0) < (every || 10000)) return false; state.last = now; return true; },
  };

  /* A button is being pressed: hold any redraw until the finger lifts. If the button were rebuilt
     between press and release, the browser wouldn't count it as a tap and the tap would be lost. */
  const press = { down: false, wait: null, safety: null };
  function pressEnd() {
    if (!press.down) return;
    press.down = false;
    clearTimeout(press.safety);
    const fn = press.wait;
    press.wait = null;
    if (fn) setTimeout(() => whenUp(fn), 60); // the tap's own click comes first
  }
  function whenUp(fn) {
    if (press.down) press.wait = fn; else fn();
  }
  document.addEventListener("pointerdown", (e) => {
    if (!(e.target.closest && e.target.closest("button, a, summary, label, [role=button]"))) return;
    if (e.target.closest("[data-free-press]")) return; // fixed buttons that are never rebuilt (the walking pad): the map keeps updating while held
    press.down = true;
    clearTimeout(press.safety);
    press.safety = setTimeout(pressEnd, 1000); // a held finger doesn't freeze the screen
  }, true);
  window.addEventListener("pointerup", pressEnd, true);
  window.addEventListener("pointercancel", pressEnd, true);

  /* After an update (the server restarted), every open page reloads itself onto the new version:
     players don't have to refresh. It waits while someone is typing, something is still saving,
     or the page says it's busy (aiming a spell, rolling). */
  function watchForUpdates() {
    let build = null, waiting = false;
    const busy = () => {
      const a = document.activeElement;
      return (a && (a.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(a.tagName)))
        || Save.items.length || Save.running || Binder.anyPending() || (window.appBusy && window.appBusy());
    };
    const check = async () => {
      try {
        const r = await fetch("/api/join/build", { cache: "no-store", credentials: "same-origin" });
        if (!r.ok) return;
        const d = await r.json();
        if (build === null) { build = d.build; return; }
        if (d.build !== build) waiting = true;
      } catch (e) { return; /* the server is restarting: try again next time */ }
      if (waiting && !busy()) {
        waiting = false;
        toast("Updated to the newest version — reloading…", "ok");
        setTimeout(() => location.reload(), 1200);
      }
    };
    check();
    setInterval(check, 8000);
  }

  /* ---- reactions, and what's left this turn ------------------------------------------------
     turnStrip: "2 of 2 actions · 30 of 30 ft to move · Reaction ready", big and plain, for whoever's
     turn it is (the pips fill in as actions are used). c: { actions, move, reaction } from the server. */
  function turnStrip(c, opts) {
    opts = opts || {};
    const a = c && c.actions, mv = c && c.move, r = c && c.reaction;
    if (!a && !mv && !r) return null;
    const items = [];
    if (a) {
      const pips = h("span", { class: "ts-pips", "aria-hidden": "true" },
        Array.from({ length: Math.max(a.limit, a.used || 0, 1) }, (_, i) => h("span", { class: "ts-pip" + (i < a.left ? " on" : "") })));
      items.push(h("span", { class: "ts-item ts-acts" + (a.left ? "" : " is-out") }, pips,
        h("span", null, a.left ? h("b", null, a.left + " of " + a.limit) : h("b", null, "No"), a.left ? (a.limit === 1 ? " action left" : " actions left") : " actions left"),
        a.extra ? h("small", null, " (+" + a.extra + " surge)") : null, a.lost ? h("small", null, " (−" + a.lost + " shaken)") : null));
    }
    if (mv && (opts.mine !== false)) {
      items.push(h("span", { class: "ts-item ts-move" + (mv.left ? "" : " is-out") }, icon("footprints", "sm"),
        mv.held ? h("span", null, h("b", null, "Can't move"), " (" + mv.held + ")")
          : h("span", null, h("b", null, mv.left + " of " + mv.budget + " ft"), " to move" + (!mv.left && !mv.dash ? " (Dash for more)" : mv.dash ? " (dashed)" : ""))));
    }
    if (r) {
      items.push(h("span", { class: "ts-item ts-react" + (r.ready ? "" : " is-out"), title: r.ready ? "One reaction a round: used off your turn (Parry, Deflect, Sentinel…). It comes back at the start of your turn." : "Used: " + (r.used || "") + ". It comes back at the start of the turn." },
        icon(r.ready ? "shield-check" : "shield-off", "sm"),
        h("span", null, h("b", null, r.ready ? "Reaction ready" : "Reaction used"), r.ready ? "" : (r.used ? " (" + r.used + ")" : "") + " — back next turn")));
    }
    return h("div", { class: "turn-strip" + (opts.big ? " is-big" : ""), role: "status" }, opts.title ? h("b", { class: "ts-title" }, opts.title) : null, items);
  }

  const REACT_ICON = { deflect: "shield", absorb: "flame", sentinel: "swords", redirect: "undo-2", burn: "shield-off" };
  /* What someone can do with their reaction right now, as buttons. run(kind, body) sends it and
     returns a promise of the response. who: "you" on a player's screen, otherwise their name. */
  function reactionBox(c, run, opts) {
    opts = opts || {};
    const r = c && c.reaction;
    if (!r) return null;
    const you = opts.you, name = you ? "You" : c.name, offers = r.offers || [];
    const out = offers.map((o) => {
      if (o.kind === "redirect") return h("div", { class: "react-box is-redirect" }, icon("undo-2", "sm"),
        h("span", { class: "grow" }, h("b", null, (you ? "You" : name) + " deflected it to 0!"), " Send the attack (" + o.amount + " damage) at an enemy within " + o.range + " ft:"),
        h("div", { class: "row", style: "gap:6px;flex-wrap:wrap" }, (o.targets || []).length ? o.targets.map((t) => h("button", { type: "button", class: "btn btn-sm btn-primary",
          onclick: () => go("redirect", { target: t.id }) }, icon("undo-2", "sm"), " " + t.name + (t.ft != null ? " (" + t.ft + " ft)" : "")))
          : h("span", { class: "faint" }, "No enemy close enough.")));
      const what = o.kind === "deflect" ? [h("b", null, (you ? "You were" : name + " was") + " hit for " + o.amount + (o.by_name ? " by " + o.by_name : "") + "."),
        " " + o.name + ": cut it by " + o.reduce + (o.redirect ? " — down to 0 and " + (you ? "you" : "they") + " can send it back." : ".")]
        : o.kind === "absorb" ? [h("b", null, (you ? "You were" : name + " was") + " hit for " + o.amount + (o.type ? " " + o.type : "") + "."),
          " " + o.name + ": +" + o.bonus + (o.type ? " " + o.type : "") + " damage on " + (you ? "your" : "their") + " next hit."]
        : o.kind === "sentinel" ? [h("b", null, o.vs_name + " attacked " + ((o.on || []).join(", ") || "someone") + (you ? " next to you!" : " next to " + name + "!")),
          " " + o.name + ": strike it with " + (o.attack || "a melee attack") + "."] : [o.name];
      const label = o.kind === "deflect" ? "Deflect!" : o.kind === "absorb" ? "Absorb" : o.kind === "sentinel" ? "Strike " + o.vs_name : o.name;
      return h("div", { class: "react-box is-" + o.kind }, icon(REACT_ICON[o.kind] || "shield", "sm"), h("span", { class: "grow" }, what),
        h("button", { type: "button", class: "btn btn-primary", onclick: () => go(o.kind, {}) }, label + " (reaction)"));
    });
    // any other reaction (an opportunity attack, a monster's parry): spend it by hand
    const burn = r.ready && opts.burn !== false && (opts.active !== false) ? twoTapBtn("burn:" + (c.id != null ? c.id : c.name), { class: "btn btn-sm btn-quiet react-burn",
      title: "Mark the reaction as used this round (for a reaction the app doesn't do by itself, like an opportunity attack)" },
      () => [icon("shield-off", "sm"), " Use reaction"], "Tap again: use the reaction", () => go("burn", { what: "a reaction" })) : null;
    const back = !r.ready && opts.giveBack ? h("button", { type: "button", class: "btn btn-sm btn-quiet", title: "A misclick? Give the reaction back", onclick: opts.giveBack },
      icon("undo-2", "sm"), " Give reaction back") : null;
    if (!out.length && !burn && !back) return null;
    return h("div", { class: "react-wrap" }, out, burn || back ? h("div", { class: "row", style: "gap:6px;margin-top:4px" }, burn, back) : null);

    function go(kind, body) {
      Promise.resolve(run(kind, body)).then((d) => reactionDone(d && d.reaction, c.name, you));
    }
  }
  // what a reaction did: a toast, a banner and a sound on this screen (the map shows it to everyone)
  function reactionDone(x, name, you) {
    if (!x) return;
    const fx = (title, sub, kind, sound) => { if (window.FX) { FX.banner(title, sub, kind); FX.sound(sound); } };
    if (x.kind === "deflect") {
      toast(x.name + ": cut by " + x.cut + " — " + (you ? "you take " : name + " takes ") + x.taken + " instead of " + x.amount + "." + (x.redirect ? " Pick who to send it at." : ""), "ok", { ms: 7000 });
      fx(x.taken ? "Deflected!" : "Deflected — 0 damage!", "−" + x.cut + " (" + x.expr + ")", "heal", "ac");
    } else if (x.kind === "absorb") {
      toast(x.name + ": +" + x.bonus + (x.type ? " " + x.type : "") + " damage on " + (you ? "your" : name + "'s") + " next hit.", "ok", { ms: 6000 });
      fx("Absorbed!", "+" + x.bonus + (x.type ? " " + x.type : "") + " on the next hit", "ac", "ac");
    } else if (x.kind === "sentinel") {
      const go = () => { toast(x.summary, "ok", { ms: 8000 }); fx("Sentinel!", x.attack + " on " + x.vs_name, "crit", "hit"); };
      if (window.Dice && Dice.showAll && x.rolls && x.rolls.length) Dice.showAll(x.rolls).then(go); else go();
    } else if (x.kind === "redirect") {
      toast((you ? "You send" : name + " sends") + " the attack at " + x.target + ": " + x.amount + " damage.", "ok", { ms: 6000 });
      fx("Sent back!", x.amount + " damage to " + x.target, "crit", "hit");
    } else if (x.kind === "burn") toast(x.text, "ok");
    else if (x.kind === "prime") { toast(x.text, "ok", { ms: 6000 }); fx(x.name + "!", "ready for the next hit", "ac", "ac"); }
    if (window.Dice && Dice.poll) Dice.poll();
  }
  // the DM's screens: a toast when someone can react to what just happened (like the Parry one)
  function offerReactions(state, before, run) {
    if (!state || !state.combatants) return;
    for (const c of state.combatants) {
      const was = before && before.find((x) => x.id === c.id);
      if (!was) continue;
      const old = new Set(((was.reaction || {}).offers || []).map((o) => o.kind + ":" + (o.vs || o.amount || "")));
      for (const o of ((c.reaction || {}).offers || [])) {
        if (old.has(o.kind + ":" + (o.vs || o.amount || "")) || o.kind === "redirect") continue;
        const text = o.kind === "sentinel" ? c.name + " can strike " + o.vs_name + " (Sentinel)" : c.name + " can use " + o.name + " on that hit";
        toast(text + "?", "ok", { ms: 12000, action: { label: o.name + " (reaction)", run: () => Promise.resolve(run(c, o.kind, {})).then((d) => reactionDone(d && d.reaction, c.name, false)) } });
      }
    }
  }
  // a combatant's reaction, used from the DM's screens
  const dmReact = (c, kind, body, done) => act("POST", "/api/combatants/" + c.id + "/react", Object.assign({ kind }, body || {}), (d) => { if (done) done(d); return d; },
    { onError: (e) => toast(e.message, "error") });

  /* ---- techniques (Yamato, app/yamato.py): one panel on the phone, the combat page and the map ----
     t: the server's techniques state {moves, clones, foes, weapon, dc, mirage}. opts.run(body) uses one
     (body: {index, targets, clones, rider}); opts.dm adds the knockback/slow pick and the Mirage spot check. */
  const techPick = new Map(); // key -> { open: index, targets: Set, clones: Set, rider: {} } (kept across redraws)
  const CLONE_WORD = { "uses up all": ["Uses up every clone", "is-bad"], "uses up one": ["Uses up 1 clone", "is-bad"],
    moves: ["Moves clones", "is-good"], joins: ["Clones join in (not used up)", ""], hides: ["Hides among clones", ""] };
  function techniques(t, opts) {
    if (!t || !t.moves || !t.moves.length) return null;
    opts = opts || {};
    const key = opts.key || "me";
    const st = techPick.get(key) || { open: null, targets: new Set(), clones: new Set(), rider: {} };
    techPick.set(key, st);
    const redraw = () => { const old = document.querySelector('[data-tech="' + key + '"]'); if (old) old.replaceWith(techniques(t, opts)); };
    const foes = t.foes || [], clones = t.clones || [];
    const go = (m, btn) => {
      const body = { index: m.index, targets: [...st.targets].filter((id) => foes.some((f) => f.id === id)),
        clones: [...st.clones].filter((id) => clones.some((k) => k.id === id)) };
      if (opts.dm && m.key === "phantom_blade") body.rider = st.rider;
      if (btn) btn.disabled = true;
      Promise.resolve(opts.run(body)).then((d) => {
        if (d && d.technique) {
          toast(d.technique.summary, "ok", { ms: 9000 });
          if (window.FX) { FX.banner(d.technique.name + "!", "", "crit"); FX.sound("crit"); }
          st.open = null; st.targets.clear(); st.clones.clear(); st.rider = {};
        }
        if (btn) btn.disabled = false;
      });
    };
    const card = (m) => {
      const open = st.open === m.index && m.ready;
      const [cw, ccls] = CLONE_WORD[m.clones] || [];
      const tags = [
        h("span", { class: "tag" }, icon("hourglass", "sm"), m.key === "clone_calling" ? " once a round" : " " + m.cooldown + "-turn cooldown"),
        h("span", { class: "tag" }, m.action ? "1 action" : "no action"),
        cw ? h("span", { class: "tag " + ccls }, cw) : null,
        m.stage === "on" ? h("span", { class: "tag is-good" }, "ON · Perception DC " + m.mirage_dc) : null,
        m.stage === "release" ? h("span", { class: "tag is-good" }, "Sheathed: ready to release") : null,
        m.recharging ? h("span", { class: "tag is-off" }, "recharging") : null];
      const pickFoes = open && m.targets !== "none" ? h("div", { class: "tech-pick" },
        h("div", { class: "lbl" }, m.targets === "one" ? "Who?" : "Who? (tap each one)"),
        foes.length ? foes.map((f) => h("button", { type: "button", class: "tag" + (st.targets.has(f.id) ? " is-good" : ""), style: "margin:2px;cursor:pointer",
          "aria-pressed": String(st.targets.has(f.id)), "data-foe": f.id,
          onclick: () => { if (st.targets.has(f.id)) st.targets.delete(f.id); else { if (m.targets === "one") st.targets.clear(); st.targets.add(f.id); } redraw(); } }, f.name))
          : h("span", { class: "faint" }, "No enemies showing."),
        opts.dm && m.key === "phantom_blade" ? [...st.targets].map((id) => { const f = foes.find((x) => x.id === id); return f ? h("label", { class: "field", style: "margin-top:4px" },
          h("span", null, f.name + " on a hit"), h("select", { onchange: (e) => { st.rider[id] = e.target.value; } },
            [["size", "By size (Medium: knock back · Large: slow · Huge: nothing)"], ["push", "Knock back 10 ft"], ["slow", "Slow (half speed)"], ["none", "Nothing (it resists)"]]
              .map(([v, l]) => h("option", { value: v, selected: (st.rider[id] || "size") === v }, l)))) : null; }) : null) : null;
      const pickClones = open && (m.pick_clone || m.key === "clone_calling") ? h("div", { class: "tech-pick" },
        h("div", { class: "lbl" }, m.pick_clone ? "Which clone charges? (it's used up)" : "Which clones? (none picked = all)"),
        clones.map((k) => h("button", { type: "button", class: "tag" + (st.clones.has(k.id) ? " is-good" : ""), style: "margin:2px;cursor:pointer",
          "aria-pressed": String(st.clones.has(k.id)), "data-clone": k.id,
          onclick: () => { if (st.clones.has(k.id)) st.clones.delete(k.id); else { if (m.pick_clone) st.clones.clear(); st.clones.add(k.id); } redraw(); } },
          k.name + " · " + k.hp + "/" + k.max_hp))) : null;
      const needs = m.targets === "none" ? false : !st.targets.size;
      const direct = m.targets === "none" && !m.pick_clone && m.key !== "clone_calling";
      if (m.ready && m.area && opts.aim) return h("div", { class: "tech-row spell-row does-damage", "data-key": m.key },
        h("div", { class: "sr-main" }, h("div", { class: "sr-name" }, h("b", null, m.name), ...tags), h("div", { class: "faint sr-what" }, m.info)),
        h("button", { type: "button", class: "btn btn-sm btn-primary", "data-aim": m.key, onclick: () => opts.aim(m) }, icon("swords", "sm"), " Aim it"));
      const btn = m.ready ? (open || direct
        ? h("button", { type: "button", class: "btn btn-sm btn-primary", "data-go": m.key, disabled: open && (needs || (m.pick_clone && !st.clones.size)),
          onclick: (e) => go(m, e.currentTarget) }, open && !direct ? "Go" : m.button)
        : h("button", { type: "button", class: "btn btn-sm", "data-open": m.key, onclick: () => { st.open = m.index; st.targets.clear(); st.clones.clear(); st.rider = {}; redraw(); } }, m.button))
        : h("span", { class: "faint", style: "font-size:.85rem" }, m.why);
      return h("div", { class: "tech-row spell-row does-" + (m.key === "clone_calling" || m.key === "mirage" ? "buff" : "damage"), "data-key": m.key },
        h("div", { class: "sr-main" },
          h("div", { class: "sr-name" }, h("b", null, m.name), ...tags),
          h("div", { class: "faint sr-what" }, m.info),
          pickFoes, pickClones,
          open ? h("button", { type: "button", class: "btn btn-sm btn-quiet", onclick: () => { st.open = null; redraw(); } }, "Cancel") : null),
        btn);
    };
    const mir = opts.dm && opts.spot && t.mirage ? h("div", { class: "tech-pick", style: "margin-top:6px" },
      h("div", { class: "lbl" }, "Mirage: an enemy tries to pick out the real one"),
      foes.map((f) => h("button", { type: "button", class: "tag", style: "margin:2px;cursor:pointer", onclick: () => opts.spot(f.id) }, f.name + " looks"))) : null;
    return h("div", { class: "hit-spells tech-box", "data-tech": key },
      h("div", { class: "lbl" }, "Techniques", h("span", { class: "faint", style: "text-transform:none;letter-spacing:0" },
        " · weapon " + signed(t.weapon.bonus) + " " + t.weapon.damage + " · DC " + t.dc + " · " + clones.length + " clone" + (clones.length === 1 ? "" : "s") + " out")),
      t.moves.map(card), mir);
  }

  /* ---- loot: what's in a chest, by rarity ----------------------------------------------------- */
  const RARITY = { common: ["Common", "#b9b4a8"], uncommon: ["Uncommon", "#5fc46a"], rare: ["Rare", "#4f9cf0"], epic: ["Epic", "#b06cf0"], legendary: ["Legendary", "#f0a43a"] };
  const CHEST_ICON = { supply: "backpack", military: "swords", medical: "heart-pulse", vault: "shield", experimental: "zap", legendary: "crown", drop: "backpack", papers: "scroll-text", abort: "key-round", escape: "footprints", breach: "circle-alert",
    shutter: "square", pipe: "droplet", cables: "zap", crates: "archive" };
  /* The hallway chase (app/chase.py): play the hunter's drop from the ceiling once per drop (on every page
     looking at that map: the DM's and the players'), and its creepy lines as it hunts. A page opened long
     after the drop doesn't replay it. */
  function chaseFx(c, mapId) {
    if (!c || !window.FX || !FX.hunterDrop) return;
    const key = "hunter-seen-" + mapId;
    let seen = {};
    try { seen = JSON.parse(sessionStorage.getItem(key) || "{}") || {}; } catch (e) { seen = {}; }
    const was = Object.assign({}, seen);
    if (c.dropped && c.drop_id && seen.drop !== c.drop_id) {
      seen.drop = c.drop_id;
      if (c.drop_fresh) { FX.hunterDrop({ line: c.say && c.say.text }); seen.say = c.say ? c.say.n : seen.say; }
    }
    if (c.say && seen.say !== c.say.n) {
      const fresh = seen.say !== undefined || was.drop !== undefined;
      seen.say = c.say.n;
      if (fresh && !document.querySelector(".fx-hunter")) FX.hunterSays(c.say.text);
    }
    if (seen.drop === undefined) seen.drop = c.drop_id || 0;
    if (JSON.stringify(seen) !== JSON.stringify(was)) { try { sessionStorage.setItem(key, JSON.stringify(seen)); } catch (e) { /* ignore */ } }
  }
  /** A list of items: name, rarity, how many, what it does; opts.take(item) / opts.remove(item) add buttons. */
  function lootList(items, opts) {
    opts = opts || {};
    if (!items || !items.length) return h("p", { class: "faint loot-empty" }, opts.empty || "Empty.");
    return h("ul", { class: "loot-list" }, items.map((it) => {
      const [rname, col] = RARITY[it.rarity] || RARITY.common;
      return h("li", { class: "loot-item rarity-" + (it.rarity || "common"), style: "--rarity:" + col },
        h("div", { class: "loot-top" },
          h("b", { class: "loot-name" }, it.name + (it.qty > 1 ? " ×" + it.qty : "")),
          h("span", { class: "rarity-tag" }, (it.magic ? "Magic · " : "") + rname),
          opts.take ? h("button", { type: "button", class: "btn btn-sm btn-primary", onclick: (e) => opts.take(it, e.currentTarget) }, "Take") : null,
          opts.remove ? h("button", { type: "button", class: "btn btn-sm btn-quiet", title: "Take it out of the chest", onclick: () => opts.remove(it) }, icon("x", "sm")) : null),
        it.desc ? h("p", { class: "loot-desc" }, it.desc + (it.weight ? " · " + it.weight + " lb" : "")) : null);
    }));
  }

  window.L = { techniques, RARITY, CHEST_ICON, chaseFx, lootList, h, icon, twoTapBtn, whenUp, pressing: () => press.down, grow, wrapUp, isHealing, attackLines, attackNotes, checkVerdict, monsterEditor, restoreOpen, ATTACK_HELP, SPELL_HELP, spellHelps, spellKind, spellWhat, spellLands, spellView, levelWord, duration, bookSpell, monsterSpells, copiedSpells, castPanel, castResult, castSpell, diceColors, live: Live, bossBar, dmBoss, phase2Scene, attackRows, attackRowParts: { rowFromLine, lineFromRow }, takeBack, parry, offerParry, turnStrip, reactionBox, reactionDone, offerReactions, dmReact, auraButton, KIND_WORD, KIND_ICON, wrapText, $, $$, signed, boot, uid, debounce, fmtTime, fmtDate, initials, toast, api, HttpError, Save, Binder, act, armed, settled };
})();
