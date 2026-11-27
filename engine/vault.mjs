// Reads the Obsidian vault and turns it into a network: notes, links, stages,
// tunnels, open questions. Privacy is settled here, before anything is rendered:
//
//   %% ... %%        removed, text and links inside it included
//   private: true    the note is sealed: no page, no title, no text. It still
//                    shows as "a sealed chamber" where public notes touch it,
//                    so paths through it don't break. `door:` adds a public line.
//   #private         a canvas card with exactly this text seals the whole canvas
//
// Nothing private ever reaches the templates: they only see `text`, which is
// already filtered. Sealed notes have no `text` at all.

import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, basename, extname } from "node:path";
import yaml from "js-yaml";
import GithubSlugger from "github-slugger";

const WIKILINK = /(!?)\[\[([^\]|#^]+)(#[^\]|]*)?(?:\|([^\]]*))?\]\]/g;
const LIST_ITEM = /^\s*(?:\d+[.)]|[-*+])\s+(.*)$/;
const KIND = /^\s*(?:[-*+]\s+)?([A-Za-z][\w-]*)::\s*/;
const STAGES = ["seed", "sprout", "tree"];

/** Remove %% ... %% passages. An unclosed %% hides everything after it (the safe side). */
export function stripPrivate(text) {
  const passages = [];
  const out = text.replace(/%%([\s\S]*?)(?:%%|$)/g, (_, inner) => {
    passages.push(inner);
    return "";
  });
  return { text: out, passages };
}

/** Blank out code (fenced and inline) so links and tags inside it are ignored. */
function maskCode(text) {
  return text
    .replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/`[^`\n]*`/g, (m) => " ".repeat(m.length));
}

function parseFrontmatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { fm: {}, body: raw };
  let fm = {};
  try {
    fm = yaml.load(m[1]) ?? {};
  } catch (e) {
    console.warn(`  ! bad properties block: ${e.message.split("\n")[0]}`);
  }
  return { fm, body: raw.slice(m[0].length) };
}

const truthy = (v) => v === true || v === "true" || v === "yes";
const list = (v) => (v == null ? [] : Array.isArray(v) ? v.map(String) : [String(v)]);

function toDate(v) {
  if (v instanceof Date && !isNaN(v)) return v;
  if (typeof v === "string" || typeof v === "number") {
    const d = new Date(v);
    if (!isNaN(d)) return d;
  }
  return null;
}

/** A line of text, links turned into their words, for "linked from" snippets. */
export function plainLine(s, max = 220, resolve = null, from = null) {
  const t = s
    .replace(WIKILINK, (_, bang, name, _h, alias) => {
      if (bang) return "";
      const target = resolve?.(name, { from });
      return target?.sealed ? "a sealed chamber" : alias ?? name.replace(/\.(md|canvas)$/i, "");
    })
    .replace(/(^|\s)#[\p{L}\w-]+/gu, "$1")
    .replace(/[*_`>]/g, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > max ? t.slice(0, max - 1).replace(/\s+\S*$/, "") + "…" : t;
}

const wordCount = (s) => plainLine(maskCode(s), Infinity).split(/\s+/).filter(Boolean).length;

async function walk(dir, root, ignore, found = []) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") && e.name !== ".") continue;
    const full = join(dir, e.name);
    const rel = relative(root, full);
    if (ignore.some((i) => rel === i || rel.startsWith(i + "/"))) continue;
    if (e.isDirectory()) await walk(full, root, ignore, found);
    else found.push(rel);
  }
  return found;
}

// ---------------------------------------------------------------------------

