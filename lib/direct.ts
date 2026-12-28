import { request } from "./api";
import type { ItemReport } from "./types";

export const directEnabled =
  process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_DIRECT_RECOVERY === "true";
export type Intent = "claim" | "request" | "lead" | "track" | "chat";
export type Destination = { id?: string; report?: ItemReport; intent: Intent };
export type CaseRow = {
  id: string;
  report: string;
  title: string;
  type: "lost" | "found";
  created: string;
  updated: string;
  completed?: string;
  mine: boolean;
  staff: boolean;
  taken: boolean;
  reviewSince?: string;
  assigned: boolean;
  claimant: boolean;
  finder: boolean;
  witness: boolean;
  lead: boolean;
  unread?: boolean;
  revision: number;
  claim: "none" | "pending" | "approved" | "rejected" | "more" | "disputed";
  contact: "none" | "pending" | "accepted" | "declined" | "blocked";
  outcome: "open" | "withdrawn" | "wrong" | "closed" | "returned";
  custody: "unknown" | "held" | "reported" | "desk";
  point?: string;
  scheduled?: string;
  received?: string;
  released?: string;
};
export type DirectCase = CaseRow & {
  request?: string;
  canContact: boolean;
  desk?: string;
  linked: boolean;
  evidence: {
    ref: string;
    version: number;
    party: string;
    detail?: string;
    mark?: string;
    place?: string;
    when?: string;
    noticedAt?: string;
    foundAt?: string;
    source: string;
    afterContact: boolean;
    shared: boolean;
    at: string;
    hasProof: boolean;
    publicFacts?: string;
    photoCount?: number;
  }[];
  comparison?: { field: string; result: string; source: string }[];
  history: { action: string; at: string; reason?: string }[];
};
const base = "/cases/direct";
export const listDirect = (token: string, signal?: AbortSignal, report?: string, review = false) =>
  request<{ data: CaseRow[] }>(
    base + (report ? "?report=" + encodeURIComponent(report) : review ? "?review=true" : ""),
    { signal },
    token,
  );
export const readDirect = (token: string, id: string, signal?: AbortSignal) =>
  request<{ data: DirectCase }>(base + "/" + id, { signal }, token);
export const caseProof = (token: string, id: string, ref: string) =>
  request<{ data: { url: string } }>(base + "/" + id + "/evidence/" + ref, {}, token);
export const changeDirect = (token: string, path: string, body: Record<string, unknown>) =>
  request<{ data: DirectCase; pin?: string }>(
    base + "/" + path,
    { method: "POST", body: JSON.stringify(body) },
    token,
  );

export function nextStep(row: CaseRow) {
  if (row.outcome === "returned") return "Return confirmed · View receipt";
  if (row.outcome !== "open") return "Enquiry closed";
  if (row.staff && !row.taken) return "Assign to me for review";
  if (row.staff && !row.assigned) return "Assigned to another reviewer";
  if (row.claim === "disputed") return "Collection paused for investigation";
  if (row.contact === "pending" && row.mine) return "Review request";
  if (row.claim === "more") return row.claimant ? "Add evidence" : "Waiting for additional information";
  if (row.claim === "pending") return row.staff ? "Review evidence" : "Waiting for campus review";
  if (row.claim === "rejected") return "Claim declined";
  if (row.claim === "approved")
    return row.released ? "Waiting for receipt" : row.received ? "Waiting for handover" : "View collection";
  if (row.contact === "accepted") return "Continue chat";
  if (row.contact === "pending") return "Waiting for a reply";
  return "Request closed";
}
export const caseTime = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });
