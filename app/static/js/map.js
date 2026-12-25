/* DM battle map editor. Token positions, fog and terrain are saved per
   action; settings autosave through a Binder. Combat data is read-only here
   except "Next turn", which uses the normal encounter endpoint. */
(function () {
  "use strict";
  const { h, icon, $, $$, boot, act, api, toast, armed, Binder, Save } = L;
  let S = boot("boot-map");
  const MID = S.map.id;
  let terrainKind = "wall";
  let revs = { rev: S.map.rev, encounter_rev: S.encounter ? S.encounter.rev : null };

  let dragMissed = false, refreshSeq = 0, refreshDone = 0; // keeps updates in order (see refresh)
  const view = new MapView($("#stage"), {
    role: "dm",
    imageUrl: (m) => (m.image ? "/api/uploads/" + m.image : null),
    // in a fight, dragging whoever's turn it is shows how far they can still go (not with Free move)
    reach: (t) => (!freeMove && S && S.move && t.combatant_id === S.move.cb_id ? { budget: S.move.budget, from: S.move.from } : null),
    onSelect: (t) => {
      if (aim) { aimAt(t); view.selectedId = selectedToken; view.draw(); return; } // picking a target, not a new token
      selectedToken = t ? t.id : null; renderSelected(); renderTokens();
      // the Combat screen opens on whoever was picked here
      if (t && t.combatant_id && S.map.encounter_id) try { localStorage.setItem("combat-sel-" + S.map.encounter_id, t.combatant_id); } catch (e) { /* ignore */ }
    },
    canMove: () => !aim,
    onDragEnd: () => { if (dragMissed) { dragMissed = false; refresh(); } },
    onMove: (t, x, y) => run("POST", "/api/tokens/" + t.id + "/move", { x, y, free: freeMove }),
    onBrush: (tool, cells) => {
      if (tool === "paint") run("POST", "/api/maps/" + MID + "/terrain", { cells, value: terrainKind === "erase" ? null : terrainKind });
      else run("POST", "/api/maps/" + MID + "/fog", { cells, reveal: tool === "reveal" });
    },
    onPlace: (x, y) => {
      if (pendingSummon) {
        const p = pendingSummon;
        const on = (S.tokens || []).find((t) => !["marker", "trap"].includes(t.kind) && !["dead", "defeated"].includes(t.status) && !t.hidden && x >= t.x && x < t.x + t.size && y >= t.y && y < t.y + t.size);
        if (on) { toast(on.display + " is already standing there — pick an empty square.", "error"); return; }
        pendingSummon = null; summonAt = { map_id: MID, x, y }; castNow(p.c, p.a, []); return;
      }
      if (pendingMonster) { dropMonsters(x, y); return; }
      if (pendingChest) { dropChest(x, y); return; }
      run("POST", "/api/maps/" + MID + "/tokens", { kind: "marker", label: "Marker", x, y, hidden: true },
        () => toast("Marker placed (hidden from players). Rename it or change it to a trap on the right.", "ok"));
    },
    canEditShapes: true,
    on3d: () => { if (view.tool === "select") $("#hint").textContent = hintFor("select"); },
    onPing: (x, y) => { api("POST", "/api/maps/" + MID + "/ping", { x, y }).then((d) => view.setPings(d.pings)).catch((e) => toast(e.message, "error")); if (window.FX) FX.sound("ping"); },
    onArea: (a) => run("POST", "/api/maps/" + MID + "/shapes", { kind: a.kind, x: a.x, y: a.y, size: a.size, width: a.width, dir: a.dir, color: a.color, label: a.label, hidden: a.hidden },
      (d) => { view.selectedShape = d.shape_id; renderAreas(); if (window.FX) FX.sound("hit"); }),
    onShapeMove: (sh, x, y) => run("PATCH", "/api/maps/" + MID + "/shapes/" + sh.id, { x, y }),
    onSelectShape: () => renderAreas(),
    onAim: () => renderSelected(),
    onChest: (c) => { if (view.tool === "select" && !aim) showChest(c.id); },
  });
  let selectedToken = null;
  let aim = null;        // { by, act, amount, done: Set, half } while the DM taps who an attack or spell hits
  let lastResult = null; // { by, text, kind, undo } what the last attack did, shown under the buttons
  let enc = null, encLoading = false; // the map's encounter with full combatant details, for the fight panel
  let hpAmt = "";
  let pendingMonster = null; // the monster waiting to be clicked onto the map
  let pendingSummon = null, summonAt = null; // a clone waiting for the square it appears on
  let pendingChest = null; // the kind of chest waiting to be clicked onto the map
  window.appBusy = () => !!(aim || pendingSummon || pendingMonster || pendingChest); // an update waits until this is done

  // Free move: the DM repositions anyone, ignoring turns and speed (off: fights follow the rules)
  let freeMove = false;
  $("#free-move").addEventListener("click", () => {
    freeMove = !freeMove;
    $("#free-move").classList.toggle("is-on", freeMove); $("#free-move").setAttribute("aria-pressed", String(freeMove));
    toast(freeMove ? "Free move on: drag anyone anywhere." : "Free move off: in a fight, tokens move on their turn and within their speed.", "ok");
  });
  function run(method, url, body, after) {
    return act(method, url, body, (d) => { if (d && d.map) { refreshDone = ++refreshSeq; apply(d); } if (after) after(d); },
      { onError: (err) => { toast(err.message, "error"); refresh(true); } });
  }
  // a monster's death and a hero being knocked down get their own moment
  function moments(before, now) {
    if (!window.FX || !before) return;
    const was = new Map(before.tokens.map((t) => [t.id, t]));
    for (const t of now.tokens) {
      const p = was.get(t.id);
      if (!p || p.hp == null || t.hp == null || !(p.hp > 0 && t.hp === 0)) continue;
      if (t.kind === "enemy") { FX.banner("Defeated!", t.display + " falls", "down"); FX.burst($("#stage"), "fumble", 40); }
      else FX.banner(t.display + " is down!", "Knocked prone · roll death saves", "down");
      FX.sound("down");
    }
  }
  function apply(state) {
    moments(S, state);
    S = state;
    revs = { rev: S.map.rev, encounter_rev: S.encounter ? S.encounter.rev : null };
    view.setData(S.map, S.tokens);
    renderTop(); renderOrder(); renderTokens(); renderSelected(); renderAreas(); syncSettings(); renderDungeon(); renderChests();
    if (state.pings) view.setPings(state.pings);
    view.setZones(state.zones);
    ensureEnc(); if (!S.map.encounter_id) L.bossBar([]);
    L.chaseFx(S.map.chase, MID); // the hallway chase: the hunter drops in, and talks
  }

  /* ---- a made-up map (dungeon, cave, prison): its rooms, shown or hidden to the players, and the stairs */
  let lastNext = S.map.dungeon ? S.map.dungeon.next : null;
  let lastFight = S.map.dungeon && S.map.dungeon.fight ? S.map.dungeon.fight.at : null;
  // a hero walked into a room with monsters: roll initiative and start, or not yet
  const roomFight = (action) => act("POST", "/api/maps/" + MID + "/room-fight", { action }, (s) => {
    if (!s) return;
    enc = null; apply(s);
    if (action === "start" && window.FX) { FX.banner("Roll for initiative!", (s.room_fight.rolled || []).length + " rolled", "crit"); FX.sound("start"); }
    if (window.Dice && Dice.poll) Dice.poll();
  });
  const THEME_NAME = { dungeon: "Dungeon", cave: "Cave", prison: "Prison", jungle: "Jungle", swamp: "Swamp", desert: "Desert ruins", ice: "Ice cavern", sewer: "Sewer", volcano: "Volcano", futureprison: "Abandoned prison", lab: "Laboratory", silo: "Missile silo", space: "Space chase", training: "Unbounded training grounds", stronghold: "Steven's stronghold", chase: "Hallway chase" };
  try { // just made on the Maps page: a little moment as it opens
    if (sessionStorage.getItem("map-made") === String(MID)) { sessionStorage.removeItem("map-made"); setTimeout(() => window.FX && FX.descend(S.map.name, "Your new map is ready"), 300); }
  } catch (e) { /* ignore */ }
  /* The silo's launch bay: the countdown and the ending, which the DM can also decide by hand. */
  function siloPanel() {
    const s = S.map.silo;
    if (!s) return null;
    const go = (action) => act("POST", "/api/maps/" + MID + "/silo", { action }, (st) => { if (st) apply(st); });
    const btn = (label, action, cls, confirm) => { const b = h("button", { type: "button", class: "btn btn-sm " + (cls || "") }, label);
      if (confirm) L.armed(b, () => go(action), confirm); else b.onclick = () => go(action); return b; };
    const ends = { aborted: "The missiles are down. Steven got away.", caught: "The missiles launched. The party has Steven.", timeout: "Too late: the missiles launched and Steven got away." };
    if (s.outcome) return h("div", { class: "room-fight silo-box is-over" }, h("div", { class: "rf-head" }, icon("flag", "sm"), h("b", null, ends[s.outcome])),
      h("p", { style: "margin:4px 0 8px" }, "Everyone got a handout saying what happened."), btn("Undo: missiles and Steven back", "reset", "btn-quiet", "Tap again to put it all back"));
    return h("div", { class: "room-fight silo-box" },
      h("div", { class: "rf-head" }, icon("flame", "sm"), h("b", null, s.rounds_left == null ? "Launch countdown: " + s.rounds + " rounds (starts with the robot fight)" : "LAUNCH IN " + s.rounds_left + " ROUND" + (s.rounds_left === 1 ? "" : "S"))),
      h("p", { style: "margin:4px 0 8px" }, "Abort keys turned: " + s.keys + " of " + s.keys_total + ". All of them: missiles down, Steven escapes. A hero at Steven's lift: Steven caught, missiles launch."),
      h("div", { class: "row", style: "gap:6px;flex-wrap:wrap" },
        btn("+2 rounds", "more"), btn("−2 rounds", "less", "btn-quiet"),
        btn("Missiles down", "aborted", "", "Tap again: missiles down, Steven escapes"),
        btn("Catch Steven", "caught", "", "Tap again: Steven caught, missiles launch"),
        btn("Launch now", "timeout", "btn-quiet", "Tap again: missiles launch, Steven escapes")));
  }
  /* The space chase: the gap to Steven's shuttle, the helm, the guns, breaches and boarders (app/space.py). */
  function spacePanel() {
    const s = S.map.space;
    if (!s) return null;
    const go = (action) => act("POST", "/api/maps/" + MID + "/space", { action }, (st) => { if (st) apply(st); });
    const btn = (label, action, cls, confirm) => { const b = h("button", { type: "button", class: "btn btn-sm " + (cls || "") }, label);
      if (confirm) L.armed(b, () => go(action), confirm); else b.onclick = () => go(action); return b; };
    const ends = { tail: "Right on his tail: shot down within sight of the capital.", planet: "Lost in the clouds: shot down far out in the wilds." };
    if (s.outcome) return h("div", { class: "room-fight silo-box space-box is-over" }, h("div", { class: "rf-head" }, icon("flag", "sm"), h("b", null, ends[s.outcome])),
      h("p", { style: "margin:4px 0 8px" }, "Everyone got a handout saying where they came down."), btn("Undo: start the chase again", "reset", "btn-quiet", "Tap again to start the chase again"));
    return h("div", { class: "room-fight silo-box space-box" },
      h("div", { class: "rf-head" }, icon("compass", "sm"), h("b", null, "Steven's shuttle: " + s.gap + " away · " + s.rounds_left + " round" + (s.rounds_left === 1 ? "" : "s") + " to the planet")),
      h("div", { class: "space-gap", "aria-hidden": "true" }, ...Array.from({ length: s.max_gap + 1 }, (_, i) => h("span", { class: i === 0 ? "is-steven" : i === s.gap ? "is-us" : "" }))),
      h("p", { style: "margin:4px 0 8px" }, (s.on ? "" : "The chase moves when a fight is running here (each new round). ")
        + "Helm: " + (s.helm ? "someone's flying (closer each round)" : "nobody (he pulls away each round)") + ". Guns manned: " + s.guns + " of 2 (each shoots down a boarding pod). "
        + (s.breaches ? "Open breaches: " + s.breaches + " (each slows the ship). " : "") + "Boarding pods in " + s.next_wave + " round" + (s.next_wave === 1 ? "" : "s") + "."),
      h("div", { class: "row", style: "gap:6px;flex-wrap:wrap" },
        btn("Closer", "closer"), btn("Further", "further", "btn-quiet"),
        btn("Boarding pods now", "board", "", "Tap again: pods latch on"), btn("Hull breach now", "breach", "", "Tap again: a breach blows open"),
        btn("On his tail", "tail", "", "Tap again: they end right behind Steven"), btn("Lost him", "planet", "btn-quiet", "Tap again: they lose him in the clouds")));
  }
  /* The hallway chase before Steven: the hunter robot, how close it is, slow it, call it (app/chase.py). */
  function chasePanel() {
    const c = S.map.chase;
    if (!c) return null;
    const go = (action) => act("POST", "/api/maps/" + MID + "/chase", { action }, (st) => { if (st) { enc = null; apply(st); } });
    const btn = (label, action, cls, confirm) => { const b = h("button", { type: "button", class: "btn btn-sm " + (cls || "") }, label);
      if (confirm) L.armed(b, () => go(action), confirm); else b.onclick = () => go(action); return b; };
    const watch = h("button", { type: "button", class: "btn btn-sm btn-quiet", onclick: () => window.FX && FX.hunterDrop() }, icon("play", "sm"), " Watch the drop");
    if (c.outcome) return h("div", { class: "room-fight silo-box chase-box is-over" }, h("div", { class: "rf-head" }, h("b", null, "They made it through the blast door.")),
      h("p", { style: "margin:4px 0 8px" }, "The door came down on the robot's arm. Everyone got a handout. Steven's war room is next."),
      h("div", { class: "row", style: "gap:6px;flex-wrap:wrap" }, btn("Undo: run it again", "reset", "btn-quiet", "Tap again: the robot goes, the halls go back"), watch));
    if (!c.dropped) return h("div", { class: "room-fight silo-box chase-box" },
      h("div", { class: "rf-head" }, h("b", null, "The robot is waiting in the ceiling")),
      h("p", { style: "margin:4px 0 8px" }, "It drops behind the party when a hero walks a few squares into the maze (everyone sees it fall), and the chase starts at once: "
        + "every hero moves, then it does. Its turns play themselves."),
      h("div", { class: "row", style: "gap:6px;flex-wrap:wrap" }, btn("Drop it now", "drop", "btn-primary", "Tap again: it drops behind them"), watch));
    const near = c.near == null ? null : c.near;
    return h("div", { class: "room-fight silo-box chase-box" },
      h("div", { class: "rf-head" }, h("b", null, near == null ? "The robot can't reach anyone" : near === 0 ? "The robot is right next to a hero" : "The robot is " + near + " square" + (near === 1 ? "" : "s") + " from the nearest hero")),
      h("p", { style: "margin:4px 0 8px" }, (c.on ? "" : "The chase fight isn't running. ")
        + "Behind the blast door: " + c.safe + " of " + c.heroes + ". "
        + (c.stall ? "It's jammed: it loses its next move. " : "")
        + (c.slow > 0 ? c.slow + " square" + (c.slow === 1 ? "" : "s") + " slower next move. " : c.slow < 0 ? -c.slow + " faster next move. " : "")
        + (c.traps ? c.traps + " live cable trap" + (c.traps === 1 ? "" : "s") + " in the halls. " : "")
        + "Controls used: " + c.used + "." + (c.last ? " Last move: " + c.last + (/[.!?]$/.test(c.last) ? "" : ".") : "")),
      h("div", { class: "row", style: "gap:6px;flex-wrap:wrap" },
        btn("Slower (−2)", "slow"), btn("Faster (+2)", "faster", "btn-quiet"),
        btn("They made it", "escaped", "", "Tap again: the blast door slams, the chase ends"),
        btn("Reset the chase", "reset", "btn-quiet", "Tap again: the robot goes, the halls go back"), watch));
  }
  /* The Unbounded's training grounds: send training waves into the sparring ring (app/unbounded.py). */
  function arenaPanel() {
    const a = S.map.arena;
    if (!a) return null;
    const go = (body) => act("POST", "/api/maps/" + MID + "/arena", body, (st) => { if (st) { enc = null; apply(st); } });
    const busy = a.wave && a.left;
    const stop = h("button", { type: "button", class: "btn btn-sm btn-quiet" }, "Call it off");
    L.armed(stop, () => go({ action: "stop" }), "Tap again: the wave leaves the ring (no XP)");
    return h("div", { class: "room-fight silo-box arena-box" },
      h("div", { class: "rf-head" }, icon("swords", "sm"), h("b", null, busy ? "Wave " + a.wave + " in the ring: " + a.left + " still standing" : "Training waves")),
      a.last ? h("p", { class: "arena-last", style: "margin:4px 0 6px" }, "Wave " + a.last.wave + " (" + a.last.name + ") beaten" + (a.last.xp ? ": +" + a.last.xp + " XP each for " + a.last.who.join(", ") + "." : " again (practice, no new XP).")) : null,
      h("p", { class: "faint", style: "margin:4px 0 8px;font-size:.86rem" }, "Each wave comes into the sparring ring and starts a fight with the party on this map. Beat it the first time: XP for every hero in the fight. Sparring partners yield at 0 HP."),
      h("ul", { class: "dg-rooms arena-waves" }, a.waves.map((w) => h("li", { class: "dg-room" + (w.cleared ? " is-done" : ""), "data-wave": w.n },
        icon(w.cleared ? "check" : "swords", "sm"),
        h("span", { class: "grow" }, h("b", null, w.n + ". " + w.name), h("span", { class: "faint", style: "display:block;font-size:.84rem" }, w.foes + " · " + (w.cleared ? "beaten (practice now)" : "+" + w.xp + " XP each"))),
        h("button", { type: "button", class: "btn btn-sm" + (w.cleared ? " btn-quiet" : " btn-primary"), disabled: !!busy, onclick: () => go({ action: "wave", wave: w.n }) }, "Send in")))),
      busy ? h("div", { class: "row", style: "gap:6px" }, stop) : null);
  }
  function renderDungeon() {
    const box = $("#dungeon-panel"), d = S.map.dungeon;
    box.hidden = !d;
    if (!d) return;
    if (d.next && d.next !== lastNext) { // the party just went down the stairs
      lastNext = d.next;
      const lab = d.theme === "lab", silo = d.theme === "silo", lvl = (lab ? "floor " : "level ") + (d.level + 1);
      if (window.FX) FX.descend(lab ? "Up the lift!" : silo ? "Down the freight lift!" : "Down the stairs!", lvl.charAt(0).toUpperCase() + lvl.slice(1) + " is ready");
      toast("The party took " + (lab ? "the lift" : silo ? "the freight lift" : "the stairs") + ": " + lvl + " is ready.", "ok",
        { ms: 15000, action: { label: "Go to " + lvl, run: () => { location.href = "/map/" + d.next; } } });
    }
    const shown = (r) => { const [x0, y0, x1, y1] = r.box, cx = Math.floor((x0 + x1) / 2), cy = Math.floor((y0 + y1) / 2);
      return S.map.revealed[cy * S.map.cols + cx] === "1"; };
    const look = (r) => { const [x0, y0, x1, y1] = r.box; view.mark = [Math.floor((x0 + x1) / 2), Math.floor((y0 + y1) / 2)]; view.draw();
      setTimeout(() => { view.mark = null; view.draw(); }, 2500); };
    const rooms = d.rooms.map((r, i) => ({ r, i })).filter(({ r }) => r.kind !== "cell");
    const cells = d.rooms.map((r, i) => ({ r, i })).filter(({ r }) => r.kind === "cell");
    const row = ({ r, i }) => h("li", { class: "dg-room" + (r.kind === "boss" ? " is-boss" : "") },
      icon(r.kind === "boss" ? "crown" : r.kind === "start" ? "flag" : r.kind === "cell" ? "key-round" : "square", "sm"),
      h("button", { type: "button", class: "linkish grow", title: "Show me where it is", onclick: () => look(r) }, r.name),
      h("button", { type: "button", class: "btn btn-sm" + (shown(r) ? " btn-quiet" : ""), title: shown(r) ? "Hide it from the players again" : "Let the players see it",
        onclick: () => act("POST", "/api/maps/" + MID + "/rooms/" + i + "/reveal", { reveal: !shown(r) }, (s) => apply(s)) },
        icon(shown(r) ? "eye-off" : "sun", "sm"), shown(r) ? " Hide" : " Show"));
    const f = d.fight;
    if (f && f.at !== lastFight) {
      lastFight = f.at;
      if (window.FX) { FX.banner("Enemies!", f.what || f.by + " walks into " + f.room, "dmg"); FX.sound("bossintro"); }
      toast((f.what || f.by + " walks into " + f.room) + ": " + f.foes.join(", ") + "!", "error", { ms: 15000, action: { label: "Roll initiative & start", run: () => roomFight("start") } });
      setTimeout(() => { const el = $("#dungeon-panel .room-fight"); if (el) el.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, 50);
    }
    if (!f) lastFight = null;
    const fightBox = f ? h("div", { class: "room-fight" },
      h("div", { class: "rf-head" }, icon("swords", "sm"), h("b", null, "Enemies in " + f.room + "!")),
      h("p", { style: "margin:4px 0 8px" }, (f.what || f.by + " walked in on " + f.foes.join(", ")) + ". " + (f.heroes && d.picked === f.eid ? "In the fight: " + f.heroes.join(", ") + " and " + f.foes.join(", ") + ". " : "")
        + "The party waits until you start."),
      h("div", { class: "row", style: "gap:6px" },
        h("button", { type: "button", class: "btn btn-primary", onclick: () => roomFight("start") }, icon("dice-5", "sm"), " Roll initiative & start"),
        h("a", { class: "btn btn-sm", href: "/combat/" + f.eid, title: "Roll them one by one on the Combat screen" }, "Roll on the Combat screen"),
        h("button", { type: "button", class: "btn btn-sm btn-quiet", title: "No fight yet: the party can move on (the fight stays ready on the Combat screen)", onclick: () => roomFight("wait") }, "Not yet"))) : null;
    // a fight started by who saw whom: the rest of the party joins when the DM says so
    const e = S.encounter, inFight = new Set(((e && e.order) || []).map((o) => o.character_id).filter(Boolean));
    const leftOut = e && e.status !== "ended" && d.picked === S.map.encounter_id
      ? S.tokens.filter((t) => (t.kind === "pc" || t.kind === "npc") && t.character_id && !inFight.has(t.character_id)) : [];
    const joinBox = leftOut.length ? h("div", { class: "join-fight" },
      h("div", { class: "lbl" }, "Not in this fight yet"),
      h("div", { class: "row", style: "gap:6px;flex-wrap:wrap" }, ...leftOut.map((t) => h("button", { type: "button", class: "btn btn-sm", "data-join": t.character_id,
        title: e.status === "active" ? "They roll initiative and take their place in the order" : "They'll roll initiative with everyone",
        onclick: () => act("POST", "/api/maps/" + MID + "/fight-join", { character_id: t.character_id }, (s) => {
          if (!s) return; enc = null; apply(s); toast(s.joined + " joins the fight" + (s.rolled && s.rolled.length ? " (initiative rolled)" : "") + ".", "ok");
          if (window.Dice && Dice.poll) Dice.poll(); }) }, icon("plus", "sm"), " " + t.display)))) : null;
    // Get started: the three things to do, ticked off as they're done
    const heroes = S.tokens.filter((t) => t.kind === "pc").length, foes = S.tokens.filter((t) => t.kind === "enemy").length;
    const step = (done, n, text, btn) => h("li", { class: "dg-step" + (done ? " is-done" : "") },
      h("span", { class: "dg-num" }, done ? icon("check", "sm") : String(n)), h("span", { class: "grow" }, text), btn);
    const newLayout = h("button", { type: "button", class: "btn btn-sm btn-quiet", title: "A brand new layout for this map (monsters on it are taken off)" }, icon("refresh-cw", "sm"), " New layout");
    L.armed(newLayout, () => act("POST", "/api/maps/" + MID + "/reroll", {}, (s) => { apply(s); view.fit(); if (window.FX) FX.descend(S.map.name, "A new layout"); }), "Tap again for a new layout");
    const steps = h("ol", { class: "dg-steps" },
      step(heroes > 0, 1, heroes ? heroes + " hero" + (heroes === 1 ? "" : "es") + " on the map" : "Put the party at the start",
        h("button", { type: "button", class: "btn btn-sm" + (heroes ? " btn-quiet" : " btn-primary"), onclick: () => act("POST", "/api/maps/" + MID + "/party-to-start", {}, (s) => apply(s)) },
          icon("users", "sm"), heroes ? " Back to the start" : " Put them there")),
      step(S.live, 2, S.live ? "The players can see it" : "Show it to the players",
        h("button", { type: "button", class: "btn btn-sm" + (S.live ? " btn-quiet" : " btn-primary"), onclick: () => $("#live-btn").click() },
          icon(S.live ? "eye-off" : "sun", "sm"), S.live ? " Stop showing" : " Show it")),
      step(foes > 0, 3, foes ? foes + " monster" + (foes === 1 ? "" : "s") + " placed" : "Put monsters where you want them",
        h("button", { type: "button", class: "btn btn-sm" + (foes ? " btn-quiet" : ""), onclick: () => { $("#monster-panel").scrollIntoView({ behavior: "smooth", block: "start" }); setTimeout(() => $("#mon-q").focus(), 400); } },
          icon("map-pin", "sm"), " Add monsters")));
    box.replaceChildren(
      h("h3", { class: "rule-head" }, (THEME_NAME[d.theme] || "Map") + (d.theme === "lab" ? " · floor " + d.level + " of 5" : d.theme === "silo" ? " · level " + d.level + " of 4" : ["space", "training", "stronghold", "chase"].includes(d.theme) ? "" : " · level " + d.level)),
      siloPanel(),
      spacePanel(),
      chasePanel(),
      arenaPanel(),
      fightBox,
      joinBox,
      steps,
      h("div", { class: "row", style: "gap:6px;margin:4px 0 8px" }, newLayout),
      h("p", { class: "faint", style: "font-size:.86rem;margin:0 0 6px" }, d.theme === "chase"
        ? "The party starts at the maintenance hatch on the left. The blast door to Steven's war room is on the far right, through the maze. "
          + "The robot drops in behind them a few squares in. On the walls: emergency shutters, coolant pipes, live cables and stacked crates (amber lights): "
          + "a hero next to one uses their action to slow the robot down. They can also throw junk at it (from their screen), or hurt it (every 10 damage: a square slower). "
          + "It can't be destroyed: at 0 HP it reboots. Everyone behind the blast door ends it."
        : d.theme === "training"
        ? "The party starts at the camp gate. Nobody's here to fight until you send a training wave into the sparring ring (above). "
          + "The weapon racks, archery range, obstacle course, healing tent and Seraphine's platform are there to play out training scenes."
        : d.theme === "stronghold"
        ? "The party starts at the Unbounded line with three Unbounded warriors (allies: they join every fight here and you run their turns). "
          + "Across no man's land the Voss front line waits hidden: the clash between the two armies. Through the gate, three execution units guard the execution yard. "
          + "Steven Voss stands on the dais in his war room. Each group comes out when a hero sees it."
        : d.theme === "space"
        ? "The party starts in the cargo hold. Voss crew are hidden on the bridge and at one gun: walking in starts the fight, and the chase runs while a fight does. "
          + "A hero next to the helm closes the gap; next to a gun seat, shoots down boarding pods. Breaches open in the hold or engine room: a hero next to one can patch it. "
          + "Either way it ends with the ship shot down onto the giant planet."
        : d.theme === "silo"
        ? (d.exit ? "Rooms light up for the players as heroes walk in, or tap Show. The freight lift is in the room on the far right: a hero who steps on it (with no fight going here) takes everyone down to level " + (d.level + 1) + "."
          : "The bottom: the launch bay. Ironclad Harlan (the robot) guards three missiles. Steven Voss stands on his gantry by his escape lift and doesn't fight.")
        : d.theme === "lab"
        ? (d.exit ? "Rooms light up for the players as heroes walk in, or tap Show. The last room has the lift: a hero who steps on it (with no fight going here) takes everyone up to floor " + (d.level + 1) + "."
          : "The top floor: the Head Researcher and the safe with the lab's one rare magic item. There's no lift any higher.")
        : "Rooms light up for the players as heroes walk in, or tap Show. The boss room has the stairs down: a hero who steps on them (with no fight going here) takes everyone to the next level."),
      h("ul", { class: "dg-rooms" }, rooms.map(row)),
      cells.length ? h("details", { class: "dg-cells" }, h("summary", { class: "lbl" }, cells.length + " cells"), h("ul", { class: "dg-rooms" }, cells.map(row))) : null,
      h("div", { class: "row", style: "gap:6px;margin-top:8px" },
        d.prev ? h("a", { class: "btn btn-sm btn-quiet", href: "/map/" + d.prev }, icon("chevron-left", "sm"), (d.theme === "lab" ? " Floor " : " Level ") + (d.level - 1)) : null,
        d.next ? h("a", { class: "btn btn-sm", href: "/map/" + d.next }, (d.theme === "lab" ? "Floor " : "Level ") + (d.level + 1) + " ", icon("chevron-right", "sm")) : null,
        !d.exit ? null : d.theme === "lab" ? (() => { const b = h("button", { type: "button", class: "btn btn-sm btn-primary" }, icon("skip-forward", "sm"), d.next ? " Take the party up now" : " Make floor " + (d.level + 1) + " & take the party up");
          L.armed(b, () => act("POST", "/api/maps/" + MID + "/next-level", {}, () => refresh(true)), "Click again: everyone goes up"); return b; })() :
        (() => { const b = h("button", { type: "button", class: "btn btn-sm btn-primary" }, icon("skip-forward", "sm"), d.next ? " Take the party down now" : " Make the next level & take the party down");
          L.armed(b, () => act("POST", "/api/maps/" + MID + "/next-level", {}, () => refresh(true)), "Click again: everyone goes down"); return b; })()));
  }

  /* ---- an enemy takes its own turn: moves, attacks, then the turn moves on ---------------------- */
  async function letItAct(btn) {
    if (!S.encounter) return;
    if (btn) btn.disabled = true;
    try {
      const d = await api("POST", "/api/encounters/" + S.encounter.id + "/auto-turn", { next: true, op_id: L.uid() });
      (d.did || []).slice(-4).forEach((line) => toast(line, "ok", { ms: 5000 }));
      if (window.Dice && Dice.poll) Dice.poll();
    } catch (err) { toast(err.message, "error"); }
    enc = null; refresh(true);
  }

  /* ---- chests and loot, and the prison's sealed doors ------------------------------------------ */
  let chestKinds = null;
  api("GET", "/api/chest-kinds").then((d) => { chestKinds = d; renderChests(); }).catch(() => {});
  let showChestId = null;
  function showChest(id) {
    showChestId = id; renderChests();
    setTimeout(() => { const el = document.querySelector('[data-chest-card="' + id + '"]'); if (el) { el.open = true; el.scrollIntoView({ behavior: "smooth", block: "nearest" }); } }, 30);
  }
  function dropChest(x, y) {
    const kind = pendingChest;
    run("POST", "/api/maps/" + MID + "/chests", { kind, x, y, hidden: $("#chest-hidden") ? $("#chest-hidden").checked : false }, (d) => {
      toast("Put a " + ((chestKinds && chestKinds.kinds.find((k) => k.key === kind)) || { name: "chest" }).name + " there.", "ok");
      if (window.FX) FX.sound("drop");
      if (d && d.chest_id) showChest(d.chest_id);
    });
  }
  function renderChests() {
    const box = $("#chest-panel");
    if (!box || !S) return;
    const list = S.map.chests || [], kinds = (chestKinds && chestKinds.kinds) || [];
    const d = S.map.dungeon, doors = ((d && d.rooms) || []).filter((r) => r.door && ["sealed", "panel"].includes(S.map.terrain[r.door[0] + "," + r.door[1]]));
    const look = (c) => { view.mark = [c.x, c.y]; view.draw(); setTimeout(() => { view.mark = null; view.draw(); }, 2500); };
    const kindSel = h("select", { id: "chest-kind", "aria-label": "Kind of chest", style: "flex:1;min-width:0" },
      ...kinds.map((k) => h("option", { value: k.key, title: k.about }, k.name)));
    if (pendingChest) kindSel.value = pendingChest;
    const card = (c) => {
      const lock = h("select", { "aria-label": "Lock", title: "The card a hero needs to open it", onchange: (e) => run("PATCH", "/api/chests/" + c.id, { locked_by: e.target.value }) },
        h("option", { value: "" }, "Not locked"), ...((chestKinds && chestKinds.cards) || []).map((k) => h("option", { value: k }, "Locked: " + k)));
      lock.value = c.locked_by || "";
      const rar = h("select", { "aria-label": "Rarity of the magic item" }, h("option", { value: "" }, "Any rarity"),
        ...((chestKinds && chestKinds.rarities) || []).map((r) => h("option", { value: r.key }, r.name)));
      const del = h("button", { type: "button", class: "btn btn-sm btn-quiet btn-danger", title: "Take this chest off the map" }, icon("trash-2", "sm"));
      armed(del, () => run("DELETE", "/api/chests/" + c.id, {}), "Delete it?");
      const items = c.loot || [];
      return h("details", { class: "chest-card", "data-chest-card": c.id, "data-key": "chest-" + c.id, open: showChestId === c.id },
        h("summary", { class: "chest-head" }, icon(L.CHEST_ICON[c.kind] || "backpack", "sm"), h("span", { class: "grow" }, h("b", null, c.name),
          c.hidden ? h("span", { class: "faint" }, " · hidden") : null,
          c.opened ? h("span", { class: "chest-lock is-open" }, " · opened" + (c.opened_by ? " by " + c.opened_by : "")) : c.locked_by ? h("span", { class: "chest-lock" }, " · " + c.locked_by) : null)),
        h("p", { class: "faint", style: "margin:4px 0;font-size:.84rem" }, c.about),
        h("div", { class: "row", style: "gap:6px;flex-wrap:wrap" },
          h("button", { type: "button", class: "btn btn-sm btn-quiet", onclick: () => look(c) }, icon("map-pin", "sm"), " Where"),
          c.opened ? null : lock,
          h("button", { type: "button", class: "btn btn-sm btn-quiet", onclick: () => run("PATCH", "/api/chests/" + c.id, { hidden: !c.hidden }) },
            icon(c.hidden ? "sun" : "eye-off", "sm"), c.hidden ? " Show" : " Hide"), del),
        h("div", { class: "lbl", style: "margin-top:8px" }, c.rolled ? "Inside" : items.length ? "You put in (the rest is rolled when it's first opened)" : "Inside: rolled the first time someone opens it"),
        L.lootList(items, { remove: (it) => run("DELETE", "/api/chests/" + c.id + "/items/" + it.id, {}), empty: c.rolled ? "Empty." : "" }),
        h("div", { class: "row", style: "gap:6px;margin-top:6px;flex-wrap:wrap" },
          c.rolled ? null : h("button", { type: "button", class: "btn btn-sm", title: "Roll what's inside now so you can see it (it won't change after)",
            onclick: () => run("POST", "/api/chests/" + c.id + "/roll", {}) }, icon("dice-5", "sm"), " Roll it now"),
          rar,
          h("button", { type: "button", class: "btn btn-sm btn-primary", title: "A random magic item from your list of 500",
            onclick: () => run("POST", "/api/chests/" + c.id + "/magic", { rarity: rar.value }, (r) => { if (r && r.added) toast("Put in: " + r.added.name + " (" + (L.RARITY[r.added.rarity] || ["?"])[0] + ")", "ok"); }) },
            icon("wand-sparkles", "sm"), " Add a magic item")),
        (c.taken || []).length ? h("p", { class: "faint", style: "font-size:.82rem;margin:6px 0 0" }, "Taken: " + c.taken.slice(-6).map((t) => t.name + " (" + t.by + ")").join(", ")) : null);
    };
    const placeBtn = h("button", { type: "button", class: "btn btn-sm" + (pendingChest ? " is-armed" : " btn-primary"), id: "chest-place",
      onclick: () => { if (pendingChest) { pendingChest = null; setTool("select"); } else { setTool("place"); pendingChest = kindSel.value; $("#hint").textContent = "Click a square for the chest. Keep clicking to add more; pick Move when you're done."; } renderChests(); } },
      icon("map-pin", "sm"), pendingChest ? " Click the map… (Esc)" : " Place");
    box.replaceChildren(
      h("h3", { class: "rule-head" }, "Chests & loot ", h("span", { class: "count" }, String(list.length))),
      h("div", { class: "row", style: "gap:6px" }, kindSel, placeBtn),
      h("label", { class: "check", style: "margin-top:6px" }, h("input", { type: "checkbox", id: "chest-hidden" }), " Start hidden"),
      doors.length ? h("div", { style: "margin-top:8px" }, h("div", { class: "lbl" }, "Sealed doors"),
        ...doors.map((r) => h("div", { class: "nearby-row" }, icon("key-round", "sm"), h("span", { class: "grow" }, r.name + " · " + (r.needs || "hidden wall panel")),
          h("button", { type: "button", class: "btn btn-sm", onclick: () => run("POST", "/api/maps/" + MID + "/doors", { x: r.door[0], y: r.door[1] }, () => { if (window.FX) FX.sound("door"); }) }, "Open it")))) : null,
      list.length ? null : h("p", { class: "faint", style: "font-size:.86rem;margin:6px 0 0" }, "No chests on this map yet. Pick a kind and Place; heroes next to one can open it from their screen."),
      ...list.map(card));
    L.restoreOpen(box);
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && pendingChest) { pendingChest = null; setTool("select"); renderChests(); } });

  // ---- top bar -------------------------------------------------------------------
  const nameBinder = new Binder({ url: "/api/maps/" + MID, model: { name: S.map.name }, extract: (d) => { setTimeout(() => apply(d), 0); return d.map; } });
  L.wrapUp($("#map-name"));
  nameBinder.bind($("#map-name"), "name");
  setTimeout(() => L.grow($("#map-name")), 0);
  function renderTop() {
    $("#live-flag").textContent = S.live ? "Players can see this map" : "";
    renderRoam();
    $("span", $("#live-btn")).textContent = S.live ? "Stop showing to players" : "Show to players";
    document.title = S.map.name + " · Campaign Ledger";
  }
  function renderRoam() {
    const on = S.roam_open !== false, b = $("#roam-btn");
    b.setAttribute("aria-pressed", String(on));
    b.classList.toggle("btn-primary", !on);
    b.classList.toggle("is-armed", on);
    $("span", b).textContent = on ? "Free roam: on" : "Free roam: off (players held)";
  }
  $("#roam-btn").addEventListener("click", () => act("POST", "/api/campaigns/" + S.map.campaign_id + "/roam", { open: S.roam_open === false },
    (d) => { S.roam_open = d.roam_open; renderRoam(); toast(d.roam_open ? "Free roam is on: players can walk around." : "Free roam is off: players stay put until you turn it on.", "ok"); refresh(true); }));
  $("#live-btn").addEventListener("click", () => act("POST", "/api/campaigns/" + S.map.campaign_id + "/live-map",
    { map_id: S.live ? null : MID }, () => refresh(true)));
  $("#preview-btn").addEventListener("click", async (e) => {
    e.preventDefault();
    const d = await api("GET", "/api/maps/" + MID + "/player-preview");
    const shown = d.tokens.length, total = S.tokens.length;
    toast(`Players would see ${shown} of ${total} tokens` + (S.map.fog_enabled ? `, and ${(d.map.revealed.match(/1/g) || []).length} revealed squares.` : ". Fog of war is off."), "ok", { ms: 7000 });
  });

  // ---- tools ---------------------------------------------------------------------------
  const hintFor = (t) => (t === "select" && view.three ? "Drag pieces to move them. Drag the table to turn it, right-drag to slide it. Scroll or pinch to zoom." : HINTS[t]);
  const HINTS = {
    select: "Drag tokens to move them. Drag empty space to pan. Scroll or pinch to zoom.",
    pan: "Drag to pan. Scroll or pinch to zoom.",
    measure: "Drag to measure. Diagonals count as one square (5e rule).",
    reveal: "Paint squares to reveal them to players.",
    conceal: "Paint squares to hide them under fog.",
    paint: "Paint terrain. Choose a type in the Brush panel.",
    place: "Click a square to drop a marker. It starts hidden from players.",
    ping: "Click to ping a spot. Everyone sees a ripple there for a few seconds. (Double-click works with any tool.)",
    area: "Click to place the area. For cones and lines, press where it starts and drag to aim.",
    aim: "Aiming: press and drag to point it (cones and lines turn; circles and cubes move). Then Confirm on the right. Esc cancels.",
  };
  function setTool(t) {
    if (t !== "place" && pendingMonster) { pendingMonster = null; renderMonsters(); }
    if (t !== "place" && pendingSummon) pendingSummon = null;
    if (t !== "place" && pendingChest) { pendingChest = null; if (typeof renderChests === "function") renderChests(); }
    if (t !== "select" && t !== "aim" && aim) { aim = null; view.aim = null; renderSelected(); }
    view.tool = t;
    $$("[data-tool]").forEach((b) => { b.classList.toggle("is-on", b.dataset.tool === t); b.setAttribute("aria-pressed", b.dataset.tool === t); });
    $("#hint").textContent = hintFor(t);
    const brushy = ["reveal", "conceal", "paint"].includes(t);
    $("#brush-panel").hidden = !brushy;
    $("#terrain-palette").hidden = t !== "paint";
    $("#fog-all").hidden = t === "paint";
    $("#area-panel").hidden = t !== "area";
    if (brushy && t !== "paint" && !S.map.fog_enabled) toast("Fog of war is off for this map. Turn it on in Map & grid settings so players only see revealed squares.");
  }
  $$("[data-tool]").forEach((b) => b.addEventListener("click", () => setTool(b.dataset.tool)));
  $$("#brush-size [data-b]").forEach((b) => b.addEventListener("click", () => {
    view.brush = Number(b.dataset.b);
    $$("#brush-size [data-b]").forEach((x) => x.classList.toggle("is-on", x === b));
  }));
  $("#brush-size [data-b='1']").classList.add("is-on");
  $("#terrain-palette").replaceChildren(...[...Object.entries(MapView.TERRAIN), ["erase", { fill: "transparent", label: "Erase" }]].map(([k, T]) =>
    h("button", { type: "button", class: k === terrainKind ? "is-on" : "", "data-t": k, onclick: (e) => {
      terrainKind = k; $$("#terrain-palette button").forEach((x) => x.classList.toggle("is-on", x.dataset.t === k));
    } }, h("span", { class: "swatch", style: "background:" + T.fill }), T.label)));
  $$("[data-fog]").forEach((b) => armed(b, () => run("POST", "/api/maps/" + MID + "/fog", { all: b.dataset.fog }), b.dataset.fog === "reveal" ? "Reveal everything?" : "Hide everything?"));
  $("#zoom-in").addEventListener("click", () => view.zoom(1.25));
  $("#zoom-out").addEventListener("click", () => view.zoom(0.8));
  $("#zoom-fit").addEventListener("click", () => { if (view.three) view.three.asked = true; view.fit(); });
  setTool("select");

  // ---- add monsters from the library or the Monster Book -------------------------------------
  let monsters = [], chosen = null;
  async function loadMonsters() {
    try {
      const [lib, book] = await Promise.all([api("GET", "/api/creatures?campaign_id=" + S.map.campaign_id), api("GET", "/api/monster-book")]);
      const have = new Set(lib.creatures.map((c) => c.name.toLowerCase()));
      monsters = lib.creatures.map((c) => ({ key: "c" + c.id, creature_id: c.id, name: c.name, info: [c.cr ? "CR " + c.cr : "", c.max_hp + " HP", "AC " + c.ac].filter(Boolean).join(" · "), from: "Your library" }))
        .concat(book.monsters.filter((m) => !have.has(m.name.toLowerCase())).map((m) => ({ key: "b" + m.name, book: m.name, name: m.name, info: "CR " + m.cr + " · " + m.max_hp + " HP · AC " + m.ac, from: "Monster Book" })));
    } catch (e) { monsters = []; }
    renderMonsters();
  }
  function renderMonsters() {
    const q = $("#mon-q").value.trim().toLowerCase();
    const list = monsters.filter((m) => !q || m.name.toLowerCase().includes(q)).slice(0, 60);
    $("#mon-list").replaceChildren(...(list.length ? list.map((m) => h("li", { class: chosen && chosen.key === m.key ? "is-sel" : "",
      onclick: () => { chosen = m; pendingMonster = null; renderMonsters(); } },
      h("b", null, m.name), h("span", { class: "faint" }, m.info), h("span", { class: "tag" }, m.from))) : [h("li", { class: "faint" }, monsters.length ? "No monsters match." : "No monsters yet.")]));
    const btn = $("#mon-place");
    btn.disabled = !chosen;
    btn.classList.toggle("is-armed", !!pendingMonster);
    $("span", btn).textContent = pendingMonster ? "Click the map… (Esc to cancel)" : chosen ? "Place " + ($("#mon-count").value || 1) + " × " + chosen.name : "Pick a monster";
  }
  function dropMonsters(x, y) {
    const m = pendingMonster, n = Math.max(1, Math.min(20, Number($("#mon-count").value) || 1));
    const body = Object.assign({ count: n, x, y, hidden: $("#mon-hidden").checked }, m.creature_id ? { creature_id: m.creature_id } : { book: m.book });
    run("POST", "/api/maps/" + MID + "/monsters", body, (d) => {
      toast("Added " + d.added.join(", ") + (body.hidden ? " — hidden from players until you show them" : "") + (d.encounter_created ? ". Made an encounter for this map so you can run the fight." : "."), "ok",
        { action: { label: "Open combat", run: () => { location.href = "/combat/" + d.map.encounter_id; } } });
      if (window.FX) FX.sound("hit");
    });
    // stay ready to drop more of the same until another tool is picked
  }
  $("#mon-q").addEventListener("input", renderMonsters);
  $("#mon-count").addEventListener("input", renderMonsters);
  $("#mon-place").addEventListener("click", () => {
    if (!chosen) return;
    pendingMonster = pendingMonster ? null : chosen;
    if (pendingMonster) { setTool("place"); pendingMonster = chosen; const n = Number($("#mon-count").value) || 1; $("#hint").textContent = "Click where " + (n > 1 ? "the " + n + " × " + chosen.name + " go" : "the " + chosen.name + " goes") + ". Keep clicking to add more; pick Move when you're done."; }
    renderMonsters();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && pendingMonster) { pendingMonster = null; setTool("select"); renderMonsters(); } });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && pendingSummon) { pendingSummon = null; aim = null; setTool("select"); renderSelected(); } });
  loadMonsters();

  // ---- spell areas -------------------------------------------------------------------------
  const DAMAGE_COLORS = [["Fire", "#e0714f"], ["Cold", "#7fc4e8"], ["Lightning", "#f3d23a"], ["Acid", "#8fd14f"], ["Poison", "#5fa04a"],
    ["Necrotic", "#7a5a9e"], ["Radiant", "#ffe9a0"], ["Thunder", "#6f8fd6"], ["Psychic", "#d36fb0"], ["Force", "#c8c8e8"], ["Dark", "#222"], ["Plain", "#c7a25e"]];
  const AREA_PRESETS = [
    ["Fireball", "circle", 20, "#e0714f"], ["Burning Hands", "cone", 15, "#e0714f"], ["Lightning Bolt", "line", 100, "#f3d23a"],
    ["Thunderwave", "square", 15, "#6f8fd6"], ["Shatter", "circle", 10, "#6f8fd6"], ["Cone of Cold", "cone", 60, "#7fc4e8"],
    ["Spirit Guardians", "circle", 15, "#ffe9a0"], ["Entangle", "square", 20, "#8fd14f"], ["Web", "square", 20, "#e8e8e8"],
    ["Fog Cloud", "circle", 20, "#9aa0a6"], ["Darkness", "circle", 15, "#222"], ["Cloudkill", "circle", 20, "#5fa04a"],
    ["Breath (cone)", "cone", 15, "#e0714f"], ["Breath (line)", "line", 30, "#8fd14f"],
  ];
  const spec = view.areaSpec;
  function syncSpec() {
    spec.kind = $("#area-kind").value; spec.size = Number($("#area-size").value) || 20;
    spec.width = Number($("#area-width").value) || 5; spec.label = $("#area-label").value.trim(); spec.hidden = $("#area-hidden").checked;
    $("#area-width-wrap").hidden = spec.kind !== "line";
    $$("#area-colors button").forEach((b) => b.classList.toggle("is-on", b.dataset.c === spec.color));
  }
  ["#area-kind", "#area-size", "#area-width", "#area-label", "#area-hidden"].forEach((sel) => $(sel).addEventListener("input", syncSpec));
  $("#area-colors").replaceChildren(...DAMAGE_COLORS.map(([name, c]) => h("button", { type: "button", "data-c": c, title: name, "aria-label": name,
    onclick: () => { spec.color = c; syncSpec(); } }, h("span", { class: "swatch", style: "background:" + c }), name)));
  $("#area-presets").replaceChildren(...AREA_PRESETS.map(([name, kind, size, c]) => h("button", { type: "button", class: "btn btn-sm",
    onclick: () => { $("#area-kind").value = kind; $("#area-size").value = size; $("#area-label").value = name; spec.color = c; syncSpec(); toast(name + ": click the map to place it" + (kind === "cone" || kind === "line" ? ", then drag to aim." : "."), "ok"); } }, name)));
  syncSpec();
  function renderAreas() {
    const shapes = S.map.shapes || [];
    $("#areas-panel").hidden = !shapes.length;
    $("#areas-count").textContent = shapes.length || "";
    $("#areas").replaceChildren(...shapes.map((sh) => {
      const inside = MapView.tokensInShape(sh, S.map, S.tokens).map((t) => t.display);
      const turn = (deg) => run("PATCH", "/api/maps/" + MID + "/shapes/" + sh.id, { dir: (sh.dir || 0) + deg });
      const del = h("button", { type: "button", class: "icon-btn sm", "aria-label": "Remove area", title: "Remove",
        onclick: () => run("DELETE", "/api/maps/" + MID + "/shapes/" + sh.id) }, icon("x", "sm"));
      return h("li", { class: view.selectedShape === sh.id ? "is-sel" : "", onclick: (e) => { if (e.target.closest("button")) return; view.selectedShape = sh.id; view.draw(); renderAreas(); } },
        h("div", { class: "row", style: "align-items:center;gap:6px" },
          h("span", { class: "swatch", style: "background:" + sh.color }),
          h("b", { class: "grow" }, (sh.label || ({ circle: "Circle", cone: "Cone", line: "Line", square: "Cube" })[sh.kind]) + " · " + sh.size + " ft"),
          sh.hidden ? h("span", { class: "faint", title: "Hidden from players" }, icon("eye-off", "sm")) : null,
          sh.kind === "cone" || sh.kind === "line" ? [h("button", { type: "button", class: "icon-btn sm", title: "Turn left", "aria-label": "Turn left", onclick: () => turn(-45) }, icon("rotate-ccw", "sm")),
            h("button", { type: "button", class: "icon-btn sm", title: "Turn right", "aria-label": "Turn right", onclick: () => turn(45) }, icon("refresh-cw", "sm"))] : null,
          h("button", { type: "button", class: "icon-btn sm", title: sh.hidden ? "Show to players" : "Hide from players", "aria-label": "Toggle hidden",
            onclick: () => run("PATCH", "/api/maps/" + MID + "/shapes/" + sh.id, { hidden: !sh.hidden }) }, icon("eye-off", "sm")),
          del),
        h("div", { class: "faint", style: "font-size:.85rem" }, inside.length ? "Inside: " + inside.join(", ") : "Nobody inside"));
    }));
  }
  armed($("#areas-clear"), () => run("DELETE", "/api/maps/" + MID + "/shapes"), "Clear all areas?");

  // ---- turn order (read-only, plus Next turn) -----------------------------------------------
  const encAct = (path) => act("POST", "/api/encounters/" + S.encounter.id + "/" + path, {}, () => refresh(true), { onError: (err) => toast(err.message, "error") });
  function renderTurnbar() {
    const bar = $("#turnbar"), e = S.encounter;
    bar.hidden = !e;
    if (!e) return;
    const missing = e.order.filter((o) => o.init_roll == null).length;
    const cur = e.order.find((o) => o.id === e.current_id);
    bar.replaceChildren(...(e.status === "active" ? [
      h("span", { class: "tb-now" }, h("span", { class: "faint" }, "Round " + e.round + " · "), h("b", null, cur ? cur.name : "—"), cur ? "'s turn" : ""),
      h("button", { type: "button", class: "btn btn-sm", id: "tb-prev", title: "Previous turn (P)", onclick: () => encAct("prev") }, icon("skip-back", "sm"), " Prev", h("span", { class: "kbd" }, "P")),
      h("button", { type: "button", class: "btn btn-sm btn-primary", id: "tb-next", title: "Next turn (N)", onclick: () => encAct("next") }, "Next turn ", icon("skip-forward", "sm"), h("span", { class: "kbd" }, "N")),
      cur && cur.kind === "enemy" ? h("button", { type: "button", class: "btn btn-sm", id: "tb-act", title: "It moves and attacks by itself, then the turn moves on (A)",
        onclick: (e) => letItAct(e.currentTarget) }, icon("zap", "sm"), " Let it act", h("span", { class: "kbd" }, "A")) : null,
      h("button", { type: "button", class: "btn btn-sm", id: "tb-undo", disabled: !e.undo_last, title: e.undo_last ? "Undo: " + e.undo_last : "Nothing to undo",
        onclick: () => act("POST", "/api/encounters/" + e.id + "/undo-last", {}, (d) => { if (d && d.undone) toast("Undone: " + d.undone, "ok"); lastResult = null; enc = null; refresh(true); },
          { onError: (err) => toast(err.message, "error") }) }, icon("undo-2", "sm"), " Undo last action"),
    ] : e.status === "ended" ? [
      h("span", { class: "tb-now faint" }, "Combat over"),
      h("button", { type: "button", class: "btn btn-sm", onclick: () => encAct("reopen") }, icon("rotate-ccw", "sm"), " Reopen"),
    ] : [
      h("span", { class: "tb-now faint" }, "Not started"),
      missing ? h("button", { type: "button", class: "btn btn-sm", title: "Roll initiative for everyone who hasn't got one", onclick: () => encAct("roll") },
        icon("dice-5", "sm"), " Roll initiative (" + missing + ")") : null,
      h("button", { type: "button", class: "btn btn-sm btn-primary", id: "tb-start", onclick: () => missing
        ? act("POST", "/api/encounters/" + e.id + "/roll", {}, () => encAct("start"), { onError: (err) => toast(err.message, "error") })
        : encAct("start") }, icon("play", "sm"), missing ? " Roll & start combat" : " Start combat"),
    ]));
  }
  function renderOrder() {
    renderTurnbar();
    const box = $("#order"), e = S.encounter;
    if (!e) { box.replaceChildren(h("p", { class: "faint", style: "margin:0;font-size:.9rem" }, "Link an encounter in Map & grid settings to show its turn order here.")); return; }
    box.replaceChildren(
      h("div", { class: "row", style: "align-items:center;margin-bottom:6px" },
        h("a", { href: "/combat/" + e.id, style: "font-weight:700" }, e.name),
        h("span", { class: "faint" }, e.status === "active" ? "Round " + e.round : e.status === "ended" ? "ended" : "not started"),
        h("span", { class: "grow" })),
      h("ol", { class: "mini-order" }, e.order.map((o) => h("li", {
        class: (o.id === e.current_id && e.status === "active" ? "is-current" : "") + (["dead", "defeated", "fled"].includes(o.status) ? " is-out" : "") },
        h("span", { class: "i" }, o.init_roll ?? "—"), h("span", { class: "grow" }, o.name), o.hidden ? h("span", { class: "faint", title: "Hidden from players" }, icon("eye-off", "sm")) : null,
        h("span", { class: "faint num" }, o.hp + "/" + o.max_hp)))));
  }

  // ---- tokens ----------------------------------------------------------------------------
  function renderTokens() {
    $("#token-count").textContent = S.tokens.length;
    const hiddenCount = S.tokens.filter((t) => (t.hidden || t.combatant_hidden) && !["trap", "marker"].includes(t.kind)).length;
    $("#reveal-all").hidden = !hiddenCount;
    $("#reveal-all").lastChild.textContent = " Show all hidden (" + hiddenCount + ")";
    $("#tokens").replaceChildren(...(S.tokens.length ? S.tokens.map((t) => h("li", { class: (t.id === selectedToken ? "is-sel" : "") + (t.hidden || t.combatant_hidden ? " is-hidden" : ""), onclick: (e) => { if (e.target.closest("button")) return; selectedToken = t.id; view.selectedId = t.id; view.draw(); renderSelected(); renderTokens(); } },
      h("span", { class: "swatch", style: "background:" + (t.color || MapView.KIND_COLOR[t.kind]) }),
      h("span", { class: "nm" }, t.display),
      h("button", { type: "button", class: "icon-btn sm eye-btn" + (t.hidden || t.combatant_hidden ? " is-off" : ""),
        title: t.hidden || t.combatant_hidden ? "Hidden from players — click to show" : "Players can see this — click to hide",
        "aria-label": (t.hidden || t.combatant_hidden ? "Show " : "Hide ") + t.display,
        onclick: () => run("POST", "/api/tokens/" + t.id + "/visibility", { hidden: !(t.hidden || t.combatant_hidden) }, () => { if (window.FX && (t.hidden || t.combatant_hidden)) FX.sound("start"); }) },
        icon(t.hidden || t.combatant_hidden ? "eye-off" : "sun", "sm")),
      h("span", { class: "faint", style: "font-size:.8rem" }, t.kind),
      (t.notes || "").trim() ? h("span", { class: "c-note tok-note", title: t.notes }, icon("scroll-text", "sm"), h("span", null, t.notes.trim())) : null)) : [h("li", { class: "faint" }, "No tokens yet.")]));
  }
  $("#from-enc").addEventListener("click", () => run("POST", "/api/maps/" + MID + "/tokens/from-encounter"));
  $("#reveal-all").addEventListener("click", () => run("POST", "/api/maps/" + MID + "/reveal", {}, (d) => {
    toast("Showed " + d.revealed + " to the players.", "ok");
    if (window.FX) { FX.banner("Ambush!", "The hidden enemies are revealed", "dmg"); FX.sound("start"); }
  }));
  $("#add-char").addEventListener("change", (e) => {
    const id = Number(e.target.value); e.target.value = "";
    if (id) run("POST", "/api/maps/" + MID + "/tokens", { character_id: id, x: 0, y: 0 });
  });
  let selPending = false;
  function renderSelected() {
    const box = $("#selected-panel");
    const t = S.tokens.find((x) => x.id === selectedToken);
    // typing in the panel (token notes, label, a monster's attacks): wait until they're done
    const ae = document.activeElement;
    if (t && box.contains(ae) && ae.matches("textarea, input[type=text]")) { selPending = true; return; }
    selPending = false;
    box.hidden = !t;
    if (!t) return;
    const patch = (field, to) => run("PATCH", "/api/tokens/" + t.id, { changes: { [field]: { from: t[field], to } } });
    const del = h("button", { type: "button", class: "btn btn-sm btn-quiet btn-danger" }, icon("trash-2", "sm"), " Remove token");
    armed(del, () => run("DELETE", "/api/tokens/" + t.id, {}, () => { selectedToken = null; renderSelected(); }), "Remove from map?");
    const fight = t.combatant_id ? fightPanel(t) : null;
    const keep = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.keep;
    box.replaceChildren(
      fight || h("h3", { class: "rule-head" }, "Selected token"),
      h(fight ? "details" : "div", { class: "token-settings", "data-key": "token-settings", style: "display:grid;gap:8px" },
        fight ? h("summary", { class: "lbl" }, "Token settings") : null,
        h("div", null, h("b", null, t.display), t.hp != null ? h("span", { class: "faint" }, " · " + t.hp + "/" + t.max_hp + " HP") : null,
          t.character_id && !t.combatant_id ? h("div", { class: "faint", style: "font-size:.82rem" }, "HP and conditions come from the character sheet; this token only sets position.") : null),
        h("div", { class: "grid2" },
          h("label", { class: "field" }, h("span", null, "Label"), h("input", { type: "text", value: t.label, placeholder: t.name || "", onchange: (e) => patch("label", e.target.value) })),
          h("label", { class: "field" }, h("span", null, "Type"), h("select", { onchange: (e) => patch("kind", e.target.value) },
            ["pc", "npc", "enemy", "trap", "marker", "object"].map((k) => h("option", { value: k, selected: k === t.kind }, k)))),
          h("label", { class: "field" }, h("span", null, "Size (squares)"), h("select", { onchange: (e) => patch("size", Number(e.target.value)) },
            [[1, "Medium / small"], [2, "Large"], [3, "Huge"], [4, "Gargantuan"]].map(([v, l]) => h("option", { value: v, selected: v === t.size }, l)))),
          h("label", { class: "field" }, h("span", null, "Colour"), h("input", { type: "color", value: t.color || MapView.KIND_COLOR[t.kind], style: "min-height:34px;padding:2px", onchange: (e) => patch("color", e.target.value) }))),
        h("label", { class: "check" }, h("input", { type: "checkbox", checked: t.hidden, onchange: (e) => patch("hidden", e.target.checked) }), "Hidden from players"),
        t.combatant_hidden ? h("div", { class: "faint", style: "font-size:.82rem" }, "This combatant is hidden in the encounter, so players can't see it either way.") : null,
        h("label", { class: "field" }, h("span", null, "Token notes (only you see these)"), h("textarea", { rows: 3, class: "note-input", onchange: (e) => patch("notes", e.target.value) }, t.notes)),
        del));
    L.restoreOpen(box);
    if (keep) { const el = box.querySelector('[data-keep="' + keep + '"]'); if (el) el.focus(); }
  }
  $("#selected-panel").addEventListener("focusout", () => setTimeout(() => { if (selPending) renderSelected(); }, 0));

  // ---- fight from the map: pick a token, click an attack or spell, tap who it's on -----------
  const EID = () => S.map.encounter_id;
  const fighter = (id) => enc && enc.combatants.find((c) => c.id === id);
  const signed = L.signed;
  function ensureEnc() {
    const want = S.encounter ? S.encounter.rev : null;
    if (encLoading || !EID() || (enc && enc.encounter.id === EID() && enc.encounter.rev === want)) return;
    encLoading = true;
    api("GET", "/api/encounters/" + EID()).then((d) => { enc = d; dmBossBar(); }).catch(() => { enc = null; })
      .finally(() => { encLoading = false; renderSelected(); });
  }
  // wait: each roll lands before the next starts, so the d20 is seen before the damage
  const roll = (req) => Dice.roll(Object.assign({ encounter_id: EID() }, req), null, { wait: true });
  // House rule (Settings → Combat): every attack and harmful spell rolls d20 + bonus against AC.
  const toHitRule = () => !enc || !enc.settings || enc.settings.roll_to_hit !== false;
  /* Everything this combatant can do, as buttons.
     single: one target, rolled when it's tapped. many: tap each one it reaches.
     toHit: rolled against each target's AC first. dmg / roll: the damage (or healing). effect: a condition it puts on. */
  // the boss bar for the DM: real HP
  function dmBossBar() {
    const live = enc && enc.encounter && enc.encounter.status === "active";
    L.bossBar(live ? enc.combatants.filter((c) => c.boss && !c.hidden && c.status !== "fled").map(L.dmBoss) : []);
  }
  function actionsFor(c) {
    const out = [], rule = toHitRule();
    if (c.linked) {
      (c.attacks || []).forEach((a, i) => !a.has_dmg && !a.has_hit && (a.extra_moves || a.stance > 1 || a.stance_hit) ? out.push({ name: a.name, instant: true, noUse: true, icon: "zap",
        cooldown: a.cooldown || 0, cdName: a.name,
        info: [a.extra_moves ? "+" + a.extra_moves + " extra moves" : "", a.stance > 1 ? (a.stance === 2 ? "double damage" : "×" + a.stance + " damage") : "", (a.stance_hit ? (a.stance_hit > 0 ? "+" : "") + a.stance_hit + " to hit" : "")].filter(Boolean).join(", ") + " this turn",
        run: () => act("POST", "/api/combatants/" + c.id + "/surge", { index: i }, () => { enc = null; say(c.id, c.name + " uses " + a.name + ".", "hit"); refresh(true); },
          { onError: (e) => toast(e.message, "error") }) })
        : !a.has_dmg && !a.has_hit ? (a.ac
        // no dice: "+2 ac to target" is cast like a buff spell; anything else is just a note
        ? out.push(spellAction(c, L.spellView({ name: a.name, effect: a.ac > 0 ? "buff" : "debuff", condition: a.name, ac: a.ac, cooldown: a.cooldown || 0, move: true }), null))
        : null) : a.cast ? out.push(Object.assign(spellAction(c, L.spellView(a.cast), { spell: a.cast }), { single: true, icon: "swords", reach: a.reach }))
        : out.push({ name: a.name || "Attack", heal: !!a.heal, single: !a.area, aimArea: a.area || null, icon: a.heal ? "heart" : "swords", reach: a.heal ? null : a.reach,
        cooldown: a.cooldown || 0, cdName: a.name, look: a.look || "",
        info: (a.area ? areaText(a.area) + " · " : "") + (a.heal ? "heals" : a.has_hit ? "attack roll" : rule ? "d20 to hit" : "damage"),
        toHit: a.heal ? null : a.has_hit ? () => roll({ check: { type: "attack", key: i, combatant_id: c.id } })
          : rule ? () => roll({ expression: "1d20", label: (a.name || "Attack") + " attack", kind: "attack", subject: c.name }) : null,
        dmg: a.has_dmg ? (crit) => roll({ check: { type: "damage", key: i, combatant_id: c.id }, crit }) : null }));
      ((c.reaction && c.reaction.prime) || []).forEach((r) => out.push({ name: r.name, instant: true, noUse: true, icon: "flame",
        info: "cast it now · a hit sets it off: +" + (r.bonus || "1d12") + " on the next hit",
        run: () => dmReact(c, "prime", { name: r.name }).then((d) => { L.reactionDone(d && d.reaction, c.name); if (d) say(c.id, c.name + " casts " + r.name + ".", "heal"); }) }));
      const ws = c.wild_shape, wsAct = (body, msg) => act("POST", "/api/characters/" + c.character_id + "/wild-shape", body,
        () => { enc = null; say(c.id, msg, "heal"); refresh(true); }, { onError: (e) => toast(e.message, "error") });
      if (ws && ws.active) out.push({ name: "Change back", instant: true, noUse: true, icon: "undo-2", heal: true,
        info: (ws.label || "Wild Shape") + ": " + ws.active.name + " · bonus action", run: () => wsAct({ back: true }, c.name + " changes back.") });
      else if (ws) ws.forms.filter((f) => !f.trump || ws.trump_ready).forEach((f) => out.push({ name: (f.trump ? "★ Trump card: " : (ws.label || "Wild Shape") + ": ") + f.name, instant: true, noUse: true,
        icon: f.trump ? "crown" : /weapon/i.test(ws.form_word || "") ? "swords" : "paw-print", heal: true,
        info: (ws.keep_body ? (f.ac_bonus ? "+" + f.ac_bonus + " AC · " : "") : f.hp + " HP · AC " + f.ac + " · ") + f.attacks.join(", ") + (f.trump ? " · once per long rest" : (ws.unlimited ? " · unlimited" : (f.cost > 1 ? " · " + f.cost + " uses" : "") + " · " + ws.left + "/" + ws.uses + " left")),
        run: () => wsAct({ form: f.index }, ws.keep_body ? c.name + ": " + f.name + "." : c.name + " becomes " + (f.trump ? "the " : /^[aeiou]/i.test(f.name) ? "an " : "a ") + f.name + ".") }));
      (c.surges || []).forEach((g) => out.push({ name: g.name, instant: true, noUse: true, icon: "zap", cooldown: g.cooldown || 0, cdName: g.name,
        info: "+" + g.extra_moves + " action" + (g.extra_moves === 1 ? "" : "s") + " this turn",
        run: () => act("POST", "/api/combatants/" + c.id + "/surge", { spell: g.index }, () => { enc = null; say(c.id, c.name + " uses " + g.name + ".", "hit"); refresh(true); },
          { onError: (e) => toast(e.message, "error") }) }));
      (c.spells || []).forEach((s) => out.push(s.aura
        ? { name: s.name, instant: true, noUse: true, icon: s.aura_on ? "check" : "zap", heal: !!s.aura_on,
          info: (s.aura_on ? "ON · click to switch off · " : "click to switch on · ") + L.spellWhat(L.spellView(s)),
          run: () => act("POST", "/api/characters/" + c.character_id + "/aura", { index: s.index, on: !s.aura_on }, (d) => {
            enc = null; if (d && d.aura) say(c.id, d.aura.name + (d.aura.on ? " is on: " + (d.aura.who.join(", ") || "everyone in range already had it") : " is off") + ".", "heal"); refresh(true);
          }, { onError: (e) => toast(e.message, "error") }) }
        : spellAction(c, L.spellView(s), { spell: s.index })));
    } else {
      const sb = c.statblock || {};
      L.attackLines(sb.attacks).forEach((a) => out.push(monsterAction(c, a, false, rule)));
      if (c.boss && c.boss.phase === 2) L.attackLines(c.boss.phase2).forEach((a) => { // from half HP
        const x = monsterAction(c, a, false, rule); x.info = "Phase 2 · " + (x.info || ""); out.push(x); });
      L.monsterSpells(sb.spells).concat(L.copiedSpells(sb)).forEach((s) => out.push(spellAction(c, s, null)));
    }
    return out;
  }
  // A spell (or a sheet row that works like one): the server casts it on whoever is picked.
  function spellAction(c, s, body) {
    const helps = L.spellHelps(s);
    return { name: s.name, icon: L.KIND_ICON[s.kind] || "zap", heal: helps, cast: { spell: s, body: body || { spell: s } },
      aimArea: s.area || null, single: s.targets === 1, cooldown: s.cooldown || (s.per_fight ? 999 : 0), cdName: s.name,
      info: [L.levelWord(s), s.area && !s.zone ? areaText(s.area) : "", L.spellWhat(s), L.spellLands(s, s.dc ? { dc: s.dc } : c.spellcasting, toHitRule()), s.per_rest && s.used ? "USED — back after a long rest" : ""].filter(Boolean).join(" · ") };
  }
  /* Cast it: the server spends the slot, rolls to hit or the saves, the damage or healing,
     and leaves the effect. Then the panel says what happened (with Undo for the HP). */
  function castNow(c, a, ids) {
    const slot = aim && aim.cast ? aim.slot : null, free = aim && aim.cast ? aim.free : false;
    // a spell that changes the ground (Mend Earth) sends the squares it covers
    const ground = a.cast.spell.terrain && view.aim ? { map_id: MID, cells: MapView.shapeCells(view.aim.shape, S.map) } : {};
    if (summonAt) { ground.at = summonAt; summonAt = null; }
    aim = null; view.aim = null; setTool("select"); renderSelected(); view.draw();
    L.castSpell(EID(), Object.assign({ caster_id: c.id, targets: ids, slot: slot || null, free: !!free }, ground, a.cast.body), (d) => {
      if (!d || !d.cast) { renderSelected(); return; }
      const was = enc && enc.combatants;
      enc = d;
      L.offerParry(d, was, (cid) => L.parry(cid, () => { enc = null; refresh(true); }));
      L.offerReactions(d, was, dmReact);
      const r = d.cast, hows = r.targets.map((t) => t.how);
      const kind = r.kind === "heal" || L.spellHelps(r) ? "heal" : hows.includes("crit") ? "crit" : hows.length && hows.every((x) => x === "miss" || x === "saved") ? "miss" : "hit";
      say(c.id, r.summary, kind, r.targets.some((t) => t.amount != null));
      if (lastResult) lastResult.takeBack = r.undo;
      refresh(true);
    });
  }
  // the slot to cast a levelled spell with (heroes who track slots on their sheet)
  function slotPicker(c, s) {
    if (!s.level || !c.linked) return null;
    const slots = c.spell_slots || {}, lvls = Object.keys(slots).map(Number).filter((n) => n >= s.level).sort((x, y) => x - y);
    if (!lvls.length) return null;
    return h("label", { class: "field", style: "margin:6px 0" }, h("span", null, "Spell slot"),
      h("select", { onchange: (e) => { aim.slot = Number(e.target.value); } }, lvls.map((n) => h("option", { value: n, selected: n === (aim.slot || s.level) },
        "Level " + n + " — " + (slots[n].max - slots[n].used) + " left" + (n > s.level ? " (upcast)" : "")))));
  }
  // One line of a monster's Attacks or Spells box. Spells can reach several targets.
  function monsterAction(c, a, spell, rule) {
    if (a.check) return { name: a.name, instant: true, icon: "dice-5", cooldown: a.cooldown || 0, cdName: a.name,
      info: "roll " + a.check + (a.beat != null ? " · beat " + a.beat : a.dc != null ? " · DC " + a.dc : ""),
      run: async () => {
        const r = await roll({ expression: a.check, label: a.name, kind: "custom", subject: c.name });
        if (!r) return;
        const v = L.checkVerdict(a, r.total);
        say(c.id, a.name + ": rolled " + r.total + (v ? " — " + v : "") + ".", v && !/^(beats|makes)/.test(v) ? "miss" : "hit");
      } };
    const kind = a.heal ? "heal" : "damage";
    const dmg = a.dmg ? (crit) => roll({ expression: a.dmg, label: a.name + (a.heal ? " healing" : " damage"), kind, subject: c.name, crit }) : null;
    const toHit = a.heal ? null : a.hit || rule ? () => roll({ expression: "1d20" + (a.hit || ""), label: a.name + " attack", kind: "attack", subject: c.name }) : null;
    const effect = a.condition || a.push ? { name: a.name, condition: a.condition || (a.push ? "Knocked back" : ""), rounds: a.rounds, ac: 0, push: a.push || 0 } : null;
    const info = [toHit ? (a.hit || "+0") + " to hit" : "", a.dmg ? (a.heal ? "heals " : "") + a.dmg + (a.heal || toHit ? "" : " damage") : "",
      a.condition ? a.condition + (a.rounds ? " " + a.rounds + " rds" : "") : ""].filter(Boolean).join(" · ");
    const icon = a.heal ? "heart" : spell ? (a.dmg ? "wand-sparkles" : "zap") : "swords";
    const aimArea = a.aimArea || null, shown = (aimArea ? areaText(aimArea) + " · " : "") + info;
    return spell || a.area || aimArea
      ? { name: a.name, many: true, heal: a.heal, icon, info: shown, toHit, effect, aimArea, dmg, roll: dmg ? () => dmg(false) : null, crit: dmg && !a.heal ? () => dmg(true) : null,
        cooldown: a.cooldown || 0, cdName: a.name, look: a.look || "" }
      : { name: a.name, single: true, heal: a.heal, icon, info: shown, toHit, effect, dmg, cooldown: a.cooldown || 0, cdName: a.name, reach: spell ? null : a.reach, look: a.look || "" };
  }
  function say(by, text, kind, undo) {
    lastResult = { by, text, kind, undo };
    renderSelected();
    if (window.FX) FX.sound(kind === "miss" ? "fumble" : kind === "heal" ? "heal" : kind === "crit" ? "crit" : "hit");
  }
  const undoHp = () => act("POST", "/api/encounters/" + EID() + "/undo", {}, () => { lastResult = null; refresh(true); });
  // a reaction to the hit (Deflect Attacks) wants to know the move, and whether it came from range
  const moveInfo = () => moveNow ? { move: moveNow.name || "", ranged: moveNow.reach == null && !moveNow.heal } : {};
  const dmReact = (c, kind, body) => L.dmReact(c, kind, body, () => { enc = null; refresh(true); });
  const hpTo = (target, op, amount, by, after) => act("POST", "/api/encounters/" + EID() + "/damage",
    Object.assign({ targets: [target.id], amount, op, attacker_id: by.id }, op === "damage" ? moveInfo() : {}), (d) => {
      L.offerParry(d, enc && enc.combatants, (cid) => L.parry(cid, () => { enc = null; refresh(true); }));
      L.offerReactions(d, enc && enc.combatants, dmReact);
      refresh(true); if (after) after();
    }, { onError: (e) => toast(e.message, "error") });
  const putEffect = (c, target, s, after) => act("POST", "/api/encounters/" + EID() + "/conditions",
    { targets: [target.id], name: s.condition || s.name, rounds: s.rounds, ac: s.ac || null, caster_id: c.id, note: s.condition && s.condition !== s.name ? s.name : "", push: s.push || 0 },
    () => { refresh(true); if (after) after(); }, { onError: (e) => toast(e.message, "error") });
  // Roll to hit against the target's AC: { hit, crit, text } or null if the roll failed to happen.
  async function rollToHit(a, target) {
    const r = await a.toHit();
    if (!r) return null;
    const nat = r.result && r.result.natural, crit = nat === 20;
    const hit = crit || (nat !== 1 && r.total >= target.ac);
    return { hit, crit, text: r.total + " vs AC " + target.ac + (nat === 1 ? ", natural 1" : crit ? ", natural 20" : "") };
  }

  const SHAPE_WORD = { cone: "cone", line: "line", square: "cube", circle: "radius" };
  const areaText = (ar) => ar.size + " ft " + SHAPE_WORD[ar.kind] + (ar.range ? " · range " + ar.range + " ft" : "");
  /* Area attacks (Wide Slash: 10 ft cone, range 20): the area appears by the attacker pointing
     at the nearest enemy; drag on the map to aim it (it can't go past the range), see who's
     caught, then Confirm. One attack roll against each one's AC (house rule), one damage roll for all it hits. */
  function startAim(c, a) {
    const me = S.tokens.find((t) => t.combatant_id === c.id);
    if (!me) { toast("Put " + c.name + " on the map first.", "error"); return; }
    const from = [me.x + me.size / 2, me.y + me.size / 2], fromR = me.size / 2, ar = a.aimArea;
    const foes = S.tokens.filter((t) => t.combatant_id && t.id !== me.id && fighter(t.combatant_id) && (fighter(t.combatant_id).kind === "enemy") !== (c.kind === "enemy")
      && !["dead", "defeated"].includes(t.status));
    const near = foes.sort((p, q) => Math.hypot(p.x - me.x, p.y - me.y) - Math.hypot(q.x - me.x, q.y - me.y))[0];
    const to = near ? [near.x + near.size / 2, near.y + near.size / 2] : [from[0] + 1, from[1]];
    const ang = Math.atan2(to[1] - from[1], to[0] - from[0]);
    const shape = { kind: ar.kind, size: ar.size, width: 5, dir: Math.round(ang * 180 / Math.PI / 5) * 5, label: a.name };
    if (ar.kind === "cone" || ar.kind === "line") { const r = shape.dir * Math.PI / 180; shape.x = from[0] + Math.cos(r) * fromR; shape.y = from[1] + Math.sin(r) * fromR; }
    else { shape.x = to[0]; shape.y = to[1]; }
    aim = { by: c.id, act: a, area: true, amount: null, done: new Set(), half: false };
    view.aim = { shape, from, fromR, range: ar.range || 0, hits: new Set() };
    if (ar.kind !== "cone" && ar.kind !== "line") [shape.x, shape.y] = view.clampAim(shape.x, shape.y);
    view.aim.hits = new Set(MapView.tokensInShape(shape, S.map, S.tokens).map((t) => t.id));
    setTool("aim");
    $("#hint").textContent = a.name + ": " + HINTS.aim;
    renderSelected();
    view.draw();
  }
  // who's caught in the aimed area (not the attacker): everyone standing in it, allies too
  // (friendly fire), except the ones the DM taps to spare
  const inTheArea = (c) => {
    if (!view.aim) return [];
    return [...view.aim.hits].map((id) => S.tokens.find((t) => t.id === id))
      .filter((t) => t && t.combatant_id && t.combatant_id !== c.id).map((t) => fighter(t.combatant_id)).filter(Boolean);
  };
  const caught = (c) => inTheArea(c).filter((x) => !(aim && aim.spared && aim.spared.has(x.id)));
  const isAlly = (c, x) => (x.kind === "enemy") === (c.kind === "enemy");
  async function confirmAim() {
    const cur = aim, c = fighter(cur.by), a = cur.act, targets = caught(c);
    const ground = a.cast && a.cast.spell.terrain;
    if (!targets.length && !ground) { toast("Nobody's in it yet. Drag on the map to aim it.", "error"); return; }
    if (a.technique) { // Yamato's Phantom Blade: every enemy in the cone, through the technique (rolls, knockback, cooldown)
      const foes = targets.filter((x) => !isAlly(c, x)).map((x) => x.id);
      if (!foes.length) { toast("No enemies in it. Drag on the map to aim it.", "error"); return; }
      view.aim = null; aim = null; setTool("select"); renderSelected();
      api("POST", "/api/encounters/" + EID() + "/technique", { op_id: L.uid(), caster_id: c.id, index: a.technique.index, targets: foes })
        .then((d) => { if (d && d.technique) toast(d.technique.summary, "ok", { ms: 9000 }); enc = null; refresh(true); })
        .catch((e) => toast(e.message, "error"));
      return;
    }
    if (a.cast) { castNow(c, a, targets.map((x) => x.id)); return; }
    const at = view.aim ? [view.aim.shape.x, view.aim.shape.y] : null; // where the area was (an earthquake shakes from there)
    view.aim = null; aim = null; setTool("select"); renderSelected();
    useMove(c, a);
    // one attack roll for the whole area, checked against each one's AC; one damage roll
    let swing = null;
    if (a.toHit) { swing = await a.toHit(); if (!swing) return; }
    const nat = swing && swing.result && swing.result.natural;
    let amount = null;
    if (a.dmg) { const d = await a.dmg(nat === 20 && !a.heal); if (!d) return; amount = Math.max(0, d.total); }
    const lines = [], hits = [];
    for (const target of targets) {
      let how = "", crit = false;
      if (swing) {
        crit = nat === 20;
        const hit = crit || (nat !== 1 && swing.total >= target.ac), text = swing.total + " vs AC " + target.ac + (nat === 1 ? ", natural 1" : crit ? ", natural 20" : "");
        if (!hit) { lines.push("missed " + target.name + " (" + text + ")"); hits.push([target.id, "miss"]); continue; }
        how = " (" + text + ")";
      }
      hits.push([target.id, crit ? "crit" : "hit"]);
      const n = amount;
      if (a.effect) putEffect(c, target, a.effect);
      if (n != null) {
        await hpTo(target, a.heal ? "heal" : "damage", n, c);
        lines.push((crit ? "CRIT on " : a.heal ? "healed " : "hit ") + target.name + " for " + n + how);
      } else lines.push((a.effect ? (a.effect.condition || a.effect.name) + " on " : "hit ") + target.name + how);
    }
    if (hits.length) showFx(c, a, hits, at);
    say(c.id, a.name + ": " + (lines.join("; ") || "no one") + ".", lines.some((l) => !l.startsWith("missed")) ? "hit" : "miss");
  }

  // A move with a cooldown starts recharging once it's used (only in a running fight).
  // feet between two fighters' tokens on this map (5 ft side by side), or null if either isn't on it
  function feetBetween(aId, bId) {
    const ta = S.tokens.find((t) => t.combatant_id === aId), tb = S.tokens.find((t) => t.combatant_id === bId);
    if (!ta || !tb) return null;
    const gx = Math.max(0, tb.x - (ta.x + ta.size), ta.x - (tb.x + tb.size)), gy = Math.max(0, tb.y - (ta.y + ta.size), ta.y - (tb.y + tb.size));
    const per = !S.map.scale_unit || S.map.scale_unit === "ft" ? Number(S.map.scale_value) || 5 : 5;
    return (Math.ceil(Math.max(gx, gy) - 1e-6) + 1) * per;
  }
  // everyone watching sees the attack: a slash, a bite, a fire bolt... (how: hit, crit, miss, saved)
  function showFx(c, a, hits, at) {
    api("POST", "/api/maps/" + MID + "/fx", { by: c.id, name: a.name, kind: a.heal ? "heal" : "damage", style: a.look || "", area: a.aimArea ? Object.assign({}, a.aimArea, at ? { at } : {}) : null, targets: hits.map(([id, how]) => ({ id, how })) })
      .then((d) => view.setPings(d.pings)).catch(() => { /* the animation is a nicety */ });
  }
  function useMove(c, a) {
    if (!a.cooldown || !enc || enc.encounter.status !== "active") return;
    act("POST", "/api/combatants/" + c.id + "/cooldown", { name: a.cdName, turns: a.cooldown }, () => { enc = null; refresh(true); },
      { onError: (e) => toast(e.message, "error") });
  }
  const cdLeft = (c, name) => { const x = (c.conditions || []).find((k) => k.cooldown === name && !k.expired && k.rounds_left > 0 && k.encounter_id === EID()); return x ? x.rounds_left : 0; };
  let offTurnArmed = null; // "combatant:move" armed by a first click when it isn't their turn

  let moveNow = null; // the move being made right now (for the hit's details)
  async function arm(c, a) {
    lastResult = null;
    moveNow = a;
    if (a.instant) { if (!a.noUse) useMove(c, a); await a.run(); return; } // a plain roll: no target to pick
    if (a.cast && a.cast.spell.zone) { castNow(c, a, []); return; } // Spirit Guardians: around the caster, it finds who's in it
    if (a.cast && !a.aimArea) {
      const s = a.cast.spell;
      aim = { by: c.id, act: a, done: new Set(), cast: true, slot: s.level || null, free: false };
      if (L.spellHelps(s) && a.single && /\bself\b/i.test(s.notes || "")) { castNow(c, a, [c.id]); return; } // Shield: on yourself, straight away
      if (s.summon && !s.dice) { // a clone: tap the square where it appears
        pendingSummon = { c, a }; setTool("place"); view.mark = null;
        $("#hint").textContent = a.name + ": click the square where " + s.summon + " appears. Esc cancels.";
        renderSelected();
        return;
      }
      setTool("select");
      $("#hint").textContent = a.name + ": tap " + (a.single ? "who it's on" : "each one it reaches, then Cast") + " on the map. Esc cancels.";
      renderSelected();
      return;
    }
    if (a.aimArea) { startAim(c, a); if (a.cast && aim) Object.assign(aim, { cast: true, slot: a.cast.spell.level || null, free: false }); return; }
    aim = { by: c.id, act: a, amount: null, done: new Set(), half: false };
    if (a.roll) { // area / healing spells: roll once, then every tap gets the same amount
      const r = await a.roll();
      if (!r) { aim = null; renderSelected(); return; }
      aim.amount = Math.max(0, r.total);
    }
    setTool("select");
    $("#hint").textContent = a.name + ": tap " + (a.single ? "who it's aimed at" : "each one it reaches") + " on the map. Esc cancels.";
    renderSelected();
  }
  function stopAim() { const wasArea = aim && aim.area; aim = null; view.aim = null; setTool(wasArea ? "select" : view.tool); renderSelected(); view.draw(); }
  async function aimAt(t) {
    const cur = aim, c = fighter(cur.by), a = cur.act;
    const target = t && t.combatant_id ? fighter(t.combatant_id) : null;
    if (!t) return;
    if (!target) { toast((t.display || "That token") + " isn't a fighter, just a marker on the map. Heroes and monsters in the fight can be targeted.", "error"); return; }
    const helpful = a.heal || (a.cast && L.spellHelps(a.cast.spell));
    if (target.id === c.id && !helpful) { toast(c.name + " can't hit themselves.", "error"); return; } // heals and buffs on yourself are fine
    if (a.reach && !cur.area && !freeMove) { // physical moves reach the enemies right next to them (Free move ignores it)
      const d = feetBetween(c.id, target.id);
      if (d != null && d > a.reach) { toast(target.name + " is " + d + " ft away — " + a.name + " only reaches " + a.reach + " ft. Move " + c.name + " next to them first (or switch on Free move).", "error"); return; }
    }
    if (cur.cast && !cur.area) {
      if (a.single) { castNow(c, a, [target.id]); return; }
      cur.done.has(target.id) ? cur.done.delete(target.id) : cur.done.add(target.id);
      renderSelected();
      return;
    }
    if (a.single) {
      aim = null; setTool(view.tool);
      let crit = false, how = "", used = false;
      // the move's cooldown starts once its roll has gone through (a refused roll, e.g. no actions left, doesn't use it)
      const spend = () => { if (!used) { used = true; useMove(c, a); } };
      if (a.toHit) {
        const r = await rollToHit(a, target);
        if (!r) { renderSelected(); return; }
        spend();
        if (!r.hit) { showFx(c, a, [[target.id, "miss"]]); say(c.id, a.name + ": missed " + target.name + " (" + r.text + ").", "miss"); return; }
        crit = r.crit; how = " (" + r.text + ")";
      }
      if (a.effect) putEffect(c, target, a.effect, a.dmg ? null : () => say(c.id, a.name + ": " + target.name + " is " + a.effect.condition + how + ".", "hit"));
      if (!a.dmg) { spend(); showFx(c, a, [[target.id, crit ? "crit" : "hit"]]); if (!a.effect) say(c.id, a.name + ": hit " + target.name + how + ".", "hit"); return; }
      const d = await a.dmg(crit && !a.heal);
      if (!d) { renderSelected(); return; }
      spend();
      showFx(c, a, [[target.id, crit ? "crit" : "hit"]]);
      const n = Math.max(0, d.total);
      hpTo(target, a.heal ? "heal" : "damage", n, c, () => say(c.id, a.heal ? a.name + ": healed " + target.name + " for " + n + "."
        : (crit ? "Critical hit! " : "Hit! ") + n + " damage to " + target.name + " with " + a.name + how + (a.effect ? ", and " + a.effect.condition : "") + ".",
        a.heal ? "heal" : crit ? "crit" : "hit", true));
      return;
    }
    // spells that reach several: each tap lands on one more (rolling to hit each one first)
    if (cur.done.has(target.id)) return;
    const first = !cur.done.size;
    cur.done.add(target.id);
    renderSelected();
    let how = "", crit = false;
    if (a.toHit) {
      const r = await rollToHit(a, target);
      if (!r) { cur.done.delete(target.id); renderSelected(); return; }
      if (first) useMove(c, a);
      if (!r.hit) { showFx(c, a, [[target.id, "miss"]]); say(c.id, a.name + ": missed " + target.name + " (" + r.text + ").", "miss"); return; }
      how = " (" + r.text + ")";
      crit = r.crit;
      showFx(c, a, [[target.id, crit ? "crit" : "hit"]]);
    } else if (first) useMove(c, a);
    if (crit && a.crit && cur.amount != null) { // natural 20: this one takes double dice
      const d = await a.crit();
      if (d) {
        const n = Math.max(0, d.total);
        if (a.effect) putEffect(c, target, a.effect);
        hpTo(target, "damage", n, c, () => say(c.id, "Critical hit! " + a.name + ": " + n + " damage to " + target.name + how + ".", "crit", true));
        return;
      }
    }
    if (a.effect && cur.amount == null) {
      putEffect(c, target, a.effect, () => say(c.id, a.name + ": " + (a.effect.condition || a.effect.name) + " on " + target.name + how + ".", a.toHit ? "hit" : "heal"));
      return;
    }
    if (a.effect) putEffect(c, target, a.effect);
    const half = !a.heal && cur.half, n = half ? Math.floor(cur.amount / 2) : cur.amount;
    hpTo(target, a.heal ? "heal" : "damage", n, c, () => say(c.id, a.name + ": " + (a.heal ? "healed " + target.name + " for " + n
      : n + " damage to " + target.name + (half ? " (saved, half)" : "") + how) + ".", a.heal ? "heal" : "hit", true));
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && aim) stopAim(); });

  function fightPanel(t) {
    ensureEnc();
    const c = fighter(t.combatant_id);
    if (!c) return h("div", null, h("h3", { class: "rule-head" }, t.display), h("p", { class: "faint", style: "margin:0" }, encLoading || !enc ? "Loading…" : "This token's combatant was removed from the fight."));
    const isTurn = enc.encounter.status === "active" && enc.encounter.current_id === c.id;
    const pct = c.max_hp ? Math.max(0, Math.min(100, Math.round(c.hp / c.max_hp * 100))) : 0;
    const acts = actionsFor(c);
    const a = aim && aim.by === c.id ? aim.act : null;
    // aiming: one big instruction instead of the buttons
    const inArea = a && aim.area ? caught(c) : [];
    const castBox = a && aim.cast && !aim.area ? L.castPanel({ spell: a.cast.spell, chosen: aim.done, busy: false, result: null,
      people: enc.combatants.filter((x) => (x.id === c.id ? L.spellHelps(a.cast.spell) : !["dead", "defeated", "fled"].includes(x.status) || aim.done.has(x.id)))
        .map((x) => ({ id: x.id, name: x.id === c.id ? x.name + " (self)" : x.name, ally: (x.kind === "enemy") === (c.kind === "enemy"),
          info: a.cast.spell.kind === "heal" ? x.hp + "/" + x.max_hp + " HP" : "AC " + x.ac })),
      slots: c.linked && Object.keys(c.spell_slots || {}).length ? c.spell_slots : null, slot: aim.slot, free: aim.free, allowFree: true,
      lands: L.spellLands(a.cast.spell, c.spellcasting, toHitRule()),
      onToggle: (p) => { aim.done.has(p.id) ? aim.done.delete(p.id) : aim.done.add(p.id); renderSelected(); },
      onSlot: (n) => { aim.slot = n; }, onFree: (v) => { aim.free = v; renderSelected(); },
      onCast: () => castNow(c, a, [...aim.done]), onCancel: stopAim }) : null;
    const aiming = castBox ? null : a && aim.area ? h("div", { class: "fight-aim" },
      h("div", { class: "fa-head" }, icon(a.icon, "sm"), h("b", null, a.name), h("span", { class: "tag" }, areaText(a.aimArea))),
      h("p", { class: "fa-ask" }, a.aimArea.kind === "line" && a.aimArea.range ? "Press where it starts (inside the dotted ring), then drag the way it should run."
        : a.aimArea.kind === "cone" || a.aimArea.kind === "line" ? "Click or drag where it should point. It comes out of " + c.name + "."
        : "Drag on the map to aim it" + (a.aimArea.range ? ", anywhere inside the dotted ring." : " from " + c.name + ".")),
      a.cast && a.cast.spell.terrain ? h("p", { class: "faint", style: "margin:0 0 6px;font-size:.88rem" },
        a.cast.spell.terrain === "rock" ? "Rock rises in the highlighted squares, but not under anyone standing there."
          : a.cast.spell.terrain === "steel" ? "A steel wall rises in the highlighted squares (not under anyone). Two stand at once: a third folds the oldest back down."
          : "Rock, rubble and pits in the highlighted squares go back to plain ground.")
      : inTheArea(c).length ? h("div", { class: "aim-in", style: "margin:0 0 6px;font-size:.88rem" }, h("span", { class: "faint" }, "In it (tap someone to spare them): "),
        inTheArea(c).map((x) => { const spared = aim.spared && aim.spared.has(x.id), ally = isAlly(c, x);
          return h("button", { type: "button", class: "tag" + (spared ? " is-off" : ally ? " is-bad" : ""), style: "margin:2px;cursor:pointer" + (spared ? ";text-decoration:line-through;opacity:.6" : ""),
            title: spared ? "Spared: click to put them back in it" : ally ? "An ally! Click to spare them" : "Click to spare them",
            onclick: () => { aim.spared = aim.spared || new Set(); spared ? aim.spared.delete(x.id) : aim.spared.add(x.id); renderSelected(); } },
            (ally && !spared ? "⚠ " : "") + x.name + (ally ? " (ally)" : "")); }))
        : h("p", { class: "faint", style: "margin:0 0 6px;font-size:.88rem" }, "Nobody's in it yet."),
      a.cast ? h("p", { class: "faint", style: "margin:0 0 6px;font-size:.85rem" }, [L.spellWhat(a.cast.spell), L.spellLands(a.cast.spell, c.spellcasting, toHitRule())].filter(Boolean).join(" · ")) : null,
      a.cast ? slotPicker(c, a.cast.spell) : null,
      a.toHit && !a.cast ? h("p", { class: "faint", style: "margin:0 0 6px;font-size:.85rem" }, "One attack roll, checked against each one's AC; everyone it hits takes the same damage (a natural 20 crits them all).") : null,
      h("div", { class: "row", style: "gap:8px" },
        h("button", { type: "button", class: "btn btn-primary", disabled: !inArea.length && !(a.cast && a.cast.spell.terrain), onclick: confirmAim }, icon("check", "sm"),
          " Confirm" + (inArea.length && !(a.cast && a.cast.spell.terrain) ? " · " + inArea.length : "")),
        h("button", { type: "button", class: "btn btn-sm", onclick: stopAim }, "Cancel")))
    : a ? h("div", { class: "fight-aim" + (a.heal ? " is-heal" : "") },
      h("div", { class: "fa-head" }, icon(a.icon, "sm"), h("b", null, a.name),
        aim.amount != null ? h("span", { class: "tag" }, (a.heal ? "heals " : "") + aim.amount + (a.heal ? "" : " damage")) : null),
      h("p", { class: "fa-ask" }, a.single ? "Now tap who " + c.name + " " + (a.heal ? "heals" : "attacks") + " on the map."
        : aim.done.size ? "Tap anyone else it reaches, or Done." : "Now tap each one it reaches on the map."),
      a.toHit ? h("p", { class: "faint", style: "margin:0 0 6px;font-size:.85rem" }, a.single ? "It rolls a d20 to hit against their AC; on a hit it " + (a.dmg ? "rolls and deals the damage." : "lands.")
        : "Each one you tap gets its own d20 roll against their AC" + (aim.amount != null ? "; a hit takes the " + aim.amount + "." : ".")) : null,
      a.save ? h("label", { class: "check" }, h("input", { type: "checkbox", checked: aim.half, onchange: (e) => { aim.half = e.target.checked; } }), "This one saved: half damage") : null,
      h("button", { type: "button", class: "btn btn-sm" + (aim.done.size ? " btn-primary" : ""), onclick: stopAim }, aim.done.size ? "Done" : "Cancel")) : null;
    const res = lastResult && lastResult.by === c.id ? h("div", { class: "fight-result is-" + lastResult.kind, role: "status" },
      h("span", null, lastResult.text), lastResult.takeBack ? h("button", { type: "button", class: "btn btn-sm btn-quiet take-back", title: "A misclick? Undo the whole cast",
        onclick: () => L.takeBack(EID(), lastResult.takeBack, () => { lastResult = null; enc = null; refresh(true); }) }, icon("undo-2", "sm"), " Take it back")
        : lastResult.undo ? h("button", { type: "button", class: "btn btn-sm btn-quiet", onclick: undoHp }, icon("undo-2", "sm"), " Undo") : null) : null;
    const amt = h("input", { type: "number", min: 0, placeholder: "0", inputmode: "numeric", "data-keep": "fight-amt", "aria-label": "Amount", value: hpAmt,
      oninput: (e) => { hpAmt = e.target.value; } });
    const hp = (op) => {
      const n = Math.trunc(Number(amt.value));
      if (amt.value === "" || !Number.isFinite(n) || n < 0) { amt.focus(); return; }
      hpAmt = "";
      act("POST", "/api/combatants/" + c.id + "/hp", { op, amount: n }, () => refresh(true), { onError: (e) => toast(e.message, "error") });
    };
    const down = c.linked && c.hp === 0 && !["dead", "stable"].includes(c.status);
    const pipRow = (n, cls) => h("span", { class: "pips " + cls }, [0, 1, 2].map((i) => h("span", { class: "pip" + (i < n ? " on" : "") })));
    const deathBox = c.linked && (c.hp === 0 || c.death_successes || c.death_failures) ? h("div", { class: "death-box" },
      h("div", { class: "death-head" }, icon("skull", "sm"), h("b", null, down ? c.name + " is down" : c.status === "dead" ? c.name + " has died" : c.status === "stable" ? c.name + " is stable" : "Death saves")),
      h("div", { class: "row", style: "align-items:center;gap:8px" }, h("span", { class: "faint" }, "Saves"), pipRow(c.death_successes, ""), h("span", { class: "faint" }, "Fails"), pipRow(c.death_failures, "fail")),
      down ? h("button", { type: "button", class: "btn btn-primary", style: "margin-top:8px", onclick: () => act("POST", "/api/combatants/" + c.id + "/death-save", {},
        (d) => { if (window.Dice) Dice.show(d.roll); enc = null; refresh(true); }, { onError: (e) => toast(e.message, "error") }) },
        icon("dice-5", "sm"), " Roll death save") : null,
      down ? h("p", { class: "faint", style: "margin:6px 0 0;font-size:.85rem" }, "10 or more is a success. A hero standing right next to " + c.name + " adds +" + ((enc.settings || {}).ally_death_save_bonus ?? 2) + ".") : null) : null;
    return h("div", { class: "fight" },
      deathBox,
      c.parry && c.parry.pending ? h("div", { class: "parry-box" }, icon("shield", "sm"),
        h("span", { class: "grow" }, h("b", null, "Hit for " + c.parry.pending.amount + "."), " Roll off d20 vs you; win = " + Math.floor(c.parry.pending.amount / 2) + " instead."),
        h("button", { type: "button", class: "btn btn-sm btn-primary", onclick: () => L.parry(c.id, () => { enc = null; refresh(true); }) }, c.parry.name + "?")) : null,
      enc.encounter.status === "active" ? L.turnStrip(isTurn ? c : { reaction: c.reaction }, { title: isTurn ? c.name + " has" : null }) : null,
      enc.encounter.status === "active" ? L.reactionBox(c, (kind, body) => dmReact(c, kind, body),
        { giveBack: () => act("POST", "/api/combatants/" + c.id + "/reaction-back", {}, () => { enc = null; refresh(true); }) }) : null,
      h("div", { class: "fight-head" },
        h("b", { class: "fight-name" }, c.name), isTurn ? h("span", { class: "tag is-good" }, "Their turn") : null,
        h("span", { class: "grow" }), h("span", { class: "fight-ac", title: c.ac_bonus ? "Includes " + signed(c.ac_bonus) + " from effects" : "Armor class" }, h("b", null, c.ac), " AC")),
      h("div", { class: "fight-hp" }, h("span", { class: "hpbar", "data-level": pct <= 25 ? "low" : pct <= 50 ? "mid" : "high" }, h("span", { class: "hpbar-fill", style: "width:" + pct + "%" })),
        h("span", { class: "num" }, c.hp + " / " + c.max_hp + " HP" + (c.temp_hp ? " +" + c.temp_hp + " temp" : ""))),
      (c.conditions || []).length ? h("div", { class: "c-conds" }, c.conditions.map((x) => h("span", { class: "tag" }, x.name + (x.ac ? " " + signed(x.ac) + " AC" : "")
        + (x.extra_moves != null ? " · " + x.extra_moves + " extra move" + (x.extra_moves === 1 ? "" : "s") + " left" : "") + (x.dmg_mult > 1 ? " · damage ×" + x.dmg_mult : "")))) : null,
      castBox, aiming, res,
      c.techniques ? L.techniques(c.techniques, { dm: true, key: "m" + c.id,
        // Phantom Blade: point the cone on the map like any area move, then Confirm (2026-12-07 Grayson)
        aim: (m) => startAim(c, { name: m.name, aimArea: m.area, technique: m }),
        run: (body) => api("POST", "/api/encounters/" + EID() + "/technique", Object.assign({ op_id: L.uid(), caster_id: c.id }, body))
          .then((d) => { enc = null; refresh(true); return d; }).catch((e) => { toast(e.message, "error"); return null; }),
        spot: (fid) => api("POST", "/api/encounters/" + EID() + "/mirage-spot", { op_id: L.uid(), caster_id: c.id, enemy_id: fid })
          .then((d) => { toast(d.spot, "ok", { ms: 9000 }); enc = null; refresh(true); }).catch((e) => toast(e.message, "error")) }) : null,
      a || !(c.boss && ((c.boss.legendary && c.boss.legendary.trim()) || (c.boss.per_round && L.copiedSpells(c.statblock).length))) ? null : h("div", { class: "fight-acts legendary-acts" },
        h("div", { class: "lbl" }, "Legendary actions — " + c.boss.left + " of " + c.boss.per_round + " left" + (isTurn ? " (not on its own turn)" : " · at the end of another's turn")),
        L.attackLines(c.boss.legendary).map((x0) => {
          const x = monsterAction(c, x0, false, toHitRule());
          return h("button", { type: "button", class: "fight-act is-legendary", disabled: isTurn || !c.boss.left || enc.encounter.status !== "active",
            onclick: () => act("POST", "/api/combatants/" + c.id + "/legendary", { name: x.name }, (d) => { enc = d; renderSelected(); arm(c, x); },
              { onError: (e) => toast(e.message, "error") }) },
            icon("crown", "sm"), h("b", null, x.name), h("span", { class: "faint" }, x.info || ""));
        }),
        // spells his drones copied (Steven Voss): the cast itself spends the legendary action
        L.copiedSpells(c.statblock).map((s) => {
          const x = spellAction(c, s, { spell: s, legendary: true });
          return h("button", { type: "button", class: "fight-act is-legendary is-copied", disabled: isTurn || !c.boss.left || enc.encounter.status !== "active",
            onclick: () => arm(c, x) }, icon("crown", "sm"), h("b", null, x.name), h("span", { class: "faint" }, x.info || ""));
        })),
      c.boss && c.boss.lr ? h("div", { class: "fight-note" }, icon("shield", "sm"), " Legendary Resistance: " + c.boss.lr_left + " of " + c.boss.lr + " left — a failed save turns into a success.") : null,
      a ? null : acts.length ? h("div", { class: "fight-acts" },
        h("div", { class: "lbl" }, "Attacks & spells — click one, then tap who"),
        acts.map((x) => {
          const left = x.cooldown ? cdLeft(c, x.cdName) : 0, wait = Math.max(0, left - (isTurn ? 1 : 0));
          const offTurn = enc.encounter.status === "active" && !isTurn, key = c.id + ":" + x.name, armedNow = offTurnArmed === key;
          if (left) return h("button", { type: "button", class: "fight-act is-recharging", disabled: true, title: x.name + " is recharging" },
            icon("hourglass", "sm"), h("b", null, x.name), h("span", { class: "faint" }, wait > 500 ? "used this fight · back next fight" : wait ? "recharging · ready in " + wait + " turn" + (wait === 1 ? "" : "s") : "recharging · ready next turn"));
          return h("button", { type: "button", class: "fight-act" + (x.heal ? " is-heal" : "") + (offTurn ? " is-offturn" : "") + (armedNow ? " is-armed" : ""),
            title: offTurn ? "It's not " + c.name + "'s turn — click twice to use it anyway (a reaction)" : null,
            onclick: () => {
              if (offTurn && !armedNow) { offTurnArmed = key; renderSelected(); return; }
              offTurnArmed = null; arm(c, x);
            } },
            icon(x.icon, "sm"), h("b", null, x.name),
            h("span", { class: "faint" }, armedNow ? "not their turn — click again to use it anyway" : [x.info, x.cooldown ? x.cooldown + "-turn cooldown" : ""].filter(Boolean).join(" · ")));
        }))
        : h("p", { class: "faint", style: "margin:8px 0 0;font-size:.88rem" }, c.linked ? "No attacks or spells on " + c.name + "'s sheet yet."
          : "No attacks or spells written for " + c.name + " yet. Write some below."),
      (c.linked ? (c.attacks || []).filter((x) => !x.has_dmg && !x.has_hit && !x.ac).map((x) => x.name + (x.notes ? ": " + x.notes : ""))
        : L.attackNotes((c.statblock || {}).attacks).concat(L.attackNotes((c.statblock || {}).spells))).map((n) => h("div", { class: "fight-note" }, n)),
      c.linked || a ? null : L.monsterEditor(c, () => { enc = null; refresh(true); renderSelected(); }),
      a ? null : h("div", { class: "hp-ctl fight-hpctl" }, amt,
        h("button", { type: "button", class: "btn btn-sm btn-dmg", onclick: () => hp("damage") }, "Damage"),
        h("button", { type: "button", class: "btn btn-sm btn-heal", onclick: () => hp("heal") }, "Heal")),
      h("a", { class: "faint", style: "font-size:.85rem", href: "/combat/" + EID() }, "Open the full fight on the Combat screen"));
  }

  let paintLight = () => {};
  // ---- settings autosave -----------------------------------------------------------------
  const settingsModel = {};
  $$("[data-m]").forEach((el) => { settingsModel[el.dataset.m] = S.map[el.dataset.m]; });
  const sb = new Binder({ url: "/api/maps/" + MID, model: settingsModel, extract: (d) => { setTimeout(() => apply(d), 0); return d.map; } });
  $$("[data-m]").forEach((el) => {
    const f = el.dataset.m;
    sb.bind(el, f, { int: el.type === "number" || f === "encounter_id", nullable: f === "encounter_id" });
    if (el.type === "color") el.addEventListener("input", () => { S.map[f] = el.value; view.setData(S.map, S.tokens); });
    if (el.type === "number" && ["cell_px", "offset_x", "offset_y", "grid_opacity"].includes(f)) el.addEventListener("input", () => {
      const v = Number(el.value); if (Number.isFinite(v)) { S.map[f] = v; view.draw(); }
    });
  });
  function syncSettings() { paintLight(); sb.refresh(Object.fromEntries(Object.keys(settingsModel).map((k) => [k, S.map[k]]))); }

  // ---- the 3D map's light (saved with the map; lighting3d.js has the moods) -----------------------
  (async () => {
    const { PRESETS, resolve } = await import(document.querySelector('script[src*="mapview.js"]').src.replace("mapview.js", "lighting3d.js"));
    const pickP = $("#light-preset"), more = $("#light-more"), saved = () => Object.assign({}, S.map.lighting), auto = () => (PRESETS[S.map.mood] || PRESETS.tabletop).label;
    const SLIDERS = [["hour", "Time of day", 0, 24, 0.5], ["ambient", "Brightness", 0.1, 3, 0.05], ["sun", "Main light", 0, 6, 0.1], ["lamps", "Torches and lamps", 0, 3, 0.05], ["flicker", "Flicker", 0, 1, 0.05], ["glow", "Glowing parts", 0, 2, 0.05], ["shadows", "Shadows", 0, 1, 0.05], ["fog", "Haze", 0, 1, 0.05]];
    const COLORS = [["sunColor", "Main light"], ["sky", "Light from above"], ["fogColor", "Haze"]];
    const clock = (v) => Math.floor(v) % 24 + ":" + (v % 1 ? "30" : "00");
    let shown = "";
    const save = (L) => { S.map.lighting = L; view.draw(); run("PATCH", "/api/maps/" + MID, { changes: { lighting: { to: L } } }); };
    const set = (k, v, done) => { const L = Object.assign(saved(), { [k]: v }); if (done) save(L); else { S.map.lighting = L; view.draw(); } };
    function paint() {
      const key = JSON.stringify([S.map.lighting, S.map.mood]); if (key === shown || more.contains(document.activeElement) && document.activeElement.type === "range") return; shown = key;
      const now = resolve(S.map), base = PRESETS[now.name], cur = Object.assign({}, base, saved());
      pickP.replaceChildren(h("option", { value: "" }, "Automatic (" + auto() + ")"), ...Object.entries(PRESETS).map(([k, p]) => h("option", { value: k }, p.label))); pickP.value = saved().preset || "";
      more.replaceChildren(...SLIDERS.filter(([k]) => k !== "hour" || base.hour !== undefined).map(([k, label, min, max, step]) => {
        const out = h("span", { class: "faint" }, k === "hour" ? clock(cur[k]) : ""), el = h("input", { type: "range", min, max, step, value: cur[k], "data-light": k, "aria-label": label });
        el.addEventListener("input", () => { if (k === "hour") out.textContent = clock(Number(el.value)); set(k, Number(el.value)); }); el.addEventListener("change", () => { el.blur(); set(k, Number(el.value), true); });
        return h("label", { class: "field" }, h("span", {}, label, " ", out), el);
      }), h("div", { class: "row" }, ...COLORS.map(([k, label]) => { const el = h("input", { type: "color", value: cur[k], "data-light": k, "aria-label": label + " color", style: "min-height:34px;padding:2px;width:56px" }); el.addEventListener("input", () => set(k, el.value)); el.addEventListener("change", () => set(k, el.value, true)); return h("label", { class: "field" }, h("span", {}, label), el); })));
      $("#light-reset").disabled = Object.keys(saved()).every((k) => k === "preset");
    }
    pickP.addEventListener("change", () => save(pickP.value ? { preset: pickP.value } : {}));
    $("#light-reset").addEventListener("click", () => save(saved().preset ? { preset: saved().preset } : {}));
    const detail = $("#light-detail"); detail.value = (window.FX && FX.prefs.detail) || "auto";
    detail.addEventListener("change", () => { FX.set("detail", detail.value); try { sessionStorage.removeItem("map-3d-slow"); } catch (e) { /* private window */ } view.redo3d(); });
    paintLight = paint; paint();
  })();

  $("#map-image").addEventListener("change", async (e) => {
    const file = e.target.files[0]; if (!file) return;
    const fd = new FormData(); fd.append("file", file);
    try { apply(await api("POST", "/api/maps/" + MID + "/image", fd)); view.fitted = false; location.reload(); }
    catch (err) { toast(err.message, "error"); }
  });
  const clr = $("#clear-image");
  if (clr) armed(clr, () => run("DELETE", "/api/maps/" + MID + "/image", {}, () => location.reload()), "Remove the image?");
  ["#delete-map", "#delete-map-top"].forEach((sel) => armed($(sel), () => act("DELETE", "/api/maps/" + MID, {}, () => { location.href = "/map"; }), "Delete this map for good?"));

  // ---- stay in sync with players moving tokens and the combat screen -------------------------
  async function refresh(force) {
    if (!force && (Save.busy() || document.hidden)) return;
    if (!force && view.drag) { dragMissed = true; return; } // comes through when they let go
    const seq = ++refreshSeq;
    try {
      if (!force) {
        const r = await api("GET", "/api/maps/" + MID + "/rev");
        if (r.rev === revs.rev && r.encounter_rev === revs.encounter_rev && r.ping === revs.ping) return;
        revs.ping = r.ping;
      }
      const d = await api("GET", "/api/maps/" + MID);
      if (!force && window.Dice && Dice.settle) await Dice.settle(); // HP, results and attack animations after the dice land
      if (seq < refreshDone) return; // something newer already showed: an old reply mustn't undo it
      if (!force && (Save.busy() || view.drag)) { dragMissed = !!view.drag; return; } // (a save brings its own fresh copy)
      L.whenUp(() => { // not while a button is being pressed
        if (seq < refreshDone) return;
        refreshDone = seq;
        revs = { rev: d.map.rev, encounter_rev: d.encounter ? d.encounter.rev : null, ping: revs.ping };
        const fresh = (d.pings || []).filter((p) => !view.seenPings.has(p.id) && !p.fx && p.by !== "DM");
        apply(d);
        if (fresh.length && window.FX) FX.sound("ping");
      });
    } catch (e) { /* offline */ }
  }
  const polled = {};
  setInterval(() => { if (L.live.due(polled)) refresh(); }, 1500); // a fallback check (instant updates do the rest)
  L.live.on(() => refresh());
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); }); // back from another tab or a locked screen

  // Dice can tumble across the map (an overlay canvas that never touches map data).
  if (window.Dice) { Dice.overlayHost = $("#stage"); $(".dd-overmap").hidden = false; }
  apply(S);
  // coming from the Combat screen: pick up whoever was selected there
  try {
    const cid = S.map.encounter_id && Number(localStorage.getItem("combat-sel-" + S.map.encounter_id));
    const t = cid && S.tokens.find((x) => x.combatant_id === cid);
    if (t) { selectedToken = t.id; view.selectedId = t.id; view.draw(); renderSelected(); renderTokens(); }
  } catch (e) { /* ignore */ }
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const el = e.target;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
    if ((e.key === "c" || e.key === "C") && $("#to-combat")) { e.preventDefault(); location.href = $("#to-combat").href; }
    if ((e.key === "n" || e.key === "N") && $("#tb-next")) { e.preventDefault(); $("#tb-next").click(); }
    if ((e.key === "p" || e.key === "P") && $("#tb-prev")) { e.preventDefault(); $("#tb-prev").click(); }
    if ((e.key === "a" || e.key === "A") && $("#tb-act") && !$("#tb-act").disabled) { e.preventDefault(); $("#tb-act").click(); }
  });
  if (new URLSearchParams(location.search).has("new")) {
    toast("Made a battle map for “" + (S.encounter ? S.encounter.name : S.map.name) + "”. The party is on the left edge and enemies on the right; drag them into place.", "ok", { ms: 9000 });
    history.replaceState(null, "", location.pathname);
  }
})();
