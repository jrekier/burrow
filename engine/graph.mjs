// Graphs of the burrow, laid out once at build time and drawn still.
//
// The physics (d3-force) runs here, in Node, to the end; the page only gets the
// final positions. So the graph never drifts, wobbles or rearranges itself:
// the same burrow gives the same picture, and it only moves when the reader
// drags or zooms it (graph.js).
//
//   globalGraph  the whole burrow, on /graph/
//   localGraph   a note and everything two steps out, beside the note
//                (names for its neighbours; the second ring as small dots)

import { forceSimulation, forceLink, forceManyBody, forceCollide, forceX, forceY } from "d3-force";
import { esc } from "./templates.mjs";

const short = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

/** Deterministic random numbers, so the layout is the same on every build. */
function lcg(seed = 1) {
  let s = seed >>> 0;
  return () => ((s = (1664525 * s + 1013904223) >>> 0) / 4294967296);
}

/** Undirected edges between public things (and sealed chambers touching them). */
export function network(vault) {
  const id = new Map();
  let sealedCount = 0;
  const key = (e) => {
    if (!id.has(e)) id.set(e, e.sealed ? `sealed-${++sealedCount}` : e.slug);
    return id.get(e);
  };
  const edges = new Map();
  for (const e of vault.all) {
    if (e.kind === "index") continue;
    for (const l of e.links) {
      const a = l.from, b = l.to;
      if (a.kind === "index" || b.kind === "index") continue;
      // sources are the ground the web stands on, not part of it (Luhmann's second box):
      // a citing card shows a tucked slip instead, and the source lists its ideas itself
      if (a.source || b.source) continue;
      if (a.sealed && b.sealed) continue; // never show how private notes connect to each other
      const [x, y] = [key(a), key(b)].sort();
      const k = x + "|" + y;
      const kind = a.sealed || b.sealed ? "sealed" : l.room ? "room" : l.kind === "mentions" || l.kind === "tagged" ? "plain" : "typed";
      const rank = { plain: 0, typed: 1, room: 2, sealed: 3 };
      const prev = edges.get(k);
      if (!prev || rank[kind] > rank[prev.kind]) edges.set(k, { a, b, kind, room: !!l.room });
    }
  }
  const adj = new Map();
  for (const { a, b } of edges.values()) {
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b);
    adj.get(b).add(a);
  }
  return { edges: [...edges.values()], adj, key };
}

function layout(entities, edges, { pin = null, distance = 55, charge = -140, collide = null, pull = 0.05, rooms = false } = {}) {
  const nodes = entities.map((e, i) => ({ e, index: i }));
  const byE = new Map(nodes.map((n) => [n.e, n]));
  if (pin && byE.has(pin)) Object.assign(byE.get(pin), { fx: 0, fy: 0 });
  const links = edges.filter((l) => byE.has(l.a) && byE.has(l.b)).map((l) => ({ source: byE.get(l.a), target: byE.get(l.b), room: l.room }));
  const sim = forceSimulation(nodes)
    .randomSource(lcg(nodes.length * 7919 + links.length))
    // a note hangs close to its rooms; other links pull more gently, so rooms become clusters
    .force("link", forceLink(links).distance((l) => (l.room ? distance * 0.75 : distance)).strength((l) => (l.room ? 0.9 : rooms ? 0.25 : 0.7)))
    .force("charge", forceManyBody().strength((n) => (rooms && n.e.room ? charge * 4 : charge)).distanceMax(rooms ? 700 : 400))
    .force("collide", forceCollide(collide ?? ((n) => 10 + Math.min(n.e.title?.length ?? 6, 18) * 2.2)).iterations(3))
    .force("x", forceX(0).strength(pull * 0.8))
    .force("y", forceY(0).strength(pull * 1.2))
    .stop();
  for (let i = 0; i < 400; i++) sim.tick();
  return nodes;
}

