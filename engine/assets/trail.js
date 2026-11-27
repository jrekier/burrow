// Your trail through the burrow, for this visit only: kept in this browser tab
// (sessionStorage) and nowhere else.
//
// The trail is a row of the notes you've opened, in the order you first opened them,
// each one once (no duplicates, so no loops). Going back to one of them, by its tab, a
// link or the Back button, only moves you along the row: the notes after it stay. A note
// opened for the first time joins the row at the right end.
//
// On a note, the row is drawn as tabs standing up behind the card, the card's own tab
// among them; elsewhere, as a line of names.
(() => {
  const KEY = "burrow-trail-row", KEEP = 40;
  let row = [], at = -1;
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY));
    if (saved && Array.isArray(saved.row)) (row = saved.row), (at = saved.at ?? row.length - 1);
  } catch {}

  const here = document.querySelector("article[data-slug]");
  if (here) {
    const s = here.dataset.slug, t = here.dataset.title;
    const i = row.findIndex((x) => x.s === s);
    if (i >= 0) at = i; // already in the row: just move there
    else {
      row.push({ s, t });
      if (row.length > KEEP) row = row.slice(-KEEP);
      at = row.length - 1;
    }
    try { sessionStorage.setItem(KEY, JSON.stringify({ row, at })); } catch {}
  }

  const base = document.querySelector("main")?.dataset.base;
  const nav = document.querySelector("nav.trail");
  const forget = () => {
    row = here ? [{ s: here.dataset.slug, t: here.dataset.title }] : [];
    at = row.length - 1;
    try { sessionStorage.setItem(KEY, JSON.stringify({ row, at })); } catch {}
    document.querySelectorAll(".map a.visited, .graph a.visited").forEach((a) => a.classList.remove("visited"));
  };

  if (here && base && row.length > 1) {
    // a window of tabs around the card you're reading (all of them if they fit)
    const room = matchMedia("(max-width: 40rem)").matches ? 3 : 4;
    let from = Math.max(0, Math.min(at - Math.floor((room - 1) / 2), row.length - room));
    const shown = row.slice(from, from + room);
    const left = from, right = row.length - from - shown.length;
    const stack = document.createElement("div");
    stack.className = "card-stack";
    here.before(stack);
    const tabs = document.createElement("nav");
    tabs.className = "trail-tabs";
    tabs.setAttribute("aria-label", "Your trail");
    tabs.innerHTML =
      (left ? `<a class="trail-more" href="${base}${row[from - 1].s}/" title="${left} more: ${esc(row[from - 1].t)}…">‹ ${left}</a>` : "") +
      shown.map((x, j) => (from + j === at
        ? `<span class="trail-tab current" aria-current="page"><span class="name">${esc(x.t)}</span></span>`
        : `<a class="trail-tab" href="${base}${x.s}/" title="${esc(x.t)}"><span class="name">${esc(x.t)}</span></a>`)).join("") +
      (right ? `<a class="trail-more" href="${base}${row[from + shown.length].s}/" title="${right} more: ${esc(row[from + shown.length].t)}…">${right} ›</a>` : "") +
      `<button type="button" class="trail-clear" aria-label="Forget the trail" title="Forget the trail">×</button>`;
    stack.append(tabs, here);
    here.classList.add("has-tabs");
    tabs.querySelector("button").addEventListener("click", () => {
      forget();
      stack.replaceWith(here); // the card goes back exactly as it was, drawer edges behind it
      here.classList.remove("has-tabs");
    });
  } else if (nav && base && row.length > 1) {
    nav.innerHTML = `Your trail: <ol>${row.slice(-6).map((x) => `<li><a href="${base}${x.s}/">${esc(x.t)}</a></li>`).join("")}</ol><button type="button">clear</button>`;
    nav.hidden = false;
    nav.querySelector("button").addEventListener("click", () => { forget(); nav.hidden = true; });
  }

  const visited = new Set(row.map((x) => x.s));
  document.querySelectorAll(".map a[data-map-slug]").forEach((a) => {
    if (visited.has(a.dataset.mapSlug)) a.classList.add("visited");
  });

  // --- "Open in Obsidian", for you only ------------------------------------------
  // Switch it on in a browser by visiting any burrow page with ?obsidian=on
  // (and off with ?obsidian=off). Always on in the local preview.
  const main = document.querySelector("main");
  const param = new URLSearchParams(location.search).get("obsidian");
  try {
    if (param === "on") localStorage.setItem("burrow-obsidian", "on");
    if (param === "off") localStorage.removeItem("burrow-obsidian");
  } catch {}
  if (param) history.replaceState(null, "", location.pathname + location.hash);
  let on = main?.dataset.obsidian === "always";
  try { on ||= localStorage.getItem("burrow-obsidian") === "on"; } catch {}
  const spot = document.querySelector("[data-file], [data-new]");
  if (on && spot && main?.dataset.vault) {
    const v = encodeURIComponent(main.dataset.vault);
    const a = document.createElement("a");
    a.className = "in-obsidian";
    if (spot.dataset.file) {
      a.href = `obsidian://open?vault=${v}&file=${encodeURIComponent(spot.dataset.file)}`;
      a.textContent = "Open in Obsidian";
    } else {
      a.href = `obsidian://new?vault=${v}&file=${encodeURIComponent(spot.dataset.new)}`;
      a.textContent = "Dig it in Obsidian";
    }
    (spot.matches("p") ? spot : spot.querySelector(".meta"))?.append(a);
  }

  function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]); }
})();
