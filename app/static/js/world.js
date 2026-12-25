/* The world database: the hub, a list for each kind of record, and a record's own page. */
(function () {
  "use strict";
  const { h, icon, $, $$, boot, Binder, act, api, toast, armed, fmtDate } = L;
  const { spec, view, kind, cid } = boot("boot-world");
  const K = spec.kinds, root = $("#world");
  const make = (k, extra, then) => act("POST", "/api/campaigns/" + cid + "/journal", Object.assign({ kind: k, title: k === "session" ? "" : "New " + K[k].one.toLowerCase(),
    status: (spec.statuses[k] || [""])[0] }, extra), then || ((d) => { location.href = "/world/" + d.entry.id + "?edit=1"; }));
  document.querySelectorAll("[data-make]").forEach((b) => b.addEventListener("click", () => make(b.dataset.make)));
  const pic = (e, cls) => (e.image ? h("img", { class: cls, src: "/api/uploads/" + e.image + "?w=160", alt: "", loading: "lazy" }) : h("span", { class: cls + " no-pic" }, icon((K[e.kind] || K.note).icon)));

  // ---- a list ------------------------------------------------------------------------
  if (view === "list") {
    const entries = boot("boot-entries");
    let q = "", status = "", tag = "";
    const tags = Array.from(new Set(entries.flatMap((e) => e.tags || []))).sort();
    const line = (e) => {
      const d = e.details || {};
      const list = (d.objectives || d.clues || d.prep || []).filter((x) => x.text);
      return [d.race, d.occupation, d.place_type, d.quest_type, d.item_type, d.rarity, d.world_date, e.kind === "session" && e.session_date ? fmtDate(e.session_date) : "",
        e.kind === "faction" && d.reputation ? "standing " + L.signed(d.reputation) : "", list.length ? list.filter((x) => x.done).length + "/" + list.length + " done" : ""].filter(Boolean).join(" · ");
    };
    const grid = h("div", { class: "w-grid" });
    const draw = () => {
      const words = q.toLowerCase().split(/\s+/).filter(Boolean);
      const shown = entries.filter((e) => (!status || e.status === status) && (!tag || (e.tags || []).includes(tag)) &&
        words.every((w) => (e.title + " " + e.body + " " + JSON.stringify(e.details) + " " + (e.tags || []).join(" ")).toLowerCase().includes(w)));
      grid.replaceChildren(...(shown.length ? shown.map((e) => h("a", { class: "w-card", href: "/world/" + e.id }, pic(e, "w-pic"),
        h("span", { class: "w-card-main" }, h("b", null, e.kind === "session" && e.session_number != null && !/^session\b/i.test(e.title) ? e.session_number + ". " + e.title : e.title || "Untitled"),
          h("span", { class: "faint" }, line(e)),
          h("span", { class: "w-marks" }, e.status ? h("span", { class: "w-status", "data-s": e.status }, e.status) : null, e.shared ? h("span", { class: "w-shared", title: "Players can see this" }, icon("users", "sm"), "shared") : null, e.pinned ? h("span", null, "pinned") : null)))) :
        [h("div", { class: "empty" }, h("h3", null, entries.length ? "Nothing matches" : "No " + K[kind].many.toLowerCase() + " yet"), entries.length ? "Try fewer words or another filter." : K[kind].about)]));
    };
    const st = Array.from(new Set((spec.statuses[kind] || []).concat(entries.map((e) => e.status).filter(Boolean))));
    root.append(h("div", { class: "w-filter" },
      h("input", { type: "search", placeholder: "Filter " + K[kind].many.toLowerCase(), "aria-label": "Filter", oninput: (e) => { q = e.target.value; draw(); } }),
      st.length ? h("select", { "aria-label": "Status", onchange: (e) => { status = e.target.value; draw(); } }, h("option", { value: "" }, "Any status"), st.map((s) => h("option", null, s))) : null,
      tags.length ? h("select", { "aria-label": "Tag", onchange: (e) => { tag = e.target.value; draw(); } }, h("option", { value: "" }, "Any tag"), tags.map((s) => h("option", null, s))) : null), grid);
    draw();
    return;
  }
  if (view !== "record") return;

  // ---- one record -----------------------------------------------------------------------
  let e = boot("boot-record"), names = boot("boot-names"), find = L.finder(names);
  let edit = new URLSearchParams(location.search).get("edit") === "1";
  const url = "/api/journal/" + e.id;
  const FIELDS = ["kind", "title", "status", "tags", "pinned", "body", "details", "player_text", "shared", "parent_id", "session_number", "session_date"];
  const b = new Binder({ url, model: Object.fromEntries(FIELDS.map((f) => [f, JSON.parse(JSON.stringify(e[f] === undefined ? null : e[f]))])),
    onSaved: (rec) => { FIELDS.forEach((f) => { if (!b.pending.has(f)) e[f] = rec[f]; }); }, onRemote: () => draw() });
  const m = b.model;
  let titled = e.title;
  const detail = (key, v, now) => { b.set("details", Object.assign({}, m.details, { [key]: v }), now); };
  const missing = (name) => {
    const box = $("#make-missing");
    box.replaceChildren(h("div", { class: "panel panel-pad row w-missing" }, h("span", null, "Nothing is called “", h("b", null, name), "” yet. Make it a"),
      ["npc", "location", "faction", "quest", "item", "lore"].map((k) => h("button", { type: "button", class: "btn btn-sm", onclick: () => make(k, { title: name }) }, icon(K[k].icon, "sm"), K[k].one)),
      h("button", { type: "button", class: "btn btn-sm btn-quiet", onclick: () => box.replaceChildren() }, "Never mind")));
    box.scrollIntoView({ block: "nearest" });
  };
  const show = (t) => L.rich(t, find, { missing });
  async function refresh() {
    try { const d = await api("GET", "/api/world/" + e.id); e.related = d.entry.related; e.parents = d.entry.parents; e.image = d.entry.image; b.refresh(d.entry); draw(); } catch (err) { toast(err.message, "error"); }
  }
  const area = (value, on, attrs) => {
    const t = h("textarea", Object.assign({ class: "prose", rows: 3, value, oninput: (ev) => { on(ev.target.value); size(ev.target); } }, attrs));
    const size = (x) => { x.style.height = "auto"; x.style.height = Math.max(x.scrollHeight + 2, 64) + "px"; };
    requestAnimationFrame(() => size(t));
    t.addEventListener("blur", () => { if (b.pending.size) b.later.flush(); });
    return h("div", { class: "mention-box" }, L.mentions(t, () => names));
  };

  // tick-off lines: objectives, clues, scenes, secrets, things to prepare
  function lines(f) {
    const rows = (m.details[f.key] || []).slice();
    const canHide = f.players;
    const box = h("div", { class: "w-lines" });
    const save = (now) => detail(f.key, rows.map((r) => Object.assign({}, r)), now);
    const drawRows = (focus) => {
      box.replaceChildren(...rows.map((r, i) => {
        const tick = h("input", { type: "checkbox", checked: !!r.done, "aria-label": "Done: " + r.text, onchange: (ev) => { r.done = ev.target.checked; save(true); drawRows(); } });
        if (!edit) return h("div", { class: "w-line" + (r.done ? " is-done" : "") }, tick, h("div", { class: "grow" }, show(r.text)), r.hidden ? h("span", { class: "tag", title: "Players don't see this line" }, icon("eye-off", "sm"), "hidden") : null);
        const inp = h("input", { type: "text", value: r.text, "aria-label": f.label + " " + (i + 1), oninput: (ev) => { r.text = ev.target.value; save(); },
          onkeydown: (ev) => { if (ev.key === "Enter" && ev.target.getAttribute("aria-expanded") !== "true") { ev.preventDefault(); rows.splice(i + 1, 0, { text: "", done: false, hidden: false }); save(); drawRows(i + 1); } } });
        return h("div", { class: "w-line" }, tick, h("div", { class: "mention-box grow" }, L.mentions(inp, () => names)),
          canHide ? h("button", { type: "button", class: "icon-btn sm" + (r.hidden ? " is-on" : ""), "aria-pressed": String(!!r.hidden), title: r.hidden ? "Hidden from players (click to show)" : "Players see this once shared (click to hide)", onclick: () => { r.hidden = !r.hidden; save(true); drawRows(); } }, icon(r.hidden ? "eye-off" : "users", "sm")) : null,
          h("button", { type: "button", class: "icon-btn sm", title: "Move up", disabled: !i, onclick: () => { rows.splice(i - 1, 0, rows.splice(i, 1)[0]); save(true); drawRows(); } }, icon("chevron-up", "sm")),
          h("button", { type: "button", class: "icon-btn sm", title: "Remove", onclick: () => { rows.splice(i, 1); save(true); drawRows(); } }, icon("x", "sm")));
      }), edit ? h("button", { type: "button", class: "btn btn-sm btn-quiet", onclick: () => { rows.push({ text: "", done: false, hidden: false }); drawRows(rows.length - 1); } }, icon("plus", "sm"), " Add a line") : "");
      if (focus != null) { const x = box.querySelectorAll("input[type=text]")[focus]; if (x) x.focus(); }
    };
    drawRows();
    return box;
  }
  function field(f) {
    const v = m.details[f.key];
    const mark = f.secret ? h("span", { class: "w-secret", title: "Only you ever see this" }, icon("eye-off", "sm"), "DM only") : null;
    if (!edit) {
      if (f.type === "list" ? !(v || []).some((x) => x.text) : v == null || v === "") return null;
      const short = ["line", "choice", "suggest", "number"].includes(f.type);
      return short ? { short: h("div", { class: "w-fact" }, h("dt", null, f.label), h("dd", null, f.type === "number" && f.key === "reputation" ? L.signed(v) : show(String(v)))) } :
        { long: h("section", { class: "w-part" + (f.secret ? " is-secret" : "") }, h("h2", { class: "rule-head" }, f.label, mark), f.type === "list" ? lines(f) : show(v)) };
    }
    const lab = (el) => h("label", { class: "field" }, h("span", null, f.label, mark ? " (DM only)" : ""), el);
    if (f.type === "list") return { long: h("section", { class: "w-part" + (f.secret ? " is-secret" : "") }, h("h2", { class: "rule-head" }, f.label, mark), lines(f)) };
    if (f.type === "text") return { long: h("section", { class: "w-part" + (f.secret ? " is-secret" : "") }, h("h2", { class: "rule-head" }, f.label, mark), area(v || "", (x) => detail(f.key, x), { "aria-label": f.label })) };
    if (f.type === "choice") return { short: lab(h("select", { onchange: (ev) => detail(f.key, ev.target.value, true) }, h("option", { value: "" }, "—"), f.options.map((o) => h("option", { selected: o === v }, o)))) };
    const id = "sug-" + f.key;
    return { short: lab(h("span", null, h("input", { type: f.type === "number" ? "number" : "text", min: f.lo, max: f.hi, value: v == null ? "" : v, list: f.options ? id : null,
      oninput: (ev) => { const x = ev.target.value; if (f.type !== "number") return detail(f.key, x);
        const n = Number(x), bad = x !== "" && (!Number.isFinite(n) || n < f.lo || n > f.hi); ev.target.toggleAttribute("aria-invalid", false);
        if (bad) { ev.target.setAttribute("aria-invalid", "true"); return; } detail(f.key, x === "" ? null : n); } }),
      f.options ? h("datalist", { id }, f.options.map((o) => h("option", { value: o }))) : null)) };
  }

  // the picture, with pins on it (a map of a region with its towns, say)
  let pinning = false;
  function picture() {
    const file = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif", class: "sr-only", onchange: async (ev) => {
      if (!ev.target.files[0]) return;
      const fd = new FormData(); fd.append("file", ev.target.files[0]);
      try { const d = await api("POST", "/api/world/" + e.id + "/image", fd); e.image = d.entry.image; draw(); toast("Picture saved.", "ok"); } catch (err) { toast(err.message, "error"); }
    } });
    if (!e.image) return edit ? h("label", { class: "btn btn-sm w-addpic" }, icon("image", "sm"), " Add a picture", file) : null;
    const pins = m.details.pins || [];
    const wrap = h("div", { class: "w-map" + (pinning ? " is-pinning" : "") }, h("img", { src: "/api/uploads/" + e.image, alt: m.title }),
      pins.map((p, i) => {
        const to = names.find((n) => n.type === "entry" && n.id === p.entry);
        return h(to && !pinning ? "a" : "button", { class: "w-pin", type: to && !pinning ? null : "button", href: to && !pinning ? to.href : null, style: "left:" + p.x * 100 + "%;top:" + p.y * 100 + "%", title: p.label || (to ? to.name : "Pin"),
          onclick: pinning ? (ev) => { ev.stopPropagation(); detail("pins", pins.filter((_, j) => j !== i), true); draw(); } : null }, icon("map-pin", "sm"), h("span", null, p.label || (to ? to.name : "")));
      }));
    wrap.addEventListener("click", (ev) => {
      if (!pinning) return;
      const r = wrap.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width, y = (ev.clientY - r.top) / r.height;
      const v = $("#pin-to").value.trim(), to = names.find((n) => n.type === "entry" && n.name.toLowerCase() === v.toLowerCase());
      if (!v) { toast("First say what the pin is, in the box above the picture.", "error"); $("#pin-to").focus(); return; }
      detail("pins", pins.concat([{ x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)), entry: to ? to.id : null, label: to ? "" : v.slice(0, 120) }]), true);
      draw();
    });
    const tools = h("div", { class: "row w-pictools" }, h("button", { type: "button", class: "btn btn-sm" + (pinning ? " btn-primary" : " btn-quiet"), onclick: () => { pinning = !pinning; draw(); if (pinning) $("#pin-to").focus(); } }, icon("map-pin", "sm"), pinning ? " Done with pins" : pins.length ? " Change pins" : " Add pins"),
      edit ? h("label", { class: "btn btn-sm btn-quiet" }, icon("image", "sm"), " Change picture", file) : null,
      edit ? h("button", { type: "button", class: "btn btn-sm btn-quiet", onclick: () => act("DELETE", "/api/world/" + e.id + "/image", {}, () => { e.image = null; pinning = false; draw(); }) }, icon("x", "sm"), " Remove picture") : null);
    return h("div", null, pinning ? h("div", { class: "w-pinbar" }, h("input", { id: "pin-to", type: "text", list: "pin-names", placeholder: "A record's name, or a label", "aria-label": "What the pin is" }), h("datalist", { id: "pin-names" }, names.filter((n) => n.type === "entry" && n.id !== e.id).map((n) => h("option", { value: n.name }))),
      h("span", { class: "faint" }, "Then click the picture. Click a pin to take it off.")) : null, wrap, tools);
  }

  function links() {
    const groups = [["Links", e.related.filter((r) => r.how !== "mention")], ["Mentioned in", e.related.filter((r) => r.how === "mention")]];
    const unlink = (r) => act("POST", "/api/world/" + e.id + "/unlink", r.removable, (d) => { e.related = d.entry.related; draw(); });
    const label = h("input", { type: "text", list: "relations", placeholder: "how", "aria-label": "How they're related" });
    const to = h("input", { type: "text", list: "link-names", placeholder: "Name…", "aria-label": "Link to" });
    const KIND = { character: "character", creature: "creature", encounter: "fight", map: "map" };
    const opts = names.filter((n) => !(n.type === "entry" && n.id === e.id)).map((n) => ({ n, text: n.name + " (" + (n.type === "entry" ? (K[n.kind] || K.note).one : KIND[n.type]) + ")" }));
    const add = (ev) => {
      ev.preventDefault();
      const v = to.value.trim().toLowerCase();
      const hit = opts.find((o) => o.text.toLowerCase() === v) || opts.find((o) => o.n.name.toLowerCase() === v);
      if (!hit) { toast(v ? "Nothing is called “" + to.value.trim() + "”. Pick one from the list." : "Pick what to link.", "error"); to.focus(); return; }
      act("POST", "/api/world/" + e.id + "/link", { type: hit.n.type, id: hit.n.id, label: label.value.trim() }, (d) => { e.related = d.entry.related; draw(); });
    };
    return h("section", { class: "section" }, groups.map(([t, rs]) => rs.length ? [h("h2", { class: "rule-head" }, t, h("span", { class: "count" }, String(rs.length))), h("ul", { class: "w-links" }, rs.map((r) => h("li", null, pic({ image: r.image, kind: r.type === "entry" ? r.kind : "note" }, "w-mini"),
      h("span", { class: "grow" }, r.label ? h("span", { class: "faint" }, r.label + " ") : null, h("a", { href: r.href }, r.name), h("span", { class: "kind" }, " " + (r.type === "entry" ? (K[r.kind] || K.note).one : KIND[r.type] || r.type))),
      r.removable ? h("button", { type: "button", class: "icon-btn sm", title: "Remove this link", "aria-label": "Remove the link to " + r.name, onclick: () => unlink(r) }, icon("x", "sm")) : null)))] : null),
      groups[0][1].length ? null : h("h2", { class: "rule-head" }, "Links"),
      h("form", { class: "w-addlink", onsubmit: add }, label, to, h("button", { class: "btn btn-sm", type: "submit" }, icon("plus", "sm"), " Link"),
        h("datalist", { id: "relations" }, spec.relations.map((r) => h("option", { value: r }))), h("datalist", { id: "link-names" }, opts.map((o) => h("option", { value: o.text })))));
  }

  function sharing() {
    const on = !!m.shared;
    return h("section", { class: "section w-share" + (on ? " is-on" : "") }, h("h2", { class: "rule-head" }, "What players see"),
      h("label", { class: "check" }, h("input", { type: "checkbox", checked: on, onchange: (ev) => { b.set("shared", ev.target.checked, true); draw(); } }), "Shared with the players"),
      h("p", { class: "faint" }, on ? "They see the title, picture, the facts marked for players and the text below. Never your notes or secrets." : "Only you can see this record."),
      on || m.player_text ? (edit ? area(m.player_text || "", (x) => b.set("player_text", x), { "aria-label": "Text for the players", placeholder: "What the players know. Your notes above stay private." }) : m.player_text ? show(m.player_text) : h("p", { class: "faint" }, "No text for players yet. Use Edit to write some.")) : null,
      on ? h("a", { href: "/play/world#r" + e.id, target: "_blank" }, "See it as a player") : null);
  }

  function draw() {
    const at = window.scrollY;
    const k = K[m.kind] || K.note, fs = (spec.fields[m.kind] || []).map(field).filter(Boolean);
    const shorts = fs.filter((f) => f.short).map((f) => f.short), longs = fs.filter((f) => f.long).map((f) => f.long);
    const status = h("select", { "aria-label": "Status", onchange: (ev) => { b.set("status", ev.target.value, true); if (!edit) draw(); } }, Array.from(new Set(["", ...(spec.statuses[m.kind] || []), m.status || ""])).map((s) => h("option", { value: s, selected: s === (m.status || "") }, s || "No status")));
    const title = edit ? h("input", { class: "w-title", type: "text", value: m.title, maxlength: 300, "aria-label": "Title", oninput: (ev) => b.set("title", ev.target.value), onchange: () => {
      if (!m.title.trim()) { b.set("title", titled, true); draw(); toast("It needs a name.", "error"); return; }
      const was = titled; titled = m.title; b.later.flush();
      act("POST", "/api/world/" + e.id + "/renamed", { from: was }, (d) => { if (d.updated) toast("Also renamed in " + d.updated + " other record" + (d.updated === 1 ? "" : "s") + ".", "ok"); names = names.map((n) => (n.type === "entry" && n.id === e.id ? Object.assign({}, n, { name: m.title }) : n)); find = L.finder(names); });
    } }) : h("h1", null, m.title || "Untitled");
    const del = h("button", { type: "button", class: "btn btn-sm btn-quiet btn-danger" }, icon("trash-2", "sm"), " Delete");
    armed(del, () => act("DELETE", url, {}, () => { b.pending.clear(); location.href = "/world/kind/" + m.kind; }), "Delete for good? Click again");
    const parentSel = () => h("label", { class: "field" }, h("span", null, "Inside"), h("select", { onchange: (ev) => { b.set("parent_id", ev.target.value ? Number(ev.target.value) : null, true); setTimeout(refresh, 700); } }, h("option", { value: "" }, "Nothing"),
      names.filter((n) => n.type === "entry" && n.kind === m.kind && n.id !== e.id).map((n) => h("option", { value: n.id, selected: n.id === m.parent_id }, n.name))));
    root.replaceChildren(
      h("nav", { class: "w-crumbs", "aria-label": "Where this is" }, h("a", { href: "/world" }, "World"), h("a", { href: "/world/kind/" + m.kind }, k.many), e.parents.map((p) => h("a", { href: "/world/" + p.id }, p.title))),
      h("div", { class: "w-head" }, h("div", { class: "grow" }, h("div", { class: "kind" }, m.kind === "session" && m.session_number != null ? "Session " + m.session_number : k.one, m.session_date && !edit ? " · " + fmtDate(m.session_date) : ""), title),
        h("div", { class: "w-acts" }, status, h("button", { type: "button", class: "btn" + (edit ? " btn-primary" : ""), onclick: () => { b.later.flush(); edit = !edit; history.replaceState(null, "", "/world/" + e.id + (edit ? "?edit=1" : "")); draw(); } }, icon(edit ? "check" : "pencil", "sm"), edit ? " Done" : " Edit"))),
      h("div", { id: "make-missing" }),
      h("div", { class: "w-record" }, h("div", { class: "w-main" },
        edit ? h("div", { class: "w-shorts" }, m.kind === "session" ? [h("label", { class: "field" }, h("span", null, "Session no."), h("input", { type: "number", min: 0, value: m.session_number ?? "", oninput: (ev) => b.set("session_number", ev.target.value === "" ? null : Number(ev.target.value)) })),
          h("label", { class: "field" }, h("span", null, "Played on"), h("input", { type: "date", value: m.session_date || "", oninput: (ev) => b.set("session_date", ev.target.value) }))] : null, shorts, ["location", "faction", "lore"].includes(m.kind) ? parentSel() : null,
          h("label", { class: "field" }, h("span", null, "Tags"), h("input", { type: "text", value: (m.tags || []).join(", "), placeholder: "comma, separated", oninput: (ev) => b.set("tags", ev.target.value.split(",").map((t) => t.trim()).filter(Boolean)) })),
          h("label", { class: "check" }, h("input", { type: "checkbox", checked: !!m.pinned, onchange: (ev) => b.set("pinned", ev.target.checked, true) }), "Pinned"))
          : [shorts.length ? h("dl", { class: "w-facts" }, shorts) : null, (m.tags || []).length ? h("div", { class: "w-tags" }, m.tags.map((t) => h("span", { class: "tag" }, t))) : null],
        picture(),
        edit || (m.body || "").trim() ? h("section", { class: "w-part" }, h("h2", { class: "rule-head" }, m.kind === "session" ? "What happened" : m.kind === "npc" ? "Backstory & notes" : "Notes"),
          edit ? [area(m.body || "", (x) => b.set("body", x), { "aria-label": "Notes", id: "w-body", rows: 8, placeholder: "Write it down. Type [[ or @ to link a name." }), h("div", { class: "w-help" }, h("span", null, "# heading, - list, **bold**, *italic*, [[Name]] to link"),
            h("label", { class: "link-btn" }, "Add a picture here", h("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif", class: "sr-only", onchange: async (ev) => {
              if (!ev.target.files[0]) return; const fd = new FormData(); fd.append("file", ev.target.files[0]);
              try { const d = await api("POST", "/api/world/pictures", fd); const t = $("#w-body"), i = t.selectionStart; t.value = t.value.slice(0, i) + "\n![](" + d.name + ")\n" + t.value.slice(i); t.dispatchEvent(new Event("input")); } catch (err) { toast(err.message, "error"); } } })))] : show(m.body)) : null,
        longs,
        !edit && !longs.length && !(m.body || "").trim() ? h("div", { class: "empty" }, h("h3", null, "Nothing written yet"), h("button", { type: "button", class: "btn btn-sm", onclick: () => { edit = true; draw(); } }, icon("pencil", "sm"), " Fill it in")) : null),
      h("aside", { class: "w-side" }, links(), sharing(),
        h("div", { class: "w-foot" }, h("span", { class: "faint" }, "Edited " + fmtDate(e.updated_at)),
          h("button", { type: "button", class: "btn btn-sm btn-quiet", onclick: () => act("POST", "/api/world/" + e.id + "/duplicate", {}, (d) => { location.href = "/world/" + d.entry.id + "?edit=1"; }) }, icon("copy", "sm"), " Duplicate"), del))));
    window.scrollTo(0, at);
  }
  draw();
  if (edit && /^New /.test(m.title)) { const t = $(".w-title"); if (t) { t.focus(); t.select(); } }
})();
