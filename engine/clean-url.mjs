// Outside links, without the tags that apps add when you share them. Readers get the plain
// address; the tags could say who shared it (Instagram, Spotify, YouTube's ?si=…). Only what a
// link needs stays: the video and time on YouTube, the episode on Apple Podcasts.
// The vault keeps its links as they are: this only runs on what the site writes.

const KEEP = {
  "youtube.com": ["v", "t", "list"], "m.youtube.com": ["v", "t", "list"], "youtu.be": ["t"],
  "podcasts.apple.com": ["i"], "music.apple.com": ["i"],
};
// social sites: their addresses work without any parameter, and theirs are all about the sharer
const BARE = /(^|\.)(instagram\.com|threads\.(net|com)|tiktok\.com|facebook\.com|fb\.watch|x\.com|twitter\.com|bsky\.app|linkedin\.com|spotify\.com|reddit\.com|pin\.it|pinterest\.[a-z.]+)$/i;
// everywhere else, only the known tracking tags go
const TRACK = /^(utm_.*|fbclid|gclid|dclid|gbraid|wbraid|msclkid|yclid|mc_cid|mc_eid|igsh|igshid|si|ref|ref_src|ref_url|referrer|share|shared|source|_hsenc|_hsmi|mkt_tok|spm|cmpid|ncid|sr_share|guccounter|oly_.*|vero_.*|wt_mc|s_cid|at_.*|trk|trkid|xtor|ved|usg|ei|feature|pp|smid|sh)$/i;

export function cleanUrl(u) {
  let x;
  try { x = new URL(u); } catch { return u; }
  if (!/^https?:$/.test(x.protocol) || !x.search) return u;
  const host = x.hostname.replace(/^www\./, "").toLowerCase();
  const keep = KEEP[host];
  const params = [...x.searchParams.keys()];
  const drop = keep ? params.filter((k) => !keep.includes(k)) : BARE.test(host) ? params : params.filter((k) => TRACK.test(k));
  if (!drop.length) return u;
  for (const k of new Set(drop)) x.searchParams.delete(k);
  return x.toString().replace(/\?$/, "").replace(/\?(?=#)/, "");
}

/** Every outside address in a page (in links, in text, in search data), cleaned. */
export function cleanUrls(text) {
  return text.replace(/https?:\/\/[^\s"'<>()\]\\]+/g, (m) => {
    const ENT = /&(?:amp|#x26|#38);/gi; // "&" as HTML writes it, in its several spellings
    const amp = ENT.test(m);
    const tail = m.match(/[.,:!?]+$|(?<!&(?:amp|#x26|#38));$/i)?.[0] ?? ""; // a full stop after an address isn't part of it
    const core = m.slice(0, m.length - tail.length);
    const out = cleanUrl(amp ? core.replace(ENT, "&") : core);
    return (amp ? out.replace(/&/g, "&amp;") : out) + tail;
  });
}
