// Staff-only comparisons. Never return raw evidence, a score or a release decision.
type Finding = "agrees" | "conflicts" | "unclear" | "missing";
type Comparison = { field: string; result: Finding };

export type EvidenceContext = {
  ownerMark?: string | null;
  finderMark?: string | null;
  shared?: boolean;
  visible?: boolean;
  suggested?: boolean;
  lastSeenAt?: Date | null;
  noticedAt?: Date | null;
  foundAt?: Date | null;
};

function words(text: string) {
  return (
    text
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).join(" ");
}

function traits(text: string) {
  const normal = text
    .replace(/\b(?:i|we|he|she|they|you) left\b/g, "")
    .replace(/\b(?:stitch(?:es|ing|ed)?|threads?|sewn|repairs?|repaired|mended)\b/g, "repair")
    .replace(/\b(?:slots?|pockets?)\b/g, "pocket")
    .replace(/\b(?:zips?|zippers?)\b/g, "zip")
    .replace(/\b(?:inner|interior)\b/g, "inside")
    .replace(/\b(?:outer|exterior)\b/g, "outside")
    .replace(/\bgray\b/g, "grey")
    .replace(/\bone\b/g, "1")
    .replace(/\btwo\b/g, "2")
    .replace(/\bthree\b/g, "3")
    .replace(/\bfour\b/g, "4");
  const all = (pattern: RegExp) => new Set<string>(normal.match(pattern) ?? []);
  return {
    feature: all(/\b(?:repair|embroidery|scratch|engraving|patch|tear)\b/g),
    side: all(/\b(?:left|right)\b/g),
    colour: all(/\b(?:green|red|white|black|blue|yellow|orange|purple|brown|grey|pink)\b/g),
    position: all(/\b(?:inside|outside)\b/g),
    count: all(/\b[1-4](?= (?:[a-z]+ )?(?:repair|scratch|patch|tear|pocket|zip|flap|strap)\b)/g),
    part: all(/\b(?:pocket|zip|flap|lining|strap)\b/g),
  };
}

type Trait = keyof ReturnType<typeof traits>;
const fields = Object.keys(traits("")) as Trait[];

function compareField(left: Set<string>, right: Set<string>, exposed: Set<string>): Finding {
  if (!left.size || !right.size) return "missing";
  // Multiple possible values are ambiguous. Never pick the first convenient match.
  if (left.size > 1 || right.size > 1) return "unclear";
  const [value] = left;
  if (!value) return "unclear";
  if (!right.has(value)) return "conflicts";
  return exposed.has(value) ? "unclear" : "agrees";
}

const campusDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Lagos" });
function sequence(first?: Date | null, second?: Date | null): Finding {
  if (!first || !second || !Number.isFinite(first.getTime()) || !Number.isFinite(second.getTime()))
    return "missing";
  // Date-only reports cannot establish the order of events on the same day.
  return campusDay.format(first) > campusDay.format(second) ? "conflicts" : "unclear";
}

export function compareAccounts(
  left = "",
  right = "",
  published = "",
  shared = "",
  context: EvidenceContext = {},
): Comparison[] {
  const owner = words(left);
  const finder = words(right);
  const ownerMark = words(context.ownerMark ?? "");
  const finderMark = words(context.finderMark ?? "");
  const a = traits(owner);
  const b = traits(finder);
  const extraA = traits(ownerMark);
  const extraB = traits(finderMark);
  // Repeated wording is not a second independent observation, even across fields.
  const repeated: string[] = [];
  for (const account of [owner, ownerMark]) {
    for (const observation of [finder, finderMark]) {
      if (!account || !observation) continue;
      const [short, long] = account.length <= observation.length ? [account, observation] : [observation, account];
      if (short === long || (short.split(" ").length >= 3 && (" " + long + " ").includes(" " + short + " "))) {
        repeated.push(short);
      }
    }
  }
  const exposed = traits([words(published), words(shared), ...repeated].join(" "));
  const uncertain = /\b(?:no|not|without|neither|either|or|maybe|possibly|unsure|uncertain)\b/;
  const ambiguous = [owner, finder, ownerMark, finderMark].some((text) => uncertain.test(text));
  const results = new Map<Trait, Finding>();
  for (const field of fields) {
    const primary = compareField(a[field], b[field], exposed[field]);
    const combined = compareField(
      new Set([...a[field], ...extraA[field]]),
      new Set([...b[field], ...extraB[field]]),
      exposed[field],
    );
    // A short optional mark must not erase a discrepancy in the original accounts.
    const result = primary === "conflicts" ? primary : combined;
    results.set(field, ambiguous && result !== "missing" ? "unclear" : result);
  }

  // Common colours, generic damage or a matching side alone cannot substantiate a claim.
  const specific =
    results.get("feature") === "agrees" &&
    (["side", "position", "part", "count"] as const).some((field) => results.get(field) === "agrees");
  const independent = specific && !context.visible && !context.shared && !context.suggested;
  const rows: Comparison[] = [];
  for (const [field, result] of results) {
    rows.push({ field, result: result === "agrees" && !independent ? "unclear" : result });
  }
  // An item can be found before its owner notices it is missing. Never compare those two events.
  if (context.lastSeenAt || context.foundAt || context.noticedAt) {
    rows.push({ field: "Last seen and discovery", result: sequence(context.lastSeenAt, context.foundAt) });
    rows.push({ field: "Last seen and noticed missing", result: sequence(context.lastSeenAt, context.noticedAt) });
  }
  return rows;
}
