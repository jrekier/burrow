#!/usr/bin/env node
// Builds the burrow: vault in, _site out.
//
//   node engine/build.mjs          build for the web
//   node engine/build.mjs --dev    build for the local preview (adds live reload)

import { mkdir, writeFile, rm, readFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import config from "./config.mjs";
import { readVault, plainLine, UP_LINE, citekey } from "./vault.mjs";
import { zoteroLibrary } from "./zotero.mjs";
import { kindOf } from "./kinds.mjs";
import { createRenderer, linkTo } from "./markdown.mjs";
import { canvasSvg } from "./canvas.mjs";
import { network, globalGraph, localGraph } from "./graph.mjs";
import * as T from "./templates.mjs";
import { cleanUrls } from "./clean-url.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, config.out);
const dev = process.argv.includes("--dev");
const t0 = Date.now();

if (!existsSync(config.vault)) {
  console.error(`The vault isn't where config.mjs says it is:\n  ${config.vault}\nSet BURROW_VAULT=/path/to/vault to use another one.`);
  process.exit(1);
}

const vault = await readVault(config);
const base = config.base.replace(/\/$/, "");

const usedAttachments = new Map(); // vault path -> public url
const site = {
  config,
  root,
  dev,
  version: Date.now().toString(36),
  url: (p = "") => `${base}/${p}`,
  abs: (p = "") => `${config.origin}${base}/${p}`,
  resolve: vault.resolve,
  attachment(name) {
    const rel = vault.attachments.get(name.toLowerCase());
    if (!rel) return null;
    const url = `${base}/attachments/${encodeURIComponent(name)}`;
    usedAttachments.set(rel, { url, name });
    return url;
  },
};

const render = createRenderer(site);
const pages = new Map(); // output path -> html
const page = (path, htmlText) => pages.set(path, htmlText);

for (const t of vault.tunnels) t.entity.tunnelData = t;

// source cards that name their Zotero item get the reference, formatted, and the way to the material
const zotero = await zoteroLibrary(root, config.citations?.files ?? []);
// (Zotero is the authority; a reference written in the card, `> [!cite] …`, stands in when the item isn't in the export)
const inline = (md) => T.esc(md).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(\*|_)(.+?)\1/g, "<i>$2</i>");
const plainMd = (md) => md.replace(/\*\*(.+?)\*\*/g, "$1").replace(/(\*|_)(.+?)\1/g, "$2");
for (const e of vault.sources) {
  const k = citekey(e);
  const item = k && zotero.get(k);
  if (k && !item) console.warn(`  ${e.file}: citekey ${k} isn't in your Zotero export${e.citeText ? " (using the reference written in the card)" : ""}`);
  if (item) e.zotero = { key: k, ...zotero.describe(item) };
  else if (e.citeText) {
    // the Zotero plugin writes the link at the end as [https://doi.org/…](https://doi.org/…)
    let cite = e.citeText.replace(/\[([^\]]*)\]\((\S+?)\)/g, (m, text, href) => (/^https?:/.test(href) ? href : text));
    const doi = cite.match(/(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)(10\.\S+?)[.,;]?$/i)?.[1];
    const url = doi ? `https://doi.org/${doi}` : cite.match(/https?:\/\/\S+?(?=[.,;]?$)/)?.[0] ?? "";
    const ref = cite.replace(/\s*(?:https?:\/\/\S+|doi:\s*\S+)\s*$/i, "");
    e.zotero = { key: k || "", reference: inline(ref), text: plainMd(ref), material: url };
  }
  e.icon = kindOf(e, item); // 📄 📕 🎬 🎧 …
}
// [@Key] in citations leads to the source card when there is one
site.sourceCards = new Map(vault.sources.filter((e) => e.zotero).map((e) => [e.zotero.key.toLowerCase(), site.url(e.slug + "/")]));
// and reads as (Author, 2020) wherever a sentence is quoted out of its note
for (const e of vault.all) {
  for (const l of e.links ?? []) if (l.context?.includes("@")) l.context = zotero.plain(l.context);
  for (const c of e.cites ?? []) if (c.context?.includes("@")) c.context = zotero.plain(c.context);
}

