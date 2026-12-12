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
    belongingId: undefined as string | undefined,
    stationId: undefined as string | undefined,
    privateDetails: "",
    latitude: undefined as number | undefined,
    longitude: undefined as number | undefined,
  };
}

export type ReportDraft = ReturnType<typeof newReportDraft>;

function draftStores() {
  return [() => localStorage, () => sessionStorage];
}

function savedDrafts(accountId: string, type: ReportType): Partial<ReportDraft>[] {
  const legacyKey = draftStorageKey(accountId);
  const drafts = new Map<string, Partial<ReportDraft>>();
  for (const storage of draftStores().reverse()) {
    try {
      const values = JSON.parse(storage().getItem(legacyKey + "." + type) || "[]");
      const legacy = JSON.parse(storage().getItem(legacyKey) || "null");
      const candidates = [...(Array.isArray(values) ? values : []), legacy];
      for (const value of candidates) {
        if (value?.type === type && typeof value.submissionId === "string" && /^[a-f0-9]{32}$/.test(value.submissionId) &&
          !drafts.has(value.submissionId)) drafts.set(value.submissionId, value);
      }
    } catch { /* Try the other store if this store is unavailable or corrupt. */ }
  }
  return Array.from(drafts.values());
}

function writeDrafts(accountId: string, type: ReportType, drafts: Partial<ReportDraft>[]) {
  const legacyKey = draftStorageKey(accountId);
  const key = legacyKey + "." + type;
  let written = false;
  for (const storage of draftStores()) {
    try {
      const store = storage();
      if (drafts.length && !written) store.setItem(key, JSON.stringify(drafts));
      else store.removeItem(key);
      written = true;
      if (JSON.parse(store.getItem(legacyKey) || "null")?.type === type) store.removeItem(legacyKey);
    } catch { /* Fall back to tab storage when device storage is blocked. */ }
  }
  if (!written) throw new Error("Draft storage is unavailable.");
}

export function restoreReportDraft(accountId: string, initialType: ReportType, prefill?: CreatePrefill | null) {
  const draft = newReportDraft(initialType);
  try {
    const available = savedDrafts(accountId, initialType);
    const saved = prefill?.belongingId ? available.find(value => value.belongingId === prefill.belongingId)
      : prefill?.stationId ? available.find(value => value.stationId === prefill.stationId) : available[0];
    if (saved && typeof saved.submissionId === "string") {
      draft.submissionId = saved.submissionId;
      if (typeof saved.belongingId === "string" && /^[a-f0-9]{24}$/i.test(saved.belongingId)) draft.belongingId = saved.belongingId;
      if (typeof saved.stationId === "string" && /^[a-z0-9-]{1,50}$/.test(saved.stationId)) draft.stationId = saved.stationId;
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
  } catch { /* The form also works when storage is unavailable. */ }
  if (prefill?.type === initialType) {
    draft.belongingId = prefill.belongingId;
    draft.stationId = prefill.stationId;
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
  const { submissionId, type, title, category, description, colour, brand, model, location, date, belongingId, stationId,
    noticedAt, timeWindow, detailsUnknown, locationUnknown, dateUnknown, photoChoice, step } = draft;
  const publicFields = { submissionId, type, title, category, description, colour, brand, model,
    location, date, noticedAt, timeWindow, detailsUnknown, locationUnknown, dateUnknown, photoChoice, step, belongingId, stationId };
  const hasInput = Boolean(title || category || description || colour || brand || model || location || date || photoChoice || noticedAt);
  writeDrafts(accountId, type, hasInput ? [publicFields, ...others] : others);
}

export function clearReportDraft(accountId: string, type?: ReportType, submissionId?: string) {
  try {
    if (type) {
      const others = submissionId ? savedDrafts(accountId, type).filter(value => value.submissionId !== submissionId) : [];
      writeDrafts(accountId, type, others);
    } else {
      for (const storage of draftStores()) {
        try {
          for (const suffix of ["", ".lost", ".found"]) storage().removeItem(draftStorageKey(accountId) + suffix);
        } catch { /* Try the next store. */ }
      }
    }
  } catch { /* Nothing further to clear when storage is unavailable. */ }
}
