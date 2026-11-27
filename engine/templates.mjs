// HTML templates: plain functions returning strings, as in the blog's engine.
// One layout for every page; nothing moves unless the reader does something.

export const esc = (s = "") =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const html = (strings, ...values) =>
  strings.reduce((out, s, i) => out + s + (i < values.length ? [values[i]].flat().join("") : ""), "");

const day = (d) =>
  html`<time datetime="${d.toISOString().slice(0, 10)}">${d.toLocaleDateString("en-GB", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" })}</time>`;

export const stageBadge = (stage) => html`<span class="stage stage-${stage}">${stage}</span>`;

const humanKind = (k) => ({ mentions: "Links", associated: "Associated", tagged: "Filed under", "tunnel step": "Tunnel steps" })[k] ?? k.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());

// ---------------------------------------------------------------------------

export function layout(site, { title, description, path, body, wide = false, slug = null }) {
  const c = site.config;
  const full = title ? `${title} · ${c.title}` : c.title;
  return html`<!doctype html>
<html lang="${c.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(full)}</title>
<meta name="description" content="${esc(description ?? c.description)}">
${c.indexable ? "" : '<meta name="robots" content="noindex, nofollow">'}
<link rel="canonical" href="${site.abs(path)}">
<link rel="icon" type="image/png" sizes="32x32" href="${c.icons}/favicon-32x32.png">
<link rel="apple-touch-icon" sizes="180x180" href="${c.icons}/apple-touch-icon.png">
<link rel="stylesheet" href="${site.url(`style.css?v=${site.version}`)}">
<meta property="og:title" content="${esc(title ?? c.title)}">
<meta property="og:description" content="${esc(description ?? c.description)}">
<meta property="og:url" content="${site.abs(path)}">
<script src="${site.url(`trail.js?v=${site.version}`)}" defer></script>
</head>
<body>
<header class="site-header">
  <a class="brand" href="${c.home.href}"><img src="${site.url("geology.svg")}" alt="" width="36" height="36"> ${esc(c.home.label)}</a>
  <nav>${c.nav.map((n) => html`<a href="${n.href}"${n.key === "burrow" ? ' aria-current="page"' : ""}>${n.label}</a>`)}</nav>
</header>
<main${wide ? ' class="wide"' : ""} data-base="${site.url("")}" data-vault="${esc(c.obsidianVault)}"${site.dev ? ' data-obsidian="always"' : ""}>
<nav class="trail" aria-label="Your trail" hidden></nav>
${body}
</main>
<footer class="site-footer">
  <p><a href="${site.url("")}">Burrow</a> · <a href="${site.url("planted/")}">Recently planted</a> · <a href="${site.url("questions/")}">Open questions</a> · <a href="${site.url("tunnels/")}">Tunnels</a> · <a href="${site.url("graph/")}">Graph</a></p>
  <p>© ${new Date().getFullYear()} ${esc(c.author)}</p>
</footer>
${site.dev ? '<script src="/__reload.js"></script>' : ""}
</body>
</html>
`;
}

// --- pieces ------------------------------------------------------------------

/**
 * Where a page's note lives in the vault. trail.js turns this into an "Open in Obsidian"
 * button, but only in browsers where you've switched it on (see README), and always in
 * the local preview. Readers never see it. (A title is public anyway; the link only does
 * something on a device that has the vault.)
 */
function vaultAttrs(e) {
  if (e.kind === "stub") return html` data-new="${esc("notes/" + e.title)}"`;
  return html` data-file="${esc(e.file)}"`;
}

function meta(e, site) {
  if (e.stage === "undug") return html`<p class="meta">${stageBadge("undug")} Not written yet. It exists because other notes point here.</p>`;
  const parts = [stageBadge(e.stage), html`planted ${day(e.planted)}`];
  if (e.tended && e.tended - e.planted > 36e5 * 24) parts.push(html`tended ${day(e.tended)}`);
  return html`<p class="meta">${parts.join(" · ")}</p>`;
}

