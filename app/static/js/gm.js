/* The GM screen: the running fight, the party, the next session, notes, generators and rules on one page. */
(function () {
  "use strict";
  const { h, icon, $, $$, boot, api, act, toast, initials } = L;
  const { cid, fight, session, rules } = boot("boot");
  let party = boot("boot").party, names = [];
  const hp = (cur, max) => { const p = max ? Math.max(0, Math.min(100, Math.floor(cur / max * 100))) : 0; return h("span", { class: "hpbar", "data-level": cur <= 0 ? "dead" : p <= 25 ? "low" : p <= 50 ? "mid" : "high" }, h("span", { class: "hpbar-fill", style: "width:" + p + "%" })); };

  // ---- party -----------------------------------------------------------------------
  function drawParty() {
    const pcs = party.filter((c) => c.kind === "pc" && !c.archived);
    $("#gm-party").replaceChildren(...(pcs.length ? pcs.map((c) => h("div", { class: "gm-pc" },
      h("span", { class: "token" }, c.portrait ? h("img", { src: "/api/uploads/" + c.portrait + "?w=96", alt: "" }) : initials(c.name)),
      h("div", { class: "grow" }, h("div", { class: "gm-pc-top" }, h("a", { href: "/characters/" + c.id }, h("b", null, c.name)), h("span", { class: "num" }, c.current_hp + "/" + c.max_hp + (c.temp_hp ? " +" + c.temp_hp : ""))), hp(c.current_hp, c.max_hp),
        h("div", { class: "faint gm-stats" }, h("span", null, "AC " + c.ac), h("span", null, "Perception " + c.derived.passive_perception), h("span", null, "Insight " + c.derived.passive_insight), h("span", null, "Investigation " + c.derived.passive_investigation), c.derived.spell ? h("span", null, "Spell DC " + c.derived.spell.dc) : null),
        c.conditions.length || c.status !== "ok" ? h("div", null, c.status !== "ok" ? h("span", { class: "tag is-bad" }, c.status) : null, " ", c.conditions.filter((x) => !x.expired).map((x) => [h("span", { class: "tag" }, x.name), " "])) : null))) : [h("p", { class: "faint" }, "No heroes yet.")]));
  }
  // ---- the fight ----------------------------------------------------------------------
  function drawFight(s) {
    const box = $("#gm-fight");
    if (!s || s.encounter.status !== "active") {
      box.replaceChildren(h("h2", { class: "rule-head" }, "Combat"), h("p", { class: "faint" }, "No fight running."), h("div", { class: "row" }, h("a", { class: "btn btn-sm", href: "/combat" }, icon("swords", "sm"), " Fights"), h("a", { class: "btn btn-sm", href: "/encounters/plan" }, icon("plus", "sm"), " Plan one")));
      return;
    }
    const eid = s.encounter.id, step = (dir) => act("POST", "/api/encounters/" + eid + "/" + dir, {}, drawFight);
    box.replaceChildren(h("h2", { class: "rule-head" }, "Round " + s.encounter.round, h("a", { class: "tail", href: "/combat/" + eid }, "Open")), h("b", null, s.encounter.name),
      h("ol", { class: "gm-order" }, s.combatants.map((c) => h("li", { class: (c.id === s.encounter.current_id ? "is-turn" : "") + (["dead", "defeated", "fled"].includes(c.status) ? " is-out" : "") }, h("span", { class: "num" }, c.init_roll ?? "–"), h("span", { class: "grow" }, c.name), h("span", { class: "num" }, c.hp + "/" + c.max_hp)))),
      h("div", { class: "row" }, h("button", { type: "button", class: "btn btn-sm", onclick: () => step("prev") }, icon("skip-back", "sm"), " Prev"), h("button", { type: "button", class: "btn btn-sm btn-primary", onclick: () => step("next") }, icon("skip-forward", "sm"), " Next turn"), fight && fight.map_id ? h("a", { class: "btn btn-sm", href: "/map/" + fight.map_id }, icon("map", "sm"), " Map") : null));
  }
  async function sync() {
    if (document.hidden) return;
    try {
      const [p, f] = await Promise.all([api("GET", "/api/campaigns/" + cid + "/characters"), fight ? api("GET", "/api/encounters/" + fight.eid) : null]);
      party = p.characters; drawParty(); drawFight(f);
    } catch (e) { /* the next one tries again */ }
  }
  drawParty(); drawFight(null); if (fight) sync();
  L.live.on(sync); setInterval(sync, 15000);

  // ---- the session plan -------------------------------------------------------------------
  const find = () => L.finder(names);
  let details = null;
  function drawSession() {
    if (!session || !details) return;
    const part = (key, title) => { const rows = details[key] || []; return rows.some((r) => r.text) ? [h("h3", { class: "gm-h" }, title), h("div", null, rows.map((r, i) => r.text ? h("label", { class: "w-line" + (r.done ? " is-done" : "") }, h("input", { type: "checkbox", checked: !!r.done, onchange: (e) => {
      const next = Object.assign({}, details, { [key]: rows.map((x, j) => (j === i ? Object.assign({}, x, { done: e.target.checked }) : x)) });
      act("PATCH", "/api/journal/" + session.id, { changes: { details: { from: details, to: next } } }, (d) => { details = d.entry.details; drawSession(); }, { onError: async () => { toast("The plan was changed somewhere else, so it was loaded again.", "error"); await loadSession(); } });
    } }), h("div", { class: "grow" }, L.rich(r.text, find()))) : null))] : null; };
    const out = [part("scenes", "Scenes"), part("secrets", "Secrets & clues"), part("prep", "To prepare"), details.dialogue ? [h("h3", { class: "gm-h" }, "Lines worth saying"), L.rich(details.dialogue, find())] : null];
    $("#gm-session").replaceChildren(...(out.some(Boolean) ? out : [h("p", { class: "faint" }, "No scenes or secrets written yet. ", h("a", { href: "/world/" + session.id + "?edit=1" }, "Add some"))]));
  }
  async function loadSession() { if (session) { try { details = (await api("GET", "/api/journal/" + session.id)).entry.details; drawSession(); } catch (e) { toast(e.message, "error"); } } }
  api("GET", "/api/campaigns/" + cid + "/names").then((d) => { names = d.names; drawSession(); }).catch(() => { /* names just aren't links */ });
  loadSession();
  const plan = $("#gm-plan");
  if (plan) plan.addEventListener("click", () => act("POST", "/api/campaigns/" + cid + "/journal", { kind: "session", status: "planned" }, (d) => { location.href = "/world/" + d.entry.id + "?edit=1"; }));

  // ---- quick note ----------------------------------------------------------------------------
  const note = $("#gm-note");
  L.mentions(note, () => names);
  $("#gm-note-save").addEventListener("click", async () => {
    const text = note.value.trim();
    if (!text) { note.focus(); return; }
    const done = (where) => { note.value = ""; $("#gm-note-said").replaceChildren("Saved. ", h("a", { href: "/world/" + where }, "Open it")); };
    if (!session) { act("POST", "/api/campaigns/" + cid + "/journal", { kind: "note", title: text.split("\n")[0].replace(/[[\]]/g, "").slice(0, 80), body: text }, (d) => done(d.entry.id)); return; }
    try {
      const e = (await api("GET", "/api/journal/" + session.id)).entry;
      act("PATCH", "/api/journal/" + session.id, { changes: { body: { from: e.body, to: (e.body.trimEnd() ? e.body.trimEnd() + "\n\n" : "") + text } } }, () => done(session.id));
    } catch (e) { toast(e.message, "error"); }
  });

  // ---- generators -------------------------------------------------------------------------------
  const made = (title, text, record, href) => {
    const lines = text.split("\n");
    $("#gm-made").prepend(h("div", { class: "gm-card" }, h("div", { class: "faint" }, title), h("b", null, lines[0]), lines.slice(1).map((l) => h("div", null, l)),
      h("div", { class: "row" }, record ? h("button", { type: "button", class: "btn btn-sm", onclick: (ev) => { const btn = ev.currentTarget; btn.disabled = true; act("POST", "/api/campaigns/" + cid + "/journal", record, (d) => btn.replaceWith(h("a", { href: "/world/" + d.entry.id }, "Saved: open it")), { onError: (err) => { btn.disabled = false; toast(err.message, "error"); } }); } }, icon("plus", "sm"), " Keep it") : null, href ? h("a", { class: "btn btn-sm", href }, "Stat block") : null)));
    while ($("#gm-made").children.length > 6) $("#gm-made").lastChild.remove();
  };
  $$("[data-gen]").forEach((b) => b.addEventListener("click", async () => { try { const d = await api("POST", "/api/campaigns/" + cid + "/generate/" + b.dataset.gen, {}); made(b.textContent, d.text, d.record, d.href); } catch (e) { toast(e.message, "error"); } }));
  $$("[data-table]").forEach((b) => b.addEventListener("click", async () => { try { const d = await api("POST", "/api/tables/" + b.dataset.table + "/roll", {}); made(d.table, d.text, null); } catch (e) { toast(e.message, "error"); } }));

  // ---- rules ---------------------------------------------------------------------------------------
  const rq = $("#gm-rq");
  function drawRules() {
    const q = rq.value.trim().toLowerCase(), hit = rules.filter((r) => !q || r.name.toLowerCase().includes(q)).concat(q ? rules.filter((r) => !r.name.toLowerCase().includes(q) && r.text.toLowerCase().includes(q)) : []);
    const groups = Array.from(new Set(hit.map((r) => r.group)));
    $("#gm-rules").replaceChildren(...(hit.length ? groups.map((g) => h("details", { open: !!q }, h("summary", null, g), h("dl", null, hit.filter((r) => r.group === g).map((r) => [h("dt", null, r.name), h("dd", null, r.text)])))) : [h("p", { class: "faint" }, "No rule found.")]));
  }
  rq.addEventListener("input", drawRules);
  rq.value = new URLSearchParams(location.search).get("rule") || "";
  drawRules();
  if (rq.value) rq.scrollIntoView({ block: "center" });
})();
