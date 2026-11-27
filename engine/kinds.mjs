// What kind of thing a source is, as one emoji: 📄 paper, 📕 book, 🎬 video, 🎧 podcast...
// Read from, in order: the card's `type:` (a Zotero item type, or a plain word), an emoji
// opening its `> [!cite]` line (the Zotero template writes one), the Zotero item's type,
// then a guess from the card itself (a youtube link, "Video by…", "Episode of…").

const KINDS = [
  ["📄", ["paper", "article", "journalarticle", "article-journal", "conferencepaper", "paper-conference", "preprint", "report", "manuscript"]],
  ["📕", ["book"]],
  ["📖", ["chapter", "booksection"]],
  ["🎓", ["thesis", "dissertation"]],
  ["🎬", ["video", "videorecording", "film", "motion_picture", "tvbroadcast", "broadcast"]],
  ["🎧", ["podcast", "audiorecording", "radiobroadcast", "song", "episode"]],
  ["🌐", ["web", "webpage", "website", "blog", "blogpost", "post-weblog", "forumpost", "post"]],
  ["📰", ["newspaperarticle", "article-newspaper", "magazinearticle", "article-magazine", "news"]],
  ["🎤", ["talk", "presentation", "speech", "interview", "lecture"]],
  ["💾", ["software", "computerprogram", "dataset", "code"]],
  ["🗺️", ["map"]],
];
const BY_WORD = new Map(KINDS.flatMap(([icon, words]) => words.map((w) => [w, icon])));
export const ICONS = new Set(KINDS.map(([icon]) => icon).concat("🔖"));
const DEFAULT = "🔖";

/** A leading emoji of ours at the start of a string: [icon, rest] */
export function leadingIcon(s) {
  for (const icon of ICONS) if (s.startsWith(icon)) return [icon, s.slice(icon.length).trimStart()];
  return [null, s];
}

export function kindOf(e, item) {
  const t = String(e.fm?.type ?? "").toLowerCase().replace(/\s+/g, "");
  if (BY_WORD.has(t)) return BY_WORD.get(t);
  if (e.citeIcon) return e.citeIcon;
  if (item?.type && BY_WORD.has(item.type.toLowerCase())) return BY_WORD.get(item.type.toLowerCase());
  const text = `${e.citeText ?? ""}\n${e.text ?? ""}`;
  if (/youtube\.com|youtu\.be|vimeo\.com/i.test(text) || /^\s*video\b/im.test(e.text ?? "")) return "🎬";
  if (/podcasts?\.|spotify\.com\/episode|^\s*(episode|podcast)\b/im.test(text)) return "🎧";
  if (/doi\.org\/|\bdoi:/i.test(text)) return "📄";
  if (/^\s*by\b[^\n]*\b(1[5-9]|20)\d\d\.?\s*$/im.test(e.text ?? "")) return "📕";
  if (/https?:\/\//.test(text)) return "🌐";
  return DEFAULT;
}
