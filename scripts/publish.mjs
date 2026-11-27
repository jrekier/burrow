#!/usr/bin/env node
// Publishing the burrow: run `npm run publish` in Terminal, at the Mac.
//
// It lists what changed since the last publish, writes the note "Publish" at the top of the
// vault (the same list, with a diff of what readers will see change; private passages are
// removed on both sides, so they never show) and opens it in Obsidian, then asks y/N.
//
// Publishing = commit the vault's changes (local history only; the vault is never pushed),
// build the site (the privacy check refuses to finish if private text would leak), and push
// the built site to the gh-pages branch, which GitHub Pages serves at /burrow/.
//
// Changes to the engine (the site's look, layout, features) count too, even with no note changed.
//
// Nothing is published if: you answer no, you edit notes while reading (look again), an
// iCloud conflict is waiting ("Note 2.md" next to "Note.md"), or the privacy check fails.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, rmSync, statSync, readdirSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { join, dirname, resolve, basename, extname } from "node:path";
import { fileURLToPath } from "node:url";
import config from "../engine/config.mjs";
import { stripPrivate } from "../engine/vault.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const vault = config.vault;
const NOTE = "Publish.md";
const state = join(root, ".cache/publish");
const TERMINAL = process.stdin.isTTY && process.stdout.isTTY;

const say = (s) => console.log(s);
const stop = (s, code = 1) => (say(s), process.exit(code));
const git = (args, cwd = vault) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const lines = (s) => s.split("\n").filter(Boolean);
const when = (d) => d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const obsidianUrl = (p) => `obsidian://open?vault=${encodeURIComponent(config.obsidianVault)}&file=${encodeURIComponent(p)}`;
const openInObsidian = (p) => process.platform === "darwin" && spawnSync("open", [obsidianUrl(p)]);

// --- preliminaries ------------------------------------------------------------------------
mkdirSync(state, { recursive: true });

const lock = join(state, "lock");
if (existsSync(lock) && Date.now() - statSync(lock).mtimeMs < 10 * 60e3) stop("Already publishing in another window.");
writeFileSync(lock, String(process.pid));
process.on("exit", () => rmSync(lock, { force: true }));

if (!existsSync(vault)) stop(`Can't find the vault at ${vault}`);
try { git(["rev-parse", "--git-dir"]); } catch { stop("The vault has no git history yet (README, “First publish”)."); }

// keep the preview note out of the vault's history (a local setting, not synced)
try {
  const exclude = join(resolve(vault, git(["rev-parse", "--git-dir"])), "info", "exclude");
  mkdirSync(dirname(exclude), { recursive: true });
  if (!existsSync(exclude) || !readFileSync(exclude, "utf8").split("\n").includes("/" + NOTE)) appendFileSync(exclude, `\n/${NOTE}\n`);
} catch {}

// --- what changed since the last publish ----------------------------------------------------
const lastFile = join(state, "last-published");
const last = existsSync(lastFile) ? readFileSync(lastFile, "utf8").trim() : "";
let lastValid = false;
try { if (last) git(["cat-file", "-e", last]), (lastValid = true); } catch {}

const counted = (p) => /\.(md|canvas)$/i.test(p) && !p.startsWith(".obsidian/") && p !== NOTE && !config.ignore.some((i) => p === i || p.startsWith(i + "/"));
const read = (p) => { try { return readFileSync(join(vault, p), "utf8"); } catch { return ""; } };
const before = (p) => { try { return git(["show", `${last}:${p}`]); } catch { return ""; } };

function scan() {
  const changes = [];
  const untracked = lines(git(["ls-files", "--others", "--exclude-standard"]));
  if (lastValid) {
    for (const l of lines(git(["diff", "--name-status", "-M", last, "--"]))) {
      const [st, a, b] = l.split("\t");
      if (st.startsWith("R")) changes.push({ path: b, how: "renamed", from: a });
      else changes.push({ path: a, how: st === "A" ? "new" : st === "D" ? "removed" : "changed" });
    }
    for (const p of untracked) changes.push({ path: p, how: "new" });
  } else {
    for (const p of [...lines(git(["ls-files"])), ...untracked]) changes.push({ path: p, how: "new" });
  }
  return changes.filter((c) => counted(c.path)).sort((a, b) => a.path.localeCompare(b.path));
}
// a fingerprint of exactly what would be published: if it changes, the preview is stale
const fingerprintOf = (notes) =>
  createHash("sha1").update(last + "\n" + notes.map((c) => `${c.how} ${c.path} ${c.from ?? ""}\n${read(c.path)}`).join("\n\0")).digest("hex");
