import type { CreatePrefill, ItemCategory, ReportType } from "./types";

export function draftStorageKey(accountId: string) {
  return "campusfind.report-draft.v1." + accountId;
}

const itemCategories = new Set(["Identity card", "Wallet", "Electronics", "Bag", "Keys", "Books", "Other"]);
const timeWindows = ["morning", "afternoon", "evening", "night"] as const;
export type TimeWindow = (typeof timeWindows)[number];

export function newReportDraft(type: ReportType) {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return {
    submissionId: Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join(""),
    type,
    title: "",
    category: "" as ItemCategory | "",
    description: "",
    detailsUnknown: false,
    colour: "",
    brand: "",
    model: "",
    location: "",
    locationUnknown: false,
    noticedAt: "",
    date: "",
    dateUnknown: false,
    timeWindow: "" as TimeWindow | "",
    photoChoice: "" as "" | "none" | "photos",
    step: 1,
    privateDetails: "",
    latitude: undefined as number | undefined,
    longitude: undefined as number | undefined,
  };
}

export type ReportDraft = ReturnType<typeof newReportDraft>;

function savedDrafts(accountId: string, type: ReportType): Partial<ReportDraft>[] {
  const legacyKey = draftStorageKey(accountId);
  const raw = sessionStorage.getItem(legacyKey + "." + type);
  const values = raw ? JSON.parse(raw) : [];
  const drafts = Array.isArray(values) ? values : [];
  const legacy = JSON.parse(sessionStorage.getItem(legacyKey) || "null");
  if (legacy?.type === type && !drafts.some(value => value.submissionId === legacy.submissionId)) drafts.push(legacy);
  return drafts.filter(value => value?.type === type && /^[a-f0-9]{32}$/.test(value.submissionId));
}

function writeDrafts(accountId: string, type: ReportType, drafts: Partial<ReportDraft>[]) {
  const legacyKey = draftStorageKey(accountId);
  const key = legacyKey + "." + type;
  if (drafts.length) sessionStorage.setItem(key, JSON.stringify(drafts));
  else sessionStorage.removeItem(key);
  if (JSON.parse(sessionStorage.getItem(legacyKey) || "null")?.type === type) sessionStorage.removeItem(legacyKey);
}

export function restoreReportDraft(accountId: string, initialType: ReportType, prefill?: CreatePrefill | null) {
  const draft = newReportDraft(initialType);
  try {
    const saved = savedDrafts(accountId, initialType)[0];
    if (saved && typeof saved.submissionId === "string") {
      draft.submissionId = saved.submissionId;
      for (const field of ["title", "description", "colour", "brand", "model", "location", "noticedAt", "date"] as const) {
        if (typeof saved[field] === "string") draft[field] = saved[field];
      }
      if (saved.category && itemCategories.has(saved.category)) draft.category = saved.category;
      if (saved.timeWindow && timeWindows.includes(saved.timeWindow)) draft.timeWindow = saved.timeWindow;
      draft.dateUnknown = saved.dateUnknown === true;
      draft.locationUnknown = saved.locationUnknown === true;
      draft.detailsUnknown = saved.detailsUnknown === true;
      draft.photoChoice = saved.photoChoice === "photos" || saved.photoChoice === "none" ? saved.photoChoice : "";
      draft.step = draft.photoChoice === "none" && Number.isInteger(saved.step) ? Math.max(1, Math.min(5, saved.step!)) : 1;
      return { draft, restored: true };
    }
  } catch { /* The form also works when tab storage is unavailable. */ }
  if (prefill?.type === initialType) {
    draft.title = prefill.title || "";
    draft.category = prefill.category || "";
    draft.location = prefill.location || "";
    draft.description = prefill.description || "";
    draft.colour = prefill.attributes?.colour || "";
    draft.brand = prefill.attributes?.brand || "";
    draft.model = prefill.attributes?.model || "";
  }
  return { draft, restored: false };
}

export function saveReportDraft(accountId: string, draft: ReportDraft) {
  const others = savedDrafts(accountId, draft.type).filter(value => value.submissionId !== draft.submissionId);
  const { submissionId, type, title, category, description, colour, brand, model, location, date,
    noticedAt, timeWindow, detailsUnknown, locationUnknown, dateUnknown, photoChoice, step } = draft;
  const publicFields = { submissionId, type, title, category, description, colour, brand, model,
    location, date, noticedAt, timeWindow, detailsUnknown, locationUnknown, dateUnknown, photoChoice, step };
  const hasInput = Boolean(title || category || description || colour || brand || model || location || date || photoChoice || noticedAt);
  writeDrafts(accountId, type, hasInput ? [publicFields, ...others] : others);
}

export function clearReportDraft(accountId: string, type?: ReportType, submissionId?: string) {
  try {
    if (type) {
      const others = submissionId ? savedDrafts(accountId, type).filter(value => value.submissionId !== submissionId) : [];
      writeDrafts(accountId, type, others);
    } else {
      for (const suffix of ["", ".lost", ".found"]) sessionStorage.removeItem(draftStorageKey(accountId) + suffix);
    }
  } catch { /* Nothing further to clear when storage is unavailable. */ }
}
