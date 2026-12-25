/* Formatted text and mentions, shared by every page that shows writing.
   L.rich(text, find)  -> nodes. Headings (#), lists (-, 1.), quotes (>), **bold**, *italic*, pictures
                          ![what it shows](file) and [[Name]] mentions. Built as nodes, never as HTML.
   L.mentions(box, names) -> typing [[ or @ in the box offers names to link to. */
(function () {
  "use strict";
  const { h } = L;
  const PIC = /^!\[([^\]]*)\]\(([0-9a-f]{32}\.(?:png|jpg|webp|gif))\)$/;

  function finder(names) {
    const by = new Map();
    // people and places come before monsters and fights with the same name
    const order = { entry: 0, character: 0, map: 2, encounter: 3, creature: 1 };
    (names || []).slice().sort((a, b) => order[a.type] - order[b.type]).forEach((n) => { const k = n.name.trim().toLowerCase(); if (!by.has(k)) by.set(k, n); });
    return (name) => by.get(name.trim().toLowerCase());
  }
  function inline(text, find, opts) {
    const out = [];
    const re = /\[\[([^[\]|\n]+)(?:\|([^[\]\n]+))?\]\]|\*\*([^*\n]+)\*\*|\*([^*\s][^*\n]*)\*/g;
    let at = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > at) out.push(text.slice(at, m.index));
      if (m[1]) {
        const hit = find && find(m[1]);
        const words = m[2] || m[1];
        out.push(hit ? h("a", { class: "mention", href: hit.href, onclick: hit.onclick || null }, words)
          : opts.missing ? h("button", { type: "button", class: "mention is-missing", title: "Nothing is called “" + m[1] + "” yet. Click to make it.", onclick: () => opts.missing(m[1]) }, words) : words);
      } else if (m[3]) out.push(h("b", null, inline(m[3], find, opts)));
      else out.push(h("i", null, inline(m[4], find, opts)));
      at = re.lastIndex;
    }
    if (at < text.length) out.push(text.slice(at));
    return out;
  }
  function rich(text, find, opts) {
    opts = opts || {};
    const box = h("div", { class: "rich" });
    let list = null, para = null;
    const end = () => { list = null; para = null; };
    String(text || "").replace(/\r/g, "").split("\n").forEach((line) => {
      const t = line.trim();
      let m;
      if (!t) return end();
      if ((m = PIC.exec(t))) { end(); box.append(h("figure", null, h("img", { src: "/api/uploads/" + m[2], alt: m[1], loading: "lazy" }), m[1] ? h("figcaption", null, m[1]) : null)); return; }
      if ((m = /^(#{1,3})\s+(.+)$/.exec(t))) { end(); box.append(h("h" + (m[1].length + 2), null, inline(m[2], find, opts))); return; }
      if ((m = /^>\s?(.*)$/.exec(t))) { end(); box.append(h("blockquote", null, inline(m[1], find, opts))); return; }
      if ((m = /^(?:[-*]|(\d+)[.)])\s+(.+)$/.exec(t))) {
        const tag = m[1] ? "OL" : "UL";
        if (!list || list.tagName !== tag) { end(); list = h(tag.toLowerCase(), m[1] ? { start: m[1] } : null); box.append(list); }
        list.append(h("li", null, inline(m[2], find, opts)));
        return;
      }
      list = null;
      if (para) para.append(h("br"), ...inline(t, find, opts).map((x) => (typeof x === "string" ? document.createTextNode(x) : x)));
      else { para = h("p", null, inline(t, find, opts)); box.append(para); }
    });
    return box;
  }

  function mentions(box, getNames) {
    let pop = null, items = [], on = 0, from = 0;
    const close = () => { if (pop) { pop.remove(); pop = null; box.removeAttribute("aria-expanded"); } };
    const pick = (n) => {
      const v = box.value, caret = box.selectionStart;
      const after = v.slice(caret).replace(/^\]\]/, "");
      const put = "[[" + n.name + "]]";
      box.value = v.slice(0, from) + put + after;
      box.selectionStart = box.selectionEnd = from + put.length;
      close();
      box.dispatchEvent(new Event("input", { bubbles: true }));
      box.focus();
    };
    const draw = () => {
      pop.replaceChildren(...items.map((n, i) => h("button", { type: "button", class: i === on ? "is-on" : "", onmousedown: (e) => { e.preventDefault(); pick(n); } },
        h("span", null, n.name), h("span", { class: "faint" }, n.kind === "npc" ? "NPC" : n.kind))));
    };
    box.addEventListener("input", () => {
      const upto = box.value.slice(0, box.selectionStart);
      const m = /\[\[([^[\]|\n]{0,60})$/.exec(upto) || /(?:^|[\s(])@([^\s@[\]][^@[\]\n]{0,40})$/.exec(upto);
      if (!m) return close();
      const q = m[1].trim().toLowerCase();
      from = upto.length - m[1].length - (upto.slice(0, upto.length - m[1].length).endsWith("[[") ? 2 : 1);
      const seen = new Set();
      items = (getNames() || []).filter((n) => { const k = n.name.toLowerCase(); if (!k.includes(q) || seen.has(k) || /[[\]|]/.test(k)) return false; seen.add(k); return true; })
        .sort((a, b) => (b.name.toLowerCase().startsWith(q) - a.name.toLowerCase().startsWith(q)) || a.name.length - b.name.length).slice(0, 8);
      if (!items.length) return close();
      on = 0;
      if (!pop) { pop = h("div", { class: "mention-pop", role: "listbox" }); box.after(pop); box.setAttribute("aria-expanded", "true"); }
      draw();
    });
    box.addEventListener("keydown", (e) => {
      if (!pop) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); on = (on + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length; draw(); }
      else if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pick(items[on]); }
      else if (e.key === "Escape") { e.stopPropagation(); close(); }
    });
    box.addEventListener("blur", () => setTimeout(close, 120));
    return box;
  }
  Object.assign(L, { rich, finder, mentions });
})();
/* How hard a fight is, as the planner and the combat list show it. */
L.difficulty = function (d) {
  const { h } = L, top = Math.max(1, d.adjusted, ...d.limits.map((l) => l.xp)) * 1.08, n = (x) => x.toLocaleString();
  return h("div", { class: "hard", "data-verdict": d.verdict || "" }, h("div", { class: "hard-top" }, h("b", null, d.verdict || "Can't say yet"), h("span", { class: "faint" }, d.verdict ? n(d.xp) + " XP" + (d.multiplier !== 1 ? " × " + d.multiplier + " for the number of monsters = " + n(d.adjusted) : "") : d.why)),
    d.heroes ? h("div", { class: "hard-bar", role: "img", "aria-label": d.limits.map((l) => l.name + " " + l.xp).join(", ") }, h("span", { class: "hard-fill", style: "width:" + Math.min(100, d.adjusted / top * 100) + "%" }), d.limits.map((l) => h("i", { style: "left:" + l.xp / top * 100 + "%" }))) : null,
    d.heroes ? h("div", { class: "hard-key" }, d.limits.map((l) => h("span", null, l.name + " ", h("b", { class: "num" }, n(l.xp)))), d.verdict ? h("span", null, "Each hero earns ", h("b", { class: "num" }, n(d.xp_each)), " XP") : null) : null);
};
