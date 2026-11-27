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
import { readVault, plainLine } from "./vault.mjs";
import { createRenderer, linkTo } from "./markdown.mjs";
import { canvasSvg } from "./canvas.mjs";
import { network, globalGraph, localGraph } from "./graph.mjs";
import * as T from "./templates.mjs";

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
page("index.html", T.indexPage(site, { tagline: firstPara, counts, index }));
page("about/index.html", T.aboutPage(site, { body: intro, index }));

// what the search box on the entrance looks through: public things only
const searchable = vault.all
  .filter((e) => !e.sealed && e.kind !== "index")
  .map((e) => ({ t: e.title, s: e.slug, g: e.stage, a: e.aliases ?? [], x: e.kind === "canvas" ? "" : plainLine(e.text, Infinity, vault.resolve, e).slice(0, 600) }));
page("search.json", JSON.stringify(searchable)); // goes through the privacy check like every page
page("planted/index.html", T.plantedPage(site, planted, linkTo));
page("questions/index.html", T.questionsPage(site, questions, linkTo));
page("tunnels/index.html", T.tunnelsPage(site, vault.tunnels, linkTo));
page("graph/index.html", T.graphPage(site, globalGraph(site, vault, net)));
page("404.html", T.notFoundPage(site));

// --- privacy check: nothing private may appear in what we're about to write --------
// the site's own labels (page names, footer, header) aren't private, even if a sealed note shares one
const ui = new Set(["burrow", "recently planted", "open questions", "tunnels", "graph", "the whole burrow", "blog", "about", "not here", config.title, config.author, config.home.label].map((s) => s.toLowerCase()));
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

const count = (k) => vault.all.filter((e) => e.kind === k && !e.sealed).length;
console.log(
  `Burrow: ${count("note")} notes, ${count("canvas")} canvases, ${vault.stubs.length} undug, ` +
    `${vault.entities.filter((e) => e.sealed).length} sealed, ${vault.tunnels.length} tunnels, ${questions.length} open questions ` +
    `-> ${config.out}/ in ${Date.now() - t0} ms`,
);
