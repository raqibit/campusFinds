export type Screen =
  | "home"
  | "belongings"
  | "reports"
  | "detail"
  | "published"
  | "create"
  | "notifications"
  | "forum"
  | "match"
  | "claim"
  | "claim-start"
  | "handover"
  | "chat"
  | "chat-rooms"
  | "admin"
  | "profile"
  | "campus-card"
  | "edit-profile"
  | "study-groups"
  | "study-tracker"
  | "settings"
  | "my-reports"
  | "edit-report"
  | "cases"
  | "saved-searches"
  | "alert-settings";

export type ReportType = "lost" | "found";
export type PhotoKind = "actual" | "reference";
export type TimeWindow = "morning" | "afternoon" | "evening" | "night";
export type ReportStatus = "open" | "matched" | "claimed" | "returned" | "archived" | "rejected";
export type ItemCategory =
  | "Identity card"
  | "Wallet"
  | "Electronics"
  | "Bag"
  | "Keys"
  | "Books"
  | "Other";

export interface ReportAttributes {
  colour?: string;
  brand?: string;
  model?: string;
}

export interface CreatePrefill {
  type: ReportType;
  openCamera?: boolean;
  title?: string;
  category?: ItemCategory;
  description?: string;
  location?: string;
  attributes?: ReportAttributes;
  skipTypeStep?: boolean;
  belongingId?: string;
  stationId?: string;
}

export type RecoverySummary = { claimants: number; phase: "negotiating" | "awaiting_delivery" | "returned" | "none" };

export interface ItemReport {
  recoverySummary?: RecoverySummary;
  ownerId?: string;
  id: string;
  photoKinds?: PhotoKind[];
  noticedAt?: string;
  locationUnknown?: boolean;
  timeWindow?: TimeWindow;
  happenedAt?: string | null;
  resolution?: "self_recovered";
  isSample?: boolean;
  type: ReportType;
  title: string;
  category: ItemCategory;
  description: string;
  attributes?: { colour?: string; brand?: string; model?: string };
  location: string;
  latitude?: number;
  longitude?: number;
  date: string;
  reporter: string;
  status: ReportStatus;
  image?: string;
  images?: string[];
  accent: string;
  initials: string;
}

export interface MatchCandidate {
  id: string;
  lostReportId: string;
  foundReportId: string;
  score: number;
  factors: {
    image: number;
    text: number;
    attributes: number;
    location: number;
    date: number;
  };
  status: "suggested" | "reviewing" | "approved" | "rejected";
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  time: string;
  kind: "lost" | "found" | "match" | "claim" | "handover" | "chat" | "forum" | "system";
  read: boolean;
  watched?: boolean;
  actionPath?: string;
}

export interface ClaimRecord {
  id: string;
  claimant: string;
  item: string;
  submitted: string;
  evidence: string;
  confidence: number;
  status: "pending" | "approved" | "rejected";
}
