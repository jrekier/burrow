// The entrance: the search box ("Dig for…") and "Somewhere random".
// Results only appear while you type, and only below the box.
(() => {
  const input = document.getElementById("dig");
  const list = document.getElementById("dig-results");
  const base = document.querySelector("main")?.dataset.base ?? "/";
  let notes = null, picked = -1;
  const load = () => (notes ??= fetch(base + "search.json").then((r) => r.json()).catch(() => []));
  const fold = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  function search(all, q) {
    const words = fold(q).split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return all
      .map((n) => {
        const t = fold(n.t + " " + n.a.join(" ")), x = fold(n.x);
        let score = 0;
        for (const w of words) {
          if (t.startsWith(w)) score += 6;
          else if (new RegExp("\\b" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(t)) score += 4;
          else if (t.includes(w)) score += 3;
          else if (x.includes(w)) score += 1;
          else return null; // every word has to be somewhere
        }
        if (n.g === "undug") score -= 0.5;
        return { n, score, x };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score || a.n.t.localeCompare(b.n.t))
      .slice(0, 7);
  }

  function snippet(n, words) {
    const x = n.x, f = fold(x);
    const i = Math.min(...words.map((w) => f.indexOf(w)).filter((i) => i >= 0));
    if (!isFinite(i) || fold(n.t).includes(words[0])) return "";
    const from = Math.max(0, i - 40);
    return (from ? "…" : "") + x.slice(from, from + 110) + (from + 110 < x.length ? "…" : "");
  }

  function show(results, q) {
    picked = -1;
    if (!q.trim()) return (list.hidden = true);
    const words = fold(q).split(/\s+/).filter(Boolean);
    list.innerHTML = results.length
      ? results.map(({ n }) => {
          const s = snippet(n, words);
          return `<li><a href="${base}${n.s}/"><span class="r-title">${esc(n.t)}</span> <span class="stage stage-${n.g}">${n.g}</span>${s ? `<span class="r-snip">${esc(s)}</span>` : ""}</a></li>`;
        }).join("")
      : `<li class="none">Nothing dug here yet.</li>`;
    list.hidden = false;
  }

  input?.addEventListener("input", async () => {
    const q = input.value;
    const all = await load();
    if (input.value === q) show(search(all, q), q);
  });
  input?.addEventListener("focus", load, { once: true });
  input?.addEventListener("keydown", (ev) => {
    const links = [...list.querySelectorAll("a")];
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      if (!links.length) return;
      ev.preventDefault();
      picked = (picked + (ev.key === "ArrowDown" ? 1 : -1) + links.length) % links.length;
      links.forEach((a, i) => a.classList.toggle("picked", i === picked));
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      const a = links[Math.max(0, picked)];
      if (a) location.href = a.href;
    } else if (ev.key === "Escape") {
      input.value = "";
      list.hidden = true;
    }
  });

  document.querySelector("[data-random]")?.addEventListener("click", async (ev) => {
    ev.preventDefault();
    const dug = (await load()).filter((n) => n.g !== "undug");
    if (dug.length) location.href = base + dug[Math.floor(Math.random() * dug.length)].s + "/";
  });
})();