// the engine too: a new look or feature has to be published even when no note changed
function engineHash() {
  const h = createHash("sha1");
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else h.update(e.name + "\0").update(readFileSync(full));
    }
  };
  walk(join(root, "engine"));
  if (existsSync(join(root, "package-lock.json"))) h.update(readFileSync(join(root, "package-lock.json")));
  return h.digest("hex");
}
const engineFile = join(state, "engine-published");
const engineNow = engineHash();
const engineChanged = !existsSync(engineFile) || readFileSync(engineFile, "utf8").trim() !== engineNow;

const notes = scan();
const fingerprint = fingerprintOf(notes);

// iCloud conflicts: when the same note was edited on two devices before they synced, iCloud
// keeps both and names one "Note 2.md". They have to be settled by hand before publishing.
const everything = [...lines(git(["ls-files"])), ...lines(git(["ls-files", "--others", "--exclude-standard"]))].filter(counted);
const present = new Set(everything.filter((p) => existsSync(join(vault, p))));
const conflicts = [...present]
  .map((p) => ({ copy: p, m: p.match(/^(.*) (\d+)(\.md|\.canvas)$/i) }))
  .filter(({ m }) => m && present.has(m[1] + m[3]))
  .map(({ copy, m }) => ({ copy, original: m[1] + m[3] }));

// --- the preview ------------------------------------------------------------------------------
const title = (p) => basename(p, extname(p));
const link = (p) => `[${title(p)}](${obsidianUrl(p)})`;
const publicText = (raw) => stripPrivate(raw).text.replace(/\n{3,}/g, "\n\n").trimEnd();

function look(p, raw) {
  if (p.endsWith(".canvas")) {
    try {
      const data = JSON.parse(raw || "{}");
      return { sealed: (data.nodes ?? []).some((n) => n.type === "text" && n.text?.trim() === "#private"), hidden: ((raw.match(/%%/g) ?? []).length / 2) | 0 };
    } catch { return { broken: true }; }
  }
  const fm = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
  const sealed = /^private:\s*(true|yes)\s*$/m.test(fm);
  return { sealed, hidden: stripPrivate(raw).passages.length, door: sealed && /^door:/m.test(fm) };
}

function diffLines(a, b) {
  const A = a ? a.split("\n") : [], B = b ? b.split("\n") : [];
  if (A.length * B.length > 250000) return null;
  const L = Array.from({ length: A.length + 1 }, () => new Int32Array(B.length + 1));
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < A.length || j < B.length) {
    if (i < A.length && j < B.length && A[i] === B[j]) out.push([" ", A[i++]]), j++;
    else if (i < A.length && (j === B.length || L[i + 1][j] >= L[i][j + 1])) out.push(["-", A[i++]]);
    else out.push(["+", B[j++]]);
  }
  return out;
}

/** A long line changed in place: keep only the words around the change, on both sides. */
function trimPair(a, b, around = 6) {
  const A = a.split(" "), B = b.split(" ");
  let s = 0;
  while (s < A.length && s < B.length && A[s] === B[s]) s++;
  let e = 0;
  while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
  const cut = (W) => {
    const from = Math.max(0, s - around), to = Math.min(W.length, W.length - e + around);
    return (from ? "… " : "") + W.slice(from, to).join(" ") + (to < W.length ? " …" : "");
  };
  return [cut(A), cut(B)];
}

function diffBlock(a, b) {
  let d = diffLines(a, b);
  if (!d) return "(too long to show here)";
  d = d.filter(([m, t]) => m === " " || t.trim());
  for (let k = 0; k + 1 < d.length; k++)
    if (d[k][0] === "-" && d[k + 1][0] === "+" && (d[k][1].length > 90 || d[k + 1][1].length > 90) && (k + 2 >= d.length || d[k + 2][0] !== "+"))
      [d[k][1], d[k + 1][1]] = trimPair(d[k][1], d[k + 1][1]);
  const keep = d.map((x, k) => x[0] !== " " || d.slice(Math.max(0, k - 1), k + 2).some((y) => y[0] !== " "));
  const out = [];
  let skipped = false;
  d.forEach(([m, t], k) => {
    if (!keep[k]) return void (skipped = true);
    if (m === " " && !t.trim()) return;
    if (skipped && out.length) out.push("  …");
    skipped = false;
    out.push(`${m} ${m === " " && t.length > 80 ? t.slice(0, 78).trimEnd() + " …" : t}`);
  });
  const more = out.length > 40 ? `\n  … and ${out.length - 40} more lines` : "";
  return "```diff\n" + out.slice(0, 40).join("\n") + more + "\n```";
}

