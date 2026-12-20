import { campusLandmarks, findCampusLandmark } from "../config/campus-landmarks.js";

const itemWords = [
  "wallet", "calculator", "phone", "laptop", "charger", "powerbank", "earphone", "earphones",
  "earbuds", "headphones", "backpack", "keys", "document", "umbrella",
];
const synonyms: Record<string, string> = {
  wallet: "purse",
  purse: "wallet",
  earphones: "earbuds",
  earbuds: "earphones",
  backpack: "rucksack",
  rucksack: "backpack",
  phone: "handset",
  handset: "phone",
};

function withinOneEdit(left: string, right: string) {
  if (Math.abs(left.length - right.length) > 1) return false;
  const first = [...left].findIndex((value, index) => value !== right[index]);
  if (first < 0) return right.length - left.length <= 1;
  const a = left.slice(first);
  const b = right.slice(first);
  return a.slice(1) === b.slice(1) || a.slice(1) === b || a === b.slice(1)
    || (a[0] === b[1] && a[1] === b[0] && a.slice(2) === b.slice(2));
}

function minorTypo(word: string) {
  if (word.length < 4 || itemWords.includes(word) || synonyms[word]) return word;
  const possibilities = itemWords.filter(item => withinOneEdit(word, item));
  return possibilities.length === 1 ? possibilities[0]! : word;
}

function campusPlace(value: string) {
  const exact = findCampusLandmark(value);
  if (exact) return exact;
  const label = value.trim().toLowerCase().replace(/\s+/g, " ");
  if (label.length < 4) return undefined;
  const candidates = campusLandmarks.filter(place => [place.name, ...place.aliases].some(name => withinOneEdit(label, name.toLowerCase())));
  return candidates.length === 1 ? candidates[0] : undefined;
}

export function interpretReportSearch(search: string, useCampusLandmarks: boolean, explicitLandmark?: string) {
  const input = search.trim();
  const exact = useCampusLandmarks && !explicitLandmark ? findCampusLandmark(input) : undefined;
  if (exact) return { place: exact, text: "", type: undefined };

  const phrase = !explicitLandmark && useCampusLandmarks ? input.match(/^(.*?)\s+(?:near|around|at|by)\s+(.+)$/i) : undefined;
  const place = phrase ? campusPlace(phrase[2]!) : useCampusLandmarks && explicitLandmark ? findCampusLandmark(explicitLandmark) : undefined;
  const subject = phrase && place ? phrase[1]!.trim() : input;
  const intent = subject.match(/\b(lost|found)\b/i)?.[1]?.toLowerCase();
  const type = intent === "lost" || intent === "found" ? intent : undefined;
  if (/["-]/.test(subject)) return { place, text: subject, type };
  const terms = subject.toLowerCase().split(/\s+/).filter(Boolean);
  const corrected = terms.filter(term => term !== type).map(minorTypo);
  const related = corrected.map(term => synonyms[term]).filter(Boolean);
  return { place, text: [...new Set([...corrected, ...related])].join(" "), type };
}

// A partial page tells us the exact total, except when the offset was past the end.
export function reportPageTotal(page: number, limit: number, length: number, count: () => Promise<number>) {
  if (length === limit || (length === 0 && page > 1)) return count();
  return (page - 1) * limit + length;
}
