# Burrow

The engine behind <https://jrekier.github.io/burrow/>: it reads the Obsidian vault
and builds a public subset of it: only the notes marked `public: true`. Plain Node, no framework, same
style as the blog (`bit-blog`) and the personal site.

The notes themselves live in the vault (iCloud), not here. This repository only
holds the engine, and its `gh-pages` branch holds the built site.

## Commands

```sh
npm ci              # once, after cloning
npm run dev         # preview at http://localhost:4323/burrow/, rebuilds as you write;
                    # every page has an “Open in Obsidian” button here
npm run build       # build into _site/
npm run publish     # preview what changed, then (if you agree) publish to GitHub Pages
```

The vault is read from `~/Library/Mobile Documents/iCloud~md~obsidian/Documents/Burrow`.
`BURROW_VAULT=/another/vault npm run dev` uses another one (handy for tests).

## What the vault gives the site

| In the vault | On the site |
|---|---|
| a note with `public: true` (anywhere), and `Burrow.md` | a page at `/burrow/<title>/` |
| any other note | nothing at all: no page, no title, no mention. The vault is private; the site is the subset you chose |
| `[[a link]]` to a private note, or to one that doesn't exist | its plain words, with no link |
| `kind:: [[link]]`, `~ [[link]]` | connections grouped by kind |
| `#open` at the end of a line | the line on *Open questions* |
| an orange canvas card | the card on *Open questions* |
| `stage: tree` (or `seed`, `sprout`) | that stage; otherwise a card dug from the logbook (`→ [[Card]]` on a line there) is a sprout, and so is one with 15 words of its own and a link to or from another idea (not a room or a source). Only those `→` names are read from the logbook |
| `date: 2026-11-24` | the planting date; otherwise when the file was created |
| `aliases: [old title]` | the old address redirects to the note (use it when renaming) |
| `room: true` | a room: a door on the entrance, a card stack on the graph, a page listing its notes |
| `↑ [[Room]]` (or any link to a room) | the note is in that room; its rooms show above its title |
| `==text==` | highlighted text |
| `tunnel: true` + a list of links | a tunnel: the steps in order, with ← → on every step |
| `Burrow.md` at the top of the vault | its first paragraph under the name on the entrance; all of it on *What is this?* |

## Rooms

The only hierarchy. A room is a note with `room: true`; a note is in every room it links to,
usually through a last line `↑ [[History]] · [[The campaign]]` (`^ [[History]]` works too;
the line itself isn't shown, the rooms appear above the title instead). A room linking to a
room is inside it. Rooms in no other room are the entrance's doors. The publish preview lists
the notes in no room yet, so sorting happens at review time, never while writing.

## The Library

The second box, after Luhmann's bibliography. Notes in the vault's `sources/` folder (books,
videos, podcasts, articles) are source cards: no seed/sprout stage, no room needed, ↑ Library
above their title, buff slips with a punched hole on the site and on the corkboard. `/library/`
shows them as a card-catalogue drawer, alphabetical behind letter dividers. Ideas link to them.

As in Luhmann's boxes, sources are the ground the web stands on, not part of it: they're left
off the corkboard and the small graphs (so are names only sources mention). A card that cites
a source has a buff slip tucked behind it; a note lists its *Sources* (with the page, if its
sentence gives one); a source lists the *Ideas from this source* with the sentence citing it.

**Zotero.** A source card with `citekey: Key2020` is tied to that item in the Better BibTeX
export the site already reads (`config.citations.files`). Its card shows the reference,
formatted (APA, `engine/zotero.mjs`), and a link to the material (DOI, else URL); the Library
slip shows the reference too. With `?obsidian=on`, an *Open in Zotero* button selects the item
(`zotero://select/items/@key`). In ordinary notes, `[@Key2020, p. 17]` counts as citing that
card, exactly like a link to it. A citekey missing from the export is reported by the build.

**Kinds.** Each source shows one emoji for what it is (📄 paper, 📕 book, 📖 chapter, 🎓 thesis, 🎬 video, 🎧 podcast, 🌐 web, 📰 press, 🎤 talk, 💾 software): from its `type:` (a Zotero item type or a plain word), else the emoji opening its `[!cite]` line, else the Zotero item's type, else a guess from the card (`engine/kinds.mjs`). On the Library slips, the source's page, the Sources lists and the trail tabs.

## Quiet launch

`indexable: false` in `engine/config.mjs` puts a *noindex* tag on every page: search engines
don't list the burrow, so only people with the address find it. Set it to `true` (and publish)
when you want it to be found.

## Privacy

- **The vault is private.** Only notes with `public: true` (and `Burrow.md`) are read at all;
  the rest never reach the build, so there is nothing of theirs to leak. A link to one of them,
  or to a note that doesn't exist yet, is just its words. (`private: true` also keeps a note
  off, even if it says `public: true`.)