const groups = { new: [], changed: [], renamed: [], removed: [], sealed: [] };
const copies = new Set(conflicts.map((c) => c.copy));
for (const c of notes) {
  if (copies.has(c.path)) continue; // shown under Conflicts instead
  const cur = c.how === "removed" ? "" : read(c.path);
  const info = c.how === "removed" ? {} : look(c.path, cur);
  if (info.sealed) {
    groups.sealed.push(`- ${link(c.path)} · stays sealed${info.door ? ", its door line shows" : ""}`);
    continue;
  }
  const extra = [info.hidden ? `${info.hidden} private passage${info.hidden > 1 ? "s" : ""} stay${info.hidden > 1 ? "" : "s"} hidden` : "", info.broken ? "can't be read" : ""].filter(Boolean).join(", ");
  let item = c.how === "removed" ? `- ${title(c.path)}` : `- ${link(c.path)}${c.how === "renamed" ? ` (was *${title(c.from)}*)` : ""}${extra ? ` · ${extra}` : ""}`;
  if (c.path.endsWith(".md") && c.how !== "removed") {
    const old = c.how === "new" ? "" : before(c.how === "renamed" ? c.from : c.path);
    const a = publicText(old), b = publicText(cur);
    if (a !== b) item += "\n\n" + diffBlock(a, b).replace(/^/gm, "    ").replace(/^    $/gm, "") + "\n";
    else if (c.how === "changed")
      item += JSON.stringify(stripPrivate(old).passages) !== JSON.stringify(stripPrivate(cur).passages) ? " · only private passages changed; readers see no difference" : " · no visible change";
  } else if (c.path.endsWith(".canvas") && c.how === "changed") item += " · canvas rearranged or edited";
  groups[c.how].push({ item, path: c.path, how: c.how });
}
const publicChanges = ["new", "changed", "renamed", "removed"].flatMap((k) => groups[k]);

// would the build pass? (this also leaves _site/ ready to publish)
const build = spawnSync(process.execPath, ["--no-deprecation", join(root, "engine/build.mjs")], { cwd: root, encoding: "utf8" });
const passes = build.status === 0;
const summary = (build.stdout.match(/^Burrow: (.*?) ->/m) ?? [])[1];
// notes in no room yet (the build lists them): sorting happens here, at review time, never while writing
let unroomed = [];
try { unroomed = JSON.parse(readFileSync(join(root, ".cache/unroomed.json"), "utf8")); } catch {}

const since = lastValid ? `the last publish (${when(new Date(git(["show", "-s", "--format=%cI", last])))})` : "the first publish";
function writePreview(headline) {
  const section = (name, items, hint = "") => (items.length ? `**${name}**${hint}\n${items.map((x) => x.item ?? x).join("\n")}\n` : "");
  const settle = conflicts.map(({ original, copy }) =>
    `- ${link(original)} and ${link(copy)}\n\n` +
      diffBlock(read(original).trimEnd(), read(copy).trimEnd()).replace(/^/gm, "    ").replace(/^    $/gm, "") + "\n",
  );
  const text = [
    "---",
    "private: true",
    "---",
    headline,
    "",
    settle.length
      ? `**Conflicts · settle these before publishing**\nThe same note was edited on two devices before they synced, so iCloud kept both. For each pair: open both, keep what you want in the first one, delete the second. (\`-\` is only in the first, \`+\` only in the second, private passages included: this note never leaves your devices.)\n\n${settle.join("\n")}`
      : "",
    engineChanged ? "**Site design** · the look, layout or features changed since the last publish.\n" : "",
    !publicChanges.length && !groups.sealed.length
      ? `No notes changed since ${since}.`
      : [`Since ${since}:\n`, section("New", groups.new), section("Changed", groups.changed), section("Renamed", groups.renamed), section("Removed", groups.removed, " · their pages go offline"), section("Private", groups.sealed, " · not published")].filter(Boolean).join("\n"),
    "",
    unroomed.length
      ? `**Not in a room yet** · optional: add \`↑ [[Room]]\` to any of these, now or another time\n${unroomed.map((p) => `- ${link(p)}`).join("\n")}\n`
      : "",
    passes
      ? `**Privacy check: passes.** The burrow would have ${summary ?? "the same notes"}.`
      : `**Privacy check: STOPS. Nothing can be published until this is fixed:**\n\n${(build.stderr || build.stdout).trim().split("\n").map((l) => "    " + l).join("\n")}`,
  ].join("\n");
  writeFileSync(join(vault, NOTE), text.replace(/\n{3,}/g, "\n\n").trimEnd() + "\n");
}

