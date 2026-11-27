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
      if (a.sealed && b.sealed) continue; // never show how private notes connect to each other
      const [x, y] = [key(a), key(b)].sort();
      const k = x + "|" + y;
      const kind = a.sealed || b.sealed ? "sealed" : l.kind === "mentions" || l.kind === "tagged" ? "plain" : "typed";
      const prev = edges.get(k);
      if (!prev || (prev.kind === "plain" && kind === "typed")) edges.set(k, { a, b, kind });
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

function layout(entities, edges, { pin = null, distance = 55, charge = -140, collide = null, pull = 0.05 } = {}) {
  const nodes = entities.map((e, i) => ({ e, index: i }));
  const byE = new Map(nodes.map((n) => [n.e, n]));
  if (pin && byE.has(pin)) Object.assign(byE.get(pin), { fx: 0, fy: 0 });
  const links = edges.filter((l) => byE.has(l.a) && byE.has(l.b)).map((l) => ({ source: byE.get(l.a), target: byE.get(l.b) }));
  const sim = forceSimulation(nodes)
    .randomSource(lcg(nodes.length * 7919 + links.length))
    .force("link", forceLink(links).distance(distance).strength(0.7))
    .force("charge", forceManyBody().strength(charge).distanceMax(400))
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

const CARD_FONT = 11, CARD_H = 27, CARD_MAX = 24;
const cardW = (e) => (e.sealed ? 30 : Math.min(CARD_MAX, e.title.length) * CARD_FONT * 0.58 + 18);

/**
 * The whole burrow as a corkboard: every note an index card pinned where the layout put it
 * (the pin is the note's position, the card hangs from it), links as red thread between pins.
 * The coloured strip at the top of a card is its stage; undug notes are blank, dashed cards;
 * sealed chambers are cards turned face down.
 */
function corkboard(site, nodes, edges) {
  const pos = new Map(nodes.map((n) => [n.e, n]));
  const idx = new Map(nodes.map((n, i) => [n.e, i]));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes) {
    const w = cardW(n.e);
    x0 = Math.min(x0, n.x - w / 2); x1 = Math.max(x1, n.x + w / 2);
    y0 = Math.min(y0, n.y - 10); y1 = Math.max(y1, n.y + CARD_H);
  }
  const pad = 30;
  const vb = [x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad].map((v) => v.toFixed(1));

  const threads = edges
    .filter((l) => pos.has(l.a) && pos.has(l.b))
    .map((l) => `<path class="thread thread-${l.kind}" data-a="${idx.get(l.a)}" data-b="${idx.get(l.b)}" d="${thread(pos.get(l.a), pos.get(l.b))}"/>`)
    .join("");

  const cards = nodes
    .map(({ e, x, y }, i) => {
      const w = cardW(e), cx = (x - w / 2).toFixed(1), top = (y - 7).toFixed(1); // the pin sits in the card's top margin
      const at = `data-n="${i}" data-x="${x.toFixed(1)}" data-y="${y.toFixed(1)}"`;
      const pin = `<circle class="pin" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3"/>`;
      if (e.sealed) return `<g class="card card-sealed" ${at}><rect class="paper" x="${cx}" y="${top}" width="${w}" height="${CARD_H}" rx="1.5"/>${pin}</g>`;
      const label = short(e.title, CARD_MAX);
      const g = `<g class="card card-${e.stage}" ${at}><rect class="paper" x="${cx}" y="${top}" width="${w.toFixed(1)}" height="${CARD_H}" rx="1.5"/><rect class="tab" x="${cx}" y="${top}" width="${w.toFixed(1)}" height="2.5"/><text x="${x.toFixed(1)}" y="${(y + 14.5).toFixed(1)}">${esc(label)}</text>${pin}</g>`;
      return `<a href="${site.url(e.slug + "/")}" data-map-slug="${e.slug}" aria-label="${esc(e.title)}">${g}</a>`;
    })
    .join("");

  // threads first: they run behind the paper (so they never cross a title) and end at the pins on top
  return `<svg class="graph graph-all cork" viewBox="${vb.join(" ")}" role="img" aria-label="The whole burrow, as a corkboard">${threads}${cards}</svg>`;
}

/** The whole burrow. Sealed chambers that touch nothing public are left out entirely. */
export function globalGraph(site, vault, net) {
  const entities = vault.all
    .filter((e) => e.kind !== "index")
    .filter((e) => !e.sealed || net.adj.has(e))
    .sort((a, b) => (a.slug ?? "~").localeCompare(b.slug ?? "~") || a.title.localeCompare(b.title));
  if (!entities.length) return "";
  const nodes = layout(entities, net.edges, { distance: 95, charge: -320, collide: (n) => cardW(n.e) / 2 + 8 });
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
