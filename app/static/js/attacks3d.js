/* How each attack looks on the 3D map: which move the attacker makes, what it has to be holding, and what flies, pours
   or bursts. map3d.js asks planAttack() once for every attack; anim3d.js has the moves and effects3d.js the effects.

   The attack's own name decides first ("Longbow", "Shield Bash", "Fire Breath"), then its damage type, then what the
   figure holds. The effect picked on the attack form still wins for how a hit looks. */
import { moveFor } from "./anim3d.js?v=217";

/** What sort of energy is in it: the damage type first, then words in its name. */
const ELEMENTS = [["fire", /fire|flame|burn|scorch|inferno|ember|plasma|incinerat|molten|magma|steam/], ["cold", /\bcold\b|\bic[ey]\b|frost|snow|freez|chill|cryo/], ["thunder", /thunder|sonic|shriek|scream|shockwave|shatter|\broar/], ["lightning", /lightning|electr|\bshock|\bstun (baton|rod|stick)|tesla|\barc\b|\bspark|\bzap/],
  ["acid", /\bacid|corros|caustic/], ["poison", /poison|venom|toxi|spore|sedative|mutagen|\bstink/], ["radiant", /radiant|holy|sacred|divine|sun(beam|burst)|moonbeam|star core/], ["necrotic", /necrotic|blight|wither|life drain|gene ray/], ["psychic", /psychic|\bmind\b/], ["force", /\bforce\b|arcane|eldritch|\bgrav/]];
const BY_STYLE = { fire: "fire", fireball: "fire", flamestrike: "fire", ice: "cold", lightning: "lightning", radiant: "radiant", poison: "poison", wither: "necrotic", arcane: "force" };
export function elementOf(name, type, style) {
  const has = ELEMENTS.find(([e]) => e === type); if (has) return has[0];
  const t = String(name || "").toLowerCase(), hit = ELEMENTS.find(([, re]) => re.test(t)); return hit ? hit[0] : BY_STYLE[style] || "";
}

/** A weapon named by the attack, and which held things already count as one (rig.weapon). First match wins. */
const WEAPONS = [
  ["crossbow", /crossbow/, ["crossbow"]], ["bow", /\b(long|short|war|hunting|elven|great|recurve|composite)?\s?bow\b/, ["bow"]],
  ["pistol", /pistol|revolver|sidearm|derringer/, ["pistol", "revolver"]], ["rifle", /rifle|musket|shotgun|carbine|\bgun\b|blaster|launcher|bayonet|cannon/, ["rifle", "crossbow"]],
  ["greatsword", /greatsword|zweihander|claymore/, ["greatsword"]], ["greataxe", /greataxe/, ["axe"]], ["dagger", /dagger|knife|\bshiv\b|\bshank|stiletto|\bdirk\b/, ["dagger"]],
  ["javelin", /javelin/, ["spear"]], ["glaive", /glaive|halberd|\bpike\b|partisan/, ["spear"]], ["spear", /\bspear|\blance\b|trident/, ["spear"]], ["axe", /\b(hand|battle|throwing)?\s?axe\b|hatchet|tomahawk|cleaver/, ["axe"]],
  ["baton", /baton|truncheon|nightstick|shock prod|\bprod\b/, ["mace"]], ["mace", /\bmace\b|morningstar|flail/, ["mace", "club"]], ["warhammer", /warhammer|\bmaul\b|\bhammer\b(?! fist)/, ["mace"]], ["club", /\bclub\b|greatclub|cudgel/, ["club", "mace"]],
  ["staff", /\bstaff\b|quarterstaff|shillelagh/, ["staff"]], ["sword", /(?<!arm[ -])\b(long|short|broad|back|bastard|arming)?\s?sword\b|scimitar|sabre|saber|rapier|cutlass|falchion|katana|training blade/, ["sword", "greatsword"]],
];
/** Things thrown: the move is a throw, and the hand is empty until they've got another. */
const THROWN = [["grenade", /grenade|\bbomb\b|\bmine\b|satchel charge/, "grenade"], ["flask", /flask|vial|molotov|potion|alchemist/, "grenade"], ["javelin", /javelin/, "javelin"], ["dagger", /dagger|knife|\bdarts?\b|shuriken/, "knife"], ["spear", /\bspear|trident|harpoon/, "javelin"], ["axe", /axe|hatchet|tomahawk/, "axe"], ["warhammer", /hammer/, "axe"], ["none", /\brock\b|boulder|stone(?!skin)|\bsling\b|\bthrow|hurl/, "rock"]];
const GUNS = /pistol|rifle|musket|shotgun|carbine|\bgun\b|guns\b|cannon|turret|blaster|rivet|minigun|gatling|strafing|sidearm|revolver|needle (pistol|gun)|scrap launcher/;
const NATURAL = /\bbite|\bbeak|fang|\bjaw|\bmaw\b|claw|talon|\btail\b|\bsting|punch|\bfist|\bkick|headbutt|\bslam|tentacle|\bhorns?\b|\bhoo[fv]|\bwing\b|\bstomp|pseudopod|\barms?\b|gauntlet|\bgrip\b|grapple|unarmed|engulf/;
const CLOSE = /touch|needle$|\bgrasp|gauntlet|\barms?\b|\bgrip\b|baton|\bprod\b|\bstock\b|\bshiv\b|welder|torch|pseudopod|\bbash|\blash\b|whip|\btail\b|\bsting|pounce|drain|inflict|wrench|scythe|smash|crush|stomp|headbutt|upper|\bbutt\b/;
const FAR = /\bbow\b|longbow|shortbow|crossbow|\bray\b|\bbeam\b|laser|missile|rocket|\bbolt\b|\bzap\b|breath|spray|grenade|flask|\bspit\b|\bshot\b|launcher|caster|magnet|\bthrow|hurl|\bweb\b|meteor|moonbeam|call lightning|flame ?strike/;
/** Arms, chains and tentacles that stretch across the gap instead of being carried over it. */
const STRETCH = /\barms?\b|\bgrip\b|tentacle|pseudopod|piston/;

