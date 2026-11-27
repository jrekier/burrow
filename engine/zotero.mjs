// Source cards and Zotero. A source note with `citekey: Key2020` is tied to that item in the
// Better BibTeX export the site already uses ("Keep updated"), and the card shows:
//   - the reference, formatted (APA: it handles books, articles, videos and podcasts alike)
//   - the way to the material: DOI, else the item's URL
//   - for you only (with ?obsidian=on), "Open in Zotero", which selects the item there.

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Cite } from "@citation-js/core";
import "@citation-js/plugin-csl";

export async function zoteroLibrary(root, files) {
  const items = new Map();
  for (const f of files) {
    const p = join(root, f);
    if (!existsSync(p)) continue;
    try {
      for (const it of JSON.parse(await readFile(p, "utf8"))) {
        for (const k of [it.id, it["citation-key"]]) if (k) items.set(String(k).toLowerCase(), it);
      }
    } catch (err) {
      console.warn(`  couldn't read ${f}: ${err.message}`);
    }
  }
  /** "Chao & Hsieh, 2015" / "Chapoutot, 2020" / "Koot et al., 2008" */
  const short = (it) => {
    const names = (it.author ?? it.editor ?? []).map((a) => a.family ?? a.literal ?? "").filter(Boolean);
    const who = names.length > 2 ? `${names[0]} et al.` : names.join(" & ") || (it.title ?? "");
    const year = it.issued?.["date-parts"]?.[0]?.[0];
    return year ? `${who}, ${year}` : who;
  };
  return {
    get: (k) => items.get(String(k).toLowerCase()),
    /** [@Key, p. 3] in plain text (contexts, first lines) -> (Author, 2020, p. 3) */
    plain(text) {
      return String(text).replace(/\[(-?@[^\[\]]+)\]/g, (m, inner) => {
        const parts = inner.split(";").map((part) => {
          const c = part.trim().match(/^(-?)@([\w:./-]+)\s*(?:,\s*(.+))?$/);
          const it = c && items.get(c[2].toLowerCase());
          if (!it) return null;
          const s = c[1] ? String(it.issued?.["date-parts"]?.[0]?.[0] ?? "") : short(it);
          return c[3] ? `${s}, ${c[3]}` : s;
        });
        return parts.every(Boolean) ? `(${parts.join("; ")})` : m;
      });
    },
    describe(item) {
      let reference = "", text = "";
      try {
        const cite = new Cite([item]);
        reference = cite
          .format("bibliography", { format: "html", template: "apa", lang: "en-US" })
          .replace(/^[\s\S]*?<div[^>]*class="csl-entry"[^>]*>/, "")
          .replace(/<\/div>\s*<\/div>\s*$/, "")
          .trim();
        text = cite.format("bibliography", { format: "text", template: "apa", lang: "en-US" }).trim();
      } catch {}
      // the reference ends with its DOI or URL; the card shows those as a link below instead
      const tail = /\s*(?:https?:\/\/(?:dx\.)?doi\.org\/\S+|https?:\/\/\S+)\s*$/;
      reference = reference.replace(tail, "");
      text = text.replace(tail, "");
      const doi = item.DOI ? `https://doi.org/${String(item.DOI).replace(/^https?:\/\/(dx\.)?doi\.org\//, "")}` : "";
      return { reference, text, material: doi || item.URL || "" };
    },
  };
}
