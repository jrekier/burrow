// Reads the Obsidian vault and turns it into a network: notes, links, stages,
// tunnels, open questions. Privacy is settled here, before anything is rendered:
//
//   The vault is private. The site is a subset of it: only notes with `public: true`
//   (and the front page, Burrow.md) are read at all. Nothing else gets a page, a title or
//   a mention: a link to a private note, or to a note that doesn't exist yet, is just its
//   words, with nothing behind them.
//   %% ... %%        removed from public notes, text and links inside it included
//   #public          a canvas card with exactly this text makes the canvas public
//
// Rooms: a note with `room: true` is a room. A note is in every room it links to
// (by convention with a line `↑ [[Room]]` at the bottom, but any link counts). A room
// that links to another room is inside it. That's the burrow's only hierarchy.
//
// Sources: notes in the folder `sources/` (books, videos, podcasts...) are the second box,
// as Luhmann kept one for his bibliography. They don't grow through stages and need no room:
// ideas link to them. On the site they're the Library.
//
// Nothing private ever reaches the templates: private notes are never loaded, and public
// ones only show `text`, which is already filtered. (`sealed` is always false now; the
// templates still check it, harmlessly.)

import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, basename, extname } from "node:path";
import yaml from "js-yaml";
import GithubSlugger from "github-slugger";

