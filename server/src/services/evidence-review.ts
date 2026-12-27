// Staff-only observations, never an ownership score. Only compare independent
// statements. Absence, public wording and an attachment alone provide no support.
export function compareAccounts(left = "", right = "", published = "", shared = "") {
  function traits(text: string) {
    const words = text
      .toLowerCase()
      .replace(/\b(?:stitch(?:es|ing)?|threads?|sewn)\b/g, "repair")
      .replace(/\b(?:slots?|pockets?)\b/g, "pocket")
      .replace(/\b(?:two|2)\b/g, "two");
    const pick = (pattern: RegExp) => words.match(pattern)?.[0];
    return {
      feature: pick(/\b(?:repair|embroidery|scratch|engraving|patch|tear)\b/),
      side: pick(/\b(?:left|right)\b/),
      colour: pick(/\b(?:green|red|white|black|blue|yellow|orange|purple|brown)\b/),
      position: pick(/\b(?:inside|outside)\b/),
      count: pick(/\b(?:one|two|three|four)\b/),
      part: pick(/\b(?:pocket|zip|flap|lining|strap)\b/),
    };
  }
  const a = traits(left), b = traits(right);
  // Check every disclosed word, including later colours or marks in a revision.
  const known = (published+" "+shared).split(/\s+/).map(traits);
  const exposed = (field:keyof typeof a, value:string|undefined) =>
    known.some(row=>row[field]===value);
  return (Object.keys(a) as (keyof typeof a)[]).map((field) => {
    const l = a[field],
      r = b[field];
    const result =
      !l || !r
        ? "missing"
        : l !== r
          ? "conflicts"
          : exposed(field,l) || !a.feature || a.feature !== b.feature || exposed("feature",a.feature)
            ? "unclear"
            : "agrees";
    return { field, result };
  });
}
