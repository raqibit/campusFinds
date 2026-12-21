import type { RecoveryCase } from "./api";

export function recoveryTimeline(item: RecoveryCase) {
  const events: { label: string; at: string }[] = [];
  const add = (label: string, at?: string | null) => {
    if (at && Number.isFinite(Date.parse(at))) events.push({ label, at });
  };
  const { claim, handover } = item;
  add("Found report posted", item.foundReportedAt);
  add("Possible match identified", item.matchedAt);
  add("Claim submitted", claim?.submittedAt);
  if (claim && claim.status !== "pending") {
    const review = { more_evidence: "More evidence requested", rejected: "Claim declined", approved: "Claim approved" };
    add(review[claim.status], claim.reviewedAt);
  }
  add("Collection arranged", handover?.arrangedAt);
  add("Item received at pickup desk", handover?.receivedAt);
  if (handover?.confirmedAt !== handover?.completedAt) add("You confirmed the handover", handover?.confirmedAt);
  add("Collection confirmed", handover?.completedAt);
  return events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