- `%% … %%` passages are removed from public notes before anything is rendered, links inside
  them included.
- A canvas is public only if one of its cards says exactly `#public`.
- After rendering, the build checks every page for private text (`%%` passages, and the
  lines of private notes unless a public note says the same) and **stops without writing
  anything** if it finds some.
- Outside links lose the tags apps add when you share them (`?si=`, `?igsh=`, Instagram's
  `?gwpx=`, `utm_…`), anywhere on the site, so they can't say who shared them. What a link needs
  stays: the video and time on YouTube, the episode on Apple Podcasts (`engine/clean-url.mjs`).
  The vault keeps its links as they are.
- The vault is never pushed here; only `_site/` is published.

## The entrance

After wikipedia.org's front door: the burrow's mark and name, the first paragraph of
`Burrow.md`, one search box (*Dig for…*, through titles and text of public notes,
results only while you type), the rooms at the top as cards, and a quieter row of doors: *Somewhere random*, *Recently planted*,
*Tunnels*, *Open questions*, *Graph*. Everything else is one step in.

## Graphs

The layout is computed once, at build time (`engine/graph.mjs`, with d3-force run to the end
in Node), so the graphs never drift or rearrange themselves: the same burrow gives the same picture.

- **Beside every note:** the note and everything two steps out. Its nearest neighbours are named,
  the rest are small dots (the lists above the graph name them all).
- **`/burrow/graph/`:** the whole burrow. Drag to move it; pinch, ⌘/ctrl + scroll or the
  buttons to zoom. Plain scrolling scrolls the page.

Only public notes appear.

## Open in Obsidian, from the published site

Visit any burrow page once with `?obsidian=on` at the end of the address, e.g.
<https://jrekier.github.io/burrow/?obsidian=on>. From then on, that browser shows an
*Open in Obsidian* button on every note (*Dig it in Obsidian* on undug ones, which creates
the note). It works on the phone too. `?obsidian=off` hides it again. Readers never see it;
in the local preview it's always there.

## The reader's trail

`engine/assets/trail.js` remembers the notes opened in this browser tab (sessionStorage,
nothing sent anywhere) as a row, in the order they were first opened, each note once (no
duplicates, so no loops). Going back to one, by its tab, a link or the Back button, only moves
along the row: the notes after it stay. A new note joins at the right end. On a note the row is
drawn as tabs standing up behind the card, the card's own tab among them (four at a time, three
on a phone; ‹ and › reach the rest); elsewhere, a line of names. Visited notes are shaded on the
local map.

## Files

```
engine/
  config.mjs     addresses, vault path, thresholds
  vault.mjs      reads the vault: privacy, links, stages, tunnels, questions
  markdown.mjs   Markdown + Obsidian syntax -> HTML (math, citations)
  canvas.mjs     .canvas files -> SVG
  graph.mjs      the still graphs: beside each note, and the whole burrow
  templates.mjs  the pages
  build.mjs      puts it together, checks privacy, writes _site/
  dev.mjs        local preview with live reload
  assets/        style (the blog's + burrow.css), trail.js, graph.js, logo
scripts/publish.mjs   preview, confirm, publish
```

## Publishing

Write in Obsidian on any device; iCloud keeps the vault in sync. When you want the changes
online, at the Mac:

```sh
cd ~/web/burrow
npm run publish
```

It lists what changed since the last publish, opens the note *Publish* in Obsidian (the same
list with a diff of what readers will see change; private passages never show), and asks
*Publish? [y/N]*. Nothing is published if you say no, if you edit notes while reading, if an
iCloud conflict is waiting (`Note 2.md` next to `Note.md`: keep one, delete the other), or if
the privacy check fails. Each case says why.

## First publish

1. Create an empty public repository `jrekier/burrow` on GitHub, then
   `git remote add origin git@github.com:jrekier/burrow.git && git push -u origin main`.
2. `npm run publish`.
3. On GitHub: *Settings → Pages → Build and deployment → Deploy from a branch*, branch `gh-pages`, folder `/ (root)`.
