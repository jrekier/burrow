// Everything about the burrow that isn't a note lives here.

import { homedir } from "node:os";

export default {
  // Public address: https://jrekier.github.io + /burrow + /<note>/
  origin: "https://jrekier.github.io",
  base: "/burrow",

  title: "Burrow",
  mark: "🐰", // the entrance's logo
  description: "A network of notes, some still seeds, some sprouting, a few grown into trees.",

  // false: every page asks search engines not to list it (a quiet launch, reachable only
  // by its address). Set to true when you want the burrow to be found.
  indexable: false,
  author: "Jérémy Rekier",
  lang: "en",

  // the same header as the personal site and the blog
  home: { label: "Jérémy Rekier", href: "https://jrekier.github.io/" },
  nav: [
    { label: "Blog", href: "https://jrekier.github.io/bit-blog/" },
    { label: "Burrow", href: "/burrow/", key: "burrow" },
    { label: "About", href: "https://jrekier.github.io/about/" },
  ],
  icons: "https://jrekier.github.io", // favicons are the personal site's

  // The Obsidian vault. BURROW_VAULT=/some/path overrides it (handy for testing).
  vault:
    process.env.BURROW_VAULT ??
    `${homedir()}/Library/Mobile Documents/iCloud~md~obsidian/Documents/Burrow`,

  // the vault's name in Obsidian: the local preview links each page to its note there
  obsidianVault: "Burrow",

  // inside the vault
  index: "Burrow.md", // becomes the front page
  attachments: "attachments",
  ignore: [".obsidian", ".trash", ".git", "Publish.md", "templates", "Logbook.md", "logbook", "Library.md"], // Publish.md: the preview written by npm run publish

  // a seed becomes a sprout with at least this many words of its own (private passages
  // don't count) AND a link to or from another idea (not a room or a source); a note can
  // also say `stage:` itself
  sproutWords: 15,

  // [@key] citations, from the personal site's Zotero export (paths relative to this repo)
  citations: {
    files: ["../jrekier.github.io/src/bibliography.json"],
    style: "../jrekier.github.io/geophysics.csl",
    heading: "References",
  },

  mathjax: { tex: { tags: "ams", packages: { "[+]": ["ams"] } } },

  out: "_site",
};
