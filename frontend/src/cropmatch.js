// What a typed crop name means. Same rules as backend/lakshya/crops.py, so "tamatar", "Tamatoes" and
// "red tomato" all find Tomato here and on the server, and the extra words ("red") become the variety note.

const FILLER = new Set(["crop", "the", "and", "of", "seed", "seeds"]);

export function norm(text) {
  return (text || "").toLowerCase().replace(/[^a-z0-9ಀ-೿ ]+/g, " ").replace(/\s+/g, " ").trim();
}

function edits(a, b, cap = 3) {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] !== b[j - 1] ? 1 : 0)));
    }
    if (Math.min(...cur) > cap) return cap + 1;
    prev = cur;
  }
  return prev[b.length];
}

function close(a, b) {
  if (a === b) return true;
  const n = Math.min(a.length, b.length);
  if (n < 4) return false;
  return edits(a, b, 2) <= (n < 6 ? 1 : 2);
}

export function cropTerms(c) {
  const all = [c.name, c.name_kn, c.key.replace(/_/g, " "), ...(c.aliases || [])].map(norm).filter(Boolean);
  return [...new Set(all)];
}

function score(q, term) {
  if (q === term) return [0, "exact", ""];
  const qw = q.split(" "), tw = term.split(" ");
  for (let i = 0; i + tw.length <= qw.length; i++) {
    const slice = qw.slice(i, i + tw.length);
    if (slice.every((w, j) => close(w, tw[j]))) {
      const rest = [...qw.slice(0, i), ...qw.slice(i + tw.length)].filter((w) => !FILLER.has(w)).join(" ");
      const exact = slice.join(" ") === term;
      return [exact ? 1 : 3, exact ? "contains" : "close", rest];
    }
  }
  if (q.length >= 2 && term.startsWith(q)) return [2, "prefix", ""];
  if (close(q, term)) return [3, "close", ""];
  return null;
}

/** Crops from `crops` (meta.crops) that `text` could mean, best first: { crop, how, leftover }. */
export function matchCrops(text, crops, limit = 8) {
  const q = norm(text);
  if (!q) return [];
  const out = [];
  for (const c of crops) {
    let best = null;
    for (const t of cropTerms(c)) {
      const s = score(q, t);
      if (s && (!best || s[0] < best[0])) best = s;
    }
    if (best) out.push({ crop: c, rank: best[0], how: best[1], leftover: best[2] });
  }
  out.sort((a, b) => a.rank - b.rank || a.crop.name.localeCompare(b.crop.name));
  return out.slice(0, limit);
}