function tunnelBars(site, e, linkTo) {
  return e.tunnels.map(({ tunnel, index }) => {
    const steps = tunnel.steps;
    const find = (from, dir) => {
      let skipped = false;
      for (let i = from + dir; i >= 0 && i < steps.length; i += dir) {
        if (steps[i].target.sealed) skipped = true;
        else return { step: steps[i], skipped };
      }
      return null;
    };
    const prev = find(index, -1), next = find(index, +1);
    const through = (x) => (x.skipped ? html` <span class="through">through a sealed chamber</span>` : "");
    return html`<nav class="tunnel" aria-label="Tunnel">
  <span>Tunnel ${linkTo(site, tunnel.entity)} · step ${index + 1} of ${steps.length}</span>
  <span class="steps">${prev ? html`<a rel="prev" href="${site.url(prev.step.target.slug + "/")}">← ${esc(prev.step.target.title)}</a>${through(prev)}` : ""}${prev && next ? " · " : ""}${next ? html`<a rel="next" href="${site.url(next.step.target.slug + "/")}">${esc(next.step.target.title)} →</a>${through(next)}` : ""}</span>
</nav>`;
  });
}

function around(site, e, linkTo, localMap) {
  const groups = new Map();
  for (const l of e.links) {
    if (l.kind === "tunnel step") continue; // already the body of a tunnel note
    const k = humanKind(l.kind);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(l.to);
  }
  const out = [...groups].map(
    ([k, targets]) => html`<h2>${esc(k)}</h2><ul class="links">${targets.map((t) => html`<li>${linkTo(site, t)}${t.stage === "undug" ? ' <span class="hint">undug</span>' : ""}</li>`)}</ul>`,
  );
  const inc = e.incoming.filter((l) => l.from.kind !== "index");
  const incoming = inc.length
    ? html`<h2>Linked from</h2><ul class="backlinks">${inc.map(
        (l) => html`<li>${linkTo(site, l.from)}${l.kind !== "mentions" && l.kind !== "tagged" && !l.from.sealed ? html` <span class="hint">${esc(humanKind(l.kind).toLowerCase())}</span>` : ""}${l.context ? html`<p>${esc(l.context)}</p>` : ""}</li>`,
      )}</ul>`
    : "";
  const map = localMap(site, e);
  if (!out.length && !incoming && !map) return "";
  return html`<aside class="around">${out}${incoming}${map ? html`<h2>Nearby</h2>${map}` : ""}</aside>`;
}

// --- pages ---------------------------------------------------------------------

export function notePage(site, e, { body, linkTo, localMap }) {
  const tunnel = e.tunnelData
    ? html`<ol class="tunnel-steps">${e.tunnelData.steps.map((s) => html`<li>${linkTo(site, s.target)}${s.note ? html` <span class="hint">${esc(s.note)}</span>` : ""}</li>`)}</ol>${(() => {
        const first = e.tunnelData.steps.find((s) => !s.target.sealed);
        return first ? html`<p><a class="start" href="${site.url(first.target.slug + "/")}">Start the tunnel →</a></p>` : "";
      })()}`
    : "";
  return layout(site, {
    title: e.title,
    path: e.slug + "/",
    wide: true,
    slug: e.slug,
    body: html`${tunnelBars(site, e, linkTo)}
<div class="note-layout">
<article class="note" data-slug="${e.slug}" data-title="${esc(e.title)}"${vaultAttrs(e)}>
  <header>${e.planted && e.stage !== "undug" ? html`<span class="card-id" aria-hidden="true">${e.planted.toISOString().slice(0, 10).replace(/-/g, "·")}</span>` : ""}<h1>${esc(e.title)}</h1>${meta(e, site)}</header>
  <div class="prose">${body}${tunnel}</div>
</article>
${around(site, e, linkTo, localMap)}
</div>`,
  });
}

/**
 * The entrance, after wikipedia.org's front door: a mark, a name, one search box,
 * a quiet row of doors. Everything else is one step in.
 */
export function indexPage(site, { tagline, counts, index }) {
  const door = (href, label) => html`<a href="${site.url(href)}">${label}</a>`;
  return layout(site, {
    path: "",
    body: html`<section class="entrance">
  <div class="mark" aria-hidden="true">${site.config.mark}</div>
  <h1>Burrow</h1>
  <p class="tagline">${tagline}</p>
  <form class="dig" role="search" action="${site.url("planted/")}" onsubmit="return false">
    <input type="search" id="dig" name="q" placeholder="Dig for…" autocomplete="off" spellcheck="false" aria-label="Search the burrow" aria-controls="dig-results">
    <ol id="dig-results" class="dig-results" hidden></ol>
  </form>
  <nav class="doors" aria-label="Ways in">
    <a href="${site.url("")}" data-random>Somewhere random</a>
    ${door("planted/", "Recently planted")}
    ${door("tunnels/", "Tunnels")}
    ${door("questions/", "Open questions")}
    ${door("graph/", "Graph")}
  </nav>
  <p class="counts">${counts} · ${door("about/", "What is this?")}</p>
  ${index ? html`<p class="meta" data-file="${esc(index.file)}"></p>` : ""}
</section>
<script src="${site.url(`search.js?v=${site.version}`)}" defer></script>`,
  });
}

