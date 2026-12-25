/* Search everything (Ctrl+K, or the Search button): people, places, monsters, fights, maps, rules. */
(function () {
  "use strict";
  const { h, icon, api, debounce } = L;
  const cid = document.body.dataset.campaign;
  if (!cid) return;
  let dlg = null, rows = [], on = 0, asked = 0;
  const input = h("input", { type: "search", placeholder: "Search people, places, monsters, rules…", "aria-label": "Search the campaign", autocomplete: "off" });
  const list = h("ul", { class: "pal-list" });
  function draw(msg) {
    list.replaceChildren(...(rows.length ? rows.map((r, i) => h("li", null, h("a", { href: r.href, class: i === on ? "is-on" : "" },
      icon(r.icon, "sm"), h("span", { class: "pal-main" }, h("b", null, r.name), r.text ? h("span", { class: "faint" }, r.text) : null), h("span", { class: "kind" }, r.group)))) :
      [h("li", { class: "faint pal-none" }, msg)]));
    const cur = list.querySelector(".is-on");
    if (cur && on) cur.scrollIntoView({ block: "nearest" });
  }
  const run = debounce(async () => {
    const q = input.value.trim(), mine = ++asked;
    if (!q) { rows = []; return draw("Type a name, or any word from your notes."); }
    try {
      const d = await api("GET", "/api/campaigns/" + cid + "/search?q=" + encodeURIComponent(q));
      if (mine !== asked) return; // a newer search is already on its way
      rows = d.results; on = 0; draw("Nothing found for “" + q + "”.");
    } catch (e) { rows = []; draw(e.message); }
  }, 130);
  input.addEventListener("input", run);
  input.addEventListener("keydown", (e) => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && rows.length) { e.preventDefault(); on = (on + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length; draw(); }
    if (e.key === "Enter" && rows[on]) { e.preventDefault(); location.href = rows[on].href; }
  });
  function open() {
    if (!dlg) {
      dlg = h("dialog", { class: "palette", "aria-label": "Search" }, h("div", { class: "pal-top" }, icon("search", "sm"), input), list);
      dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
      document.body.append(dlg);
    }
    if (dlg.open) return;
    input.value = ""; rows = []; draw("Type a name, or any word from your notes.");
    dlg.showModal(); input.focus();
  }
  document.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") { e.preventDefault(); open(); } });
  document.querySelectorAll("[data-search-open]").forEach((b) => b.addEventListener("click", open));
})();