function draw(site, nodes, edges, { here = null, labelMax = 22, font = 12, labeled = null, below = false, cls = "" }) {
  const pos = new Map(nodes.map((n) => [n.e, n]));
  const idx = new Map(nodes.map((n, i) => [n.e, i]));
  const hasLabel = (e) => !e.sealed && (!labeled || labeled.has(e));
  const degree = (e) => edges.filter((l) => l.a === e || l.b === e).length;
  const radius = (e) => (e === here ? 7 : e.sealed ? 3.5 : 3 + Math.min(4, Math.sqrt(degree(e))));

  // fit the view around nodes and their labels
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes) {
    const lw = hasLabel(n.e) ? short(n.e.title, n.e === here ? labelMax + 10 : labelMax).length * font * 0.56 : 0;
    x0 = Math.min(x0, below ? n.x - lw / 2 - 4 : n.x - 10);
    x1 = Math.max(x1, below ? n.x + lw / 2 + 4 : n.x + 12 + lw);
    y0 = Math.min(y0, n.y - 12);
    y1 = Math.max(y1, n.y + (below && lw ? 12 + font * 1.3 : 12));
  }
  const pad = 16;
  const vb = [x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad].map((v) => v.toFixed(1));

  const lines = edges
    .filter((l) => pos.has(l.a) && pos.has(l.b))
    .map((l) => {
      const a = pos.get(l.a), b = pos.get(l.b);
      return `<line class="ge ge-${l.kind}" data-a="${idx.get(l.a)}" data-b="${idx.get(l.b)}" x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}"/>`;
    })
    .join("");

  const dots = nodes
    .map(({ e, x, y }, i) => {
      const r = radius(e);
      const far = !hasLabel(e);
      if (e.sealed) return `<g class="gn gn-sealed" data-n="${i}"><rect x="${(x - r).toFixed(1)}" y="${(y - r).toFixed(1)}" width="${2 * r}" height="${2 * r}" rx="1"/></g>`;
      const label = far ? "" : short(e.title, e === here ? labelMax + 10 : labelMax);
      const text = !label ? "" : below
        ? `<text x="${x.toFixed(1)}" y="${(y + r + font * 1.05).toFixed(1)}" text-anchor="middle">${esc(label)}</text>`
        : `<text x="${(x + r + 4).toFixed(1)}" y="${(y + font * 0.35).toFixed(1)}">${esc(label)}</text>`;
      const g = `<g class="gn gn-${e.stage}${e === here ? " gn-here" : ""}${far ? " gn-far" : ""}" data-n="${i}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(far ? Math.min(r, 3) : r).toFixed(1)}"/>${text}</g>`;
      return e === here ? g : `<a href="${site.url(e.slug + "/")}" data-map-slug="${e.slug}" aria-label="${esc(e.title)}">${g}</a>`;
    })
    .join("");

  // a local graph is drawn at its natural size (1 unit = 1 pixel) and only shrinks to fit
  const size = cls === "graph-local" ? ` width="${vb[2]}" height="${vb[3]}"` : "";
  return `<svg class="graph ${cls}" viewBox="${vb.join(" ")}"${size} style="--font:${font}px" role="img">${lines}${dots}</svg>`;
}

