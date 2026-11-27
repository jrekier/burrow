// Markdown -> HTML, with Obsidian's extras: [[wikilinks]], ![[embeds]],
// `kind:: [[link]]` lines, #tags and single line breaks (as Obsidian shows them).
// Text arrives here already filtered: private passages are gone.

import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkBreaks from "remark-breaks";
import remarkSmartypants from "remark-smartypants";
import remarkMath from "remark-math";
import remarkRehype from "remark-rehype";
import rehypeRaw from "rehype-raw";
import rehypeMathjax from "rehype-mathjax/svg";
import rehypeStringify from "rehype-stringify";
import GithubSlugger from "github-slugger";
import { visit } from "unist-util-visit";
import { toString } from "hast-util-to-string";
import { rehypeCitations } from "./citations.mjs";
import { esc } from "./templates.mjs";

const WIKILINK = /(!?)\[\[([^\]|#^]+)(#[^\]|]*)?(?:\|([^\]]*))?\]\]/g;

/** Apply `fn` to the parts of `text` that aren't code. */
function outsideCode(text, fn) {
  return text
    .split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/g)
    .map((part, i) => (i % 2 ? part : fn(part)))
    .join("");
}

function rehypeHeadingIds() {
  return (tree) => {
    const slugger = new GithubSlugger();
    visit(tree, "element", (node) => {
      if (/^h[1-6]$/.test(node.tagName) && !node.properties.id) node.properties.id = slugger.slug(toString(node));
    });
  };
}

/** The HTML for a link to an entity (used by the templates too). */
export function linkTo(site, target, label) {
  if (target.sealed) return `<span class="sealed-link">${esc(target.door ?? "a sealed chamber")}</span>`;
  const cls = target.stage === "undug" ? "wl undug" : "wl";
  return `<a class="${cls}" href="${site.url(target.slug + "/")}">${esc(label ?? target.title)}</a>`;
}

export function createRenderer(site) {
  const { config, root } = site;
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm, { singleTilde: false }) // ~ is for associations, not strikethrough
    .use(remarkBreaks)
    .use(remarkSmartypants)
    .use(remarkMath)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw)
    .use(rehypeHeadingIds)
    .use(rehypeCitations, { root, ...config.citations })
    .use(rehypeMathjax, config.mathjax)
    .use(rehypeStringify);

  function obsidian(text, from) {
    return outsideCode(text, (part) =>
      part
        .replace(WIKILINK, (_, bang, name, heading, alias) => {
          if (bang && /\.(png|jpe?g|gif|webp|svg)$/i.test(name.trim())) {
            const url = site.attachment(name.trim());
            const w = /^\d+$/.test(alias ?? "") ? ` width="${alias}"` : "";
            return url ? `<img src="${url}" alt=""${w} loading="lazy">` : "";
          }
          const target = site.resolve(name, { from });
          if (!target) return esc(alias ?? name);
          if (target.sealed) return linkTo(site, target);
          const label = alias ?? name.replace(/\.(md|canvas)$/i, "");
          const hash = heading ? "#" + new GithubSlugger().slug(heading.slice(1)) : "";
          const a = linkTo(site, target, label);
          return hash ? a.replace(/href="([^"]*)"/, `href="$1${hash}"`) : a;
        })
        .replace(/^(\s*(?:[-*+]\s+)?)([A-Za-z][\w-]*)::\s*/gm, (_, pre, kind) => `${pre}<span class="kind">${esc(kind.replace(/-/g, " "))}</span> `)
        .replace(/^(\s*)~(\s)/gm, '$1<span class="kind">&#126;</span>$2')
        .replace(/(^|\s)#open\b/g, '$1<span class="open">open</span>')
        .replace(/(^|\s)#([\p{L}][\p{L}\w/-]*)/gu, (_, pre, tag) => `${pre}<span class="tag">#${esc(tag)}</span>`),
    );
  }

  return async function render(text, { from, path }) {
    const file = await processor.process({ value: obsidian(text, from), path, data: { frontmatter: from.fm ?? {} } });
    for (const m of file.messages) console.warn(`  ! ${path}: ${m.reason}`);
    return String(file);
  };
}