// --- decide -----------------------------------------------------------------------------------------
if (conflicts.length) {
  writePreview(`*Checked ${when(new Date())}. Nothing was published.*`);
  if (!TERMINAL) openInObsidian(NOTE);
  stop(`Not published: ${conflicts.length} iCloud conflict${conflicts.length === 1 ? "" : "s"} to settle first (see the note “Publish”):\n${conflicts.map((c) => `  ${title(c.original)}  /  ${title(c.copy)}`).join("\n")}`);
}
if (!publicChanges.length && !engineChanged) {
  writePreview(`*Checked ${when(new Date())}.*`);
  stop("Nothing new to publish.", 0);
}
if (!passes) {
  writePreview(`*Checked ${when(new Date())}. Nothing was published.*`);
  if (!TERMINAL) openInObsidian(NOTE);
  stop(`Not published: the privacy check stops the build.\n${(build.stderr || build.stdout).trim()}`);
}
const remoteUrl = () => git(["remote", "get-url", "origin"], root);
try { remoteUrl(); } catch {
  writePreview(`*Checked ${when(new Date())}. Nothing was published.*`);
  stop("Not published: this repository has no GitHub remote yet (README, “First publish”).");
}

const count = [publicChanges.length ? `${publicChanges.length} note change${publicChanges.length === 1 ? "" : "s"}` : "", engineChanged ? "the site's design" : ""].filter(Boolean).join(" and ");
writePreview(`*Preview written ${when(new Date())}. Nothing has been published yet.*`);
say(`Since ${since}:`);
for (const k of ["new", "changed", "renamed", "removed"]) for (const x of groups[k]) say(`  ${k.padEnd(8)} ${title(x.path)}`);
if (engineChanged) say(`  design   the site's look, layout or features`);
if (groups.sealed.length) say(`  (${groups.sealed.length} private note${groups.sealed.length === 1 ? "" : "s"} changed; not published)`);
say(`Privacy check: passes. The diffs are in the note “Publish” in Obsidian.`);
if (!TERMINAL) stop("Run `npm run publish` in Terminal to publish.", 0);
openInObsidian(NOTE);
const rl = createInterface({ input: process.stdin, output: process.stdout });
const answer = (await rl.question("Publish? [y/N] ")).trim().toLowerCase();
rl.close();
if (answer !== "y" && answer !== "yes") stop("Not published.", 0);
if (fingerprintOf(scan()) !== fingerprint) stop("Not published: notes changed while you were reading. Run it again to see the new preview.", 0);

// --- publish ------------------------------------------------------------------------------------------
if (git(["status", "--porcelain"])) {
  git(["add", "-A"]);
  git(["commit", "-q", "-m", `Burrow ${new Date().toISOString().slice(0, 16).replace("T", " ")}`]);
}
const head = git(["rev-parse", "HEAD"]);

const site = join(root, config.out);
rmSync(join(site, ".git"), { recursive: true, force: true });
try {
  const remote = remoteUrl();
  writeFileSync(join(site, ".nojekyll"), "");
  git(["init", "-q", "-b", "gh-pages"], site);
  git(["add", "-A"], site);
  git(["commit", "-q", "-m", `Publish ${new Date().toISOString().slice(0, 16).replace("T", " ")}`], site);
  execFileSync("git", ["-C", site, "push", "-q", "--force", remote, "gh-pages"], { stdio: ["ignore", "ignore", "pipe"] });
} catch (e) {
  stop(`Not published: pushing to GitHub failed.\n${String(e.stderr ?? e.message).trim()}`);
} finally {
  rmSync(join(site, ".git"), { recursive: true, force: true });
}

writeFileSync(lastFile, head);
writeFileSync(engineFile, engineNow);
writeFileSync(join(vault, NOTE), `---\nprivate: true\n---\n*Published ${when(new Date())}: ${count}. GitHub Pages shows it within a minute or so.*\n\nNothing new since then.\n`);
say(`Published: ${count}.`);
