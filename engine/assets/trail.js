// Your trail through the burrow: the notes you've visited, in order, for this
// visit only. Kept in this browser tab (sessionStorage) and nowhere else.
(() => {
  const KEY = "burrow-trail", SHOW = 6, KEEP = 30;
  let trail = [];
  try { trail = JSON.parse(sessionStorage.getItem(KEY)) || []; } catch {}

  // Clicking a note in the trail itself means going back to it, not a new step:
  // the trail is cut back to that point. (Reaching it again by another route is a
  // real loop, and stays in the trail.)
  let cut = null;
  try { cut = sessionStorage.getItem(KEY + "-cut"); sessionStorage.removeItem(KEY + "-cut"); } catch {}

  const here = document.querySelector("article[data-slug]");
  if (here) {
    const s = here.dataset.slug, t = here.dataset.title;
    const last = trail[trail.length - 1], before = trail[trail.length - 2];
    if (cut !== null && trail[+cut]?.s === s) trail = trail.slice(0, +cut + 1);
    else if (before && before.s === s) trail.pop(); // stepping back the way you came
    else if (!last || last.s !== s) trail.push({ s, t });
    trail = trail.slice(-KEEP);
    try { sessionStorage.setItem(KEY, JSON.stringify(trail)); } catch {}
  }

  const base = document.querySelector("main")?.dataset.base;
  const nav = document.querySelector("nav.trail");
  if (nav && base && trail.length > 1) {
    const shown = trail.slice(-SHOW), offset = trail.length - shown.length;
    const item = (x, i) =>
      i === shown.length - 1 && here ? `<li>${esc(x.t)}</li>` : `<li><a href="${base}${x.s}/" data-i="${offset + i}">${esc(x.t)}</a></li>`;
    nav.innerHTML = `Your trail: ${trail.length > SHOW ? "… › " : ""}<ol>${shown.map(item).join("")}</ol><button type="button">clear</button>`;
    nav.hidden = false;
    nav.querySelectorAll("a[data-i]").forEach((a) =>
      a.addEventListener("click", () => { try { sessionStorage.setItem(KEY + "-cut", a.dataset.i); } catch {} }),
    );
    nav.querySelector("button").addEventListener("click", () => {
      try { sessionStorage.removeItem(KEY); } catch {}
      nav.hidden = true;
      document.querySelectorAll(".map a.visited").forEach((a) => a.classList.remove("visited"));
    });
  }

  const visited = new Set(trail.map((x) => x.s));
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