export async function readVault(config) {
  const root = config.vault;
  const files = await walk(root, root, config.ignore);
  const entities = [];
  const attachments = new Map(); // lowercased file name -> relative path
  const privateStrings = []; // checked against the output after the build

  for (const rel of files) {
    const ext = extname(rel).toLowerCase();
    const full = join(root, rel);
    if (ext !== ".md" && ext !== ".canvas") {
      attachments.set(basename(rel).toLowerCase(), rel);
      continue;
    }
    const raw = await readFile(full, "utf8");
    const st = await stat(full);
    const title = basename(rel, extname(rel));
    const e = {
      kind: ext === ".canvas" ? "canvas" : rel === config.index ? "index" : "note",
      title,
      file: rel,
      fm: {},
      text: "",
      links: [],
      incoming: [],
      tunnels: [], // tunnels this note is a step of
      sealed: false,
      tended: st.mtime,
      planted: st.birthtime && st.birthtime.getTime() > 0 ? st.birthtime : st.mtime,
    };

    if (e.kind === "canvas") {
      let data = { nodes: [], edges: [] };
      try {
        data = JSON.parse(raw || "{}");
      } catch {
        console.warn(`  ! ${rel}: not valid canvas JSON, skipped`);
        continue;
      }
      data.nodes ??= [];
      data.edges ??= [];
      e.sealed = data.nodes.some((n) => n.type === "text" && n.text?.trim() === "#private");
      for (const n of data.nodes) {
        if (n.type !== "text" || !n.text) continue;
        const { text, passages } = stripPrivate(n.text);
        privateStrings.push(...passages);
        if (e.sealed) privateStrings.push(n.text);
        n.text = e.sealed ? "" : text;
      }
      e.canvas = e.sealed ? null : data;
      e.rawForLinks = data.nodes
        .map((n) => (n.type === "text" ? n.text : n.type === "file" ? `[[${basename(n.file).replace(/\.md$/, "")}]]` : ""))
        .join("\n\n");
      if (!e.sealed) e.text = e.rawForLinks;
    } else {
      const { fm, body } = parseFrontmatter(raw);
      e.fm = fm;
      e.sealed = truthy(fm.private);
      e.door = e.sealed && fm.door ? String(fm.door) : null;
      e.aliases = e.sealed ? [] : list(fm.aliases);
      e.tunnel = !e.sealed && truthy(fm.tunnel);
      const d = toDate(fm.date);
      if (d) e.planted = d;
      if (e.sealed) {
        privateStrings.push(title, ...body.split("\n"));
        e.rawForLinks = stripPrivate(body).text; // only to know which public notes it touches
      } else {
        const { text, passages } = stripPrivate(body);
        privateStrings.push(...passages);
        e.text = text;
        e.rawForLinks = text;
      }
    }
    entities.push(e);
  }

  // --- names ---------------------------------------------------------------
  const byName = new Map();
  const register = (name, e) => {
    const k = name.toLowerCase().trim();
    if (!byName.has(k)) byName.set(k, e);
  };
  for (const e of entities) {
    register(e.title, e);
    register(basename(e.file), e); // "Name.canvas", "Name.md"
    for (const a of e.aliases ?? []) register(a, e);
  }

  const stubs = new Map();
  /** Find what a [[link]] points to. Sealed notes never create stubs (that would leak names). */
  function resolve(name, { from }) {
    const n = name.trim().replace(/\.md$/i, "");
    const hit = byName.get(n.toLowerCase()) ?? byName.get(name.trim().toLowerCase());
    if (hit) return hit;
    if (/\.(png|jpe?g|gif|webp|svg|pdf|mp4|mp3)$/i.test(n)) return null;
    if (from.sealed) return null;
    const k = n.toLowerCase();
    if (!stubs.has(k)) stubs.set(k, { kind: "stub", title: n, text: "", links: [], incoming: [], tunnels: [], sealed: false });
    return stubs.get(k);
  }

  // --- links ---------------------------------------------------------------
  for (const e of entities) {
    const text = maskCode(e.rawForLinks ?? "");
    const paragraphs = text.split(/\n\s*\n/);
    const seen = new Set();
    for (const para of paragraphs) {
      for (const line of para.split("\n")) {
        const km = line.match(KIND);
        const kind = truthy(e.fm?.tunnel) ? "tunnel step" : km ? km[1].toLowerCase() : /(^|\s)~(\s|$)/.test(line) ? "associated" : "mentions";
        for (const m of line.matchAll(WIKILINK)) {
          if (m[1] && /\.\w+$/.test(m[2]) && !/\.(md|canvas)$/i.test(m[2])) continue; // image embed
          const target = resolve(m[2], { from: e });
          if (!target || target === e) continue;
          const key = target.title + "|" + kind;
          if (seen.has(key)) continue;
          seen.add(key);
          const link = { from: e, to: target, kind, context: e.sealed || kind === "tunnel step" ? "" : plainLine(LIST_ITEM.test(line) ? line : para, 220, resolve, e) };
          e.links.push(link);
          target.incoming.push(link);
        }
      }
    }
    // old-style tags in the properties become links
    if (!e.sealed)
      for (const t of list(e.fm?.tags)) {
        const target = resolve(t.replace(/^#/, ""), { from: e });
        if (target && target !== e && !e.links.some((l) => l.to === target)) {
          const link = { from: e, to: target, kind: "tagged", context: "" };
          e.links.push(link);
          target.incoming.push(link);
        }
      }
    delete e.rawForLinks;
  }

  const all = [...entities, ...stubs.values()];

  // --- stages, words ---------------------------------------------------------
  for (const e of all) {
    if (e.kind === "stub") e.stage = "undug";
    else if (e.sealed) e.stage = "sealed";
    else if (STAGES.includes(String(e.fm?.stage).toLowerCase())) e.stage = String(e.fm.stage).toLowerCase();
    else e.stage = wordCount(e.text) >= config.sproutWords ? "sprout" : "seed";
  }

  // --- slugs (public things only; sealed notes get no address at all) -------
  const slugger = new GithubSlugger();
  const reserved = ["planted", "questions", "tunnels", "graph", "about", "attachments", "trail.js", "graph.js", "search.js", "search.json", "style.css"];
  reserved.forEach((r) => slugger.slug(r));
  for (const e of [...all].sort((a, b) => a.title.localeCompare(b.title))) {
    if (e.sealed || e.kind === "index") continue;
    e.slug = slugger.slug(e.title) || slugger.slug("note");
  }

  // --- tunnels ---------------------------------------------------------------
  const tunnels = [];
  for (const e of entities) {
    if (!e.tunnel) continue;
    const lines = e.text.split("\n");
    const first = lines.findIndex((l) => LIST_ITEM.test(l) && l.includes("[["));
    const steps = [];
    for (const l of lines.slice(first < 0 ? lines.length : first)) {
      const m = l.match(LIST_ITEM);
      if (!m) continue;
      const w = [...m[1].matchAll(WIKILINK)][0];
      if (!w) continue;
      const target = resolve(w[2], { from: e });
      if (!target) continue;
      const note = plainLine(m[1].slice(w.index + w[0].length).replace(/^\s*[-–—:]\s*/, ""), 220, resolve, e);
      steps.push({ target, note });
    }
    const tunnel = { entity: e, intro: first < 0 ? e.text : lines.slice(0, first).join("\n"), steps };
    tunnels.push(tunnel);
    steps.forEach((s, i) => s.target.tunnels.push({ tunnel, index: i }));
  }

  // --- open questions ----------------------------------------------------------
  const questions = [];
  for (const e of entities) {
    if (e.sealed || e.kind === "index") continue;
    if (e.kind === "canvas") {
      for (const n of e.canvas.nodes) if (n.type === "text" && n.color === "2" && n.text.trim()) questions.push({ entity: e, text: n.text.trim() });
      continue;
    }
    for (const line of maskCode(e.text).split("\n")) {
      if (/(^|\s)#open\b/.test(line)) questions.push({ entity: e, text: line.replace(/(^|\s)#open\b/g, "").trim() });
    }
  }

  return { all, entities, stubs: [...stubs.values()], tunnels, questions, attachments, privateStrings, resolve };
}
