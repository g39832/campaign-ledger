/* The encounter builder: monsters from the library, the heroes, and how hard it comes out. */
(function () {
  "use strict";
  const { h, icon, $, boot, api, act, toast, debounce } = L;
  const { cid, plan, creatures, characters } = boot("boot");
  const byId = new Map(creatures.map((c) => [c.id, c]));
  const mons = new Map(Object.entries((plan || {}).monsters || {}).map(([k, v]) => [Number(k), v]).filter(([k]) => byId.has(k)));
  const heroes = new Set(plan ? plan.characters : characters.filter((c) => c.kind === "pc").map((c) => c.id));
  const cr = (t) => { const m = /^(\d+)\/(\d+)$/.exec(t || ""); return m ? m[1] / m[2] : t === "" || t == null || isNaN(t) ? null : Number(t); };
  const add = (id, by) => { const c = byId.get(id), n = Math.max(0, Math.min(c.boss ? 1 : 50, (mons.get(id) || 0) + by)); if (n) mons.set(id, n); else mons.delete(id); drawMons(); };
  function drawLib() {
    const q = $("#m-q").value.trim().toLowerCase(), r = $("#m-cr").value.split("-").map(Number);
    const shown = creatures.filter((c) => (!q || (c.name + " " + c.creature_type).toLowerCase().includes(q)) && (r.length < 2 || (cr(c.cr) != null && cr(c.cr) >= r[0] && cr(c.cr) <= r[1])));
    $("#lib").replaceChildren(...(shown.length ? shown.map((c) => h("li", null, h("span", { class: "grow" }, h("b", null, c.name), h("span", { class: "faint" }, [c.cr ? "CR " + c.cr : "no CR", c.max_hp + " HP", "AC " + c.ac, c.creature_type].filter(Boolean).join(" · "))),
      h("button", { type: "button", class: "btn btn-sm", "aria-label": "Add " + c.name, onclick: () => add(c.id, 1) }, icon("plus", "sm"), " Add"))) : [h("li", { class: "faint" }, creatures.length ? "No match." : h("span", null, "Your library is empty. ", h("a", { href: "/creatures" }, "Add some from the Monster Book")))]));
  }
  const judge = debounce(async () => {
    try {
      const d = await api("POST", "/api/campaigns/" + cid + "/encounter-difficulty", { characters: [...heroes], monsters: [...mons].map(([id, n]) => ({ creature_id: id, count: n })) });
      $("#hard").replaceChildren(L.difficulty(d));
    } catch (e) { $("#hard").textContent = e.message; }
  }, 150);
  function drawMons() {
    $("#mons").replaceChildren(...(mons.size ? [...mons].map(([id, n]) => { const c = byId.get(id); return h("div", { class: "plan-mon" }, h("span", { class: "grow" }, h("b", null, c.name), " ", h("span", { class: "faint" }, c.cr ? "CR " + c.cr : "no CR")),
      h("button", { type: "button", class: "icon-btn sm", "aria-label": "One fewer " + c.name, onclick: () => add(id, -1) }, icon("minus", "sm")), h("span", { class: "num plan-n" }, n),
      h("button", { type: "button", class: "icon-btn sm", "aria-label": "One more " + c.name, disabled: c.boss, title: c.boss ? "A boss is only in a fight once" : null, onclick: () => add(id, 1) }, icon("plus", "sm"))); }) : [h("p", { class: "faint" }, "None yet. Add some from the list.")]),
    plan && plan.other.length ? h("p", { class: "faint" }, "Also in it, added by hand: " + plan.other.join(", ") + ". They stay, but don't count toward how hard it is here.") : "");
    judge();
  }
  $("#heroes").replaceChildren(...(characters.length ? characters.map((c) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: heroes.has(c.id), onchange: (e) => { if (e.target.checked) heroes.add(c.id); else heroes.delete(c.id); judge(); } }), c.name, h("span", { class: "faint" }, (c.kind === "npc" ? "NPC, " : "") + "level " + c.level))) : [h("p", { class: "faint" }, "No characters yet.")]));
  $("#m-q").addEventListener("input", drawLib); $("#m-cr").addEventListener("change", drawLib);
  function save(open) {
    const f = $("#plan");
    if (!f.reportValidity()) return;
    act("POST", "/api/campaigns/" + cid + "/encounters/build", { name: f.elements.name.value.trim(), location: f.elements.location.value.trim(), notes: f.elements.notes.value, encounter_id: plan ? plan.id : null,
      characters: [...heroes], monsters: [...mons].map(([id, n]) => ({ creature_id: id, count: n })) }, (d) => { toast("Saved.", "ok"); location.href = open ? "/combat/" + d.encounter.id : "/combat"; });
  }
  $("#plan").addEventListener("submit", (e) => { e.preventDefault(); save(false); });
  $("#save-open").addEventListener("click", () => save(true));
  drawLib(); drawMons();
})();
