// The whole-burrow graph. It opens still and only moves when you move it:
//
//   drag the background   moves the view
//   drag a note           moves that note; its neighbours follow on soft springs,
//                         settle in about a second, and everything stops again
//   pinch, ⌘/ctrl+scroll, + − Fit   zoom (plain scrolling scrolls the page)
//   Reset                 puts every note back where the build placed it, at once
//
// With "reduce motion" switched on in the system settings, a dragged note moves
// alone and nothing follows.
(() => {
  const svg = document.querySelector("svg.graph-all");
  if (!svg) return;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // --- view (pan and zoom) --------------------------------------------------
  const [ix, iy, iw, ih] = svg.getAttribute("viewBox").split(" ").map(Number);
  let vb = { x: ix, y: iy, w: iw, h: ih };
  const setView = () => svg.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
  const toSvg = (cx, cy) => {
    const p = svg.createSVGPoint();
    p.x = cx; p.y = cy;
    return p.matrixTransform(svg.getScreenCTM().inverse());
  };
  const zoom = (f, at) => {
    const w = Math.min(iw * 4, Math.max(iw / 12, vb.w * f));
    f = w / vb.w;
    vb = { x: at.x - (at.x - vb.x) * f, y: at.y - (at.y - vb.y) * f, w: vb.w * f, h: vb.h * f };
    setView();
  };
  const middle = () => ({ x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 });

  // --- the network, read from the drawing -------------------------------------
  const nodes = [...svg.querySelectorAll("[data-n]")].map((g) => {
    const c = g.querySelector("circle"), r = g.querySelector("rect"), t = g.querySelector("text");
    const x = c ? +c.getAttribute("cx") : +r.getAttribute("x") + +r.getAttribute("width") / 2;
    const y = c ? +c.getAttribute("cy") : +r.getAttribute("y") + +r.getAttribute("height") / 2;
    return { g, c, r, t, x, y, x0: x, y0: y, vx: 0, vy: 0, edges: [],
      tdx: t ? +t.getAttribute("x") - x : 0, tdy: t ? +t.getAttribute("y") - y : 0,
      rh: r ? +r.getAttribute("width") / 2 : 0 };
  });
  const byIndex = new Map(nodes.map((n, i) => [String(i), n]));
  nodes.forEach((n) => (n.g.dataset.n = String(nodes.indexOf(n))));
  const edges = [...svg.querySelectorAll("line[data-a]")].map((el) => {
    const a = byIndex.get(el.dataset.a), b = byIndex.get(el.dataset.b);
    const e = { el, a, b, rest: Math.hypot(a.x - b.x, a.y - b.y) };
    a.edges.push(e); b.edges.push(e);
    return e;
  });

  function paint(list) {
    for (const n of list) {
      if (n.c) { n.c.setAttribute("cx", n.x); n.c.setAttribute("cy", n.y); }
      if (n.r) { n.r.setAttribute("x", n.x - n.rh); n.r.setAttribute("y", n.y - n.rh); }
      if (n.t) { n.t.setAttribute("x", n.x + n.tdx); n.t.setAttribute("y", n.y + n.tdy); }
    }
    for (const e of edges) {
      e.el.setAttribute("x1", e.a.x); e.el.setAttribute("y1", e.a.y);
      e.el.setAttribute("x2", e.b.x); e.el.setAttribute("y2", e.b.y);
    }
  }

  // --- soft springs, only while you're holding a note (and a moment after) -----
  let held = null, frame = 0, quiet = 0, released = 0;
  function step() {
    const SPRING = 0.05, HOME = 0.006, DAMP = 0.6;
    let moving = 0;
    for (const e of edges) {
      const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y;
      const d = Math.hypot(dx, dy) || 1;
      const f = (SPRING * (d - e.rest)) / d;
      e.a.vx += dx * f; e.a.vy += dy * f;
      e.b.vx -= dx * f; e.b.vy -= dy * f;
    }
    for (const n of nodes) {
      if (n === held) { n.vx = n.vy = 0; continue; }
      n.vx = (n.vx + (n.hx - n.x) * HOME) * DAMP;
      n.vy = (n.vy + (n.hy - n.y) * HOME) * DAMP;
      n.x += n.vx; n.y += n.vy;
      moving = Math.max(moving, Math.abs(n.vx) + Math.abs(n.vy));
    }
    paint(nodes);
    quiet = moving < 0.05 ? quiet + 1 : 0;
    const settling = held || (quiet < 8 && performance.now() - released < 1200);
    frame = settling ? requestAnimationFrame(step) : 0; // stops by itself: once still, or a second after you let go
  }
  const homes = () => nodes.forEach((n) => { n.hx = n.x; n.hy = n.y; }); // springs pull towards where things are now

  // --- pointer handling --------------------------------------------------------
  const pointers = new Map();
  let moved = 0, pinch = 0, grabbed = null;

  svg.addEventListener("pointerdown", (ev) => {
    pointers.set(ev.pointerId, ev);
    moved = 0;
    const g = ev.target.closest?.("[data-n]");
    grabbed = pointers.size === 1 && g ? byIndex.get(g.dataset.n) : null;
    if (pointers.size === 2) {
      grabbed = null;
      const [a, b] = [...pointers.values()];
      pinch = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    }
  });

  svg.addEventListener("pointermove", (ev) => {
    const prev = pointers.get(ev.pointerId);
    if (!prev) return;
    moved += Math.abs(ev.clientX - prev.clientX) + Math.abs(ev.clientY - prev.clientY);
    if (moved > 4) svg.setPointerCapture(ev.pointerId);
    if (pointers.size === 1 && grabbed && moved > 4) {
      if (!held) { held = grabbed; homes(); svg.classList.add("dragging"); }
      const p = toSvg(ev.clientX, ev.clientY);
      held.x = p.x; held.y = p.y;
      if (calm) paint([held]);
      else if (!frame) frame = requestAnimationFrame(step);
    } else if (pointers.size === 1 && !grabbed) {
      const s = svg.getScreenCTM().a;
      vb.x -= (ev.clientX - prev.clientX) / s;
      vb.y -= (ev.clientY - prev.clientY) / s;
      setView();
    } else if (pointers.size === 2) {
      pointers.set(ev.pointerId, ev);
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (pinch) zoom(pinch / d, toSvg((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2));
      pinch = d;
      moved = 99;
    }
    pointers.set(ev.pointerId, ev);
  });

  const up = (ev) => {
    pointers.delete(ev.pointerId);
    if (pointers.size < 2) pinch = 0;
    if (held && pointers.size === 0) {
      held.hx = held.x; held.hy = held.y; // the note stays where you put it
      held = null;
      released = performance.now();
      svg.classList.remove("dragging");
      if (calm) paint(nodes);
    }
    grabbed = null;
  };
  svg.addEventListener("pointerup", up);
  svg.addEventListener("pointercancel", up);
  svg.addEventListener("click", (ev) => { if (moved > 4) { ev.preventDefault(); moved = 0; } }, true); // a drag isn't a click

  svg.addEventListener("wheel", (ev) => {
    if (!ev.ctrlKey && !ev.metaKey) return;
    ev.preventDefault();
    zoom(Math.exp(ev.deltaY * 0.01), toSvg(ev.clientX, ev.clientY));
  }, { passive: false });

  document.querySelector("[data-zoom=in]")?.addEventListener("click", () => zoom(0.7, middle()));
  document.querySelector("[data-zoom=out]")?.addEventListener("click", () => zoom(1 / 0.7, middle()));
  document.querySelector("[data-zoom=fit]")?.addEventListener("click", () => { vb = { x: ix, y: iy, w: iw, h: ih }; setView(); });
  document.querySelector("[data-graph=reset]")?.addEventListener("click", () => {
    if (frame) cancelAnimationFrame(frame), (frame = 0);
    nodes.forEach((n) => Object.assign(n, { x: n.x0, y: n.y0, vx: 0, vy: 0 }));
    paint(nodes);
  });
})();