export function aboutPage(site, { body, index }) {
  return layout(site, {
    title: "What is this?",
    path: "about/",
    body: html`<article class="note"${index ? html` data-file="${esc(index.file)}"` : ""}><header><h1>What is this?</h1><p class="meta"></p></header><div class="prose">${body}</div></article>`,
  });
}

export function plantedPage(site, notes, linkTo) {
  const months = new Map();
  for (const e of notes) {
    const k = e.planted.toLocaleDateString("en-GB", { year: "numeric", month: "long", timeZone: "UTC" });
    if (!months.has(k)) months.set(k, []);
    months.get(k).push(e);
  }
  return layout(site, {
    title: "Recently planted",
    path: "planted/",
    body: html`<h1 class="list-heading">Recently planted</h1>
${[...months].map(([m, list]) => html`<h2 class="month">${m}</h2><ul class="drawer">${list.map((e) => html`<li>${linkTo(site, e)} ${stageBadge(e.stage)}</li>`)}</ul>`)}`,
  });
}

export function questionsPage(site, items, linkTo) {
  return layout(site, {
    title: "Open questions",
    path: "questions/",
    body: html`<h1 class="list-heading">Open questions</h1>
<p class="meta">Everything marked open, across the burrow. Questions are supposed to be unfinished.</p>
<ul class="questions">${items.map((q) => html`<li>${q.html}<span class="from">in ${linkTo(site, q.entity)}</span></li>`)}</ul>`,
  });
}

export function tunnelsPage(site, tunnels, linkTo) {
  return layout(site, {
    title: "Tunnels",
    path: "tunnels/",
    body: html`<h1 class="list-heading">Tunnels</h1>
<p class="meta">Paths dug on purpose: an order to walk some notes in.</p>
${tunnels.length ? html`<ul class="note-list">${tunnels.map((t) => html`<li>${linkTo(site, t.entity)} <span class="hint">${t.steps.length} steps</span></li>`)}</ul>` : html`<p>No tunnels yet.</p>`}`,
  });
}

export function redirectPage(site, to) {
  return html`<!doctype html><meta charset="utf-8">${site.config.indexable ? "" : '<meta name="robots" content="noindex, nofollow">'}<meta http-equiv="refresh" content="0; url=${to}"><link rel="canonical" href="${to}"><title>Moved</title><a href="${to}">This note moved.</a>`;
}

export function notFoundPage(site) {
  return layout(site, {
    title: "Not here",
    path: "404.html",
    body: html`<h1 class="list-heading">Nothing dug here</h1><p>This tunnel doesn't exist, or it was renamed. <a href="${site.url("")}">Back to the burrow</a>.</p>`,
  });
}

export function graphPage(site, svg) {
  return layout(site, {
    title: "The whole burrow",
    path: "graph/",
    wide: true,
    body: html`<h1 class="list-heading">The whole burrow</h1>
<div class="graph-frame board">
  <div class="graph-controls"><button type="button" data-zoom="in" aria-label="Zoom in">+</button><button type="button" data-zoom="out" aria-label="Zoom out">−</button><button type="button" data-zoom="fit">Fit</button><button type="button" data-graph="reset">Reset</button></div>
  ${svg || "<p>Nothing dug yet.</p>"}
</div>
<p class="legend">Each card is a note, pinned to the board; red thread is a link. The strip on top of a card is its stage: <i class="l-seed"></i>seed <i class="l-sprout"></i>sprout <i class="l-tree"></i>tree. Blank, dashed cards are undug; cards face down are sealed. Drag the board to look around, drag a card to pull on its threads, pinch or + − to zoom.</p>
<script src="${site.url(`graph.js?v=${site.version}`)}" defer></script>`,
  });
}