/** A red thread between two pins, sagging a little, like real string. */
export const thread = (a, b) => {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, sag = Math.min(26, Math.hypot(a.x - b.x, a.y - b.y) * 0.12);
  return `M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${mx.toFixed(1)} ${(my + sag).toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
};

// Cards are card-shaped (about 5:3), all the same width; the title wraps onto up to three lines.
const CARD = { w: 116, line: 15, pad: 13, font: 12, chars: 15 };
const UNDUG = { w: 98, line: 14, pad: 10, font: 11, chars: 14 };
const SEALED = { w: 58, h: 40 };
const SOURCE = { w: 104, line: 14, pad: 14, font: 11, chars: 15 };
const ROOM = { w: 150, line: 18, pad: 18, font: 15, chars: 15 };

/** Break a title into at most three lines of roughly `chars` characters (the last one shortened). */
function wrap(title, chars, max = 3) {
  const lines = [];
  let cur = "";
  for (const word of title.split(/\s+/)) {
    if (!cur) cur = word;
    else if ((cur + " " + word).length <= chars) cur += " " + word;
    else (lines.push(cur), (cur = word));
  }
  if (cur) lines.push(cur);
  const out = lines.slice(0, max).map((l) => (l.length > chars + 3 ? l.slice(0, chars + 1) + "…" : l));
  if (lines.length > max) out[max - 1] = out[max - 1].replace(/…?$/, "…");
  return out;
}
const kind = (e) => (e.room ? ROOM : e.source ? SOURCE : e.stage === "undug" ? UNDUG : CARD);
const cardSize = (e) => {
  if (e.sealed) return [SEALED.w, SEALED.h];
  const k = kind(e), n = wrap(e.title, k.chars).length;
  return [k.w, Math.max(k.w * 0.6, n * k.line + 2 * k.pad)];
};
const cardW = (e) => cardSize(e)[0];

/** A small tilt for each card, from its name: pinned by hand, but the same on every visit. */
const tilt = (e) => {
  let h = 0;
  for (const c of e.sealed ? "sealed" + (e.title?.length ?? 0) : e.title) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return ((h % 1000) / 1000 - 0.5) * 5; // between -2.5° and 2.5°
};

/**
 * The whole burrow as a corkboard: every note an index card pinned where the layout put it
 * (the pin is the note's position, the card hangs from it at a slight angle), links as red
 * thread between pins. The coloured strip at the top of a card is its stage; undug notes are
 * pale, dashed cards; sealed chambers are cards turned face down.
 * Each card is drawn around (0, 0) and placed with transform="translate(x y)", so graph.js
 * can move it by changing that one attribute.
 */
function corkboard(site, nodes, edges) {
  const pos = new Map(nodes.map((n) => [n.e, n]));
  const idx = new Map(nodes.map((n, i) => [n.e, i]));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes) {
    const [w, h] = cardSize(n.e);
    x0 = Math.min(x0, n.x - w / 2); x1 = Math.max(x1, n.x + w / 2);
    y0 = Math.min(y0, n.y - 12); y1 = Math.max(y1, n.y + h);
  }
  // a small burrow is drawn at its natural size, centred on the board, never blown up to fill it
  const pad = 36, MIN_W = 960, MIN_H = 600;
  const w = Math.max(MIN_W, x1 - x0 + 2 * pad), h = Math.max(MIN_H, y1 - y0 + 2 * pad);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const vb = [cx - w / 2, cy - h / 2, w, h].map((v) => v.toFixed(1));

  const threads = edges
    .filter((l) => pos.has(l.a) && pos.has(l.b))
    .map((l) => `<path class="thread thread-${l.kind}" data-a="${idx.get(l.a)}" data-b="${idx.get(l.b)}" d="${thread(pos.get(l.a), pos.get(l.b))}"/>`)
    .join("");

  const cards = nodes
    .map(({ e, x, y }, i) => {
      const [cw, ch] = cardSize(e), left = (-cw / 2).toFixed(1), top = -9;
      const place = `data-n="${i}" data-x="${x.toFixed(1)}" data-y="${y.toFixed(1)}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"`;
      const pin = `<circle class="pin" cx="0" cy="0" r="3.6"/><circle class="pin-shine" cx="-1.1" cy="-1.2" r="1.1"/>`;
      const paper = `<rect class="paper" x="${left}" y="${top}" width="${cw}" height="${ch.toFixed(1)}" rx="2"/>`;
      if (e.sealed) return `<g class="card card-sealed" ${place}><g transform="rotate(${tilt(e).toFixed(2)})">${paper}</g>${pin}</g>`;
      const k = kind(e), lines = wrap(e.title, k.chars);
      const first = top + ch / 2 - ((lines.length - 1) * k.line) / 2 + k.font * 0.36 + 3; // centred, a little below the pin
      const text = `<text y="${first.toFixed(1)}">${lines.map((l, j) => `<tspan x="0"${j ? ` dy="${k.line}"` : ""}>${esc(l)}</tspan>`).join("")}</text>`;
      // a source is a catalogue slip: plain buff card, a hole punched near the bottom for the rod
      const hole = e.source ? `<circle class="hole" cx="0" cy="${(top + ch - 6).toFixed(1)}" r="2.6"/>` : "";
      const tab = e.stage === "undug" || e.source ? hole : `<rect class="tab" x="${left}" y="${top}" width="${cw}" height="${e.room ? 5 : 3}"/>`;
      // a room is a small stack of cards: two more peek out from underneath
      // a card resting on a source has its reference slip tucked behind it, peeking out
      const tucked = e.cites?.length
        ? `<rect class="tucked" x="${(cw / 2 - 38).toFixed(1)}" y="${(top + ch - 12).toFixed(1)}" width="44" height="24" rx="1.5" transform="rotate(12 ${(cw / 2 - 14).toFixed(1)} ${(top + ch).toFixed(1)})"/>`
        : "";
      const under = e.room
        ? [6, 3].map((d) => `<rect class="paper under" x="${(-cw / 2 + d).toFixed(1)}" y="${top + d}" width="${cw}" height="${ch.toFixed(1)}" rx="2"/>`).join("")
        : "";
      const g = `<g class="card card-${e.stage}" ${place}><g transform="rotate(${tilt(e).toFixed(2)})">${tucked}${under}${paper}${tab}${text}</g>${pin}</g>`;
      return `<a href="${site.url(e.slug + "/")}" data-map-slug="${e.slug}" aria-label="${esc(e.title)}">${g}</a>`;
    })
    .join("");

  // threads first: they run behind the paper (so they never cross a title) and end at the pins on top
  return `<svg class="graph graph-all cork" viewBox="${vb.join(" ")}" role="img" aria-label="The whole burrow, as a corkboard">${threads}${cards}</svg>`;
}

/** The whole burrow. Sealed chambers that touch nothing public are left out entirely. */
export function globalGraph(site, vault, net) {
  const entities = vault.all
    .filter((e) => e.kind !== "index" && !e.source)
    // a name joins the board once a note of the main box mentions it, not before
    .filter((e) => (!e.sealed && e.stage !== "undug") || net.adj.has(e))
    .sort((a, b) => (a.slug ?? "~").localeCompare(b.slug ?? "~") || a.title.localeCompare(b.title));
  if (!entities.length) return "";
  const nodes = layout(entities, net.edges, { distance: 115, charge: -380, rooms: entities.some((e) => e.room), collide: (n) => Math.hypot(...cardSize(n.e)) / 2 + 8 });
  return corkboard(site, nodes, net.edges);
}

/** A note and everything up to two steps away (at most ~24 things, nearest first). */
export function localGraph(site, e, net) {
  const depth = new Map([[e, 0]]);
  const ring1 = [...(net.adj.get(e) ?? [])].sort((a, b) => a.title.localeCompare(b.title));
  if (!ring1.length) return "";
  ring1.forEach((n) => depth.set(n, 1));
  for (const n of ring1) {
    if (n.sealed) continue; // don't look past a sealed chamber
    for (const m of [...(net.adj.get(n) ?? [])].sort((a, b) => a.title.localeCompare(b.title))) {
      if (depth.size >= 24) break;
      if (!depth.has(m) && !(m.sealed && n.sealed)) depth.set(m, 2);
    }
  }
  const entities = [...depth.keys()];
  const edges = net.edges.filter((l) => depth.has(l.a) && depth.has(l.b));
  // names for the note and its nearest neighbours (typed links first, then the busiest);
  // everything else is a small dot. The lists above name them all anyway.
  const typed = new Set(edges.filter((l) => l.kind === "typed" && (l.a === e || l.b === e)).flatMap((l) => [l.a, l.b]));
  const deg = (n) => net.adj.get(n)?.size ?? 0;
  const labeled = new Set([e, ...ring1.filter((n) => !n.sealed).sort((a, b) => typed.has(b) - typed.has(a) || deg(b) - deg(a)).slice(0, 6)]);
  const FONT = 11.5, MAXC = 15;
  const nodes = layout(entities, edges, {
    pin: e,
    distance: 66,
    charge: -120,
    pull: 0.07,
    collide: (n) => (labeled.has(n.e) ? Math.max(14, (Math.min(n.e.title.length, MAXC) * FONT * 0.56) / 2 + 6) : 9),
  });
  return `<figure class="map">${draw(site, nodes, edges, { here: e, labelMax: MAXC, font: FONT, labeled, below: true, cls: "graph-local" })}<p class="map-more"><a href="${site.url("graph/")}">The whole burrow →</a></p></figure>`;
}