// each note's first line, for the lists inside rooms
for (const e of vault.all) {
  if (e.sealed || e.kind !== "note") continue;
  const first = e.text.replace(UP_LINE, "").split("\n").filter((l) => !/^\s*#{1,6}\s/.test(l)).map((l) => l.replace(/^\s*>\s*/, "")).find((l) => l.trim() && !/^---/.test(l));
  // a pasted address reads as its site: youtube.com/watch…
  const short = (u) => { try { const x = new URL(u), p = x.pathname.split("/").filter(Boolean)[0]; return x.hostname.replace(/^www\.|^m\./, "") + (p ? `/${p.slice(0, 17)}…` : ""); } catch { return u; } };
  e.gist = first ? plainLine(first.replace(/https?:\/\/\S+/g, short), 110, vault.resolve, e) : "";
  if (e.gist.toLowerCase() === e.title.toLowerCase()) e.gist = "";
  if (e.gist.includes("@")) e.gist = zotero.plain(e.gist);
  if (e.zotero?.text) e.gist = e.zotero.text; // a source tied to Zotero: its reference, formatted
}
const net = network(vault);
const localMap = (site, e) => localGraph(site, e, net);

// --- notes, canvases, undug stubs -------------------------------------------------
for (const e of vault.all) {
  if (e.sealed || e.kind === "index") continue;
  let body = "";
  if (e.kind === "note") body = await render(e.tunnel ? e.tunnelData.intro : e.text, { from: e, path: e.file });
  else if (e.kind === "canvas") body = await canvasSvg(site, e, render);
  page(`${e.slug}/index.html`, T.notePage(site, e, { body, linkTo, localMap }));
  for (const a of e.aliases ?? []) {
    const s = a.toLowerCase().trim().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s+/g, "-");
    if (s && s !== e.slug && !pages.has(`${s}/index.html`)) page(`${s}/index.html`, T.redirectPage(site, site.url(e.slug + "/")));
  }
}

// --- lists ------------------------------------------------------------------------
const planted = vault.entities
  .filter((e) => !e.sealed && (e.kind === "note" || e.kind === "canvas"))
  .sort((a, b) => b.planted - a.planted);

const questions = [];
for (const q of vault.questions) {
  const h = (await render(q.text, { from: q.entity, path: q.entity.file })).trim().replace(/^<p>([\s\S]*)<\/p>$/, "$1");
  if (h) questions.push({ ...q, html: h });
}

const index = vault.entities.find((e) => e.kind === "index" && !e.sealed);
const intro = index
  ? await render(index.text, { from: index, path: index.file })
  : `<p>${T.esc(config.description)}</p>`;

// the entrance: the first paragraph of Burrow.md, the rest is on /about/
const firstPara = intro.match(/<p>([\s\S]*?)<\/p>/)?.[1] ?? T.esc(config.description);
const dug = planted.length, undug = vault.stubs.length;
const counts = `${dug} note${dug === 1 ? "" : "s"} dug${undug ? `, ${undug} still undug` : ""}`;
// the rooms at the top (in no other room) are the entrance's doors
const topRooms = vault.rooms.filter((r) => !r.sealed && !r.roomPaths.length).sort((a, b) => a.title.localeCompare(b.title));
page("index.html", T.indexPage(site, { tagline: firstPara, counts, index, rooms: topRooms, linkTo }));
page("about/index.html", T.aboutPage(site, { body: intro, index }));

// what the search box on the entrance looks through: public things only
const searchable = vault.all
  .filter((e) => !e.sealed && e.kind !== "index")
  .map((e) => ({ t: e.title, s: e.slug, g: e.stage, a: e.aliases ?? [], x: e.kind === "canvas" ? "" : plainLine(e.text.replace(UP_LINE, ""), Infinity, vault.resolve, e).slice(0, 600) }));