const WIKILINK = /(!?)\[\[([^\]|#^]+)(#[^\]|]*)?(?:\|([^\]]*))?\]\]/g;
const LIST_ITEM = /^\s*(?:\d+[.)]|[-*+])\s+(.*)$/;
const KIND = /^\s*(?:[-*+]\s+)?([A-Za-z][\w-]*)::\s*/;
const STAGES = ["seed", "sprout", "tree"];
/** `↑ [[Room]] · [[Other room]]` (or `^ [[Room]]`): the rooms a note is in. The site shows them above the title. */
/** `> [!cite] Author (2020). Title…` as the first block of a note (continuation lines start with `>`). */
const CITE_CALLOUT = /^\s*>\s*\[!cite\][+-]?[ \t]*(.*)\n?((?:[ \t]*>.*(?:\n|$))*)/i;
import { leadingIcon } from "./kinds.mjs";
export const UP_LINE = /^[ \t]*[↑^][ \t]*\[\[.*$\n?/gm;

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
/** A source card's Zotero item: `citekey: Key2020` (also accepts `@Key2020` or `[@Key2020]`). */
export const citekey = (e) => {
  const k = e.fm?.citekey ?? e.fm?.["citation-key"];
  return typeof k === "string" ? k.replace(/^\[?@|\]$/g, "").trim() : "";
};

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

const wordCount = (s) => plainLine(maskCode(s).replace(UP_LINE, ""), Infinity).split(/\s+/).filter(Boolean).length;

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
  const privateLines = []; // the text of private notes, to make sure none of it shows up
  const privateLinks = []; // names linked from private notes: only to know a public note touches an idea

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
      // private unless a card says #public
      if (!data.nodes.some((n) => n.type === "text" && n.text?.trim() === "#public")) {
        for (const n of data.nodes) if (n.type === "text" && n.text) privateLines.push(...n.text.split("\n"));
        continue;
      }
      data.nodes = data.nodes.filter((n) => !(n.type === "text" && n.text?.trim() === "#public"));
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
      // private unless it says `public: true` (the front page is always public)
      if (!(e.kind === "index" || truthy(fm.public)) || truthy(fm.private)) {
        const own = stripPrivate(body).text;
        privateLines.push(...own.split("\n"));
        if (!/^logbook\//.test(rel)) for (const m of own.matchAll(WIKILINK)) privateLinks.push(m[2].trim().toLowerCase());
        continue;
      }
      e.fm = fm;
      e.door = null;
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
        // an old-style `url:` property becomes the note's first line, so the source is never lost
        const url = typeof fm.url === "string" && /^https?:\/\//.test(fm.url) ? fm.url.trim() : "";
        let t = url && !text.includes(url) ? `${url}\n\n${text}` : text;
        // a `> [!cite]` callout at the top of a card is its reference, as written into it (by the
        // Zotero Integration template, or by hand): the site sets it in the card's header instead
        const cite = t.match(CITE_CALLOUT);
        if (cite) {
          e.citeText = [cite[1], ...cite[2].split("\n").map((l) => l.replace(/^>\s?/, ""))].join(" ").replace(/\s+/g, " ").trim();
          [e.citeIcon, e.citeText] = leadingIcon(e.citeText); // the template opens it with the kind's emoji
          t = t.slice(cite[0].length);
        }
        e.text = t;
        e.rawForLinks = t;
      }
    }
    entities.push(e);
  }

  // --- what grew from the logbook ---------------------------------------------
  // The logbook is never published, but a card dug from one of its lines ("→ [[Card]]") is a
  // sprout from the start: the line was the seed. Only those names are read, nothing else
  const sprouted = new Set();
  const logdir = join(root, "logbook");
  for (const f of await readdir(logdir).catch(() => [])) {
    if (!f.endsWith(".md")) continue;
    const t = await readFile(join(logdir, f), "utf8").catch(() => "");
    for (const m of t.matchAll(/→ \[\[([^\]|#]+)/g)) sprouted.add(m[1].trim().toLowerCase());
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
  /** Find what a [[link]] points to: a public note, or nothing (then the link is just its words). */
  function resolve(name) {
    const n = name.trim().replace(/\.md$/i, "");
    return byName.get(n.toLowerCase()) ?? byName.get(name.trim().toLowerCase()) ?? null;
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
          if (!target && !(m[1] && /\.\w+$/.test(m[2]))) e.darkLinks = (e.darkLinks ?? 0) + 1; // an idea readers can't see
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

  // --- rooms -------------------------------------------------------------------
  for (const e of all) {
    e.room = e.kind === "note" && truthy(e.fm?.room);
    e.source = e.kind === "note" && /^sources\//i.test(e.file ?? "");
    e.rooms = [];
    e.members = [];
  }
  for (const e of entities) {
    if (e.kind === "index") continue;
    for (const l of e.links) {
      if (!l.to.room || e.rooms.includes(l.to)) continue;
      l.room = true;
      e.rooms.push(l.to);
      l.to.members.push(e);
    }
  }
  /** The way down to a room from the entrance: its first room's way, then itself. */
  const pathTo = (r, seen = new Set()) => {
    if (seen.has(r)) return [];
    seen.add(r);
    const up = r.rooms.find((p) => !p.sealed);
    return [...(up ? pathTo(up, seen) : []), r];
  };
  for (const e of all) e.roomPaths = e.rooms.filter((r) => !r.sealed).map((r) => pathTo(r));
  const rooms = entities.filter((e) => e.room);
  // what each note cites: its links into the Library, with the page if the sentence gives one
  for (const e of all) {
    e.cites = [];
    for (const l of e.links ?? []) {
      if (!l.to.source || l.to.sealed || e.source || e.cites.some((c) => c.to === l.to)) continue;
      const page = (l.context ?? "").match(/\bpp?\.\s*\d+(?:\s*[-–]\s*\d+)?/)?.[0] ?? "";
      e.cites.push({ to: l.to, page, context: l.context });
    }
  }
  // a Zotero citation [@key, p. 17] cites the source card that carries that `citekey:`
  const byKey = new Map();
  for (const e of entities) if (e.source && !e.sealed && citekey(e)) byKey.set(citekey(e).toLowerCase(), e);
  if (byKey.size)
    for (const e of entities) {
      if (e.sealed || e.source || e.kind !== "note") continue;
      const text = maskCode(e.text ?? "");
      for (const para of text.split(/\n\s*\n/))
        for (const m of para.matchAll(/\[([^\[\]]*-?@[^\[\]]+)\]/g))
          for (const part of m[1].split(";")) {
            const c = part.match(/-?@([\w:./-]+)\s*(?:,\s*(.+))?$/);
            const to = c && byKey.get(c[1].toLowerCase());
            if (!to || e.cites.some((x) => x.to === to)) continue;
            e.cites.push({ to, page: (c[2] ?? "").trim(), context: plainLine(para, 220, resolve, e) });
          }
    }
  // a source pointing at an idea (a margin note's → [[...]]) is a citation too, seen from the other side
  for (const e of all) {
    if (!e.source || e.sealed) continue;
    for (const l of e.links ?? []) if (!l.to.source && l.to.kind === "note" && !l.to.room && !l.to.cites.some((c) => c.to === e)) l.to.cites.push({ to: e, page: "" });
  }
  for (const e of all) e.citedBy = [];
  for (const e of all) for (const c of e.cites) if (!c.to.citedBy.includes(e)) c.to.citedBy.push(e);
  const sources = entities.filter((e) => e.source && !e.sealed).sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
  const unroomed = entities.filter((e) => e.kind === "note" && !e.room && !e.source && !e.sealed && !e.rooms.length);

  // --- stages, words ---------------------------------------------------------
  // a seed sprouts when it has a sentence or two of its own AND touches another idea: a link to
  // or from a note that isn't a room, a source or the front page (filing and provenance aren't
  // thought). A link to an idea not written yet counts: that's a connection too
  const isIdea = (x) => x && (x.kind === "note" || x.kind === "canvas" || x.kind === "stub") && !x.room && !x.source;
  // links to private or unwritten notes count too: they're ideas, just not on the site
  const touched = new Set(privateLinks);
  const talksToAnIdea = (e) => (e.links ?? []).some((l) => isIdea(l.to)) || (e.incoming ?? []).some((l) => isIdea(l.from)) ||
    e.darkLinks > 0 || touched.has(e.title.toLowerCase()) || (e.aliases ?? []).some((a) => touched.has(a.toLowerCase()));
  for (const e of all) {
    if (e.kind === "stub") e.stage = "undug";
    else if (e.sealed) e.stage = "sealed";
    else if (e.room) e.stage = "room";
    else if (e.source) e.stage = "source";
    else if (STAGES.includes(String(e.fm?.stage).toLowerCase())) e.stage = String(e.fm.stage).toLowerCase();
    else if (sprouted.has(e.title.toLowerCase()) || (e.aliases ?? []).some((a) => sprouted.has(a.toLowerCase()))) e.stage = "sprout";
    else e.stage = wordCount(e.text) >= config.sproutWords && talksToAnIdea(e) ? "sprout" : "seed";
  }

  // --- slugs (public things only; sealed notes get no address at all) -------
  const slugger = new GithubSlugger();
  const reserved = ["library", "planted", "questions", "tunnels", "graph", "about", "attachments", "trail.js", "graph.js", "search.js", "search.json", "style.css"];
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

  // the private notes' own lines, unless a public note says the same thing itself
  const publicText = entities.map((e) => e.text ?? "").join("\n");
  for (const l of privateLines) if (l.trim().length >= 40 && !publicText.includes(l.trim())) privateStrings.push(l);

  return { all, entities, stubs: [...stubs.values()], rooms, unroomed, sources, tunnels, questions, attachments, privateStrings, resolve };
}