const beastly = (kind) => kind === "beast", bodiless = (kind) => kind === "blob" || kind === "drone";

/** name, type (of damage), style (the look picked on the form, or worked out from the name), area ("cone", "circle", "line" or
    ""), near (are they in reach?), friendly, rig (from figures3d), n (how many moves it has made).
    -> { melee, move, hold, throws, fly, rounds, cone, boom, sky, touch, from } */
export function planAttack({ name, type, style, picked, area, near, friendly, rig, n }) {
  const t = String(name || "").toLowerCase().replace(/\((re)?charge[^)]*\)?/g, ""), kind = rig ? rig.kind : "card", person = kind === "person", armed = rig && rig.weapon, gun = !!(rig && rig.gun && armed !== "bow"), el = elementOf(t, type, style), out = { melee: false, move: "", hold: null, throws: false, fly: null, rounds: 1, cone: null, boom: null, sky: false, touch: null, from: "hand", el };
  if (friendly) { out.move = moveFor(rig, style === "parry" || style === "bladestorm" ? style : "shimmer", name, false, n); return out; }
  const far = FAR.test(t) || (GUNS.test(t) && !/bayonet|\bstock\b|\bbutt\b/.test(t)) || ["arrow", "laser", "fireball", "flamestrike"].includes(style) && !/dagger|spear|knife|axe|javelin(?! throw)/.test(t), swing = NATURAL.test(t) || CLOSE.test(t) || WEAPONS.some(([w, re]) => !["bow", "crossbow", "pistol", "rifle"].includes(w) && re.test(t));
  const blow = ["slash", "punch", "bite", "greatsword", "hammer", "chain", "spear", "hug", "vine", "bladestorm"].includes(style) || swing || /blade|bayonet|strike|smite/.test(t);
  // a sword swung from a square too far is still a sword swung: they lunge. What can be thrown is thrown, what can stretch stretches
  out.melee = !area && !far && blow && (!!near || !(THROWN.some(([, re]) => re.test(t)) || STRETCH.test(t) || /whip|\blash\b|chain/.test(t)));
  const need = WEAPONS.find(([, re]) => re.test(t)), use = (item, ok) => { if (person && item && !(ok || []).includes(armed)) out.hold = item; };

  // ---- everything that comes out of a mouth, a nozzle or a hand and covers a cone
  if (area === "cone" && !/slash|blade|cleave|scythe|sweep|\btail\b|\blash\b/.test(t) && style !== "slash") {
    const mouth = /breath|shriek|scream|roar|howl|spit|\bspray\b|spore|exhale|vomit|\bmaw\b/.test(t); out.cone = "pour-" + (el || "force");
    out.move = mouth || beastly(kind) ? "breathe" : bodiless(kind) ? "kickback" : kind === "mech" ? "armgun" : gun ? "burst" : "beam"; out.from = out.move === "breathe" ? "mouth" : "hand"; return out;
  }
  // ---- thrown and fired
  if (!out.melee) {
    const lob = THROWN.find(([, re]) => re.test(t)), launched = /launcher|cannon/.test(t);
    if (/rocket|missile|\bmortar/.test(t) && !/magic/.test(t)) { out.fly = "rocket"; out.boom = "rocket"; out.rounds = area ? 1 : 2; out.move = bodiless(kind) ? "kickback" : gun ? "shoot" : kind === "mech" ? "brace" : "armgun"; if (person && !gun && !armed) out.hold = null; return out; }
    if (lob && !launched && !(lob[0] === "none" && !/\brock\b|boulder|sling|throw|hurl/.test(t))) {
      out.fly = lob[2]; out.throws = person; out.move = person || kind === "mech" ? "throw" : beastly(kind) || kind === "blob" ? "ram" : "kickback";
      if (person) use(lob[0], { dagger: ["dagger"], spear: ["spear"], javelin: ["spear"], axe: ["axe"], warhammer: ["mace"] }[lob[0]]);
      if (lob[2] === "grenade") { out.boom = "boom-" + (el || "force"); out.fly = out.boom; } return out;
    }
    if (/crossbow/.test(t)) { out.fly = "arrow"; out.move = person ? "shoot" : "armgun"; use("crossbow", ["crossbow"]); return out; }
    if (/\b(\w*bow|arrows?)\b/.test(t) && !/elbow|rainbow|acid arrow/.test(t)) { out.fly = "arrow"; out.move = person ? "draw" : "cast"; out.from = "bow"; use("bow", ["bow"]); return out; }
    if (GUNS.test(t) || (gun && !el && !area)) {
      const energy = ["radiant", "force", "fire", "lightning", "cold", "necrotic"].includes(el), wide = /shotgun|scatter/.test(t);
      out.fly = /\blaser/.test(t) ? "laser" : el === "acid" || el === "poison" ? "poison" : energy ? "pulse-" + el : /needle/.test(t) ? "knifelet" : "bullet"; out.rounds = out.fly === "laser" ? 1 : wide ? 6 : /twin|burst|strafing|minigun|gatling|overcharged|pulse/.test(t) ? 4 : /cannon|needle|pistol|scrap/.test(t) ? 1 : 3; out.spread = wide ? 0.16 : 0.05;
      out.move = bodiless(kind) ? "kickback" : person && !/\barm\b|shoulder/.test(t) ? (out.rounds > 2 && !wide ? "burst" : "shoot") : "armgun";
      if (person && out.move !== "armgun") { if (need && ["pistol", "rifle"].includes(need[0])) use(need[0], need[0] === "rifle" ? ["rifle"] : need[2]); else if (!gun) use("pistol", ["pistol", "revolver"]); if (out.hold === "pistol" || armed === "pistol") out.move = "aim"; }
      return out;
    }
    if (/moonbeam|call lightning|meteor|sacred flame|flame ?strike|sentence|ice storm|fire storm|insect plague|spirit guardians flash|starfall/.test(t)) { out.sky = true; out.move = "call"; if (/ice storm/.test(t)) out.fly = "hail"; else if (el === "lightning") out.fly = "lightning"; else if (/moonbeam/.test(t)) out.fly = "moonbeam"; else if (style !== "flamestrike") out.fly = "sky-" + (el || "radiant"); return out; }
    if (area === "circle" && el && !["fireball", "flamestrike"].includes(style) && !(el === "fire" && style === "fire") && !/earth|quake|stomp|fault|\brocks?\b/.test(t) && !["hammer", "bladestorm", "earth", "rocks"].includes(style)) { out.boom = "boom-" + el; out.burstHere = true; out.move = /shriek|scream|roar|howl|spore/.test(t) ? "breathe" : /overload|burst|nova|storm|splice/.test(t) ? "call" : "cast"; out.from = out.move === "breathe" ? "mouth" : "hand"; }
    if (/scorching ray/.test(t)) { out.fly = "fire"; out.rounds = 3; } else if (/magic missile/.test(t)) { out.fly = "missile"; out.rounds = 3; } else if (/ray of frost|frost ray|freeze ray|cold ray/.test(t)) out.fly = "frostray"; else if (/acid arrow|acid splash|\bspit\b/.test(t)) out.fly = "poison"; else if (/\bweb\b/.test(t)) out.fly = "web";
    else if (/feather/.test(t)) { out.fly = "feather"; out.rounds = 5; out.spread = 0.25; } else if (/caster/.test(t) && el) out.fly = "pulse-" + el; else if (/\blaser/.test(t)) out.fly = "laser";
    if (/whip|\blash\b|chain/.test(t)) { out.move = "lash"; return out; }
    if (STRETCH.test(t) && !el) { out.fly = /arm|piston|grip/.test(t) ? "steelarm" : "chain"; out.move = bodiless(kind) ? "surge" : /grip/.test(t) ? "grab" : style === "earth" ? "overhead" : "punch"; return out; }
    if (/feather/.test(t)) out.move = "cast"; else if (/acid arrow/.test(t)) out.move = "cast"; else if (/entangle|vine|root/.test(t)) out.move = "raise";
    if (!out.move) {
      if (kind === "drone" || kind === "blob") out.move = "kickback"; else if (beastly(kind)) out.move = "breathe", out.from = "mouth"; else if (/\bbeam\b|\bray\b|laser|sunbeam/.test(t) || ["laser", "radiant", "wither"].includes(style)) out.move = gun ? "shoot" : kind === "mech" ? "brace" : "beam"; else if (style === "lightning") out.move = kind === "mech" ? "armgun" : "beam"; else out.move = moveFor(rig, style, name, false, n);
      if (/\bspit\b|web/.test(t) && person) { out.move = "breathe"; out.from = "mouth"; }
      if ((["quake", "earth", "rocks"].includes(style) && !/entangle|vine|root/.test(t)) || /stomp|quake|fault line|earth shat/.test(t)) out.move = person || kind === "mech" ? "stomp" : out.move;
    }
    if (style === "hammer" && area) { out.move = "overhead"; } if (style === "bladestorm") out.move = "spin"; if (style === "slash" && area) out.move = bodiless(kind) || beastly(kind) ? moveFor(rig, style, name, true, n) : "heavy";
    return out;
  }

  // ---- close up
  const inIt = (picked && BY_STYLE[style]) || el; out.touch = inIt ? "touch-" + inIt : null;
  if (style === "bladestorm") { out.move = "spin"; return out; }
  if (/\btail\b/.test(t)) out.move = kind === "blob" ? "ram" : "tailspin";
  else if (/pounce|\bleap/.test(t)) out.move = bodiless(kind) ? "ram" : "pounce";
  else if (/\bwing\b/.test(t) && !/scythe/.test(t)) out.move = person ? "bash" : beastly(kind) ? "paw" : "ram";
  else if (kind === "blob" && /engulf|pseudopod|grip|crush|grab/.test(t)) out.move = "surge";
  else if (bodiless(kind)) out.move = "ram";
  else if (beastly(kind)) out.move = moveFor(rig, style, name, true, n);
  else if (/upper ?slash|uppercut|rising|launch/.test(t)) out.move = "rise";
  else if (/shield (bash|slam)|guard slam|guard break|shoulder|\bram\b|charge|\bshove|\bbutt\b|\bstock\b|headbutt|\bhorns?\b|body ?slam/.test(t)) out.move = "bash";
  else if (/\bkick/.test(t)) out.move = "kick"; else if (/unarmed/.test(t)) out.move = "punch"; else if (/stomp|trample/.test(t)) out.move = "stomp";
  else if (/whip|\blash\b|flail|chain(?! ?(saw|attack))|tentacle/.test(t) || ["chain", "vine"].includes(style)) out.move = "lash";
  else if (style === "hug" || /grapple|\bgrip\b|\bhug\b|\bgrab|squeeze|crush|constrict|engulf/.test(t)) out.move = "grab";
  else if (/bayonet/.test(t)) out.move = "thrust"; else if (/\bsting/.test(t)) out.move = person ? "tailspin" : "ram";
  else if (/grasp|touch|drain|inflict/.test(t)) out.move = "reach"; else if (/welder|torch|\bprod\b|\bshiv\b|scalpel/.test(t)) out.move = "stab"; else if (/baton|truncheon/.test(t)) out.move = n % 2 ? "slashDown" : "slash";
  else if (/\barms?\b|gauntlet|\bfist/.test(t) && !/blade|cleave/.test(t)) out.move = /smash|slam|hammer|colossus/.test(t) ? "overhead" : "punch";
  else out.move = moveFor(rig, style, name, true, n);
  if (need && !(NATURAL.test(t) && !/staff/.test(t))) { use(need[0], need[2].concat(need[0] === "warhammer" ? [] : [])); if (out.hold) { const as = { sword: n % 2 ? "slashDown" : "slash", greatsword: "heavy", greataxe: "heavy", axe: "overhead", mace: "overhead", warhammer: "overhead", club: "overhead", dagger: "stab", spear: "thrust", javelin: "thrust", glaive: "heavy", staff: "sweep" }[need[0]]; if (as && !["lash", "bash", "rise"].includes(out.move)) out.move = as; } }
  return out;
}