page("search.json", JSON.stringify(searchable)); // goes through the privacy check like every page
page("library/index.html", T.libraryPage(site, vault.sources, linkTo));
page("planted/index.html", T.plantedPage(site, planted, linkTo));
page("questions/index.html", T.questionsPage(site, questions, linkTo));
page("tunnels/index.html", T.tunnelsPage(site, vault.tunnels, linkTo));
page("graph/index.html", T.graphPage(site, globalGraph(site, vault, net)));
page("404.html", T.notFoundPage(site));

// --- outside links without their share tags (who shared them is nobody's business) ------
for (const [path, h] of pages) pages.set(path, cleanUrls(h));

// --- privacy check: nothing private may appear in what we're about to write --------
// the site's own labels (page names, footer, header) aren't private, even if a sealed note shares one
const ui = new Set(["burrow", "library", "recently planted", "open questions", "tunnels", "graph", "the whole burrow", "blog", "about", "not here", config.title, config.author, config.home.label].map((s) => s.toLowerCase()));
const isUi = (s) => ui.has(s.toLowerCase().trim());
const needles = [
  ...new Set(
    vault.privateStrings
      .flatMap((s) => s.split("\n"))
      .map((s) => s.replace(/[*_`#>[\]]/g, "").replace(/\s+/g, " ").trim())
      .filter((s) => s.length >= 20 && s.split(" ").length >= 4 && !isUi(s)),
  ),
];
const sealedTitles = vault.entities.filter((e) => e.sealed && !isUi(e.title)).map((e) => T.esc(e.title));
needles.push(...vault.entities.filter((e) => e.sealed && e.title.length >= 8 && !isUi(e.title)).map((e) => e.title));
const leaks = [];
for (const [path, h] of pages) {
  const text = h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  for (const n of needles) if (text.includes(T.esc(n)) || text.includes(n)) leaks.push(`${path}: “${n.slice(0, 60)}”`);
  for (const t of sealedTitles) if (h.includes(`>${t}<`) || h.includes(`"${t}"`)) leaks.push(`${path}: the title of a sealed note`);
}
if (leaks.length) {
  console.error(`Stopped: private text would have been published.\n  ${leaks.slice(0, 10).join("\n  ")}`);
  process.exit(1);
}

// --- write ------------------------------------------------------------------------
await rm(out, { recursive: true, force: true });
for (const [path, h] of pages) {
  const full = join(out, path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, h);
}
await mkdir(join(out, "attachments"), { recursive: true });
for (const [rel, { name }] of usedAttachments) await writeFile(join(out, "attachments", name), await readFile(join(config.vault, rel)));

const assets = join(root, "engine/assets");
// copied by reading and writing, so the files in _site never inherit odd permissions
for (const f of await readdir(assets)) if (f !== "burrow.css" && f !== "style.css") await writeFile(join(out, f), await readFile(join(assets, f)));
await writeFile(join(out, "style.css"), (await readFile(join(assets, "style.css"), "utf8")) + "\n" + (await readFile(join(assets, "burrow.css"), "utf8")));
await writeFile(join(out, ".nojekyll"), "");

// notes in no room yet, for the publish preview (written next to the engine, never published)
await mkdir(join(root, ".cache"), { recursive: true });
await writeFile(join(root, ".cache/unroomed.json"), JSON.stringify(vault.unroomed.map((e) => e.file)));

const count = (k) => vault.all.filter((e) => e.kind === k && !e.sealed).length;
console.log(
  `Burrow: ${count("note")} notes, ${count("canvas")} canvases, ${vault.stubs.length} undug, ` +
    `${vault.entities.filter((e) => e.sealed).length} sealed, ${vault.rooms.filter((r) => !r.sealed).length} rooms, ${vault.sources.length} sources, ${vault.tunnels.length} tunnels, ${questions.length} open questions ` +
    `-> ${config.out}/ in ${Date.now() - t0} ms`,
);
