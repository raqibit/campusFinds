// Reviewer hints only. Never return the clue, vectors or a confidence score to either participant.
const normalize = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const aliases = new Map(Object.entries({ torn: "tear", ripped: "tear", rip: "tear", scratched: "scratch", zip: "zipper",
  grey: "gray", initials: "initial", underneath: "under", interior: "inside", inner: "inside", scuffed: "scuff" }));
const ignore = new Set("a an on is in at by to the my it its of has with and this there i have was small item".split(" "));
const tokens = (s: string) => new Set(s.split(" ").filter(word => word && !ignore.has(word)).map(word => aliases.get(word) ?? word));
const dimensions = ["white black red orange blue green purple pink yellow brown gray silver gold", "left right", "front back"];

export function privateModelAllowed(url?: string) {
  if (!url) return false;
  try {
    const origin = new URL(url);
    return ["http:", "https:"].includes(origin.protocol) && ["127.0.0.1", "[::1]", "localhost"].includes(origin.hostname)
      && !origin.username && !origin.password;
  } catch { return false; }
}

export async function compareClues(clue: string, mark: string, explanation: string, embed?: (text: string) => Promise<number[]>) {
  const ref = normalize(clue);
  const supplied = [normalize(mark), normalize(explanation)].filter(Boolean);
  const manual = "Compare private clues manually";
  if (!ref || !supplied.length) return manual;
  const a = tokens(ref), b = tokens(supplied.join(" "));
  if (["no", "not", "without", "never", "isn", "doesn"].some(word => a.has(word) || b.has(word))) return manual;
  for (const values of [...dimensions.map(group => group.split(" ")), [...new Set([...a, ...b])].filter(value => /\d/.test(value))]) {
    const expected = values.filter(value => a.has(value));
    if (expected.length && values.some(value => b.has(value) && !a.has(value))) return "Possible conflicting detail — verify manually";
  }
  if (supplied.includes(ref)) return "Exact private clue";
  const overlap = [...a].filter(word => b.has(word)).length;
  if (overlap >= 2 && overlap / a.size >= 0.7 && b.size <= a.size * 3) return "Several matching terms — check the original wording";
  if (embed && a.size >= 2 && b.size >= 2) {
    try {
      const [left, right] = await Promise.all([embed(ref), embed(supplied.join(" ").slice(0, 1000))]);
      const norm = (v: number[]) => Math.hypot(...v);
      const cosine = left.reduce((sum, value, i) => sum + value * right[i]!, 0) / (norm(left) * norm(right));
      if (cosine >= 0.82) return "Local AI suggests similar wording — verify manually";
    } catch { /* Model unavailable. The manual claim process remains available. */ }
  }
  return manual;
}
