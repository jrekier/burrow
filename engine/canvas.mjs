// An Obsidian canvas (JSON Canvas, jsoncanvas.org) drawn as SVG, as laid out in Obsidian.
// Cards keep their colour, position and size; links on cards work.

import { esc } from "./templates.mjs";
import { linkTo } from "./markdown.mjs";
import { basename } from "node:path";

const PAD = 40;
const anchor = (n, side) => {
  const { x, y, width: w, height: h } = n;
  return { top: [x + w / 2, y], bottom: [x + w / 2, y + h], left: [x, y + h / 2], right: [x + w, y + h / 2] }[side] ?? [x + w / 2, y + h / 2];
};
const color = (c) => (!c ? "" : /^[1-6]$/.test(c) ? ` c${c}` : "");
const custom = (c) => (c && c.startsWith("#") ? ` style="--card:${esc(c)}"` : "");

export async function canvasSvg(site, e, render) {
  const { nodes, edges } = e.canvas;
  if (!nodes.length) return `<p class="meta">An empty canvas.</p>`;
  const minX = Math.min(...nodes.map((n) => n.x)) - PAD;
  const minY = Math.min(...nodes.map((n) => n.y)) - PAD;
  const maxX = Math.max(...nodes.map((n) => n.x + n.width)) + PAD;
  const maxY = Math.max(...nodes.map((n) => n.y + n.height)) + PAD;
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const groups = nodes
    .filter((n) => n.type === "group")
    .map((n) => `<g class="cv-group${color(n.color)}"${custom(n.color)}><rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="10"/>${n.label ? `<text x="${n.x + 12}" y="${n.y - 8}">${esc(n.label)}</text>` : ""}</g>`)
    .join("");

  const lines = edges
    .map((ed) => {
      const a = byId.get(ed.fromNode), b = byId.get(ed.toNode);
      if (!a || !b) return "";
      const [x1, y1] = anchor(a, ed.fromSide), [x2, y2] = anchor(b, ed.toSide);
      const end = ed.toEnd === "none" ? "" : ' marker-end="url(#cv-arrow)"';
      const start = ed.fromEnd === "arrow" ? ' marker-start="url(#cv-arrow)"' : "";
      const label = ed.label
        ? `<text class="cv-label" x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 6}">${esc(ed.label)}</text>`
        : "";
      return `<g class="cv-edge${color(ed.color)}"><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"${end}${start}/>${label}</g>`;
    })
    .join("");

  const cards = [];
  for (const n of nodes) {
    if (n.type === "group") continue;
    let inner = "";
    if (n.type === "text") inner = await render(n.text, { from: e, path: e.file });
    else if (n.type === "file") {
      const t = site.resolve(basename(n.file).replace(/\.md$/, ""), { from: e });
      inner = /\.(png|jpe?g|gif|webp|svg)$/i.test(n.file)
        ? `<img src="${site.attachment(basename(n.file)) ?? ""}" alt="">`
        : t ? `<p>${linkTo(site, t)}</p>` : `<p>${esc(basename(n.file))}</p>`;
    } else if (n.type === "link") inner = `<p><a href="${esc(n.url)}">${esc(n.url)}</a></p>`;
    cards.push(
      `<g class="cv-card${color(n.color)}"${custom(n.color)}><rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="8"/>` +
        `<foreignObject x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}"><div xmlns="http://www.w3.org/1999/xhtml" class="cv-text">${inner}</div></foreignObject></g>`,
    );
  }

  const w = maxX - minX, h = maxY - minY;
  return `<div class="canvas-wrap"><svg class="canvas" viewBox="${minX} ${minY} ${w} ${h}" style="min-width:${Math.min(w, 640)}px" role="img" aria-label="Canvas: ${esc(e.title)}">
<defs><marker id="cv-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1L9 5L1 9" fill="none" stroke="context-stroke" stroke-width="1.5"/></marker></defs>
${groups}${lines}${cards.join("")}</svg></div>`;
}
